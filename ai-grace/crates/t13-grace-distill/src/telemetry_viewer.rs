//! Pure-Rust zero-dependency Live Kinetic Portolan, Fibre Pod & Nano-Expert Ecology Viewer.
//!
//! Serves an offline self-contained HTML5 Canvas dashboard on `http://127.0.0.1:<port>/`
//! with JSON endpoints:
//! - `GET /api/telemetry` — live `LiveTelemetrySnapshot` (training, dreaming/sleep, or inferring)
//! - `GET /api/atlas` — `atlas_index.json` 63-Portolan coordinates and strata
//!
//! Also persists `run_dir/telemetry_live.json` atomically so standalone `--serve-viewer`
//! works during any training, sleep, or inference pass.

use std::fmt::Write as _;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;

use t13_grace_core::SplatContentTag;
use t13_grace_memory::decode_edge_splat_payload;
use t13_grace_store::{import_paged_manifold_bundle, BundleSplatType, ManifoldBundle};

#[derive(Clone, Debug)]
pub struct ExpertVisualRecord {
    pub id: u64,
    pub niche_id: u32,
    pub depth: u32,
    pub width: u32,
    pub placement: String,
    pub precision: String,
    pub active: bool,
    pub val_loss: f32,
    pub audit_penalty: f32,
    pub mem_bytes: u64,
    pub core_quanta: u32,
    pub cycle_cost: u64,
    pub pod_index: usize,
}

#[derive(Clone, Debug)]
pub struct LiveTelemetrySnapshot {
    pub phase: String,
    pub step: usize,
    pub total_steps: usize,
    pub ms_per_step: f64,
    pub eta_seconds: f64,
    pub d_bus: usize,
    pub num_layers: usize,
    pub seam_stride: usize,
    pub param_count: usize,
    pub ce_loss: f32,
    pub val_ce: f32,
    pub audit_loss: f32,
    pub tag_loss: f32,
    pub simctg: f32,
    pub lr: f32,
    pub current_content_tag: String,
    pub active_portolan_ids: Vec<u64>,
    pub resident_portolans: usize,
    pub total_portolans: usize,
    pub active_splat_count: usize,
    pub total_splat_count: usize,
    pub portolan_heat: Vec<f32>,
    pub meta_attn: Vec<Vec<f32>>,
    pub temp_decay_4: [f32; 4],
    pub temp_phase_4: [f32; 4],
    pub vertical_mm_5: [f32; 5],
    pub active_fibre_pods: usize,
    pub active_core_quanta: u32,
    pub active_vram_bytes: u64,
    pub active_ram_bytes: u64,
    pub vram_used_bytes: u64,
    pub vram_total_bytes: u64,
    pub ram_used_bytes: u64,
    pub ram_total_bytes: u64,
    pub sleep_pressure_pct: f32,
    pub micro_sleep_count: usize,
    pub active_tier: u8,
    pub active_domain: String,
    pub exit_delta_theta: f32,
    pub active_lobes: usize,
    pub minted_semantic_splats: usize,
    pub shadow_splats: usize,
    pub preanchor_splats: usize,
    pub gele_thoughts: usize,
    pub dynamic_splats: Vec<(u64, u64, String, String, String)>,
    pub experts: Vec<ExpertVisualRecord>,
    pub archived_expert_count: usize,
    pub pareto_replacements: usize,
    pub backend_summary: String,
    pub recent_eval_line: String,
    pub history: Vec<(usize, f32, f32, f32, f32)>,
}

impl Default for LiveTelemetrySnapshot {
    fn default() -> Self {
        Self {
            phase: "IDLE".to_string(),
            step: 0,
            total_steps: 0,
            ms_per_step: 0.0,
            eta_seconds: 0.0,
            d_bus: 512,
            num_layers: 12,
            seam_stride: 4,
            param_count: 0,
            ce_loss: 0.0,
            val_ce: 0.0,
            audit_loss: 0.0,
            tag_loss: 0.0,
            simctg: 0.0,
            lr: 0.0,
            current_content_tag: "plain_text/t13_lore_prose/utf8".to_string(),
            active_portolan_ids: Vec::new(),
            resident_portolans: 0,
            total_portolans: 63,
            active_splat_count: 0,
            total_splat_count: 25_851,
            portolan_heat: Vec::new(),
            meta_attn: Vec::new(),
            temp_decay_4: [0.0; 4],
            temp_phase_4: [0.0; 4],
            vertical_mm_5: [0.2; 5],
            active_fibre_pods: 0,
            active_core_quanta: 0,
            active_vram_bytes: 0,
            active_ram_bytes: 0,
            vram_used_bytes: 0,
            vram_total_bytes: 0,
            ram_used_bytes: 0,
            ram_total_bytes: 0,
            sleep_pressure_pct: 0.0,
            micro_sleep_count: 0,
            active_tier: 1,
            active_domain: "foundations".to_string(),
            exit_delta_theta: 0.0,
            active_lobes: 0,
            minted_semantic_splats: 0,
            shadow_splats: 0,
            preanchor_splats: 0,
            gele_thoughts: 0,
            dynamic_splats: Vec::new(),
            experts: Vec::new(),
            archived_expert_count: 0,
            pareto_replacements: 0,
            backend_summary: "initializing".to_string(),
            recent_eval_line: String::new(),
            history: Vec::new(),
        }
    }
}

#[inline]
fn f32_clean(v: f32) -> f32 {
    if v.is_finite() {
        v
    } else {
        0.0
    }
}

#[inline]
fn f64_clean(v: f64) -> f64 {
    if v.is_finite() {
        v
    } else {
        0.0
    }
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {}
            c => out.push(c),
        }
    }
    out
}

