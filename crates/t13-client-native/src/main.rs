//! T13NE Native Desktop Client Core Binary & Loopback HTTP Bridge (Wave 15.2).
//! Zero external crates.io dependencies — compiles cleanly offline for Windows, macOS, and Linux.
//! Optional wgpu / winit / Tauri v2 / cpal / gilrs GUI shells can embed this core crate.

use std::env;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};

mod grace_runtime;

use grace_runtime::GraceRuntime;
use t13_abi::{
    fnv1a64, EntityPoseHeader, MaterialUniformStruct, SplatAttributeStruct, TransformMatrix,
    Xoshiro256ss,
};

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
        "{{\"name\":\"t13-client-native\",\"version\":\"{}\",\"os\":\"{}\",\"arch\":\"{}\",\"gpuBackend\":\"{}\",\"graceCapable\":true,\"abiSizes\":{{\"TransformMatrix\":{},\"EntityPoseHeader\":{},\"SplatAttributeStruct\":{},\"MaterialUniformStruct\":{}}},\"wasmModulesExpected\":{}}}",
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
    let client_manifest = root
        .join("public")
        .join("data")
        .join("client-releases.json");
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
        "HTTP/1.1 {}\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type, Authorization\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        status,
        body.len(),
        body
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn read_http_request(stream: &mut TcpStream) -> Option<(String, String, String)> {
    let mut buf = Vec::with_capacity(4096);
    let mut tmp = [0u8; 4096];
    let header_end = loop {
        let n = stream.read(&mut tmp).ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos + 4;
        }
        if buf.len() > 32 * 1024 {
            return None;
        }
    };
    let head_str = String::from_utf8_lossy(&buf[..header_end]).into_owned();
    let mut lines = head_str.lines();
    let first_line = lines.next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("GET").to_string();
    let path = parts
        .next()
        .unwrap_or("/")
        .split('?')
        .next()
        .unwrap_or("/")
        .to_string();

    let mut content_length: usize = 0;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("content-length") {
                content_length = v.trim().parse::<usize>().unwrap_or(0).min(256 * 1024);
            }
        }
    }
    while buf.len() < header_end + content_length {
        let n = stream.read(&mut tmp).ok()?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&tmp[..n]);
    }
    let body_end = (header_end + content_length).min(buf.len());
    let body = String::from_utf8_lossy(&buf[header_end..body_end]).into_owned();
    Some((method, path, body))
}

fn ensure_grace<'a>(
    slot: &'a mut Option<GraceRuntime>,
    root: &Path,
) -> Result<&'a mut GraceRuntime, String> {
    if slot.is_none() {
        let rt = GraceRuntime::discover_and_load(root)?;
        *slot = Some(rt);
    }
    Ok(slot.as_mut().unwrap())
}

