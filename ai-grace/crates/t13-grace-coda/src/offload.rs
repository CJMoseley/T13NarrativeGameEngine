//! Zero-Trust Verifiable Networked AI Offloading & Anti-Cheat Protocol.
//!
//! Enables modest-GPU players to offload heavy `T13-GRACE` / `CliffordJepaPredictor`
//! jobs to either a **Dedicated Non-Player Compute Node** or a **more powerful Peer Player GPU**,
//! while preventing secret leaks (`3=ref`), illegal-action injection, checkpoint tampering,
//! and subtle "dumb-boss" sabotage via deterministic single-candidate canary spot-checks.

use std::collections::BTreeMap;

use t13_grace_core::ScopeLevel;
use t13_grace_memory::PortolanSplatAtlas;
use t13_grace_store::crc32_ieee;

use crate::jepa::{CliffordJepaPredictor, JepaCandidateOption, JepaDecisionGoal};
use crate::unwinder::GraceInferenceEngine;

/// Trust & visibility role of a networked compute node participating in AI offloading.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum ComputeNodeRole {
    /// Local session authority / Referee host.
    AuthoritativeHost,
    /// Trusted headless/spectator compute node with no player character.
    DedicatedNonPlayerNode,
    /// Another player's GPU: **hard-capped at `ScopeLevel::Player`** (`3=ref` strictly blocked).
    PeerPlayerWorker,
}

#[derive(Clone, Debug)]
pub struct OffloadWorkerDescriptor {
    pub node_id: u32,
    pub role: ComputeNodeRole,
    pub max_authorized_scope: ScopeLevel,
    pub vram_mib: u64,
    pub compute_score: u32,
}

/// Closed, allowlisted job envelope dispatched to a remote compute worker.
/// Workers may ONLY rank indices inside `legal_candidates`—never mutate `GameState`.
#[derive(Clone, Debug)]
pub struct OffloadJobEnvelope {
    pub job_id: u64,
    pub session_revision: u64,
    /// Bound to `t13_net_snapshot_checksum` so stale/replayed jobs are rejected immediately.
    pub state_snapshot_hash: u64,
    pub checkpoint_crc32: u32,
    pub job_scope: ScopeLevel,
    pub context_tokens: Vec<u32>,
    pub legal_candidates: Vec<JepaCandidateOption>,
    pub goal: JepaDecisionGoal,
    pub base_pos: [f64; 4],
}

impl OffloadJobEnvelope {
    /// Strictly enforces scope-blind routing before dispatching any job over the network.
    pub fn can_dispatch_to(&self, worker: &OffloadWorkerDescriptor) -> Result<(), String> {
        if worker.role == ComputeNodeRole::PeerPlayerWorker && self.job_scope > ScopeLevel::Player {
            return Err(format!(
                "Scope-blind violation: cannot dispatch {:?} job to PeerPlayerWorker node {}",
                self.job_scope, worker.node_id
            ));
        }
        if self.job_scope > worker.max_authorized_scope {
            return Err(format!(
                "Worker {} max_authorized_scope ({:?}) < job_scope ({:?})",
                worker.node_id, worker.max_authorized_scope, self.job_scope
            ));
        }
        for cand in &self.legal_candidates {
            if cand.required_scope > worker.max_authorized_scope
                || (worker.role == ComputeNodeRole::PeerPlayerWorker
                    && cand.required_scope > ScopeLevel::Player)
            {
                return Err(format!(
                    "Candidate '{}' scope ({:?}) exceeds worker {} clearance",
                    cand.option_id, cand.required_scope, worker.node_id
                ));
            }
        }
        Ok(())
    }
}

