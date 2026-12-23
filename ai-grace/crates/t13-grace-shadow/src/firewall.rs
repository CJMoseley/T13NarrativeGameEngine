//! Anchor Validation Firewall and swappable per-Game/Setting `BivectorDeltaPack`.

use t13_grace_algebra::{Bivector4D, GeometricAlgebraEngine, Multivector4D, Rotor4D};
use t13_grace_core::{validate_t13_terminology, GelePacket, ScopeLevel};
use t13_grace_memory::TieredMemoryPersistence;

#[derive(Clone, Debug)]
pub struct AnchorTestCase {
    pub anchor_id: u64,
    pub input_bundle: GelePacket,
    pub expected_attractor: Multivector4D,
    pub max_drift_tolerance: f32,
    pub required_scope: ScopeLevel,
}

#[derive(Clone, Debug)]
pub struct ShadowUpdatePayload {
    pub target_layer_id: u32,
    pub pack_id: String,
    pub bivector_deltas: Vec<Bivector4D>,
    pub updated_rotors: Vec<Rotor4D>,
    pub proposed_metadata: String,
    pub claimed_scope: ScopeLevel,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FirewallVerdict {
    Approved,
    Rejected { reason: String },
}

/// Swappable per-Game / per-Setting / per-Species bivector adapter pack.
#[derive(Clone, Debug)]
pub struct BivectorDeltaPack {
    pub pack_id: String,
    pub deltas: Vec<Bivector4D>,
}

impl BivectorDeltaPack {
    const MAGIC: &'static [u8; 8] = b"T13BVP01";

    pub fn serialize(&self) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(Self::MAGIC);
        let id_bytes = self.pack_id.as_bytes();
        out.extend_from_slice(&(id_bytes.len() as u32).to_le_bytes());
        out.extend_from_slice(id_bytes);
        out.extend_from_slice(&(self.deltas.len() as u32).to_le_bytes());
        for d in &self.deltas {
            for &c in &d.components {
                out.extend_from_slice(&c.to_le_bytes());
            }
        }
        out
    }

    pub fn deserialize(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() < 16 || &bytes[0..8] != Self::MAGIC {
            return Err("Invalid BivectorDeltaPack header".into());
        }
        let id_len = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
        let id_end = 12usize
            .checked_add(id_len)
            .ok_or_else(|| "pack_id length overflow".to_string())?;
        if id_end + 4 > bytes.len() {
            return Err("Truncated pack_id".into());
        }
        let pack_id = String::from_utf8(bytes[12..id_end].to_vec())
            .map_err(|e| format!("Invalid UTF-8 pack_id: {e}"))?;
        let count = u32::from_le_bytes(bytes[id_end..id_end + 4].try_into().unwrap()) as usize;
        let mut pos = id_end + 4;
        let mut deltas = Vec::with_capacity(count);
        for _ in 0..count {
            if pos + 24 > bytes.len() {
                return Err("Truncated bivector delta".into());
            }
            let mut comps = [0.0_f32; 6];
            for c in &mut comps {
                *c = f32::from_le_bytes(bytes[pos..pos + 4].try_into().unwrap());
                pos += 4;
            }
            deltas.push(Bivector4D {
                components: comps,
                _pad: [0.0; 2],
            });
        }
        Ok(Self { pack_id, deltas })
    }
}

#[derive(Default)]
pub struct AnchorValidationFirewall {
    pub anchors: Vec<AnchorTestCase>,
}

impl AnchorValidationFirewall {
    pub fn new(anchors: Vec<AnchorTestCase>) -> Self {
        Self { anchors }
    }

