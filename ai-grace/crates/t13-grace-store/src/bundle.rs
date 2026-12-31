//! Atomic Manifold Bundle Export/Import (`T13BNDL1`):
//! - Supports `Semantic (0xA1)`, **`PureMetric (0x91)`** (fixing PWCA omission),
//!   `Anchor`, `Boundary`, `Void`, `Velocity`, 48-byte `CascadingReferentPyramid`,
//!   and `SPEC_01 §4.2` per-splat provenance.
//! - Enforces **complete transitive Portolan reference closure** (`validate_bundle_closure`).
//! - Verifies CRC-32 integrity and commits via atomic temp-file -> rename.

use std::collections::HashSet;
use std::fs;
use std::path::Path;

use crate::crc32::crc32_ieee;
use crate::paged::{read_paged_artifact, write_paged_artifact, PagedArtifactManifest};

const BUNDLE_MAGIC: &[u8; 8] = b"T13BNDL1";

#[repr(u8)]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum BundleSplatType {
    Anchor = 0x01,
    Boundary = 0x02,
    Void = 0x03,
    Velocity = 0x04,
    PureMetric = 0x91,
    Semantic = 0xA1,
    ContextRegion = 0xB1,
    Edge = 0xC1,
}

impl BundleSplatType {
    fn from_u8(v: u8) -> Result<Self, String> {
        match v {
            0x01 => Ok(Self::Anchor),
            0x02 => Ok(Self::Boundary),
            0x03 => Ok(Self::Void),
            0x04 => Ok(Self::Velocity),
            0x91 => Ok(Self::PureMetric),
            0xA1 => Ok(Self::Semantic),
            0xB1 => Ok(Self::ContextRegion),
            0xC1 => Ok(Self::Edge),
            other => Err(format!("Unknown BundleSplatType 0x{other:02X}")),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct BundlePortolanRecord {
    pub shard_id: u32,
    pub portolan_id: u64,
    pub coords: [f64; 4],
    pub stacking_axis: u8,
    pub shared_dim_id: u32,
    pub referenced_portolans: Vec<u64>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct BundleSplatRecord {
    pub splat_id: u64,
    pub owner_portolan_id: u64,
    pub splat_type: BundleSplatType,
    pub revision_id: u32,
    pub parent_revision_id: u32,
    pub scope: u8,
    /// Packed `SplatContentTag` (`[file_type, language, encoding, flags]`), persisted in v2+.
    pub content_tag: [u8; 4],
    pub creator: String,
    /// Exact 48-byte (6 x u64) 6-ring cascading referent pyramid payload.
    pub cascading_rings: [u64; 6],
    /// Raw typed payload (e.g. 16 f32 Clifford blades for PureMetric, polar+UTID for Semantic).
    pub payload: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ManifoldBundle {
    pub format_version: u32,
    pub portolans: Vec<BundlePortolanRecord>,
    pub splats: Vec<BundleSplatRecord>,
}

/// Strictly validates transitive Portolan reference closure (no dangling IDs).
pub fn validate_bundle_closure(bundle: &ManifoldBundle) -> Result<(), String> {
    let mut ids = HashSet::new();
    for p in &bundle.portolans {
        if !ids.insert(p.portolan_id) {
            return Err(format!("Duplicate portolan_id {}", p.portolan_id));
        }
        if p.stacking_axis >= 4 {
            return Err(format!("Invalid stacking_axis {}", p.stacking_axis));
        }
        if !p.coords.iter().all(|c| c.is_finite()) {
            return Err(format!("Non-finite coords in portolan {}", p.portolan_id));
        }
    }
    for p in &bundle.portolans {
        for &ref_id in &p.referenced_portolans {
            if !ids.contains(&ref_id) {
                return Err(format!(
                    "Reference closure violation: portolan {} references missing portolan {}",
                    p.portolan_id, ref_id
                ));
            }
        }
    }
    for s in &bundle.splats {
        if !ids.contains(&s.owner_portolan_id) {
            return Err(format!(
                "Reference closure violation: splat {} references missing owner portolan {}",
                s.splat_id, s.owner_portolan_id
            ));
        }
    }
    Ok(())
}

pub fn encode_manifold_bundle_bytes(bundle: &ManifoldBundle) -> Result<Vec<u8>, String> {
    validate_bundle_closure(bundle)?;
    let mut buf = Vec::new();
    buf.extend_from_slice(BUNDLE_MAGIC);
    buf.extend_from_slice(&bundle.format_version.to_le_bytes());
    buf.extend_from_slice(&(bundle.portolans.len() as u32).to_le_bytes());
    for p in &bundle.portolans {
        buf.extend_from_slice(&p.shard_id.to_le_bytes());
        buf.extend_from_slice(&p.portolan_id.to_le_bytes());
        for &c in &p.coords {
            buf.extend_from_slice(&c.to_le_bytes());
        }
        buf.push(p.stacking_axis);
        buf.extend_from_slice(&p.shared_dim_id.to_le_bytes());
        buf.extend_from_slice(&(p.referenced_portolans.len() as u32).to_le_bytes());
        for &r in &p.referenced_portolans {
            buf.extend_from_slice(&r.to_le_bytes());
        }
    }
    buf.extend_from_slice(&(bundle.splats.len() as u32).to_le_bytes());
    for s in &bundle.splats {
        buf.extend_from_slice(&s.splat_id.to_le_bytes());
        buf.extend_from_slice(&s.owner_portolan_id.to_le_bytes());
        buf.push(s.splat_type as u8);
        buf.extend_from_slice(&s.revision_id.to_le_bytes());
        buf.extend_from_slice(&s.parent_revision_id.to_le_bytes());
        buf.push(s.scope);
        if bundle.format_version >= 3 {
            buf.extend_from_slice(&s.content_tag);
        }
        let cbytes = s.creator.as_bytes();
        buf.extend_from_slice(&(cbytes.len() as u32).to_le_bytes());
        buf.extend_from_slice(cbytes);
        for &ring in &s.cascading_rings {
            buf.extend_from_slice(&ring.to_le_bytes());
        }
        buf.extend_from_slice(&(s.payload.len() as u32).to_le_bytes());
        buf.extend_from_slice(&s.payload);
    }

    let crc = crc32_ieee(&buf);
    buf.extend_from_slice(&crc.to_le_bytes());
    Ok(buf)
}

pub fn export_manifold_bundle(path: &Path, bundle: &ManifoldBundle) -> Result<u32, String> {
    let buf = encode_manifold_bundle_bytes(bundle)?;
    let crc = u32::from_le_bytes(buf[buf.len() - 4..].try_into().unwrap());

    let tmp = path.with_extension("t13bndl.tmp");
    fs::write(&tmp, &buf).map_err(|e| format!("write bundle tmp failed: {e}"))?;
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp, path).map_err(|e| format!("atomic bundle rename failed: {e}"))?;
    Ok(crc)
}

/// Exports a `ManifoldBundle` as a GitHub-safe paged directory (`manifest.t13bndl.json` + `pages/`).
pub fn export_paged_manifold_bundle(
    dir: &Path,
    bundle: &ManifoldBundle,
    page_size_bytes: usize,
) -> Result<PagedArtifactManifest, String> {
    let bytes = encode_manifold_bundle_bytes(bundle)?;
    write_paged_artifact(
        dir,
        "manifest.t13bndl.json",
        "manifold_bundle",
        "T13BNDL1",
        &bytes,
        page_size_bytes,
    )
}

pub fn import_paged_manifold_bundle(dir_or_manifest: &Path) -> Result<ManifoldBundle, String> {
    let manifest_path = if dir_or_manifest.is_dir() {
        dir_or_manifest.join("manifest.t13bndl.json")
    } else {
        dir_or_manifest.to_path_buf()
    };
    let (_, raw) = read_paged_artifact(&manifest_path)?;
    decode_manifold_bundle_bytes(&raw)
}

pub fn import_manifold_bundle(path: &Path) -> Result<ManifoldBundle, String> {
    let raw = fs::read(path).map_err(|e| format!("read bundle failed: {e}"))?;
    decode_manifold_bundle_bytes(&raw)
}

pub fn decode_manifold_bundle_bytes(raw: &[u8]) -> Result<ManifoldBundle, String> {
    if raw.len() < 20 || &raw[0..8] != BUNDLE_MAGIC {
        return Err("Invalid manifold bundle magic".into());
    }
    let data_len = raw.len() - 4;
    let stored_crc = u32::from_le_bytes(raw[data_len..].try_into().unwrap());
    if crc32_ieee(&raw[..data_len]) != stored_crc {
        return Err("Manifold bundle CRC-32 mismatch".into());
    }

    let mut pos = 8usize;
    let read_u32 = |p: &mut usize| -> Result<u32, String> {
        if *p + 4 > data_len {
            return Err("Truncated u32".into());
        }
        let v = u32::from_le_bytes(raw[*p..*p + 4].try_into().unwrap());
        *p += 4;
        Ok(v)
    };
    let read_u64 = |p: &mut usize| -> Result<u64, String> {
        if *p + 8 > data_len {
            return Err("Truncated u64".into());
        }
        let v = u64::from_le_bytes(raw[*p..*p + 8].try_into().unwrap());
        *p += 8;
        Ok(v)
    };
    let read_u8 = |p: &mut usize| -> Result<u8, String> {
        if *p + 1 > data_len {
            return Err("Truncated u8".into());
        }
        let v = raw[*p];
        *p += 1;
        Ok(v)
    };

    let format_version = read_u32(&mut pos)?;
    let p_count = read_u32(&mut pos)? as usize;
    let mut portolans = Vec::with_capacity(p_count);
    for _ in 0..p_count {
        let shard_id = read_u32(&mut pos)?;
        let portolan_id = read_u64(&mut pos)?;
        let mut coords = [0.0_f64; 4];
        for c in &mut coords {
            *c = f64::from_bits(read_u64(&mut pos)?);
        }
        let stacking_axis = read_u8(&mut pos)?;
        let shared_dim_id = read_u32(&mut pos)?;
        let r_count = read_u32(&mut pos)? as usize;
        let mut referenced_portolans = Vec::with_capacity(r_count);
        for _ in 0..r_count {
            referenced_portolans.push(read_u64(&mut pos)?);
        }
        portolans.push(BundlePortolanRecord {
            shard_id,
            portolan_id,
            coords,
            stacking_axis,
            shared_dim_id,
            referenced_portolans,
        });
    }

    let s_count = read_u32(&mut pos)? as usize;
    let mut splats = Vec::with_capacity(s_count);
    for _ in 0..s_count {
        let splat_id = read_u64(&mut pos)?;
        let owner_portolan_id = read_u64(&mut pos)?;
        let splat_type = BundleSplatType::from_u8(read_u8(&mut pos)?)?;
        let revision_id = read_u32(&mut pos)?;
        let parent_revision_id = read_u32(&mut pos)?;
        let scope = read_u8(&mut pos)?;
        let content_tag = if format_version >= 3 {
            [
                read_u8(&mut pos)?,
                read_u8(&mut pos)?,
                read_u8(&mut pos)?,
                read_u8(&mut pos)?,
            ]
        } else {
            [0, 0, 0, 0]
        };
        let clen = read_u32(&mut pos)? as usize;
        if pos + clen > data_len {
            return Err("Truncated creator string".into());
        }
        let creator = String::from_utf8(raw[pos..pos + clen].to_vec())
            .map_err(|e| format!("Invalid UTF-8 creator: {e}"))?;
        pos += clen;
        let mut cascading_rings = [0u64; 6];
        for r in &mut cascading_rings {
            *r = read_u64(&mut pos)?;
        }
        let plen = read_u32(&mut pos)? as usize;
        if pos + plen > data_len {
            return Err("Truncated splat payload".into());
        }
        let payload = raw[pos..pos + plen].to_vec();
        pos += plen;
        splats.push(BundleSplatRecord {
            splat_id,
            owner_portolan_id,
            splat_type,
            revision_id,
            parent_revision_id,
            scope,
            content_tag,
            creator,
            cascading_rings,
            payload,
        });
    }

    let bundle = ManifoldBundle {
        format_version,
        portolans,
        splats,
    };
    validate_bundle_closure(&bundle)?;
    Ok(bundle)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn atomic_bundle_round_trip_with_pure_metric_and_closure_check() {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("t13_bundle_{nonce}.t13bndl"));

        let bundle = ManifoldBundle {
            format_version: 3,
            portolans: vec![
                BundlePortolanRecord {
                    shard_id: 0,
                    portolan_id: 1,
                    coords: [0.0, 0.0, 0.0, 0.0],
                    stacking_axis: 3,
                    shared_dim_id: 3,
                    referenced_portolans: vec![2],
                },
                BundlePortolanRecord {
                    shard_id: 0,
                    portolan_id: 2,
                    coords: [0.0, 0.0, 0.0, 4.0],
                    stacking_axis: 3,
                    shared_dim_id: 3,
                    referenced_portolans: vec![1],
                },
            ],
            splats: vec![BundleSplatRecord {
                splat_id: 100,
                owner_portolan_id: 1,
                splat_type: BundleSplatType::PureMetric,
                revision_id: 1,
                parent_revision_id: 0,
                scope: 2,
                content_tag: [2, 3, 2, 0],
                creator: "t13-grace-distill".into(),
                cascading_rings: [1, 2, 3, 4, 5, 6],
                payload: vec![0u8; 64],
            }],
        };

        export_manifold_bundle(&path, &bundle).unwrap();
        let restored = import_manifold_bundle(&path).unwrap();
        assert_eq!(restored, bundle);

        // Legacy v1 bundles remain backward-compatible with content_tag defaulting to [0; 4].
        let mut v1 = bundle.clone();
        v1.format_version = 1;
        export_manifold_bundle(&path, &v1).unwrap();
        let restored_v1 = import_manifold_bundle(&path).unwrap();
        assert_eq!(restored_v1.splats[0].content_tag, [0, 0, 0, 0]);

        // Dangling reference must be rejected before write.
        let mut bad = bundle.clone();
        bad.portolans[0].referenced_portolans.push(9999);
        assert!(validate_bundle_closure(&bad).is_err());

        let _ = fs::remove_file(&path);
    }
}