impl LiveTelemetrySnapshot {
    pub fn to_json(&self) -> String {
        let mut s = String::with_capacity(4096);
        let _ = write!(
            s,
            "{{\"phase\":\"{}\",\"step\":{},\"total_steps\":{},\"ms_per_step\":{:.2},\"eta_seconds\":{:.1},\"d_bus\":{},\"num_layers\":{},\"seam_stride\":{},\"param_count\":{},\"ce_loss\":{:.5},\"val_ce\":{:.5},\"audit_loss\":{:.5},\"tag_loss\":{:.5},\"simctg\":{:.5},\"lr\":{:.8},\"current_content_tag\":\"{}\",\"resident_portolans\":{},\"total_portolans\":{},\"active_splat_count\":{},\"total_splat_count\":{},\"active_fibre_pods\":{},\"active_core_quanta\":{},\"active_vram_bytes\":{},\"active_ram_bytes\":{},\"vram_used_bytes\":{},\"vram_total_bytes\":{},\"ram_used_bytes\":{},\"ram_total_bytes\":{},\"sleep_pressure_pct\":{:.2},\"micro_sleep_count\":{},\"active_tier\":{},\"active_domain\":\"{}\",\"exit_delta_theta\":{:.4},\"active_lobes\":{},\"minted_semantic_splats\":{},\"shadow_splats\":{},\"preanchor_splats\":{},\"gele_thoughts\":{},\"archived_expert_count\":{},\"pareto_replacements\":{},\"backend_summary\":\"{}\",\"recent_eval_line\":\"{}\",",
            json_escape(&self.phase),
            self.step,
            self.total_steps,
            f64_clean(self.ms_per_step),
            f64_clean(self.eta_seconds),
            self.d_bus,
            self.num_layers,
            self.seam_stride,
            self.param_count,
            f32_clean(self.ce_loss),
            f32_clean(self.val_ce),
            f32_clean(self.audit_loss),
            f32_clean(self.tag_loss),
            f32_clean(self.simctg),
            f32_clean(self.lr),
            json_escape(&self.current_content_tag),
            self.resident_portolans,
            self.total_portolans,
            self.active_splat_count,
            self.total_splat_count,
            self.active_fibre_pods,
            self.active_core_quanta,
            self.active_vram_bytes,
            self.active_ram_bytes,
            self.vram_used_bytes,
            self.vram_total_bytes,
            self.ram_used_bytes,
            self.ram_total_bytes,
            f32_clean(self.sleep_pressure_pct),
            self.micro_sleep_count,
            self.active_tier,
            json_escape(&self.active_domain),
            f32_clean(self.exit_delta_theta),
            self.active_lobes,
            self.minted_semantic_splats,
            self.shadow_splats,
            self.preanchor_splats,
            self.gele_thoughts,
            self.archived_expert_count,
            self.pareto_replacements,
            json_escape(&self.backend_summary),
            json_escape(&self.recent_eval_line),
        );

        s.push_str("\"active_portolan_ids\":[");
        for (i, id) in self.active_portolan_ids.iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            let _ = write!(s, "{id}");
        }
        s.push_str("],\"portolan_heat\":[");
        for (i, v) in self.portolan_heat.iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            let _ = write!(s, "{:.4}", f32_clean(*v));
        }
        s.push_str("],\"meta_attn_7x7\":[");
        for (r, row) in self.meta_attn.iter().enumerate() {
            if r > 0 {
                s.push(',');
            }
            s.push('[');
            for (c, v) in row.iter().enumerate() {
                if c > 0 {
                    s.push(',');
                }
                let _ = write!(s, "{:.4}", f32_clean(*v));
            }
            s.push(']');
        }
        s.push_str("],\"temp_decay_4\":[");
        for (i, v) in self.temp_decay_4.iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            let _ = write!(s, "{:.4}", f32_clean(*v));
        }
        s.push_str("],\"temp_phase_4\":[");
        for (i, v) in self.temp_phase_4.iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            let _ = write!(s, "{:.4}", f32_clean(*v));
        }
        s.push_str("],\"vertical_mm_5\":[");
        for (i, v) in self.vertical_mm_5.iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            let _ = write!(s, "{:.4}", f32_clean(*v));
        }
        s.push_str("],\"experts\":[");
        for (i, e) in self.experts.iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            let _ = write!(
                s,
                "{{\"id\":{},\"niche_id\":{},\"depth\":{},\"width\":{},\"placement\":\"{}\",\"precision\":\"{}\",\"active\":{},\"val_loss\":{:.4},\"audit_penalty\":{:.4},\"mem_bytes\":{},\"core_quanta\":{},\"cycle_cost\":{},\"pod_index\":{}}}",
                e.id,
                e.niche_id,
                e.depth,
                e.width,
                json_escape(&e.placement),
                json_escape(&e.precision),
                e.active,
                f32_clean(e.val_loss),
                f32_clean(e.audit_penalty),
                e.mem_bytes,
                e.core_quanta,
                e.cycle_cost,
                e.pod_index
            );
        }
        s.push_str("],\"history\":[");
        for (i, &(st, ce, vc, au, tg)) in self.history.iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            let _ = write!(
                s,
                "[{st},{:.4},{:.4},{:.4},{:.4}]",
                f32_clean(ce),
                f32_clean(vc),
                f32_clean(au),
                f32_clean(tg)
            );
        }
        s.push_str("]}");
        s
    }

    pub fn write_atomic(&self, path: &Path) {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let tmp = path.with_extension("json.tmp");
        if fs::write(&tmp, self.to_json()).is_ok() {
            let _ = fs::rename(&tmp, path);
        }
    }
}

fn write_http(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
}

fn query_param(path: &str, key: &str) -> Option<String> {
    let q = path.split_once('?')?.1;
    for pair in q.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(v.to_string());
            }
        }
    }
    None
}

fn splat_type_name(t: BundleSplatType) -> &'static str {
    match t {
        BundleSplatType::Anchor => "Anchor",
        BundleSplatType::Boundary => "Boundary",
        BundleSplatType::Void => "Void",
        BundleSplatType::Velocity => "Velocity",
        BundleSplatType::PureMetric => "PureMetric",
        BundleSplatType::Semantic => "Semantic",
        BundleSplatType::ContextRegion => "ContextRegion",
        BundleSplatType::Edge => "Edge",
        BundleSplatType::PolarityBoundary => "PolarityBoundary",
        BundleSplatType::AffineBoundary => "AffineBoundary",
        BundleSplatType::InferenceScope => "InferenceScope",
        BundleSplatType::Warp => "Warp",
        BundleSplatType::GeleReference => "GeleReference",
    }
}

fn portolan_json(
    bundle: &ManifoldBundle,
    pid: u64,
    type_filter: Option<&str>,
    dyn_splats: &[(u64, u64, String, String, String)],
) -> String {
    let Some(p) = bundle.portolans.iter().find(|p| p.portolan_id == pid) else {
        return "{\"error\":\"portolan_not_found\"}".to_string();
    };
    let mut s = String::with_capacity(4096);
    let _ = write!(
        s,
        "{{\"portolan_id\":{},\"shard_id\":{},\"coords\":[{:.3},{:.3},{:.3},{:.3}],\"referenced_portolans\":[",
        p.portolan_id, p.shard_id, p.coords[0], p.coords[1], p.coords[2], p.coords[3]
    );
    for (i, r) in p.referenced_portolans.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        let _ = write!(s, "{r}");
    }
    let mut total_splats = 0usize;
    let mut shown = 0usize;
    let mut items = String::new();
    for (sid, _opid, kind_lbl, tag_str, _prev) in dyn_splats.iter().rev().filter(|d| d.1 == pid) {
        total_splats += 1;
        if let Some(tf) = type_filter {
            if tf != "All" && !tf.is_empty() && tf != kind_lbl {
                continue;
            }
        }
        if shown >= 50 {
            continue;
        }
        if shown > 0 {
            items.push(',');
        }
        let _ = write!(
            items,
            "{{\"splat_id\":{sid},\"splat_type\":\"{}\",\"scope\":0,\"content_tag\":\"{}\",\"creator\":\"grace_v0a3_live\"}}",
            json_escape(kind_lbl),
            json_escape(tag_str),
        );
        shown += 1;
    }
    for sp in bundle
        .splats
        .iter()
        .filter(|sp| sp.owner_portolan_id == pid)
    {
        total_splats += 1;
        let tname = splat_type_name(sp.splat_type);
        if let Some(tf) = type_filter {
            if tf != "All" && !tf.is_empty() && tf != tname {
                continue;
            }
        }
        if shown >= 150 {
            continue;
        }
        let ct = SplatContentTag::from_bytes(sp.content_tag);
        let tag_str = format!(
            "{}/{}/{}",
            ct.file_type.as_str(),
            ct.language.as_str(),
            ct.encoding.as_str()
        );
        if shown > 0 {
            items.push(',');
        }
        let _ = write!(
            items,
            "{{\"splat_id\":{},\"splat_type\":\"{tname}\",\"scope\":{},\"content_tag\":\"{}\",\"creator\":\"{}\",\"origin\":{},\"source\":\"{}\",\"firstSeenStep\":{},\"modelStackHash\":\"0x{:016x}\"}}",
            sp.splat_id,
            sp.scope,
            json_escape(&tag_str),
            json_escape(&sp.creator),
            sp.provenance.origin_kind,
            json_escape(&sp.provenance.source_ref),
            sp.provenance.first_seen_step,
            sp.provenance.model_stack_hash
        );
        shown += 1;
    }
    let _ = write!(
        s,
        "],\"total_splats\":{total_splats},\"splats\":[{items}]}}"
    );
    s
}

