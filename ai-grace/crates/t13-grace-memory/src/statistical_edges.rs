//! Pure-Rust Statistical Document Edge Miner for `t13-grace-memory`.
//!
//! Mines isolated document token sequences (in-memory or raw `uint16` BPE `.bin`
//! files split strictly on EOS/newline delimiters so unrelated documents never
//! cross-link) to produce:
//! - Witten-Bell continuation-smoothed Markov transition priors `P_WB(b | a)`
//!   capped at `markov_cap` (default `0.50`, max `0.85`).
//! - Intra-Portolan `Associates` edges via Positive Pointwise Mutual Information (PPMI).
//! - Cross-Portolan `Metaphor` edges with unit `Rotor4D::exp_map` bivectors.
//! - Exported `atlas_edge_priors.json` for lightweight runtime inspection.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use t13_grace_algebra::{Bivector4D, LieAlgebraRotorMap, Rotor4D};

use crate::splats::{EdgeRelationKind, EdgeThresholdMode};

/// Default Markov weight cap leaving >= 50% live neural composition.
pub const DEFAULT_MARKOV_CAP: f32 = 0.50;
/// Hard ceiling for Witten-Bell Markov transition caps.
pub const MAX_MARKOV_CAP: f32 = 0.85;

/// A mined Cross-Portolan or Intra-Portolan `Edge (0xC1)` descriptor.
#[derive(Clone, Debug, PartialEq)]
pub struct MinedEdgeSplat {
    pub from_portolan_id: u64,
    pub from_splat_id: u64,
    pub to_portolan_id: u64,
    pub to_splat_id: u64,
    pub relation: EdgeRelationKind,
    pub threshold: EdgeThresholdMode,
    pub transition_prob: f32,
    pub rotor: Rotor4D,
    pub target_token_id: Option<u32>,
}

/// Pure-Rust miner accumulating unigram, bigram, and isolated-document token statistics.
#[derive(Clone, Debug, Default)]
pub struct DocumentEdgeMiner {
    pub total_tokens: u64,
    pub total_bigrams: u64,
    pub total_docs: u64,
    pub unigram_counts: BTreeMap<u32, u64>,
    pub bigram_counts: BTreeMap<u32, BTreeMap<u32, u64>>,
    /// Number of distinct predecessors `a` that transition to `b` (for continuation prior).
    pub distinct_predecessors: BTreeMap<u32, u64>,
    pub total_distinct_bigrams: u64,
}

impl DocumentEdgeMiner {
    pub fn new() -> Self {
        Self::default()
    }

    /// Ingests a single isolated document token sequence.
    /// No transitions are ever recorded across separate calls to `add_document`.
    pub fn add_document(&mut self, doc_tokens: &[u32]) {
        if doc_tokens.is_empty() {
            return;
        }
        self.total_docs += 1;
        for &tok in doc_tokens {
            *self.unigram_counts.entry(tok).or_insert(0) += 1;
            self.total_tokens += 1;
        }
        for win in doc_tokens.windows(2) {
            let a = win[0];
            let b = win[1];
            let entry = self.bigram_counts.entry(a).or_default();
            let count = entry.entry(b).or_insert(0);
            if *count == 0 {
                self.total_distinct_bigrams += 1;
                *self.distinct_predecessors.entry(b).or_insert(0) += 1;
            }
            *count += 1;
            self.total_bigrams += 1;
        }
    }

    /// Reads a raw little-endian `uint16` BPE token `.bin` file, splitting strictly on
    /// any ID in `eos_or_newline_ids` so unrelated documents never cross-link.
    /// Returns the number of tokens ingested (up to `max_tokens`).
    pub fn mine_uint16_bin_file(
        &mut self,
        bin_path: &Path,
        eos_or_newline_ids: &[u16],
        max_tokens: usize,
    ) -> Result<usize, String> {
        let bytes = fs::read(bin_path)
            .map_err(|e| format!("read uint16 bin {:?} failed: {e}", bin_path))?;
        let available_tokens = bytes.len() / 2;
        let limit = if max_tokens == 0 {
            available_tokens
        } else {
            available_tokens.min(max_tokens)
        };

        let mut current_doc: Vec<u32> = Vec::new();
        let mut consumed = 0usize;
        for i in 0..limit {
            let raw = u16::from_le_bytes([bytes[i * 2], bytes[i * 2 + 1]]);
            consumed += 1;
            if eos_or_newline_ids.contains(&raw) {
                if !current_doc.is_empty() {
                    self.add_document(&current_doc);
                    current_doc.clear();
                }
            } else {
                current_doc.push(raw as u32);
            }
        }
        if !current_doc.is_empty() {
            self.add_document(&current_doc);
        }
        Ok(consumed)
    }

