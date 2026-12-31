//! Zero-dependency Contrastive Language Model boosters for Grace.
//!
//! Covers:
//!   1. Plausibility-masked DoLa / Contrastive Decoding across `upthink` loops
//!   2. Context-Contrastive Guidance (Text CFG) for Portolan/Grassmann frames
//!   3. Contrastive Search degeneration penalty (anti-repetition)
//!   4. SimCTG isotropy margin loss (anti-collapse)
//!   5. Reference-free SimPO preference loss for Stage B verifier pairs

fn softmax_f32(logits: &[f32]) -> Vec<f32> {
    let mut max_v = f32::NEG_INFINITY;
    for &v in logits {
        if v.is_finite() && v > max_v {
            max_v = v;
        }
    }
    if !max_v.is_finite() {
        return vec![0.0; logits.len()];
    }
    let mut exps = Vec::with_capacity(logits.len());
    let mut sum = 0.0_f32;
    for &v in logits {
        let e = if v.is_finite() {
            (v - max_v).clamp(-80.0, 0.0).exp()
        } else {
            0.0
        };
        exps.push(e);
        sum += e;
    }
    if sum > 0.0 {
        for e in &mut exps {
            *e /= sum;
        }
    }
    exps
}

fn cosine_f32(a: &[f32], b: &[f32]) -> f32 {
    let mut dot = 0.0_f32;
    let mut na = 0.0_f32;
    let mut nb = 0.0_f32;
    for (&x, &y) in a.iter().zip(b.iter()) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    let denom = (na * nb).sqrt();
    if denom > 1e-12 {
        dot / denom
    } else {
        0.0
    }
}

/// Plausibility-masked DoLa / Contrastive Decoding logits:
/// `l_CD(y) = l_deep(y) - alpha * l_shallow(y)` for tokens with `p_deep(y) >= beta * max(p_deep)`.
pub fn contrastive_decode_logits(
    deep_logits: &[f32],
    shallow_logits: &[f32],
    alpha: f32,
    beta: f32,
) -> Vec<f32> {
    let p_deep = softmax_f32(deep_logits);
    let max_p = p_deep.iter().copied().fold(0.0_f32, f32::max);
    let cutoff = beta * max_p;
    let mut out = vec![f32::NEG_INFINITY; deep_logits.len()];
    for i in 0..deep_logits.len().min(shallow_logits.len()) {
        if p_deep[i] >= cutoff {
            out[i] = deep_logits[i] - alpha * shallow_logits[i];
        }
    }
    out
}

/// Context-Contrastive Guidance (Text CFG): `unguided + guidance_scale * (guided - unguided)`.
pub fn context_cfg_logits(
    guided_logits: &[f32],
    unguided_logits: &[f32],
    guidance_scale: f32,
) -> Vec<f32> {
    guided_logits
        .iter()
        .zip(unguided_logits.iter())
        .map(|(&g, &u)| u + guidance_scale * (g - u))
        .collect()
}

/// Selects the token maximizing `(1 - alpha) * p(y) - alpha * max_cos(h_y, h_history)`.
pub fn contrastive_search_select(
    probs: &[f32],
    candidate_hidden: &[&[f32]],
    history_hidden: &[&[f32]],
    alpha: f32,
    top_k: usize,
) -> (usize, f32) {
    let mut indices: Vec<usize> = (0..probs.len()).collect();
    indices.sort_by(|&a, &b| probs[b].partial_cmp(&probs[a]).unwrap_or(std::cmp::Ordering::Equal));
    indices.truncate(top_k.min(probs.len()));

    if history_hidden.is_empty() {
        let best = indices.first().copied().unwrap_or(0);
        return (best, probs.get(best).copied().unwrap_or(0.0));
    }

    let mut best_idx = indices[0];
    let mut best_score = f32::NEG_INFINITY;
    for &idx in &indices {
        let h_y = candidate_hidden[idx];
        let max_cos = history_hidden
            .iter()
            .map(|h_prev| cosine_f32(h_y, h_prev))
            .fold(f32::NEG_INFINITY, f32::max);
        let score = (1.0 - alpha) * probs[idx] - alpha * max_cos;
        if score > best_score {
            best_score = score;
            best_idx = idx;
        }
    }
    (best_idx, best_score)
}