fn splat_detail_json(
    bundle: &ManifoldBundle,
    sid: u64,
    dyn_splats: &[(u64, u64, String, String, String)],
) -> String {
    if let Some((id, opid, kind_lbl, tag_str, preview)) = dyn_splats.iter().find(|d| d.0 == sid) {
        return format!(
            "{{\"splat_id\":{id},\"owner_portolan_id\":{opid},\"splat_type\":\"{}\",\"revision_id\":1,\"scope\":0,\"creator\":\"grace_v0a3_live\",\"content_tag\":\"{}\",\"decoded\":\"{}\"}}",
            json_escape(kind_lbl),
            json_escape(tag_str),
            json_escape(preview),
        );
    }
    let Some(sp) = bundle.splats.iter().find(|sp| sp.splat_id == sid) else {
        return "{\"error\":\"splat_not_found\"}".to_string();
    };
    let ct = SplatContentTag::from_bytes(sp.content_tag);
    let tag_str = format!(
        "{}/{}/{}",
        ct.file_type.as_str(),
        ct.language.as_str(),
        ct.encoding.as_str()
    );
    let decoded = match sp.splat_type {
        BundleSplatType::Anchor
        | BundleSplatType::Void
        | BundleSplatType::ContextRegion
        | BundleSplatType::Boundary
        | BundleSplatType::Velocity
        | BundleSplatType::PolarityBoundary
        | BundleSplatType::AffineBoundary
        | BundleSplatType::InferenceScope
        | BundleSplatType::Warp => {
            format!("text: {}", String::from_utf8_lossy(&sp.payload))
        }
        BundleSplatType::GeleReference => {
            match t13_grace_memory::decode_gele_reference_payload(&sp.payload, [0.0; 4]) {
                Some(kind) => format!("{kind:?}"),
                None => format!("invalid_gele_reference_bytes={}", sp.payload.len()),
            }
        }
        BundleSplatType::PureMetric => {
            let mut vals = Vec::new();
            for chunk in sp.payload.chunks_exact(4).take(16) {
                vals.push(format!(
                    "{:.4}",
                    f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]])
                ));
            }
            format!("Cl(4,0) blades[0..16]: [{}]", vals.join(", "))
        }
        BundleSplatType::Semantic => {
            if sp.payload.len() >= 20 {
                let utid = u32::from_le_bytes(sp.payload[0..4].try_into().unwrap());
                let mut lp = Vec::new();
                for i in 0..4 {
                    let o = 4 + i * 4;
                    lp.push(format!(
                        "{:.4}",
                        f32::from_le_bytes(sp.payload[o..o + 4].try_into().unwrap())
                    ));
                }
                format!("utid={utid} | local_polar=[{}]", lp.join(", "))
            } else {
                format!("raw_bytes={}", sp.payload.len())
            }
        }
        BundleSplatType::Edge => match decode_edge_splat_payload(&sp.payload) {
            Some(k) => format!("{k:?}"),
            None => format!("raw_edge_bytes={}", sp.payload.len()),
        },
    };
    format!(
        "{{\"splat_id\":{},\"owner_portolan_id\":{},\"splat_type\":\"{}\",\"revision_id\":{},\"scope\":{},\"creator\":\"{}\",\"origin\":{},\"source\":\"{}\",\"firstSeenStep\":{},\"contextHash\":\"0x{:016x}\",\"modelStackHash\":\"0x{:016x}\",\"evidence\":\"{}\",\"content_tag\":\"{}\",\"decoded\":\"{}\"}}",
        sp.splat_id,
        sp.owner_portolan_id,
        splat_type_name(sp.splat_type),
        sp.revision_id,
        sp.scope,
        json_escape(&sp.creator),
        sp.provenance.origin_kind,
        json_escape(&sp.provenance.source_ref),
        sp.provenance.first_seen_step,
        sp.provenance.context_hash,
        sp.provenance.model_stack_hash,
        json_escape(&sp.provenance.evidence_summary),
        json_escape(&tag_str),
        json_escape(&decoded)
    )
}