    /// Continuation unigram probability `P_cont(b)` used as the Witten-Bell backoff distribution.
    #[inline]
    pub fn continuation_prob(&self, token_b: u32) -> f32 {
        if self.total_distinct_bigrams == 0 {
            if self.total_tokens == 0 {
                return 0.0;
            }
            return self.unigram_counts.get(&token_b).copied().unwrap_or(0) as f32
                / self.total_tokens as f32;
        }
        let pred = self.distinct_predecessors.get(&token_b).copied().unwrap_or(0) as f32;
        pred / self.total_distinct_bigrams as f32
    }

    /// Witten-Bell / continuation-smoothed Markov transition probability `P_WB(b | a)`.
    /// Formula:
    ///   `lambda(a) = c(a) / (c(a) + t(a))`
    ///   `P_WB(b | a) = lambda(a) * (c(a, b) / c(a)) + (1 - lambda(a)) * P_cont(b)`
    pub fn witten_bell_prob(&self, token_a: u32, token_b: u32) -> f32 {
        let Some(row) = self.bigram_counts.get(&token_a) else {
            return self.continuation_prob(token_b);
        };
        let c_a: u64 = row.values().sum();
        if c_a == 0 {
            return self.continuation_prob(token_b);
        }
        let t_a = row.len() as f32;
        let c_a_f = c_a as f32;
        let c_ab = row.get(&token_b).copied().unwrap_or(0) as f32;
        let lambda = c_a_f / (c_a_f + t_a);
        lambda * (c_ab / c_a_f) + (1.0 - lambda) * self.continuation_prob(token_b)
    }

    /// Returns the top-K Witten-Bell smoothed outgoing token transitions for `token_a`,
    /// capped individually at `markov_cap.clamp(0.0, MAX_MARKOV_CAP)`.
    pub fn top_witten_bell_transitions(
        &self,
        token_a: u32,
        top_k: usize,
        markov_cap: f32,
    ) -> Vec<(u32, f32)> {
        let cap = markov_cap.clamp(0.0, MAX_MARKOV_CAP);
        let Some(row) = self.bigram_counts.get(&token_a) else {
            return Vec::new();
        };
        let mut out: Vec<(u32, f32)> = row
            .keys()
            .map(|&b| (b, self.witten_bell_prob(token_a, b).min(cap)))
            .collect();
        out.sort_by(|x, y| y.1.total_cmp(&x.1).then_with(|| x.0.cmp(&y.0)));
        out.truncate(top_k);
        out
    }

    /// Computes a unit `Rotor4D` rotating in the bivector plane spanned by 4D points `a` and `b`.
    fn rotor_between_coords(a: [f64; 4], b: [f64; 4]) -> Rotor4D {
        // Wedge product a ^ b in Cl(4,0): [e12, e13, e14, e23, e24, e34]
        let mut comps = [
            a[0] * b[1] - a[1] * b[0],
            a[0] * b[2] - a[2] * b[0],
            a[0] * b[3] - a[3] * b[0],
            a[1] * b[2] - a[2] * b[1],
            a[1] * b[3] - a[3] * b[1],
            a[2] * b[3] - a[3] * b[2],
        ];
        let norm_sq: f64 = comps.iter().map(|v| v * v).sum();
        if norm_sq < 1e-12 {
            return Rotor4D::IDENTITY;
        }
        let scale = 0.25 / norm_sq.sqrt();
        for c in &mut comps {
            *c *= scale;
        }
        let comps_f32: [f32; 6] = [
            comps[0] as f32,
            comps[1] as f32,
            comps[2] as f32,
            comps[3] as f32,
            comps[4] as f32,
            comps[5] as f32,
        ];
        Rotor4D::exp_map(&Bivector4D {
            components: comps_f32,
            _pad: [0.0; 2],
        })
    }