/// Checksummed result returned by a remote compute worker.
#[derive(Clone, Debug)]
pub struct OffloadExecutionReceipt {
    pub job_id: u64,
    pub worker_node_id: u32,
    pub session_revision: u64,
    pub state_snapshot_hash: u64,
    pub checkpoint_crc32: u32,
    pub chosen_option_index: usize,
    pub reported_energies: Vec<f32>,
    pub ssm_trace_crc32: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum VerificationVerdict {
    Verified { chosen_option_id: String },
    RejectedCheatOrDesync { reason: String, quarantine_worker: bool },
}

#[derive(Copy, Clone, Debug, Default)]
pub struct PeerTrustRecord {
    pub verified_jobs: u64,
    pub strikes: u32,
    pub quarantined: bool,
}

/// Tracks worker reliability and automatically quarantines cheating or repeatedly desynced peers.
#[derive(Clone, Debug, Default)]
pub struct PeerTrustLedger {
    records: BTreeMap<u32, PeerTrustRecord>,
}

impl PeerTrustLedger {
    pub fn record(&self, node_id: u32) -> PeerTrustRecord {
        self.records.get(&node_id).copied().unwrap_or_default()
    }

    pub fn is_quarantined(&self, node_id: u32) -> bool {
        self.record(node_id).quarantined
    }

    pub fn record_verified(&mut self, node_id: u32) {
        let entry = self.records.entry(node_id).or_default();
        entry.verified_jobs += 1;
    }

    pub fn record_strike(&mut self, node_id: u32, immediate_quarantine: bool) {
        let entry = self.records.entry(node_id).or_default();
        entry.strikes += 1;
        if immediate_quarantine || entry.strikes >= 2 {
            entry.quarantined = true;
        }
    }

    /// Selects the highest-compute non-quarantined worker eligible for `envelope`.
    pub fn select_best_worker<'a>(
        &self,
        envelope: &OffloadJobEnvelope,
        workers: &'a [OffloadWorkerDescriptor],
    ) -> Option<&'a OffloadWorkerDescriptor> {
        workers
            .iter()
            .filter(|w| !self.is_quarantined(w.node_id) && envelope.can_dispatch_to(w).is_ok())
            .max_by_key(|w| (w.compute_score, w.vram_mib))
    }
}

/// Quantized deterministic IEEE CRC-32 fingerprint over an engine's post-context `ssm_state`.
pub fn hash_ssm_state(ssm_state: &[f32]) -> u32 {
    let mut buf = Vec::with_capacity(ssm_state.len() * 4);
    for &v in ssm_state {
        // Quantize to 1e-4 grid so tiny cross-CPU SIMD rounding differences never false-positive.
        let q = (v * 10_000.0).round() as i32;
        buf.extend_from_slice(&q.to_le_bytes());
    }
    crc32_ieee(&buf)
}

/// Executes an `OffloadJobEnvelope` on a worker's `GraceInferenceEngine` and builds a receipt.
pub fn execute_offload_job_on_worker(
    worker_id: u32,
    engine: &mut GraceInferenceEngine,
    envelope: &OffloadJobEnvelope,
    atlas: Option<&PortolanSplatAtlas>,
) -> Result<OffloadExecutionReceipt, String> {
    if envelope.legal_candidates.is_empty() {
        return Err("Cannot execute offload job with empty legal_candidates".into());
    }

    engine.reset_state();
    for &tok in &envelope.context_tokens {
        let _ = engine.step_token(tok, atlas, envelope.base_pos, envelope.job_scope, 0.0);
    }
    let snap_ssm = engine.ssm_state.clone();
    let snap_latent = engine.last_latent_y.clone();
    let snap_pos = engine.position;
    let snap_nodens = engine.nodens.clone();
    let ssm_trace_crc32 = hash_ssm_state(&snap_ssm);

    let mut reported_energies = Vec::with_capacity(envelope.legal_candidates.len());
    let mut best_idx = 0usize;
    let mut best_energy = f32::INFINITY;
    for (idx, cand) in envelope.legal_candidates.iter().enumerate() {
        let scored = CliffordJepaPredictor::score_single_from_snapshot(
            engine,
            &snap_ssm,
            &snap_latent,
            snap_pos,
            &snap_nodens,
            cand,
            &[],
            0.0,
            &envelope.goal,
            atlas,
            envelope.base_pos,
            envelope.job_scope,
        );
        reported_energies.push(scored.total_energy);
        if scored.total_energy < best_energy {
            best_energy = scored.total_energy;
            best_idx = idx;
        }
    }

    Ok(OffloadExecutionReceipt {
        job_id: envelope.job_id,
        worker_node_id: worker_id,
        session_revision: envelope.session_revision,
        state_snapshot_hash: envelope.state_snapshot_hash,
        checkpoint_crc32: envelope.checkpoint_crc32,
        chosen_option_index: best_idx,
        reported_energies,
        ssm_trace_crc32,
    })
}