fn handle_client(mut stream: TcpStream, root: &Path, grace: &mut Option<GraceRuntime>) {
    let Some((method, path, body)) = read_http_request(&mut stream) else {
        return;
    };

    if method == "OPTIONS" {
        write_http_json(stream, "204 No Content", "");
        return;
    }

    match (method.as_str(), path.as_str()) {
        ("GET", "/health") => write_http_json(stream, "200 OK", "{\"status\":\"ok\"}"),
        ("GET", "/api/info") => write_http_json(stream, "200 OK", &info_json()),
        ("GET", "/api/shaders") => {
            let p = root.join("shaders").join("wgsl").join("manifest.json");
            let body = fs::read_to_string(p).unwrap_or_else(|_| "{\"shaders\":[]}".to_string());
            write_http_json(stream, "200 OK", &body);
        }
        ("POST", "/api/ping") => write_http_json(stream, "200 OK", "{\"pong\":true}"),
        ("GET", "/api/grace/status") => match ensure_grace(grace, root) {
            Ok(rt) => write_http_json(stream, "200 OK", &rt.status_json()),
            Err(e) => write_http_json(
                stream,
                "503 Service Unavailable",
                &format!(
                    "{{\"ok\":false,\"error\":\"{}\"}}",
                    t13_grace_coda::mini_json::json_escape(&e)
                ),
            ),
        },
        ("GET", "/api/grace/experts") => match ensure_grace(grace, root) {
            Ok(rt) => write_http_json(stream, "200 OK", &rt.handle_experts_json()),
            Err(e) => write_http_json(
                stream,
                "503 Service Unavailable",
                &format!(
                    "{{\"ok\":false,\"error\":\"{}\"}}",
                    t13_grace_coda::mini_json::json_escape(&e)
                ),
            ),
        },
        ("POST", "/api/grace/generate") => {
            match ensure_grace(grace, root).and_then(|rt| rt.handle_generate_json(&body)) {
                Ok(json) => write_http_json(stream, "200 OK", &json),
                Err(e) => write_http_json(
                    stream,
                    "400 Bad Request",
                    &format!(
                        "{{\"ok\":false,\"error\":\"{}\"}}",
                        t13_grace_coda::mini_json::json_escape(&e)
                    ),
                ),
            }
        }
        ("POST", "/api/grace/pipeline") => {
            match ensure_grace(grace, root).and_then(|rt| rt.handle_pipeline_json(&body)) {
                Ok(json) => write_http_json(stream, "200 OK", &json),
                Err(e) => write_http_json(
                    stream,
                    "400 Bad Request",
                    &format!(
                        "{{\"ok\":false,\"error\":\"{}\"}}",
                        t13_grace_coda::mini_json::json_escape(&e)
                    ),
                ),
            }
        }
        ("POST", "/api/grace/state/establish") => {
            match ensure_grace(grace, root).and_then(|rt| rt.handle_state_establish_json(&body)) {
                Ok(json) => write_http_json(stream, "200 OK", &json),
                Err(e) => write_http_json(
                    stream,
                    "400 Bad Request",
                    &format!(
                        "{{\"ok\":false,\"error\":\"{}\"}}",
                        t13_grace_coda::mini_json::json_escape(&e)
                    ),
                ),
            }
        }
        ("GET", "/api/grace/state/list") => match ensure_grace(grace, root) {
            Ok(rt) => write_http_json(stream, "200 OK", &rt.handle_state_list_json()),
            Err(e) => write_http_json(
                stream,
                "503 Service Unavailable",
                &format!(
                    "{{\"ok\":false,\"error\":\"{}\"}}",
                    t13_grace_coda::mini_json::json_escape(&e)
                ),
            ),
        },
        ("POST", "/api/grace/state/reset") => {
            match ensure_grace(grace, root).and_then(|rt| rt.handle_state_reset_json(&body)) {
                Ok(json) => write_http_json(stream, "200 OK", &json),
                Err(e) => write_http_json(
                    stream,
                    "400 Bad Request",
                    &format!(
                        "{{\"ok\":false,\"error\":\"{}\"}}",
                        t13_grace_coda::mini_json::json_escape(&e)
                    ),
                ),
            }
        }
        ("POST", "/api/grace/npc/pack") => {
            match ensure_grace(grace, root).and_then(|rt| rt.handle_npc_pack_json(&body)) {
                Ok(json) => write_http_json(stream, "200 OK", &json),
                Err(e) => write_http_json(
                    stream,
                    "400 Bad Request",
                    &format!(
                        "{{\"ok\":false,\"error\":\"{}\"}}",
                        t13_grace_coda::mini_json::json_escape(&e)
                    ),
                ),
            }
        }
        ("POST", "/api/grace/gele/save") => {
            match ensure_grace(grace, root).and_then(|rt| rt.handle_gele_save_json(&body)) {
                Ok(json) => write_http_json(stream, "200 OK", &json),
                Err(e) => write_http_json(
                    stream,
                    "400 Bad Request",
                    &format!(
                        "{{\"ok\":false,\"error\":\"{}\"}}",
                        t13_grace_coda::mini_json::json_escape(&e)
                    ),
                ),
            }
        }
        ("POST", "/api/grace/gele/load") => {
            match ensure_grace(grace, root).and_then(|rt| rt.handle_gele_load_json(&body)) {
                Ok(json) => write_http_json(stream, "200 OK", &json),
                Err(e) => write_http_json(
                    stream,
                    "400 Bad Request",
                    &format!(
                        "{{\"ok\":false,\"error\":\"{}\"}}",
                        t13_grace_coda::mini_json::json_escape(&e)
                    ),
                ),
            }
        }
        ("POST", "/api/grace/gele/ingest-splat") => {
            match ensure_grace(grace, root).and_then(|rt| rt.handle_gele_ingest_splat_json(&body)) {
                Ok(json) => write_http_json(stream, "200 OK", &json),
                Err(e) => write_http_json(
                    stream,
                    "400 Bad Request",
                    &format!(
                        "{{\"ok\":false,\"error\":\"{}\"}}",
                        t13_grace_coda::mini_json::json_escape(&e)
                    ),
                ),
            }
        }
        ("GET", "/api/grace/gele/list") => match ensure_grace(grace, root) {
            Ok(rt) => write_http_json(stream, "200 OK", &rt.handle_gele_list_json()),
            Err(e) => write_http_json(
                stream,
                "503 Service Unavailable",
                &format!(
                    "{{\"ok\":false,\"error\":\"{}\"}}",
                    t13_grace_coda::mini_json::json_escape(&e)
                ),
            ),
        },
        ("POST", "/api/grace/jepa/rank") => {
            match ensure_grace(grace, root).and_then(|rt| rt.handle_jepa_rank_json(&body)) {
                Ok(json) => write_http_json(stream, "200 OK", &json),
                Err(e) => write_http_json(
                    stream,
                    "400 Bad Request",
                    &format!(
                        "{{\"ok\":false,\"error\":\"{}\"}}",
                        t13_grace_coda::mini_json::json_escape(&e)
                    ),
                ),
            }
        }
        ("POST", "/api/grace/facet/assess") => {
            match ensure_grace(grace, root).and_then(|rt| rt.handle_facet_assess_json(&body)) {
                Ok(json) => write_http_json(stream, "200 OK", &json),
                Err(e) => write_http_json(
                    stream,
                    "400 Bad Request",
                    &format!(
                        "{{\"ok\":false,\"error\":\"{}\"}}",
                        t13_grace_coda::mini_json::json_escape(&e)
                    ),
                ),
            }
        }
        ("POST", "/api/grace/offload/execute") => {
            match ensure_grace(grace, root).and_then(|rt| rt.handle_offload_execute_json(&body)) {
                Ok(json) => write_http_json(stream, "200 OK", &json),
                Err(e) => write_http_json(
                    stream,
                    "400 Bad Request",
                    &format!(
                        "{{\"ok\":false,\"error\":\"{}\"}}",
                        t13_grace_coda::mini_json::json_escape(&e)
                    ),
                ),
            }
        }
        ("POST", "/api/grace/offload/verify") => {
            match ensure_grace(grace, root).and_then(|rt| rt.handle_offload_verify_json(&body)) {
                Ok(json) => write_http_json(stream, "200 OK", &json),
                Err(e) => write_http_json(
                    stream,
                    "400 Bad Request",
                    &format!(
                        "{{\"ok\":false,\"error\":\"{}\"}}",
                        t13_grace_coda::mini_json::json_escape(&e)
                    ),
                ),
            }
        }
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
        let root = args
            .get(pos + 1)
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."));
        let (ok, report) = verify_assets(&root);
        println!("{}", report);
        std::process::exit(if ok { 0 } else { 1 });
    }

    if let Some(pos) = args.iter().position(|a| a == "--verify-v7-parity") {
        let ckpt_path = args.get(pos + 1).expect("missing <ckpt_path>");
        let tokens_csv = args.get(pos + 2).expect("missing <tokens_csv>");
        let expected_bin = args
            .get(pos + 3)
            .expect("missing <expected_logits_f32_bin>");
        let ckpt = t13_grace_coda::GraceCheckpoint::load_any(Path::new(ckpt_path))
            .expect("failed to load checkpoint");
        let mut engine =
            t13_grace_coda::GraceInferenceEngine::new(ckpt, 42).expect("failed to init engine");
        let tokens: Vec<u32> = tokens_csv
            .split(',')
            .filter_map(|s| s.trim().parse::<u32>().ok())
            .collect();
        let mut last_logits = Vec::new();
        for &tok in &tokens {
            let out =
                engine.step_token(tok, None, [0.0; 4], t13_grace_core::ScopeLevel::Player, 0.0);
            last_logits = out.logits;
        }
        let raw = std::fs::read(expected_bin).expect("failed to read expected logits bin");
        let expected: Vec<f32> = raw
            .chunks_exact(4)
            .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
            .collect();
        assert_eq!(last_logits.len(), expected.len(), "logit length mismatch");
        let mut max_diff = 0.0_f32;
        for (&a, &b) in last_logits.iter().zip(expected.iter()) {
            let d = (a - b).abs();
            if d > max_diff {
                max_diff = d;
            }
        }
        println!(
            "{{\"ok\":{},\"maxAbsDiff\":{:.6},\"len\":{}}}",
            max_diff < 5e-3,
            max_diff,
            last_logits.len()
        );
        std::process::exit(if max_diff < 5e-3 { 0 } else { 1 });
    }

    if let Some(pos) = args.iter().position(|a| a == "--grace-self-test") {
        let root = args
            .get(pos + 1)
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."));
        let (ok, report) = GraceRuntime::run_grace_self_test(&root);
        println!("{}", report);
        std::process::exit(if ok { 0 } else { 1 });
    }

    if let Some(pos) = args.iter().position(|a| a == "--grace-status") {
        let root = args
            .get(pos + 1)
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."));
        match GraceRuntime::discover_and_load(&root) {
            Ok(rt) => {
                println!("{}", rt.status_json());
                return;
            }
            Err(e) => {
                eprintln!(
                    "{{\"ok\":false,\"error\":\"{}\"}}",
                    t13_grace_coda::mini_json::json_escape(&e)
                );
                std::process::exit(1);
            }
        }
    }

    if let Some(pos) = args.iter().position(|a| a == "--grace-assess-word") {
        let word = args.get(pos + 1).map(|s| s.as_str()).unwrap_or("");
        let root = args
            .get(pos + 2)
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."));
        match GraceRuntime::discover_and_load(&root).and_then(|rt| {
            rt.handle_facet_assess_json(&format!(
                "{{\"word\":\"{}\"}}",
                t13_grace_coda::mini_json::json_escape(word)
            ))
        }) {
            Ok(json) => {
                println!("{}", json);
                return;
            }
            Err(e) => {
                eprintln!(
                    "{{\"ok\":false,\"error\":\"{}\"}}",
                    t13_grace_coda::mini_json::json_escape(&e)
                );
                std::process::exit(1);
            }
        }
    }

    if let Some(pos) = args.iter().position(|a| a == "--grace-pipeline") {
        let ckpt_dir = args.get(pos + 1).expect("missing <ckpt_dir>");
        let req_json = args.get(pos + 2).expect("missing <request_json>");
        let root = args
            .get(pos + 3)
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."));
        match GraceRuntime::discover_and_load_with_ckpt(&root, Some(Path::new(ckpt_dir)))
            .and_then(|mut rt| rt.handle_pipeline_json(req_json))
        {
            Ok(json) => {
                println!("{}", json);
                return;
            }
            Err(e) => {
                eprintln!(
                    "{{\"ok\":false,\"error\":\"{}\"}}",
                    t13_grace_coda::mini_json::json_escape(&e)
                );
                std::process::exit(1);
            }
        }
    }

    if let Some(pos) = args.iter().position(|a| a == "--grace-generate") {
        let prompt = args.get(pos + 1).map(|s| s.as_str()).unwrap_or("");
        let root = args
            .get(pos + 2)
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."));
        match GraceRuntime::discover_and_load(&root).and_then(|mut rt| {
            rt.handle_generate_json(&format!(
                "{{\"prompt\":\"{}\",\"maxTokens\":32,\"temperature\":0.5}}",
                t13_grace_coda::mini_json::json_escape(prompt)
            ))
        }) {
            Ok(json) => {
                println!("{}", json);
                return;
            }
            Err(e) => {
                eprintln!(
                    "{{\"ok\":false,\"error\":\"{}\"}}",
                    t13_grace_coda::mini_json::json_escape(&e)
                );
                std::process::exit(1);
            }
        }
    }

    if let Some(pos) = args.iter().position(|a| a == "--serve-bridge") {
        let port: u16 = args
            .get(pos + 1)
            .and_then(|s| s.parse().ok())
            .unwrap_or(13130);
        let root = if let Some(rp) = args.iter().position(|a| a == "--root") {
            args.get(rp + 1)
                .map(PathBuf::from)
                .unwrap_or_else(|| env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
        } else {
            env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
        };
        let addr = format!("127.0.0.1:{}", port);
        let listener = TcpListener::bind(&addr).expect("failed to bind loopback bridge port");
        let mut grace: Option<GraceRuntime> = None;
        println!("{{\"listening\":\"http://{}\"}}", addr);
        for incoming in listener.incoming().flatten() {
            handle_client(incoming, &root, &mut grace);
        }
        return;
    }

    println!("{}", info_json());
}