    /// Mines typed `Edge (0xC1)` splats across a slice of semantic splat records:
    /// `(portolan_id, splat_id, coords_4d, utid, doc_tokens)`.
    pub fn mine_splat_edges(
        &self,
        splats: &[(u64, u64, [f64; 4], u32, Vec<u32>)],
        window_size: usize,
        min_ppmi: f32,
        max_edges_per_splat: usize,
        markov_cap: f32,
    ) -> Vec<MinedEdgeSplat> {
        let cap = markov_cap.clamp(0.0, MAX_MARKOV_CAP);
        let max_edges = max_edges_per_splat.max(1);
        let mut edges = Vec::new();
        if splats.is_empty() {
            return edges;
        }

        // Compute document-level token sets for PPMI across splat pairs.
        let mut doc_sets: Vec<BTreeSet<u32>> = Vec::with_capacity(splats.len());
        let mut token_df: BTreeMap<u32, usize> = BTreeMap::new();
        let n_docs = splats.len() as f32;
        for (_, _, _, _, toks) in splats {
            let set: BTreeSet<u32> = if window_size == 0 || toks.len() <= window_size {
                toks.iter().copied().collect()
            } else {
                toks.iter().take(window_size).copied().collect()
            };
            for &t in &set {
                *token_df.entry(t).or_insert(0) += 1;
            }
            doc_sets.push(set);
        }

        for (i, (from_p, from_s, from_c, from_utid, from_toks)) in splats.iter().enumerate() {
            let mut per_splat_count = 0usize;

            // 1. StochasticTransition edge(s) from Witten-Bell smoothed bigrams
            let seed_tok = from_toks.first().copied().unwrap_or(*from_utid);
            let wb_tops = self.top_witten_bell_transitions(seed_tok, 2.min(max_edges), cap);
            for (target_tok, prob) in wb_tops {
                if per_splat_count >= max_edges {
                    break;
                }
                edges.push(MinedEdgeSplat {
                    from_portolan_id: *from_p,
                    from_splat_id: *from_s,
                    to_portolan_id: *from_p,
                    to_splat_id: *from_s,
                    relation: EdgeRelationKind::StochasticTransition,
                    threshold: EdgeThresholdMode::Stochastic { temperature: 1.0 },
                    transition_prob: prob,
                    rotor: Rotor4D::IDENTITY,
                    target_token_id: Some(target_tok),
                });
                per_splat_count += 1;
            }

            if per_splat_count >= max_edges {
                continue;
            }

            // 2. Pairwise PPMI scoring -> intra-Portolan Associates & cross-Portolan Metaphor
            let mut scored_intra: Vec<(usize, f32)> = Vec::new();
            let mut scored_cross: Vec<(usize, f32)> = Vec::new();
            let set_i = &doc_sets[i];
            if set_i.is_empty() {
                continue;
            }

            for (j, (to_p, _, _, _, _)) in splats.iter().enumerate() {
                if i == j {
                    continue;
                }
                let set_j = &doc_sets[j];
                if set_j.is_empty() {
                    continue;
                }
                let mut best_ppmi = 0.0_f32;
                let mut shared = 0usize;
                for &t in set_i {
                    if set_j.contains(&t) {
                        shared += 1;
                        let df = token_df.get(&t).copied().unwrap_or(1) as f32;
                        let p_t = (df / n_docs).max(1e-6);
                        let ppmi = (1.0 / p_t).ln().max(0.0);
                        if ppmi > best_ppmi {
                            best_ppmi = ppmi;
                        }
                    }
                }
                if shared == 0 {
                    continue;
                }
                // Scale slightly by overlap richness while staying bounded
                let score = best_ppmi * (1.0 + (shared.saturating_sub(1) as f32).min(4.0) * 0.1);
                if score >= min_ppmi {
                    if *to_p == *from_p {
                        scored_intra.push((j, score));
                    } else {
                        scored_cross.push((j, score));
                    }
                }
            }

            scored_intra.sort_by(|a, b| b.1.total_cmp(&a.1));
            scored_cross.sort_by(|a, b| b.1.total_cmp(&a.1));

            for (j, score) in scored_intra {
                if per_splat_count >= max_edges {
                    break;
                }
                let (to_p, to_s, to_c, to_utid, _) = &splats[j];
                let prob = (score / (score + 2.0)).clamp(0.05, cap);
                edges.push(MinedEdgeSplat {
                    from_portolan_id: *from_p,
                    from_splat_id: *from_s,
                    to_portolan_id: *to_p,
                    to_splat_id: *to_s,
                    relation: EdgeRelationKind::Associates,
                    threshold: EdgeThresholdMode::Gated {
                        min_activation: 0.25,
                    },
                    transition_prob: prob,
                    rotor: Self::rotor_between_coords(*from_c, *to_c),
                    target_token_id: Some(*to_utid),
                });
                per_splat_count += 1;
            }

            for (j, score) in scored_cross {
                if per_splat_count >= max_edges {
                    break;
                }
                let (to_p, to_s, to_c, to_utid, _) = &splats[j];
                let prob = (score / (score + 2.5)).clamp(0.05, cap);
                edges.push(MinedEdgeSplat {
                    from_portolan_id: *from_p,
                    from_splat_id: *from_s,
                    to_portolan_id: *to_p,
                    to_splat_id: *to_s,
                    relation: EdgeRelationKind::Metaphor,
                    threshold: EdgeThresholdMode::Metaphorical {
                        min_analogy_resonance: 0.35,
                        allow_cross_stratum: true,
                    },
                    transition_prob: prob,
                    rotor: Self::rotor_between_coords(*from_c, *to_c),
                    target_token_id: Some(*to_utid),
                });
                per_splat_count += 1;
            }
        }

        edges
    }