/// Starts the embedded zero-dependency kinetic Portolan & Nano-Expert viewer server
/// on `127.0.0.1:<port>` (tries `port`, `port+1`, `port+2`).
pub fn start_live_viewer_server(
    preferred_port: u16,
    atlas_index_path: PathBuf,
    shared_state: Arc<Mutex<LiveTelemetrySnapshot>>,
    run_dir: PathBuf,
    standalone_file_mode: bool,
) -> Option<(u16, thread::JoinHandle<()>)> {
    let mut bound = None;
    for offset in 0..3u16 {
        let p = preferred_port.saturating_add(offset);
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", p)) {
            bound = Some((p, listener));
            break;
        }
    }
    let (actual_port, listener) = bound?;
    let atlas_cache = fs::read_to_string(&atlas_index_path)
        .unwrap_or_else(|_| "{\"portolans\":63,\"landmarks\":[]}".to_string());
    let bundle = atlas_index_path
        .parent()
        .and_then(|dir| import_paged_manifold_bundle(dir).ok());
    let telemetry_file = run_dir.join("telemetry_live.json");

    let handle = thread::spawn(move || {
        for incoming in listener.incoming() {
            let Ok(mut stream) = incoming else { continue };
            let _ = stream.set_read_timeout(Some(std::time::Duration::from_millis(250)));
            let _ = stream.set_write_timeout(Some(std::time::Duration::from_millis(500)));
            let mut buf = [0u8; 2048];
            let n = stream.read(&mut buf).unwrap_or(0);
            if n == 0 {
                continue;
            }
            let req = String::from_utf8_lossy(&buf[..n]);
            let first_line = req.lines().next().unwrap_or("");
            let path = first_line.split_whitespace().nth(1).unwrap_or("/");
            let route = path.split('?').next().unwrap_or(path);
            match route {
                "/api/telemetry" => {
                    let body = if standalone_file_mode {
                        fs::read_to_string(&telemetry_file).unwrap_or_else(|_| {
                            shared_state
                                .lock()
                                .map(|s| s.to_json())
                                .unwrap_or_else(|_| "{}".to_string())
                        })
                    } else {
                        shared_state
                            .lock()
                            .map(|s| s.to_json())
                            .unwrap_or_else(|_| "{}".to_string())
                    };
                    write_http(
                        &mut stream,
                        "200 OK",
                        "application/json; charset=utf-8",
                        body.as_bytes(),
                    );
                }
                "/api/atlas" => {
                    write_http(
                        &mut stream,
                        "200 OK",
                        "application/json; charset=utf-8",
                        atlas_cache.as_bytes(),
                    );
                }
                "/api/portolan" => {
                    let dyn_s = shared_state
                        .lock()
                        .map(|s| s.dynamic_splats.clone())
                        .unwrap_or_default();
                    let body = match (
                        &bundle,
                        query_param(path, "id").and_then(|v| v.parse::<u64>().ok()),
                    ) {
                        (Some(b), Some(pid)) => {
                            let tf = query_param(path, "type");
                            portolan_json(b, pid, tf.as_deref(), &dyn_s)
                        }
                        _ => "{\"error\":\"atlas_bundle_unavailable\"}".to_string(),
                    };
                    write_http(
                        &mut stream,
                        "200 OK",
                        "application/json; charset=utf-8",
                        body.as_bytes(),
                    );
                }
                "/api/splat" => {
                    let dyn_s = shared_state
                        .lock()
                        .map(|s| s.dynamic_splats.clone())
                        .unwrap_or_default();
                    let body = match (
                        &bundle,
                        query_param(path, "id").and_then(|v| v.parse::<u64>().ok()),
                    ) {
                        (Some(b), Some(sid)) => splat_detail_json(b, sid, &dyn_s),
                        _ => "{\"error\":\"atlas_bundle_unavailable\"}".to_string(),
                    };
                    write_http(
                        &mut stream,
                        "200 OK",
                        "application/json; charset=utf-8",
                        body.as_bytes(),
                    );
                }
                "/api/control" => {
                    let action = query_param(path, "action").unwrap_or_default();
                    let ctrl_dir = telemetry_file.parent().unwrap_or_else(|| Path::new("."));
                    let _ = fs::create_dir_all(ctrl_dir);
                    let (ok, msg) = match action.as_str() {
                        "pause" => {
                            let r = fs::write(ctrl_dir.join("PAUSE_REQUESTED"), b"1");
                            (r.is_ok(), "pause_requested")
                        }
                        "resume" | "start" => {
                            let _ = fs::remove_file(ctrl_dir.join("PAUSE_REQUESTED"));
                            let _ = fs::remove_file(ctrl_dir.join("STOP_REQUESTED"));
                            (true, "resume_requested")
                        }
                        "stop" => {
                            let _ = fs::remove_file(ctrl_dir.join("PAUSE_REQUESTED"));
                            let r = fs::write(ctrl_dir.join("STOP_REQUESTED"), b"1");
                            (r.is_ok(), "stop_requested")
                        }
                        "sleep" => {
                            let r = fs::write(ctrl_dir.join("SLEEP_REQUESTED"), b"1");
                            (r.is_ok(), "sleep_requested")
                        }
                        _ => (false, "unknown_action"),
                    };
                    let body = format!("{{\"ok\":{ok},\"action\":\"{msg}\"}}");
                    write_http(
                        &mut stream,
                        "200 OK",
                        "application/json; charset=utf-8",
                        body.as_bytes(),
                    );
                }
                "/" | "/index.html" => {
                    write_http(
                        &mut stream,
                        "200 OK",
                        "text/html; charset=utf-8",
                        DASHBOARD_HTML.as_bytes(),
                    );
                }
                _ => {
                    write_http(&mut stream, "404 Not Found", "text/plain", b"not found");
                }
            }
        }
    });
    Some((actual_port, handle))
}