    /// Evaluates every anchor invariant, scope boundary, and terminology rule.
    /// Logs any rejection directly into `cf_failures`.
    pub fn validate(
        &self,
        payload: &ShadowUpdatePayload,
        store: &mut dyn TieredMemoryPersistence,
    ) -> FirewallVerdict {
        if let Err(msg) = validate_t13_terminology(&payload.proposed_metadata) {
            let reason = format!("Terminology violation: {msg}");
            let _ = store.persist_failure_snapshot(reason.as_bytes());
            return FirewallVerdict::Rejected { reason };
        }

        let Some(rotor) = payload.updated_rotors.first() else {
            let reason = "Empty updated_rotors payload".to_string();
            let _ = store.persist_failure_snapshot(reason.as_bytes());
            return FirewallVerdict::Rejected { reason };
        };

        for anchor in &self.anchors {
            if payload.claimed_scope > anchor.required_scope && anchor.required_scope == ScopeLevel::Player {
                let reason = format!(
                    "Scope leak on anchor {}: claimed {:?} > required {:?}",
                    anchor.anchor_id, payload.claimed_scope, anchor.required_scope
                );
                let _ = store.persist_failure_snapshot(reason.as_bytes());
                return FirewallVerdict::Rejected { reason };
            }

            let input_mv = Multivector4D {
                blades: anchor.input_bundle.multivector_channels,
            };
            let output = input_mv.rotor_sandwich(rotor);
            let drift = output.l2_distance(&anchor.expected_attractor);
            if drift > anchor.max_drift_tolerance {
                let reason = format!(
                    "Anchor {} drift {:.5} > tolerance {:.5}",
                    anchor.anchor_id, drift, anchor.max_drift_tolerance
                );
                let _ = store.persist_failure_snapshot(reason.as_bytes());
                return FirewallVerdict::Rejected { reason };
            }
        }

        FirewallVerdict::Approved
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use t13_grace_algebra::LieAlgebraRotorMap;
    use t13_grace_memory::LocalTieredStore;

    #[test]
    fn pack_serialization_round_trip() {
        let pack = BivectorDeltaPack {
            pack_id: "wormhole-racers".into(),
            deltas: vec![Bivector4D::new(0.1, -0.2, 0.3, 0.0, 0.0, 0.4)],
        };
        let bytes = pack.serialize();
        let restored = BivectorDeltaPack::deserialize(&bytes).unwrap();
        assert_eq!(restored.pack_id, pack.pack_id);
        assert_eq!(restored.deltas, pack.deltas);
    }

    #[test]
    fn firewall_rejects_terminology_and_drift_violations() {
        let mut input = GelePacket::default();
        input.multivector_channels[1] = 1.0;
        let expected = Multivector4D::vector(1.0, 0.0, 0.0, 0.0);
        let fw = AnchorValidationFirewall::new(vec![AnchorTestCase {
            anchor_id: 1,
            input_bundle: input,
            expected_attractor: expected,
            max_drift_tolerance: 0.05,
            required_scope: ScopeLevel::Player,
        }]);

        let mut store = LocalTieredStore::in_memory();

        let bad_term = ShadowUpdatePayload {
            target_layer_id: 0,
            pack_id: "bad".into(),
            bivector_deltas: vec![],
            updated_rotors: vec![Rotor4D::IDENTITY],
            proposed_metadata: "deal 10 HP damage".into(),
            claimed_scope: ScopeLevel::Player,
        };
        assert!(matches!(
            fw.validate(&bad_term, &mut store),
            FirewallVerdict::Rejected { .. }
        ));
        assert_eq!(store.failure_count(), 1);

        let bad_drift = ShadowUpdatePayload {
            target_layer_id: 0,
            pack_id: "drift".into(),
            bivector_deltas: vec![],
            updated_rotors: vec![Rotor4D::exp_map(&Bivector4D::new(1.5, 0.0, 0.0, 0.0, 0.0, 0.0))],
            proposed_metadata: "valid Sway update".into(),
            claimed_scope: ScopeLevel::Player,
        };
        assert!(matches!(
            fw.validate(&bad_drift, &mut store),
            FirewallVerdict::Rejected { .. }
        ));
        assert_eq!(store.failure_count(), 2);
    }
}