    /// Exports top-K Witten-Bell smoothed token transition priors to a JSON file.
    /// Returns the number of source tokens written.
    pub fn export_token_priors_json(&self, path: &Path, top_k: usize) -> Result<usize, String> {
        let mut json = String::new();
        json.push_str("{\n");
        json.push_str("  \"format\": \"T13GRACE_EDGE_PRIORS_V1\",\n");
        json.push_str(&format!("  \"total_docs\": {},\n", self.total_docs));
        json.push_str(&format!("  \"total_tokens\": {},\n", self.total_tokens));
        json.push_str(&format!("  \"total_bigrams\": {},\n", self.total_bigrams));
        json.push_str("  \"priors\": {\n");

        let mut written = 0usize;
        let total_keys = self.bigram_counts.len();
        for (idx, &tok_a) in self.bigram_counts.keys().enumerate() {
            let tops = self.top_witten_bell_transitions(tok_a, top_k, DEFAULT_MARKOV_CAP);
            let entries: Vec<String> = tops
                .iter()
                .map(|(b, p)| format!("[{b}, {:.6}]", p))
                .collect();
            let comma = if idx + 1 < total_keys { "," } else { "" };
            json.push_str(&format!("    \"{tok_a}\": [{}]{comma}\n", entries.join(", ")));
            written += 1;
        }
        json.push_str("  }\n}\n");

        fs::write(path, json).map_err(|e| format!("write token priors {:?} failed: {e}", path))?;
        Ok(written)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::splats::{decode_edge_splat_payload, encode_edge_splat_payload, StructuralSplatKind};
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn zero_cross_document_transition_leakage_and_bin_splitting() {
        let mut miner = DocumentEdgeMiner::new();
        miner.add_document(&[10, 11, 12]);
        miner.add_document(&[20, 21, 22]);

        // No edge from end of doc 1 (12) to start of doc 2 (20).
        assert!(miner
            .bigram_counts
            .get(&12)
            .and_then(|r| r.get(&20))
            .is_none());
        assert_eq!(miner.bigram_counts.get(&10).unwrap().get(&11), Some(&1));

        // Verify uint16 .bin file delimiter splitting.
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("t13_edge_miner_{nonce}.bin"));
        let raw_ids: [u16; 7] = [1, 2, 0, 3, 4, 5, 0];
        let mut bytes = Vec::with_capacity(raw_ids.len() * 2);
        for id in raw_ids {
            bytes.extend_from_slice(&id.to_le_bytes());
        }
        fs::write(&path, bytes).unwrap();

        let mut bin_miner = DocumentEdgeMiner::new();
        let consumed = bin_miner.mine_uint16_bin_file(&path, &[0], 100).unwrap();
        let _ = fs::remove_file(&path);

        assert_eq!(consumed, 7);
        assert_eq!(bin_miner.total_docs, 2);
        assert!(bin_miner
            .bigram_counts
            .get(&2)
            .and_then(|r| r.get(&3))
            .is_none());
    }