/// Verifies a remote worker's `OffloadExecutionReceipt` against the authority host's state
/// and optionally runs a fast `< 0.2 ms` deterministic canary spot-check on the chosen option
/// plus one rival candidate to detect "dumb-boss" sabotage or tampered weights.
#[allow(clippy::too_many_arguments)]
pub fn verify_offload_receipt_with_spotcheck(
    authority_engine: &mut GraceInferenceEngine,
    envelope: &OffloadJobEnvelope,
    receipt: &OffloadExecutionReceipt,
    atlas: Option<&PortolanSplatAtlas>,
    expected_ckpt_crc32: u32,
    perform_canary_spotcheck: bool,
    tolerance: f32,
    ledger: &mut PeerTrustLedger,
) -> VerificationVerdict {
    if receipt.job_id != envelope.job_id
        || receipt.session_revision != envelope.session_revision
        || receipt.state_snapshot_hash != envelope.state_snapshot_hash
    {
        ledger.record_strike(receipt.worker_node_id, false);
        return VerificationVerdict::RejectedCheatOrDesync {
            reason: "Stale or mismatched job_id/session_revision/state_snapshot_hash".into(),
            quarantine_worker: ledger.is_quarantined(receipt.worker_node_id),
        };
    }
    if receipt.checkpoint_crc32 != expected_ckpt_crc32 {
        ledger.record_strike(receipt.worker_node_id, false);
        return VerificationVerdict::RejectedCheatOrDesync {
            reason: format!(
                "Checkpoint CRC-32 desync: worker=0x{:08x}, expected=0x{:08x}",
                receipt.checkpoint_crc32, expected_ckpt_crc32
            ),
            quarantine_worker: ledger.is_quarantined(receipt.worker_node_id),
        };
    }
    let n = envelope.legal_candidates.len();
    if n == 0 || receipt.chosen_option_index >= n || receipt.reported_energies.len() != n {
        ledger.record_strike(receipt.worker_node_id, true);
        return VerificationVerdict::RejectedCheatOrDesync {
            reason: "Illegal out-of-bounds option index or energy vector length mismatch".into(),
            quarantine_worker: true,
        };
    }
    if receipt.reported_energies.iter().any(|e| !e.is_finite()) {
        ledger.record_strike(receipt.worker_node_id, true);
        return VerificationVerdict::RejectedCheatOrDesync {
            reason: "Worker returned non-finite energy score".into(),
            quarantine_worker: true,
        };
    }
    let chosen_reported = receipt.reported_energies[receipt.chosen_option_index];
    if receipt
        .reported_energies
        .iter()
        .any(|&e| e + tolerance < chosen_reported)
    {
        ledger.record_strike(receipt.worker_node_id, true);
        return VerificationVerdict::RejectedCheatOrDesync {
            reason: "Worker chose non-minimum energy option (self-contradictory receipt)".into(),
            quarantine_worker: true,
        };
    }

    if perform_canary_spotcheck {
        authority_engine.reset_state();
        for &tok in &envelope.context_tokens {
            let _ = authority_engine.step_token(tok, atlas, envelope.base_pos, envelope.job_scope, 0.0);
        }
        let snap_ssm = authority_engine.ssm_state.clone();
        let snap_latent = authority_engine.last_latent_y.clone();
        let snap_pos = authority_engine.position;
        let snap_nodens = authority_engine.nodens.clone();

        let local_trace = hash_ssm_state(&snap_ssm);
        if local_trace != receipt.ssm_trace_crc32 {
            ledger.record_strike(receipt.worker_node_id, true);
            return VerificationVerdict::RejectedCheatOrDesync {
                reason: "SSM trace CRC-32 mismatch during canary spot-check".into(),
                quarantine_worker: true,
            };
        }

        let local_chosen = CliffordJepaPredictor::score_single_from_snapshot(
            authority_engine,
            &snap_ssm,
            &snap_latent,
            snap_pos,
            &snap_nodens,
            &envelope.legal_candidates[receipt.chosen_option_index],
            &[],
            0.0,
            &envelope.goal,
            atlas,
            envelope.base_pos,
            envelope.job_scope,
        );
        if (local_chosen.total_energy - chosen_reported).abs() > tolerance {
            ledger.record_strike(receipt.worker_node_id, true);
            return VerificationVerdict::RejectedCheatOrDesync {
                reason: format!(
                    "Canary energy tamper: local={:.5}, worker={:.5}",
                    local_chosen.total_energy, chosen_reported
                ),
                quarantine_worker: true,
            };
        }

        // Spot-check one rival candidate to catch "dumb-boss" sabotage.
        if n >= 2 {
            let rival_idx = (receipt.chosen_option_index + 1) % n;
            let local_rival = CliffordJepaPredictor::score_single_from_snapshot(
                authority_engine,
                &snap_ssm,
                &snap_latent,
                snap_pos,
                &snap_nodens,
                &envelope.legal_candidates[rival_idx],
                &[],
                0.0,
                &envelope.goal,
                atlas,
                envelope.base_pos,
                envelope.job_scope,
            );
            if local_chosen.total_energy > local_rival.total_energy + tolerance {
                ledger.record_strike(receipt.worker_node_id, true);
                return VerificationVerdict::RejectedCheatOrDesync {
                    reason: format!(
                        "Canary sabotage detected: worker picked suboptimal option {} over {}",
                        receipt.chosen_option_index, rival_idx
                    ),
                    quarantine_worker: true,
                };
            }
        }
    }

    ledger.record_verified(receipt.worker_node_id);
    VerificationVerdict::Verified {
        chosen_option_id: envelope.legal_candidates[receipt.chosen_option_index]
            .option_id
            .clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::checkpoint::GraceCheckpoint;

    #[test]
    fn scope_blind_routing_blocks_referee_jobs_on_peer_player_gpus() {
        let peer_worker = OffloadWorkerDescriptor {
            node_id: 2,
            role: ComputeNodeRole::PeerPlayerWorker,
            max_authorized_scope: ScopeLevel::Player,
            vram_mib: 24576,
            compute_score: 9000,
        };
        let dedicated_node = OffloadWorkerDescriptor {
            node_id: 3,
            role: ComputeNodeRole::DedicatedNonPlayerNode,
            max_authorized_scope: ScopeLevel::Referee,
            vram_mib: 16384,
            compute_score: 7000,
        };

        let ref_job = OffloadJobEnvelope {
            job_id: 10,
            session_revision: 5,
            state_snapshot_hash: 0xABCD_1234,
            checkpoint_crc32: 0x1122_3344,
            job_scope: ScopeLevel::Referee,
            context_tokens: vec![1, 2],
            legal_candidates: vec![JepaCandidateOption {
                option_id: "secret_ambush".into(),
                option_tokens: vec![3],
                predicted_portolan_offset: [1.0, 0.0, 0.0, 0.0],
                gematria_harmonic_score: 0.5,
                required_scope: ScopeLevel::Referee,
            }],
            goal: JepaDecisionGoal::default(),
            base_pos: [0.0; 4],
        };

        assert!(ref_job.can_dispatch_to(&peer_worker).is_err());
        assert!(ref_job.can_dispatch_to(&dedicated_node).is_ok());

        let ledger = PeerTrustLedger::default();
        let workers = [peer_worker, dedicated_node];
        let selected = ledger.select_best_worker(&ref_job, &workers);
        assert_eq!(selected.map(|w| w.node_id), Some(3));
    }

    #[test]
    fn canary_spotcheck_accepts_honest_worker_and_quarantines_cheater() {
        let ckpt = GraceCheckpoint::deterministic_init(64, 4, 64, 2, 123);
        let mut worker_engine = GraceInferenceEngine::new(ckpt.clone(), 42).unwrap();
        let mut auth_engine = GraceInferenceEngine::new(ckpt, 42).unwrap();
        let mut ledger = PeerTrustLedger::default();

        let env = OffloadJobEnvelope {
            job_id: 1,
            session_revision: 1,
            state_snapshot_hash: 0x9988_7766,
            checkpoint_crc32: 0xDEAD_BEEF,
            job_scope: ScopeLevel::Player,
            context_tokens: vec![1, 4],
            legal_candidates: vec![
                JepaCandidateOption {
                    option_id: "good_move".into(),
                    option_tokens: vec![2],
                    predicted_portolan_offset: [1.0, 0.0, 0.0, 0.0],
                    gematria_harmonic_score: 0.9,
                    required_scope: ScopeLevel::Player,
                },
                JepaCandidateOption {
                    option_id: "bad_move".into(),
                    option_tokens: vec![5],
                    predicted_portolan_offset: [9.0, 0.0, 0.0, 0.0],
                    gematria_harmonic_score: -0.5,
                    required_scope: ScopeLevel::Player,
                },
            ],
            goal: JepaDecisionGoal {
                goal_portolan_coords: [1.0, 0.0, 0.0, 0.0],
                ..Default::default()
            },
            base_pos: [0.0; 4],
        };

        // Honest worker passes canary verification.
        let honest = execute_offload_job_on_worker(7, &mut worker_engine, &env, None).unwrap();
        let ok_verdict = verify_offload_receipt_with_spotcheck(
            &mut auth_engine,
            &env,
            &honest,
            None,
            0xDEAD_BEEF,
            true,
            1e-3,
            &mut ledger,
        );
        assert_eq!(
            ok_verdict,
            VerificationVerdict::Verified {
                chosen_option_id: "good_move".into()
            }
        );

        // Tampered "dumb-boss" sabotage: swaps energies & picks suboptimal move #1.
        let mut cheat = honest.clone();
        cheat.worker_node_id = 8;
        cheat.chosen_option_index = 1;
        cheat.reported_energies.swap(0, 1);
        let bad_verdict = verify_offload_receipt_with_spotcheck(
            &mut auth_engine,
            &env,
            &cheat,
            None,
            0xDEAD_BEEF,
            true,
            1e-3,
            &mut ledger,
        );
        assert!(matches!(
            bad_verdict,
            VerificationVerdict::RejectedCheatOrDesync {
                quarantine_worker: true,
                ..
            }
        ));
        assert!(ledger.is_quarantined(8));

        // Out-of-bounds option injection is also immediately rejected & quarantined.
        let mut inject = honest;
        inject.worker_node_id = 9;
        inject.chosen_option_index = 99;
        let inject_verdict = verify_offload_receipt_with_spotcheck(
            &mut auth_engine,
            &env,
            &inject,
            None,
            0xDEAD_BEEF,
            true,
            1e-3,
            &mut ledger,
        );
        assert!(matches!(
            inject_verdict,
            VerificationVerdict::RejectedCheatOrDesync {
                quarantine_worker: true,
                ..
            }
        ));
        assert!(ledger.is_quarantined(9));
    }
}
