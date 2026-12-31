//! Developmental math generator (T1 counting/addition -> T4 induction proofs).

use super::record::CurriculumRecord;
use super::Rng;

const WORDS: &[&str] = &[
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen",
];

fn num_word(n: i64) -> String {
    if n >= 0 && (n as usize) < WORDS.len() {
        WORDS[n as usize].to_string()
    } else {
        n.to_string()
    }
}

pub fn generate_math(per_tier: usize, rng: &mut Rng) -> Vec<CurriculumRecord> {
    let mut recs = Vec::new();
    // T1: counting & single-digit addition (numeric + word form, grouped for 1..=10)
    for i in 0..per_tier {
        if i < 10 {
            let n = i + 1;
            recs.push(CurriculumRecord {
                id: format!("math_t1_{i}"),
                tier: 1,
                domain: "math".to_string(),
                modality: "symbolic".to_string(),
                group_id: Some(format!("num_{n}")),
                text: format!("Count: {n} ({}).", num_word(n as i64)),
                asset: None,
                content_tag: "plain_text/math_arith/utf8".to_string(),
                source: "curriculum_v0a3::math_gen".to_string(),
            });
        } else {
            let a = (rng.next_u64() % 10) as i64;
            let b = (rng.next_u64() % 10) as i64;
            let s = a + b;
            let gid = if (1..=10).contains(&s) {
                Some(format!("num_{s}"))
            } else {
                None
            };
            recs.push(CurriculumRecord {
                id: format!("math_t1_{i}"),
                tier: 1,
                domain: "math".to_string(),
                modality: "symbolic".to_string(),
                group_id: gid,
                text: format!("{a} + {b} = {s} ({} plus {} is {}).", num_word(a), num_word(b), num_word(s)),
                asset: None,
                content_tag: "plain_text/math_arith/utf8".to_string(),
                source: "curriculum_v0a3::math_gen".to_string(),
            });
        }
    }
    // T2: subtraction, multiplication, division with remainder
    for i in 0..per_tier {
        let a = (rng.next_u64() % 20 + 2) as i64;
        let b = (rng.next_u64() % 9 + 1) as i64;
        let text = match i % 3 {
            0 => format!("{a} - {b} = {}", a - b),
            1 => format!("{a} * {b} = {}", a * b),
            _ => format!("{a} / {b} = {} remainder {}", a / b, a % b),
        };
        recs.push(CurriculumRecord {
            id: format!("math_t2_{i}"),
            tier: 2,
            domain: "math".to_string(),
            modality: "symbolic".to_string(),
            group_id: None,
            text,
            asset: None,
            content_tag: "plain_text/math_arith/utf8".to_string(),
            source: "curriculum_v0a3::math_gen".to_string(),
        });
    }
    // T3: linear equations & distributive law
    for i in 0..per_tier {
        let x = (rng.next_u64() % 12 + 1) as i64;
        let m = (rng.next_u64() % 6 + 2) as i64;
        let c = (rng.next_u64() % 10) as i64;
        let y = m * x + c;
        let text = if i % 2 == 0 {
            format!("Solve {m}x + {c} = {y}. Subtract {c}: {m}x = {}. Divide by {m}: x = {x}.", y - c)
        } else {
            let d = (rng.next_u64() % 5 + 1) as i64;
            format!("Distribute {m} * ({x} + {d}) = {} + {} = {}.", m * x, m * d, m * (x + d))
        };
        recs.push(CurriculumRecord {
            id: format!("math_t3_{i}"),
            tier: 3,
            domain: "math".to_string(),
            modality: "symbolic".to_string(),
            group_id: None,
            text,
            asset: None,
            content_tag: "plain_text/math_algebra/utf8".to_string(),
            source: "curriculum_v0a3::math_gen".to_string(),
        });
    }
    // T4: simple induction / identity proofs
    for i in 0..per_tier {
        let n = (rng.next_u64() % 10 + 1) as i64;
        let rhs = n * (n + 1) / 2;
        recs.push(CurriculumRecord {
            id: format!("math_t4_{i}"),
            tier: 4,
            domain: "math".to_string(),
            modality: "symbolic".to_string(),
            group_id: None,
            text: format!(
                "Proof (sum identity for n={n}): Base n=1 gives 1 = 1*2/2. Step: assume sum(k) = k(k+1)/2; add (k+1) to get (k+1)(k+2)/2. Check n={n}: sum = {rhs}."
            ),
            asset: None,
            content_tag: "plain_text/math_proof/utf8".to_string(),
            source: "curriculum_v0a3::math_gen".to_string(),
        });
    }
    recs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn math_generates_all_four_tiers_deterministically() {
        let mut r1 = Rng::new(42);
        let mut r2 = Rng::new(42);
        let a = generate_math(12, &mut r1);
        let b = generate_math(12, &mut r2);
        assert_eq!(a.len(), 48);
        assert_eq!(a, b);
        assert_eq!(a[2].group_id.as_deref(), Some("num_3"));
    }
}