const DASHBOARD_HTML: &str = r#"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>T13-GRACE v0.a — Kinetic Portolan &amp; Efficiency Ecology Viewer</title>
<style>
  :root {
    --bg: #070b12; --card: #0e1624; --border: #1e2d47; --text: #e4ecfa;
    --muted: #8aa0c2; --cyan: #38bdf8; --emerald: #34d399; --amber: #fbbf24;
    --violet: #a78bfa; --rose: #fb7185;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: var(--bg); color: var(--text); font: 13px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; padding: 14px; }
  header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 12px 16px; margin-bottom: 12px; }
  .title { font-size: 16px; font-weight: 700; letter-spacing: 0.4px; }
  .pill { padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; letter-spacing: 0.8px; text-transform: uppercase; background: #13253b; color: var(--cyan); border: 1px solid var(--cyan); }
  .pill.DREAMING_SLEEP { color: var(--violet); border-color: var(--violet); background: #1f1636; }
  .pill.INFERRING { color: var(--emerald); border-color: var(--emerald); background: #0f2922; }
  .meta { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 10px; margin-bottom: 12px; }
  .kpi { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; min-width: 0; overflow: hidden; }
  .kpi .lbl { color: var(--muted); font-size: 11px; text-transform: uppercase; }
  .kpi .val { font-size: 18px; font-weight: 700; margin-top: 3px; }
  .kpi .sub { color: var(--muted); font-size: 11px; margin-top: 2px; overflow-wrap: anywhere; }
  .grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: 12px; margin-bottom: 12px; }
  @media (max-width: 980px) { .grid { grid-template-columns: 1fr; } }
  .attn-grid { display: grid; grid-template-columns: minmax(140px, 180px) minmax(0, 1fr); gap: 12px; align-items: start; }
  @media (max-width: 620px) { .attn-grid { grid-template-columns: 1fr; } }
  .panel { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 12px; min-width: 0; overflow: hidden; }
  .panel h2 { font-size: 12px; text-transform: uppercase; color: var(--cyan); margin-bottom: 8px; letter-spacing: 0.6px; }
  canvas { width: 100%; display: block; background: #060a10; border: 1px solid #162235; border-radius: 8px; }
  .bar-row { display: flex; align-items: center; gap: 8px; margin: 4px 0; font-size: 11px; min-width: 0; }
  .bar-lbl { width: 115px; flex-shrink: 0; color: var(--muted); }
  .bar-val { min-width: 44px; text-align: right; flex-shrink: 0; }
  .bar-bg { flex: 1; height: 10px; background: #141f31; border-radius: 4px; overflow: hidden; }
  .bar-fill { height: 100%; background: var(--cyan); }
  .feed { background: #060a10; border: 1px solid #162235; border-radius: 8px; padding: 10px; color: var(--emerald); min-height: 44px; white-space: pre-wrap; word-break: break-word; font-size: 12px; }
</style>
</head>
<body>
<header>
  <div>
    <div class="title">T13-GRACE <span style="color:var(--cyan)">v0.a</span> — Kinetic Portolan &amp; Efficiency Ecology</div>
    <div class="meta" id="metaLine">Connecting to 127.0.0.1...</div>
  </div>
  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
    <button onclick="sendCtrl('start')" style="background:#0f2e24;color:var(--emerald);border:1px solid #1f6b52;border-radius:6px;padding:3px 10px;cursor:pointer;font-size:11px;">Start</button>
    <button onclick="sendCtrl('pause')" style="background:#2b2310;color:var(--amber);border:1px solid #6b521f;border-radius:6px;padding:3px 10px;cursor:pointer;font-size:11px;">Pause</button>
    <button onclick="sendCtrl('stop')" style="background:#2e1218;color:var(--rose);border:1px solid #6b1f2e;border-radius:6px;padding:3px 10px;cursor:pointer;font-size:11px;">Stop</button>
    <button onclick="sendCtrl('sleep')" style="background:#1c1635;color:var(--violet);border:1px solid #4c3b8a;border-radius:6px;padding:3px 10px;cursor:pointer;font-size:11px;">Sleep / Dream</button>
    <button id="pauseBtn" onclick="togglePause()" style="background:#13253b;color:var(--text);border:1px solid var(--border);border-radius:6px;padding:3px 10px;cursor:pointer;font-size:11px;">UI Poll</button>
    <span class="meta" id="tagPill">tag: -</span>
    <span class="pill" id="phasePill">IDLE</span>
  </div>
</header>

<section class="kpis">
  <div class="kpi"><div class="lbl">Step &amp; Speed</div><div class="val" id="kStep">0 / 0</div><div class="sub" id="kEta">ETA: -</div></div>
  <div class="kpi"><div class="lbl">Loss (CE / Val)</div><div class="val" id="kLoss">- / -</div><div class="sub" id="kAux">audit: - | tag: -</div></div>
  <div class="kpi"><div class="lbl">Active Portolans</div><div class="val" id="kPort">0 / 63</div><div class="sub" id="kPortIds">ring: []</div></div>
  <div class="kpi"><div class="lbl">Active Splats</div><div class="val" id="kSplats">0 / 25851</div><div class="sub" id="kBus">d_bus: - | layers: -</div></div>
  <div class="kpi"><div class="lbl">Fibre Pods &amp; Quanta</div><div class="val" id="kPods">0 pods</div><div class="sub" id="kCores">quanta: 0 (16-lane)</div></div>
  <div class="kpi"><div class="lbl">Nano-Expert Ecology</div><div class="val" id="kExp">0 active</div><div class="sub" id="kArch">archived: 0 | pareto: 0</div></div>
  <div class="kpi">
    <div class="lbl">Memory &amp; Tiredness</div>
    <div class="val" id="kSleep">0% · 0 sleeps</div>
    <div style="position:relative;height:8px;background:#141f31;border-radius:4px;overflow:hidden;margin:4px 0;">
      <div id="sleepBarFill" style="height:100%;width:0%;background:var(--cyan);transition:width 0.3s;"></div>
      <div title="80% micro-sleep trigger" style="position:absolute;left:80%;top:0;bottom:0;width:2px;background:rgba(251,113,133,0.9);"></div>
    </div>
    <div class="sub" id="kMemTotals">VRAM - · RAM -</div>
  </div>
  <div class="kpi"><div class="lbl">Curriculum &amp; Self-Org Memory</div><div class="val" id="kTier">T1 · 0 lobes</div><div class="sub" id="kMemSplats">sem +0 · shadow 0 · pre 0 · GELE 0</div></div>
</section>

<div class="grid">
  <div class="panel">
    <h2><span id="portTotalHdr">63</span>-Portolan Constellation &amp; Live Heat Map (Ring 0–2 Flux)</h2>
    <canvas id="cAtlas" width="680" height="310"></canvas>
    <canvas id="cHeat" width="680" height="44" style="margin-top:8px;"></canvas>
  </div>
  <div class="panel">
    <h2>Nano-Expert Shapes &amp; Co-Resident Pods (Width ∝ W, Height ∝ L)</h2>
    <div id="expertsWrap" style="max-height:380px;overflow-y:auto;overflow-x:hidden;">
      <canvas id="cExperts" width="540" height="362"></canvas>
    </div>
  </div>
</div>

<div class="grid">
  <div class="panel">
    <h2>4-Axis Attention: Spatial Meta-Attention (<span id="metaDim">K×K</span>) &amp; Vertical Strata</h2>
    <div class="attn-grid">
      <div style="min-width:0;"><canvas id="cMeta" width="180" height="180"></canvas></div>
      <div style="min-width:0;">
        <div style="color:var(--muted);font-size:11px;margin-bottom:4px;">Tier 3 Vertical Meta-Meta-Attention (5 Strata)</div>
        <div id="mmBars"></div>
        <div style="color:var(--muted);font-size:11px;margin:10px 0 4px;">Tier 2b TemporalAttentionHead Horizons (Decay / Phase)</div>
        <div id="tempBars"></div>
      </div>
    </div>
  </div>
  <div class="panel">
    <h2>Live Loss Curve (CE cyan · Val amber · Audit rose · Tag violet)</h2>
    <canvas id="cLoss" width="540" height="180"></canvas>
  </div>
</div>

<div class="panel" style="margin-bottom:12px;">
  <h2>Interactive Atlas &amp; Splat Explorer (Click any Portolan above or Heatmap cell)</h2>
  <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:8px;">
    <span class="meta" id="selPortMeta">Portolan #1 — click any node to inspect splats</span>
    <span style="flex:1"></span>
    <button onclick="setFilter('All')" style="background:#13253b;color:var(--text);border:1px solid var(--border);border-radius:6px;padding:3px 8px;cursor:pointer;">All</button>
    <button onclick="setFilter('Semantic')" style="background:#13253b;color:var(--cyan);border:1px solid var(--border);border-radius:6px;padding:3px 8px;cursor:pointer;">Semantic</button>
    <button onclick="setFilter('Edge')" style="background:#13253b;color:var(--emerald);border:1px solid var(--border);border-radius:6px;padding:3px 8px;cursor:pointer;">Edge</button>
    <button onclick="setFilter('PureMetric')" style="background:#13253b;color:var(--violet);border:1px solid var(--border);border-radius:6px;padding:3px 8px;cursor:pointer;">PureMetric</button>
    <button onclick="setFilter('Anchor')" style="background:#13253b;color:var(--amber);border:1px solid var(--border);border-radius:6px;padding:3px 8px;cursor:pointer;">Anchor</button>
    <button onclick="setFilter('Void')" style="background:#13253b;color:var(--rose);border:1px solid var(--border);border-radius:6px;padding:3px 8px;cursor:pointer;">Void</button>
    <button onclick="setFilter('Shadow')" style="background:#13253b;color:var(--violet);border:1px solid var(--border);border-radius:6px;padding:3px 8px;cursor:pointer;">Shadow</button>
    <button onclick="setFilter('GELE')" style="background:#13253b;color:var(--emerald);border:1px solid var(--border);border-radius:6px;padding:3px 8px;cursor:pointer;">GELE</button>
  </div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
    <div id="splatList" style="max-height:175px;overflow-y:auto;background:#060a10;border:1px solid #162235;border-radius:8px;padding:6px;font-size:11px;"></div>
    <div id="splatDetail" class="feed" style="min-height:175px;max-height:175px;overflow-y:auto;color:var(--text);">Click a splat to inspect its decoded contents...</div>
  </div>
</div>

<div class="panel">
  <h2>Live Training Sample, Resonance &amp; GELE Feed</h2>
  <div class="feed" id="feedBox">Waiting for telemetry...</div>
</div>

<script>
let atlas = { landmarks: [] };
let tele = null;
let tick = 0;
let lastPts = [];
let selectedPortolanId = 1;
let splatFilter = 'All';

function setFilter(f) { splatFilter = f; loadPortolan(selectedPortolanId); }
async function loadPortolan(pid) {
  selectedPortolanId = pid;
  try {
    const r = await fetch(`/api/portolan?id=${pid}&type=${splatFilter}`);
    const d = await r.json();
    if (d.error) { document.getElementById('selPortMeta').textContent = `Portolan #${pid}: ${d.error}`; return; }
    document.getElementById('selPortMeta').textContent = `Portolan #${d.portolan_id} (stratum ${d.shard_id}, total ${d.total_splats} splats, refs=[${(d.referenced_portolans||[]).slice(0,8).join(',')}])`;
    const listEl = document.getElementById('splatList');
    listEl.innerHTML = (d.splats || []).map(sp =>
      `<div onclick="loadSplat(${sp.splat_id})" style="padding:3px 6px;border-bottom:1px solid #111b2c;cursor:pointer;display:flex;justify-content:space-between;gap:8px;">
         <span><b>#${sp.splat_id}</b> ${sp.splat_type}</span>
         <span style="color:var(--muted)">${sp.content_tag}</span>
       </div>`
    ).join('') || '<div style="color:var(--muted);padding:6px;">No splats match filter.</div>';
  } catch {}
}
async function loadSplat(sid) {
  try {
    const r = await fetch(`/api/splat?id=${sid}`);
    const d = await r.json();
    document.getElementById('splatDetail').textContent = d.error ? d.error :
      `Splat #${d.splat_id} (Portolan #${d.owner_portolan_id})\nType: ${d.splat_type} | Rev: ${d.revision_id} | Scope: ${d.scope}\nCreator: ${d.creator}\nTag: ${d.content_tag}\n\n${d.decoded}`;
  } catch {}
}

function stratumColor(s) {
  return ['#38bdf8', '#34d399', '#a78bfa', '#fb7185'][s % 4];
}
function fmtBytes(b) {
  if (b >= 1e9) return (b / 1e9).toFixed(2) + ' GB';
  if (b >= 1e6) return (b / 1e6).toFixed(1) + ' MB';
  return (b / 1e3).toFixed(0) + ' KB';
}
function fmtEta(sec) {
  if (!sec || sec <= 0) return '-';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return (h > 0 ? h + 'h ' : '') + m + 'm ' + s + 's';
}

async function loadAtlas() {
  try { const r = await fetch('/api/atlas'); atlas = await r.json(); } catch {}
}
let paused = false;
async function sendCtrl(action) {
  try {
    const r = await fetch(`/api/control?action=${action}`);
    const j = await r.json();
    const m = document.getElementById('metaLine');
    if (m && j && j.action) m.textContent = `control: ${j.action}`;
    setTimeout(poll, 250);
  } catch {}
}
function togglePause() {
  paused = !paused;
  const b = document.getElementById('pauseBtn');
  if (b) b.textContent = paused ? 'Resume' : 'Pause';
  if (!paused) poll();
}
function redrawAll() {
  drawAtlas();
  drawExperts();
  drawMeta();
  drawLoss();
}
async function poll() {
  if (paused) return;
  try {
    const r = await fetch('/api/telemetry');
    tele = await r.json();
    tick++;
    updateDom();
    redrawAll();
  } catch {}
}

function updateDom() {
  if (!tele) return;
  const pp = document.getElementById('phasePill');
  pp.textContent = tele.phase;
  pp.className = 'pill ' + tele.phase;
  document.getElementById('tagPill').textContent = 'tag: ' + tele.current_content_tag;
  document.getElementById('metaLine').textContent = `${tele.backend_summary} | params: ${(tele.param_count/1e6).toFixed(2)}M | seam_stride: ${tele.seam_stride} | VRAM_exp: ${fmtBytes(tele.active_vram_bytes)} | RAM_exp: ${fmtBytes(tele.active_ram_bytes)}`;
  document.getElementById('kStep').textContent = `${tele.step} / ${tele.total_steps}`;
  document.getElementById('kEta').textContent = `${tele.ms_per_step.toFixed(0)} ms/step · ETA ${fmtEta(tele.eta_seconds)}`;
  document.getElementById('kLoss').textContent = `${tele.ce_loss.toFixed(3)} / ${tele.val_ce.toFixed(3)}`;
  document.getElementById('kAux').textContent = `audit: ${tele.audit_loss.toFixed(3)} | tag: ${tele.tag_loss.toFixed(3)}`;
  document.getElementById('kPort').textContent = `${tele.resident_portolans} / ${tele.total_portolans}`;
  const ph = document.getElementById('portTotalHdr'); if (ph) ph.textContent = `${tele.total_portolans}`;
  document.getElementById('kPortIds').textContent = `active: [${(tele.active_portolan_ids || []).join(',')}]`;
  document.getElementById('kSplats').textContent = `${tele.active_splat_count} / ${tele.total_splat_count}`;
  document.getElementById('kBus').textContent = `d_bus: ${tele.d_bus} | ${tele.num_layers}L (seam=${tele.seam_stride})`;
  document.getElementById('kPods').textContent = `${tele.active_fibre_pods} pods`;
  document.getElementById('kCores').textContent = `quanta: ${tele.active_core_quanta} (16-lane)`;
  const act = (tele.experts || []).filter(e => e.active).length;
  document.getElementById('kExp').textContent = `${act} active`;
  document.getElementById('kArch').textContent = `archived: ${tele.archived_expert_count} | pareto: ${tele.pareto_replacements}`;
  const sp = Math.max(0, Math.min(100, tele.sleep_pressure_pct || 0));
  const slCount = tele.micro_sleep_count || 0;
  const kSl = document.getElementById('kSleep'); if (kSl) kSl.textContent = `${sp.toFixed(0)}% · ${slCount} sleeps`;
  const sb = document.getElementById('sleepBarFill');
  if (sb) { sb.style.width = `${sp.toFixed(1)}%`; sb.style.background = sp >= 80 ? 'var(--rose)' : (sp >= 60 ? 'var(--amber)' : 'var(--cyan)'); }
  const vU = tele.vram_used_bytes || 0, vT = tele.vram_total_bytes || 0;
  const rU = tele.ram_used_bytes || 0, rT = tele.ram_total_bytes || 0;
  const vPct = vT > 0 ? Math.round((vU / vT) * 100) : 0;
  const rPct = rT > 0 ? Math.round((rU / rT) * 100) : 0;
  const km = document.getElementById('kMemTotals');
  if (km) km.textContent = `VRAM ${fmtBytes(vU)}/${fmtBytes(vT)} (${vPct}%) · RAM ${fmtBytes(rU)}/${fmtBytes(rT)} (${rPct}%)`;
  const kt = document.getElementById('kTier');
  if (kt) kt.textContent = `T${tele.active_tier || 1} (${tele.active_domain || 'mix'}) · ${tele.active_lobes || 0} lobes`;
  const kms = document.getElementById('kMemSplats');
  if (kms) kms.textContent = `sem +${tele.minted_semantic_splats || 0} · shd ${tele.shadow_splats || 0} · pre ${tele.preanchor_splats || 0} · GELE ${tele.gele_thoughts || 0} · Δθ ${(tele.exit_delta_theta || 0).toFixed(2)}`;
  if (tele.recent_eval_line) document.getElementById('feedBox').textContent = tele.recent_eval_line;

  const sNames = ['SpatialSSM', 'TemporalAttn', 'Block 1', 'Block 2', 'Block 3'];
  const mm = tele.vertical_mm_5 || [];
  document.getElementById('mmBars').innerHTML = sNames.map((n, i) => {
    const v = Math.max(0, Math.min(1, mm[i] || 0));
    return `<div class="bar-row"><span class="bar-lbl">${n}</span><div class="bar-bg"><div class="bar-fill" style="width:${(v*100).toFixed(1)}%;background:${i===1?'var(--amber)':'var(--cyan)'}"></div></div><span class="bar-val">${(v*100).toFixed(1)}%</span></div>`;
  }).join('');

  const td = tele.temp_decay_4 || [], tp = tele.temp_phase_4 || [];
  document.getElementById('tempBars').innerHTML = [0,1,2,3].map(i => {
    const d = Math.max(0, Math.min(1, (td[i] || 0) / 1.5));
    return `<div class="bar-row"><span class="bar-lbl">H${i} (γ=${(td[i]||0).toFixed(2)})</span><div class="bar-bg"><div class="bar-fill" style="width:${(d*100).toFixed(1)}%;background:var(--violet)"></div></div><span class="bar-val">φ=${(tp[i]||0).toFixed(2)}</span></div>`;
  }).join('');
}

function fitCanvas(c, cssH) {
  const cssW = Math.max(120, Math.floor(c.parentElement ? c.parentElement.clientWidth : c.clientWidth || 300));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const tw = Math.round(cssW * dpr), th = Math.round(cssH * dpr);
  if (c.width !== tw || c.height !== th) { c.width = tw; c.height = th; }
  c.style.width = cssW + 'px';
  c.style.height = cssH + 'px';
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: cssW, h: cssH };
}

function drawAtlas() {
  const c = document.getElementById('cAtlas');
  const { ctx, w, h } = fitCanvas(c, 300);
  ctx.clearRect(0, 0, w, h);
  if (!tele) return;
  const activeSet = new Set(tele.active_portolan_ids || []);
  const heat = tele.portolan_heat || [];
  const totalP = Math.max(1, (tele && tele.total_portolans) || heat.length || (atlas.landmarks ? atlas.landmarks.length : 63));
  const lms = (atlas.landmarks && atlas.landmarks.length) ? atlas.landmarks : Array.from({length: totalP}, (_, i) => ({id: i+1, stratum: Math.floor(i/16), coords: [Math.cos(i*0.6)*6, Math.sin(i*0.7)*6, 0, (i%4)*2], name: 'P'+(i+1)}));
  // Static top-down base view (no 3D spin overhead).
  const rawPts = [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < lms.length; i++) {
    const lm = lms[i];
    const rx = lm.coords[0];
    const py = lm.coords[1];
    if (rx < minX) minX = rx; if (rx > maxX) maxX = rx;
    if (py < minY) minY = py; if (py > maxY) maxY = py;
    rawPts.push({ lm, rx, py });
  }
  const spanX = Math.max(1e-3, maxX - minX), spanY = Math.max(1e-3, maxY - minY);
  const padX = 34, padY = 24;
  const pts = rawPts.map(({ lm, rx, py }) => ({
    id: lm.id,
    x: padX + ((rx - minX) / spanX) * (w - padX * 2),
    y: padY + ((py - minY) / spanY) * (h - padY * 2),
    stratum: lm.stratum,
    h: heat[lm.id - 1] || 0,
    active: activeSet.has(lm.id),
    name: lm.name
  }));
  lastPts = pts;
  const actPts = pts.filter(p => p.active);
  for (let i = 0; i < actPts.length; i++) {
    for (let j = i + 1; j < actPts.length; j++) {
      ctx.strokeStyle = 'rgba(56,189,248,0.28)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(actPts[i].x, actPts[i].y);
      ctx.lineTo(actPts[j].x, actPts[j].y);
      ctx.stroke();
    }
  }
  for (const p of pts) {
    const r = p.active ? 7.5 : 3.2 + p.h * 3.5;
    if (p.active) {
      ctx.fillStyle = 'rgba(56,189,248,0.22)';
      ctx.beginPath(); ctx.arc(p.x, p.y, r + 6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = p.active ? '#ffffff' : stratumColor(p.stratum);
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
    if (p.active) {
      ctx.fillStyle = '#e4ecfa';
      ctx.font = '10px ui-monospace, monospace';
      const lbl = `P${p.id}`;
      const lx = p.x > w - 42 ? p.x - 24 : p.x + 10;
      ctx.fillText(lbl, lx, p.y + 3);
    }
  }
  // Dynamic-cell heatmap strip (scales with total_portolans)
  const hc = document.getElementById('cHeat');
  const { ctx: hx, w: hw, h: hh } = fitCanvas(hc, 44);
  hx.clearRect(0, 0, hw, hh);
  const cw = hw / totalP;
  for (let i = 0; i < totalP; i++) {
    const v = Math.max(0, Math.min(1, heat[i] || 0));
    hx.fillStyle = `rgb(${Math.floor(15 + v*240)}, ${Math.floor(25 + v*160)}, ${Math.floor(45 + (1-v)*140)})`;
    hx.fillRect(i * cw, 4, Math.max(1, cw - 1), hh - 10);
    if (activeSet.has(i + 1)) {
      hx.strokeStyle = '#fff';
      hx.strokeRect(i * cw + 0.5, 4.5, Math.max(1, cw - 2), hh - 11);
    }
  }
}

function drawExperts() {
  const c = document.getElementById('cExperts');
  const wrapEl = document.getElementById('expertsWrap');
  const wrapW = Math.max(200, Math.floor((wrapEl ? wrapEl.clientWidth : c.clientWidth || 300) - 4));
  const availW = Math.max(140, wrapW - 28);
  if (!tele || !tele.experts || !tele.experts.length) {
    const { ctx, w, h } = fitCanvas(c, 220);
    ctx.clearRect(0, 0, w, h);
    return;
  }
  const maxW = Math.max(64, ...tele.experts.map(e => e.width));
  const maxD = Math.max(2, ...tele.experts.map(e => e.depth));
  const pods = new Map();
  for (const e of tele.experts) {
    if (!pods.has(e.pod_index)) pods.set(e.pod_index, []);
    pods.get(e.pod_index).push(e);
  }
  const gap = 8;
  const maxBoxW = Math.min(200, availW);
  const layout = [];
  let py = 10;
  for (const [pid, list] of pods.entries()) {
    const rows = [];
    let row = [], rx = 0, rowH = 0;
    for (const e of list) {
      const ew = Math.min(availW, Math.max(96, Math.round(96 + (e.width / maxW) * Math.max(0, maxBoxW - 96))));
      const eh = Math.max(42, Math.min(92, Math.round(42 + (e.depth / maxD) * 50)));
      if (row.length > 0 && rx + ew > availW) {
        rows.push({ items: row, rowH });
        row = []; rx = 0; rowH = 0;
      }
      row.push({ e, x: rx, w: ew, h: eh });
      rx += ew + gap;
      rowH = Math.max(rowH, eh);
    }
    if (row.length > 0) rows.push({ items: row, rowH });
    const innerH = rows.reduce((acc, r) => acc + r.rowH, 0) + Math.max(0, rows.length - 1) * gap;
    const podH = 22 + innerH + 10;
    layout.push({ pid, count: list.length, y: py, h: podH, rows });
    py += podH + 10;
  }
  const totalH = Math.max(220, py + 4);
  const { ctx, w, h } = fitCanvas(c, totalH);
  ctx.clearRect(0, 0, w, h);
  for (const pod of layout) {
    ctx.strokeStyle = 'rgba(52,211,153,0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(6, pod.y, w - 12, pod.h);
    ctx.fillStyle = '#34d399';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(`Pod #${pod.pid} (${pod.count} co-resident)`, 14, pod.y + 14);
    let ry = pod.y + 22;
    for (const r of pod.rows) {
      for (const item of r.items) {
        const e = item.e;
        const bx = 14 + item.x;
        const by = ry;
        const col = e.placement === 'CpuRamLane' ? '#a78bfa' : (e.placement === 'HybridStreamed' ? '#fbbf24' : '#38bdf8');
        ctx.fillStyle = e.placement === 'CpuRamLane' ? 'rgba(167,139,250,0.18)' : 'rgba(56,189,248,0.18)';
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.6;
        ctx.setLineDash(e.precision === 'Ternary2Bit' ? [4, 3] : []);
        ctx.fillRect(bx, by, item.w, item.h);
        ctx.strokeRect(bx, by, item.w, item.h);
        ctx.setLineDash([]);
        ctx.save();
        ctx.beginPath();
        ctx.rect(bx + 2, by + 2, Math.max(0, item.w - 4), Math.max(0, item.h - 4));
        ctx.clip();
        ctx.fillStyle = '#e4ecfa';
        ctx.font = 'bold 11px ui-monospace, monospace';
        ctx.fillText(`E${e.id} ${e.depth}×${e.width}`, bx + 6, by + 16);
        ctx.fillStyle = '#8aa0c2';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText(`${e.precision}`, bx + 6, by + 30);
        ctx.restore();
      }
      ry += r.rowH + gap;
    }
  }
}

function drawMeta() {
  const c = document.getElementById('cMeta');
  const side = Math.min(180, Math.max(120, Math.floor((c.parentElement ? c.parentElement.clientWidth : 180))));
  const { ctx, w, h } = fitCanvas(c, side);
  ctx.clearRect(0, 0, w, h);
  if (!tele || !tele.meta_attn_7x7 || !tele.meta_attn_7x7.length) return;
  const n = tele.meta_attn_7x7.length;
  const md = document.getElementById('metaDim');
  if (md) md.textContent = `${n}×${n}`;
  const s = side / n;
  for (let r = 0; r < n; r++) {
    for (let k = 0; k < (tele.meta_attn_7x7[r] || []).length; k++) {
      const v = Math.max(0, Math.min(1, tele.meta_attn_7x7[r][k] * (n * 0.35)));
      ctx.fillStyle = `rgba(56,189,248,${0.08 + v * 0.92})`;
      ctx.fillRect(k * s + 1, r * s + 1, Math.max(1, s - 2), Math.max(1, s - 2));
    }
  }
}

function drawLoss() {
  const c = document.getElementById('cLoss');
  const { ctx, w, h } = fitCanvas(c, 180);
  ctx.clearRect(0, 0, w, h);
  if (!tele || !tele.history || tele.history.length < 2) return;
  const hist = tele.history;
  let maxV = 1.0;
  for (const pt of hist) maxV = Math.max(maxV, pt[1], pt[2]);
  const drawSeries = (idx, color) => {
    ctx.strokeStyle = color; ctx.lineWidth = 1.8; ctx.beginPath();
    for (let i = 0; i < hist.length; i++) {
      const x = (i / (hist.length - 1)) * (w - 16) + 8;
      const y = h - 12 - (Math.min(maxV, hist[i][idx]) / maxV) * (h - 24);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  };
  drawSeries(1, '#38bdf8');
  drawSeries(2, '#fbbf24');
  drawSeries(3, '#fb7185');
  drawSeries(4, '#a78bfa');
}

loadAtlas().then(() => { poll(); loadPortolan(1); setInterval(poll, 2000); });
window.addEventListener('resize', () => { if (tele) redrawAll(); });
document.getElementById('cAtlas').addEventListener('click', (ev) => {
  const rect = ev.target.getBoundingClientRect();
  const mx = ev.clientX - rect.left;
  const my = ev.clientY - rect.top;
  let best = null, bestD = 22;
  for (const p of lastPts) { const d = Math.hypot(p.x - mx, p.y - my); if (d < bestD) { bestD = d; best = p; } }
  if (best) loadPortolan(best.id);
});
document.getElementById('cHeat').addEventListener('click', (ev) => {
  const rect = ev.target.getBoundingClientRect();
  const mx = (ev.clientX - rect.left) / rect.width;
  const totalP = Math.max(1, (tele && tele.total_portolans) || (atlas.landmarks ? atlas.landmarks.length : 63));
  const pid = Math.max(1, Math.min(totalP, Math.floor(mx * totalP) + 1));
  loadPortolan(pid);
});
</script>
</body>
</html>
"#;