/// SimCTG isotropy margin loss: mean off-diagonal `max(0, cos(h_i, h_j) - (1 - margin))`.
pub fn simctg_isotropy_loss(hidden_states: &[&[f32]], margin: f32) -> f32 {
    let n = hidden_states.len();
    if n < 2 {
        return 0.0;
    }
    let thresh = 1.0 - margin;
    let mut sum = 0.0_f32;
    let mut count = 0usize;
    for i in 0..n {
        for j in 0..n {
            if i == j {
                continue;
            }
            let c = cosine_f32(hidden_states[i], hidden_states[j]);
            sum += (c - thresh).max(0.0);
            count += 1;
        }
    }
    sum / (count as f32)
}

/// Reference-free SimPO preference loss: `-log sigmoid(beta * (r_w - r_l) - gamma)`.
pub fn simpo_preference_loss(
    winner_logp: f32,
    loser_logp: f32,
    winner_len: usize,
    loser_len: usize,
    beta: f32,
    gamma: f32,
) -> f32 {
    let rw = winner_logp / (winner_len.max(1) as f32);
    let rl = loser_logp / (loser_len.max(1) as f32);
    let z = beta * (rw - rl) - gamma;
    if z >= 0.0 {
        (-z).exp().ln_1p()
    } else {
        -z + z.exp().ln_1p()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dola_promotes_lore_token_and_masks_garbage() {
        let deep = [3.2_f32, 3.0, -5.0, -6.0];
        let shallow = [4.0_f32, 0.2, -10.0, -10.0];
        let cd = contrastive_decode_logits(&deep, &shallow, 0.8, 0.1);
        assert!(cd[2].is_infinite() && cd[2].is_sign_negative());
        assert!(cd[3].is_infinite() && cd[3].is_sign_negative());
        assert!(cd[1] > cd[0]);
    }

    #[test]
    fn context_cfg_amplifies_aligned_token() {
        let unguided = [2.0_f32, 2.0, 1.0];
        let guided = [2.0_f32, 3.5, 0.5];
        let cfg = context_cfg_logits(&guided, &unguided, 1.5);
        assert!(cfg[1] > guided[1]);
        assert!(cfg[1] > cfg[0] && cfg[1] > cfg[2]);
    }

    #[test]
    fn contrastive_search_avoids_repetition() {
        let probs = [0.45_f32, 0.40, 0.15];
        let h0 = [1.0_f32, 0.0, 0.0, 0.0];
        let h1 = [0.0_f32, 1.0, 0.0, 0.0];
        let h2 = [0.0_f32, 0.0, 1.0, 0.0];
        let cands: [&[f32]; 3] = [&h0, &h1, &h2];
        let hist: [&[f32]; 1] = [&h0];
        let (idx, _score) = contrastive_search_select(&probs, &cands, &hist, 0.6, 3);
        assert_eq!(idx, 1);
    }

    #[test]
    fn simctg_distinguishes_collapsed_vs_orthogonal() {
        let c = [1.0_f32; 8];
        let collapsed: [&[f32]; 4] = [&c, &c, &c, &c];
        let e0 = [1.0_f32, 0.0, 0.0, 0.0];
        let e1 = [0.0_f32, 1.0, 0.0, 0.0];
        let e2 = [0.0_f32, 0.0, 1.0, 0.0];
        let e3 = [0.0_f32, 0.0, 0.0, 1.0];
        let orth: [&[f32]; 4] = [&e0, &e1, &e2, &e3];
        assert!(simctg_isotropy_loss(&collapsed, 0.5) > 0.45);
        assert_eq!(simctg_isotropy_loss(&orth, 0.5), 0.0);
    }

    #[test]
    fn simpo_orders_winner_below_inverted_loser() {
        let good = simpo_preference_loss(-10.0, -35.0, 10, 10, 2.0, 0.5);
        let bad = simpo_preference_loss(-35.0, -10.0, 10, 10, 2.0, 0.5);
        assert!(good < 0.1, "good={good}");
        assert!(bad > 2.0, "bad={bad}");
    }
}
