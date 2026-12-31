//! Modular Brain Lobe Registry & Corpus Callosum message bus for Grace v0.8+.
//!
//! Keeps `Language` and `FacetJepa` light and always-on while allowing `Visual`, `Audio`,
//! `Spatial3D`, and `Psychosocial` specialist lobes to wake/sleep on demand without
//! bloating VRAM or causing catastrophic forgetting in Grace's core backbone.

use t13_grace_core::GelePacket;

use crate::engram_cache::HyperGelePacket;

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum GraceLobeKind {
    Language,
    Visual,
    Audio,
    Spatial3D,
    Psychosocial,
    FacetJepa,
}

impl GraceLobeKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Language => "language",
            Self::Visual => "visual",
            Self::Audio => "audio",
            Self::Spatial3D => "3d-spatial",
            Self::Psychosocial => "psycho-social",
            Self::FacetJepa => "facet-jepa",
        }
    }

    pub fn from_str_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "visual" | "vision" | "image" => Self::Visual,
            "audio" | "sound" | "music" => Self::Audio,
            "3d" | "3d-spatial" | "spatial" | "spatial3d" => Self::Spatial3D,
            "psycho-social" | "psychosocial" | "emotion" | "social" => Self::Psychosocial,
            "facet" | "facet-jepa" | "facetjepa" => Self::FacetJepa,
            _ => Self::Language,
        }
    }
}

#[derive(Clone, Debug)]
pub struct LobeDescriptor {
    pub kind: GraceLobeKind,
    pub lobe_id: String,
    pub version: u32,
    pub loaded: bool,
    pub vram_mib: u32,
    pub ram_mib: u32,
    pub routing_signature: Vec<f32>,
}

/// Cross-lobe message travelling over Grace's Portolan / GELE Corpus Callosum.
#[derive(Clone, Debug)]
pub struct LobeMessage {
    pub source: GraceLobeKind,
    pub target: GraceLobeKind,
    pub portolan_coords_4d: [f64; 4],
    pub gele_packet: Option<GelePacket>,
    pub hyper_gele: Option<HyperGelePacket>,
    pub confidence: f32,
}

#[derive(Clone, Debug, Default)]
pub struct BrainLobeRegistry {
    pub lobes: Vec<LobeDescriptor>,
}

impl BrainLobeRegistry {
    /// Default 6-lobe layout: `Language` + `FacetJepa` awake; sensory/authoring lobes dormant-ready.
    pub fn with_default_grace_lobes() -> Self {
        let mut reg = Self { lobes: Vec::new() };
        reg.register_lobe(LobeDescriptor {
            kind: GraceLobeKind::Language,
            lobe_id: "grace_core_language_v08".into(),
            version: 8,
            loaded: true,
            vram_mib: 128,
            ram_mib: 256,
            routing_signature: vec![1.0, 0.0, 0.0, 0.0],
        });
        reg.register_lobe(LobeDescriptor {
            kind: GraceLobeKind::FacetJepa,
            lobe_id: "t13_facet_jepa_v1".into(),
            version: 1,
            loaded: true,
            vram_mib: 0,
            ram_mib: 16,
            routing_signature: vec![0.0, 1.0, 0.0, 0.0],
        });
        reg.register_lobe(LobeDescriptor {
            kind: GraceLobeKind::Visual,
            lobe_id: "grace_lobe_visual_stub".into(),
            version: 0,
            loaded: false,
            vram_mib: 256,
            ram_mib: 512,
            routing_signature: vec![0.0, 0.0, 1.0, 0.0],
        });
        reg.register_lobe(LobeDescriptor {
            kind: GraceLobeKind::Audio,
            lobe_id: "grace_lobe_audio_stub".into(),
            version: 0,
            loaded: false,
            vram_mib: 128,
            ram_mib: 256,
            routing_signature: vec![0.0, 0.0, 0.0, 1.0],
        });
        reg.register_lobe(LobeDescriptor {
            kind: GraceLobeKind::Spatial3D,
            lobe_id: "grace_lobe_3d_spatial_stub".into(),
            version: 0,
            loaded: false,
            vram_mib: 256,
            ram_mib: 512,
            routing_signature: vec![0.5, 0.0, 0.5, 0.0],
        });
        reg.register_lobe(LobeDescriptor {
            kind: GraceLobeKind::Psychosocial,
            lobe_id: "grace_lobe_psychosocial_stub".into(),
            version: 0,
            loaded: false,
            vram_mib: 64,
            ram_mib: 128,
            routing_signature: vec![0.5, 0.5, 0.0, 0.0],
        });
        reg
    }

    pub fn register_lobe(&mut self, desc: LobeDescriptor) {
        if let Some(existing) = self.lobes.iter_mut().find(|l| l.kind == desc.kind) {
            *existing = desc;
        } else {
            self.lobes.push(desc);
        }
    }

    pub fn wake_lobe(&mut self, kind: GraceLobeKind) -> bool {
        if let Some(l) = self.lobes.iter_mut().find(|l| l.kind == kind) {
            l.loaded = true;
            return true;
        }
        false
    }

    pub fn sleep_lobe(&mut self, kind: GraceLobeKind) -> bool {
        if kind == GraceLobeKind::Language {
            return false; // Core hub stays awake
        }
        if let Some(l) = self.lobes.iter_mut().find(|l| l.kind == kind) {
            l.loaded = false;
            return true;
        }
        false
    }

    pub fn active_vram_mib(&self) -> u32 {
        self.lobes
            .iter()
            .filter(|l| l.loaded)
            .map(|l| l.vram_mib)
            .sum()
    }

    /// Selects the lobe whose `routing_signature` best aligns with `query`.
    pub fn route_lobe_for_query(&self, query: &[f32]) -> GraceLobeKind {
        let mut best = GraceLobeKind::Language;
        let mut best_sim = f32::NEG_INFINITY;
        for l in &self.lobes {
            let sim = t13_grace_memory::cosine_similarity_f32(&l.routing_signature, query);
            if sim > best_sim {
                best_sim = sim;
                best = l.kind;
            }
        }
        best
    }

    pub fn status_json_fragment(&self) -> String {
        let items: Vec<String> = self
            .lobes
            .iter()
            .map(|l| {
                format!(
                    "{{\"kind\":\"{}\",\"lobeId\":\"{}\",\"version\":{},\"loaded\":{},\"vramMib\":{},\"ramMib\":{}}}",
                    l.kind.as_str(),
                    l.lobe_id,
                    l.version,
                    l.loaded,
                    l.vram_mib,
                    l.ram_mib
                )
            })
            .collect();
        format!("[{}]", items.join(","))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_lobe_registry_wakes_sleeps_and_routes() {
        let mut reg = BrainLobeRegistry::with_default_grace_lobes();
        assert_eq!(reg.lobes.len(), 6);
        assert_eq!(reg.active_vram_mib(), 128);
        assert!(reg.wake_lobe(GraceLobeKind::Visual));
        assert_eq!(reg.active_vram_mib(), 384);
        assert!(reg.sleep_lobe(GraceLobeKind::Visual));
        assert!(!reg.sleep_lobe(GraceLobeKind::Language));
        assert_eq!(reg.route_lobe_for_query(&[0.0, 0.0, 0.0, 1.0]), GraceLobeKind::Audio);
        assert_eq!(reg.route_lobe_for_query(&[0.0, 0.0, 1.0, 0.0]), GraceLobeKind::Visual);
        assert!(reg.status_json_fragment().contains("\"3d-spatial\""));
    }
}