    #[test]
    fn witten_bell_normalization_and_cap() {
        let mut miner = DocumentEdgeMiner::new();
        miner.add_document(&[1, 2, 1, 2, 1, 2, 1, 3]);
        miner.add_document(&[4, 2, 5, 3]);

        let p_sum: f32 = [2u32, 3, 4, 5]
            .iter()
            .map(|&b| miner.witten_bell_prob(1, b))
            .sum();
        assert!(p_sum > 0.0 && p_sum <= 1.05);

        let capped = miner.top_witten_bell_transitions(1, 5, 0.50);
        assert!(!capped.is_empty());
        for (_, p) in capped {
            assert!(p <= 0.50 + 1e-6);
        }
    }

    #[test]
    fn ppmi_generates_intra_and_cross_portolan_edges() {
        let mut miner = DocumentEdgeMiner::new();
        miner.add_document(&[100, 101, 102]);
        miner.add_document(&[100, 101, 103]);
        miner.add_document(&[100, 104, 105]);

        let splats = vec![
            (1, 10, [1.0, 0.0, 0.0, 0.0], 100, vec![100, 101, 102]),
            (1, 11, [1.2, 0.1, 0.0, 0.0], 101, vec![100, 101, 103]),
            (2, 20, [0.0, 1.0, 0.0, 2.0], 104, vec![100, 101, 105]),
            (3, 30, [0.0, 0.0, 1.0, 4.0], 200, vec![200, 201, 202]),
        ];
        let edges = miner.mine_splat_edges(&splats, 8, 0.1, 6, 0.50);
        assert!(edges
            .iter()
            .any(|e| e.relation == EdgeRelationKind::StochasticTransition));
        assert!(edges
            .iter()
            .any(|e| e.relation == EdgeRelationKind::Associates));
        assert!(edges
            .iter()
            .any(|e| e.relation == EdgeRelationKind::Metaphor));
    }

    #[test]
    fn edge_splat_payload_round_trips_80_bytes() {
        let rotor = Rotor4D::exp_map(&Bivector4D {
            components: [0.1, -0.2, 0.05, 0.0, 0.15, -0.1],
            _pad: [0.0; 2],
        });
        let encoded = encode_edge_splat_payload(
            7,
            42,
            19,
            99,
            EdgeRelationKind::Metaphor,
            EdgeThresholdMode::Metaphorical {
                min_analogy_resonance: 0.35,
                allow_cross_stratum: true,
            },
            0.42,
            &rotor,
            Some(1234),
        );
        assert_eq!(encoded.len(), 80);

        let decoded = decode_edge_splat_payload(&encoded).expect("valid 80B edge payload");
        match decoded {
            StructuralSplatKind::Edge {
                from_portolan_id,
                from_splat_id,
                to_portolan_id,
                to_splat_id,
                relation,
                threshold,
                transition_prob,
                rotor: r_dec,
                target_token_id,
            } => {
                assert_eq!(from_portolan_id, 7);
                assert_eq!(from_splat_id, 42);
                assert_eq!(to_portolan_id, 19);
                assert_eq!(to_splat_id, 99);
                assert_eq!(relation, EdgeRelationKind::Metaphor);
                assert_eq!(
                    threshold,
                    EdgeThresholdMode::Metaphorical {
                        min_analogy_resonance: 0.35,
                        allow_cross_stratum: true,
                    }
                );
                assert!((transition_prob - 0.42).abs() < 1e-6);
                assert!((r_dec.scalar - rotor.scalar).abs() < 1e-6);
                assert_eq!(target_token_id, Some(1234));
            }
            _ => panic!("expected Edge"),
        }
    }
}
