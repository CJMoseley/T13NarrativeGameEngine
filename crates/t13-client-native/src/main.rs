//! T13NE Native Desktop Client Core Binary & Loopback HTTP Bridge (Wave 15.2).
//! Zero external crates.io dependencies — compiles cleanly offline for Windows, macOS, and Linux.
//! Optional wgpu / winit / Tauri v2 / cpal / gilrs GUI shells can embed this core crate.

use std::env;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};

use t13_abi::{fnv1a64, EntityPoseHeader, MaterialUniformStruct, SplatAttributeStruct, TransformMatrix, Xoshiro256ss};

const CLIENT_VERSION: &str = "0.1.0-preview";
const EXPECTED_WASM_FILES: [&str; 7] = [
    "t13_rules_wasm.wasm",
    "t13_vfx_portrait_wasm.wasm",
    "t13_engine_dod.wasm",
    "t13_engine_avatar.wasm",
    "t13_engine_voxel_sdf.wasm",
    "t13_engine_planet_wfc.wasm",
    "t13_engine_audio_dsp.wasm",
];

fn recommended_gpu_backend() -> &'static str {
    if cfg!(target_os = "windows") {
        "dx12 / vulkan (wgpu-native)"
    } else if cfg!(target_os = "macos") {
        "metal (wgpu-native)"
    } else {
        "vulkan (wgpu-native)"
    }
}

fn info_json() -> String {
    format!(
        "{{\"name\":\"t13-client-native\",\"version\":\"{}\",\"os\":\"{}\",\"arch\":\"{}\",\"gpuBackend\":\"{}\",\"abiSizes\":{{\"TransformMatrix\":{},\"EntityPoseHeader\":{},\"SplatAttributeStruct\":{},\"MaterialUniformStruct\":{}}},\"wasmModulesExpected\":{}}}",
        CLIENT_VERSION,
        env::consts::OS,
        env::consts::ARCH,
        recommended_gpu_backend(),
        core::mem::size_of::<TransformMatrix>(),
        core::mem::size_of::<EntityPoseHeader>(),
        core::mem::size_of::<SplatAttributeStruct>(),
        core::mem::size_of::<MaterialUniformStruct>(),
        EXPECTED_WASM_FILES.len()
    )
}

fn verify_assets(root: &Path) -> (bool, String) {
    let wgsl_manifest = root.join("shaders").join("wgsl").join("manifest.json");
    let client_manifest = root.join("public").join("data").join("client-releases.json");
    let wasm_dir = root.join("src").join("t13ne").join("wasm");

    let has_wgsl = wgsl_manifest.is_file();
    let has_releases = client_manifest.is_file();

    let mut missing_wasm: Vec<&str> = Vec::new();
    let mut found_wasm = 0usize;
    for name in EXPECTED_WASM_FILES {
        if wasm_dir.join(name).is_file() {
            found_wasm += 1;
        } else {
            missing_wasm.push(name);
        }
    }

    let ok = has_wgsl && has_releases && missing_wasm.is_empty();
    let missing_json = missing_wasm
        .iter()
        .map(|s| format!("\"{}\"", s))
        .collect::<Vec<_>>()
        .join(",");

    let report = format!(
        "{{\"ok\":{},\"root\":\"{}\",\"wgslManifest\":{},\"clientReleasesManifest\":{},\"wasmFound\":{},\"wasmMissing\":[{}]}}",
        ok,
        root.to_string_lossy().replace('\\', "/"),
        has_wgsl,
        has_releases,
        found_wasm,
        missing_json
    );
    (ok, report)
}

fn run_self_test() -> (bool, String) {
    let mut rng = Xoshiro256ss::from_seed(1313);
    let r1 = rng.next_u64();
    let mut rng2 = Xoshiro256ss::from_seed(1313);
    let r2 = rng2.next_u64();
    let prng_ok = r1 == r2 && r1 != 0;
    let hash_ok = fnv1a64(b"t13-client-native") != 0;
    let abi_ok = core::mem::size_of::<TransformMatrix>() == 64
        && core::mem::size_of::<EntityPoseHeader>() == 32
        && core::mem::size_of::<SplatAttributeStruct>() == 64
        && core::mem::size_of::<MaterialUniformStruct>() == 128;
    let ok = prng_ok && hash_ok && abi_ok;
    let report = format!(
        "{{\"ok\":{},\"prngDeterministic\":{},\"hashOk\":{},\"abiOk\":{},\"os\":\"{}\",\"arch\":\"{}\"}}",
        ok,
        prng_ok,
        hash_ok,
        abi_ok,
        env::consts::OS,
        env::consts::ARCH
    );
    (ok, report)
}

fn write_http_json(mut stream: TcpStream, status: &str, body: &str) {
    let resp = format!(
        "HTTP/1.1 {}\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        status,
        body.len(),
        body
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn handle_client(mut stream: TcpStream, root: &Path) {
    let mut buf = [0u8; 2048];
    let n = match stream.read(&mut buf) {
        Ok(n) if n > 0 => n,
        _ => return,
    };
    let req = String::from_utf8_lossy(&buf[..n]);
    let first_line = req.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let path = parts.next().unwrap_or("/");

    match (method, path) {
        ("GET", "/health") => write_http_json(stream, "200 OK", "{\"status\":\"ok\"}"),
        ("GET", "/api/info") => write_http_json(stream, "200 OK", &info_json()),
        ("GET", "/api/shaders") => {
            let p = root.join("shaders").join("wgsl").join("manifest.json");
            let body = fs::read_to_string(p).unwrap_or_else(|_| "{\"shaders\":[]}".to_string());
            write_http_json(stream, "200 OK", &body);
        }
        ("POST", "/api/ping") => write_http_json(stream, "200 OK", "{\"pong\":true}"),
        _ => write_http_json(stream, "404 Not Found", "{\"error\":\"not_found\"}"),
    }
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() <= 1 || args.iter().any(|a| a == "--info" || a == "--version") {
        println!("{}", info_json());
        return;
    }

    if args.iter().any(|a| a == "--self-test") {
        let (ok, report) = run_self_test();
        println!("{}", report);
        std::process::exit(if ok { 0 } else { 1 });
    }

    if let Some(pos) = args.iter().position(|a| a == "--verify-assets") {
        let root = args.get(pos + 1).map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
        let (ok, report) = verify_assets(&root);
        println!("{}", report);
        std::process::exit(if ok { 0 } else { 1 });
    }

    if let Some(pos) = args.iter().position(|a| a == "--serve-bridge") {
        let port: u16 = args.get(pos + 1).and_then(|s| s.parse().ok()).unwrap_or(13130);
        let root = env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
        let addr = format!("127.0.0.1:{}", port);
        let listener = TcpListener::bind(&addr).expect("failed to bind loopback bridge port");
        println!("{{\"listening\":\"http://{}\"}}", addr);
        for incoming in listener.incoming().flatten() {
            handle_client(incoming, &root);
        }
        return;
    }

    println!("{}", info_json());
}
