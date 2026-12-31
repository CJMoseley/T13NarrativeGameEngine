//! Grace `v0.a.3` synchronized developmental multimodal curriculum builder.

pub mod audio_gen;
pub mod code_gen;
pub mod math_gen;
pub mod record;
pub mod shape_gen;
pub mod spatial_gen;
pub mod text_extract;
pub mod voice_filler;

use std::collections::BTreeMap;
use std::fs;
use std::ops::RangeInclusive;
use std::path::PathBuf;

use record::CurriculumRecord;

pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Self(seed.max(1))
    }

    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
}

#[derive(Clone, Debug)]
pub struct V0a3Config {
    pub out_dir: PathBuf,
    pub text_roots: Vec<PathBuf>,
    pub per_tier: usize,
    pub tiers: RangeInclusive<u8>,
    pub seed: u64,
}

#[derive(Clone, Debug, Default)]
pub struct V0a3Summary {
    pub counts: BTreeMap<(u8, String), usize>,
}

pub fn build_v0a3_curriculum(cfg: &V0a3Config) -> Result<V0a3Summary, String> {
    fs::create_dir_all(&cfg.out_dir).map_err(|e| e.to_string())?;
    let mut rng = Rng::new(cfg.seed);
    let mut all: Vec<CurriculumRecord> = Vec::new();

    all.extend(text_extract::ingest_text_roots(&cfg.text_roots, cfg.per_tier));
    all.extend(math_gen::generate_math(cfg.per_tier, &mut rng));
    all.extend(code_gen::generate_code(cfg.per_tier));
    all.extend(shape_gen::generate_vision_shapes(&cfg.out_dir, cfg.per_tier, &mut rng)?);
    all.extend(audio_gen::generate_audio(&cfg.out_dir, cfg.per_tier)?);
    all.extend(spatial_gen::generate_spatial_scenes(&cfg.out_dir, cfg.per_tier, &mut rng)?);

    let mut buckets: BTreeMap<(u8, String), Vec<CurriculumRecord>> = BTreeMap::new();
    for rec in all {
        if !cfg.tiers.contains(&rec.tier) {
            continue;
        }
        buckets.entry((rec.tier, rec.domain.clone())).or_default().push(rec);
    }

    let mut summary = V0a3Summary::default();
    let mut manifest = String::from("{\"counts\":[");
    let mut first = true;
    for ((tier, domain), recs) in buckets {
        let dir = cfg.out_dir.join(format!("tier_{tier}"));
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let mut body = String::new();
        for r in &recs {
            body.push_str(&r.to_json_line());
            body.push('\n');
        }
        fs::write(dir.join(format!("{domain}.jsonl")), body).map_err(|e| e.to_string())?;
        summary.counts.insert((tier, domain.clone()), recs.len());
        if !first {
            manifest.push(',');
        }
        first = false;
        manifest.push_str(&format!(
            "{{\"tier\":{tier},\"domain\":\"{domain}\",\"count\":{}}}",
            recs.len()
        ));
    }
    manifest.push_str("]}");
    fs::write(cfg.out_dir.join("manifest.json"), manifest).map_err(|e| e.to_string())?;
    Ok(summary)
}
