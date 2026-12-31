//! Aligned type-segregated binary subnet storage (`T13SUB9\0`) with trailing
//! IEEE CRC-32 and XOR differential expert patching.

use crate::crc32::crc32_ieee;

pub const SUBNET_PACK_MAGIC: [u8; 8] = *b"T13SUB9\0";

#[derive(Debug, Clone, PartialEq)]
pub struct AlignedSubnetPacket {
    pub layer_id: u16,
    pub bit_depth: u8,
    pub active_mask: Vec<u8>,
    pub f64_params: Vec<f64>,
    pub f32_params: Vec<f32>,
    pub u16_params: Vec<u16>,
    pub subbyte_payload: Vec<u8>,
}

fn pad_to(buf: &mut Vec<u8>, align: usize) {
    let rem = buf.len() % align;
    if rem != 0 {
        buf.resize(buf.len() + (align - rem), 0);
    }
}

/// Encodes an `AlignedSubnetPacket` in descending natural alignment order
/// (`8B f64 -> 4B f32 -> 2B u16 -> sub-byte tail`) with trailing IEEE CRC-32.
pub fn encode_aligned_subnet(pkt: &AlignedSubnetPacket) -> Vec<u8> {
    let mut out = Vec::with_capacity(64 + pkt.active_mask.len() + pkt.subbyte_payload.len());
    out.extend_from_slice(&SUBNET_PACK_MAGIC);
    out.extend_from_slice(&pkt.layer_id.to_le_bytes());
    out.push(pkt.bit_depth);
    out.push(0); // reserved
    out.extend_from_slice(&(pkt.active_mask.len() as u32).to_le_bytes());
    out.extend_from_slice(&(pkt.f64_params.len() as u32).to_le_bytes());
    out.extend_from_slice(&(pkt.f32_params.len() as u32).to_le_bytes());
    out.extend_from_slice(&(pkt.u16_params.len() as u32).to_le_bytes());
    out.extend_from_slice(&(pkt.subbyte_payload.len() as u32).to_le_bytes());
    out.extend_from_slice(&pkt.active_mask);

    pad_to(&mut out, 8);
    for &v in &pkt.f64_params {
        out.extend_from_slice(&v.to_le_bytes());
    }
    pad_to(&mut out, 4);
    for &v in &pkt.f32_params {
        out.extend_from_slice(&v.to_le_bytes());
    }
    pad_to(&mut out, 2);
    for &v in &pkt.u16_params {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&pkt.subbyte_payload);

    let crc = crc32_ieee(&out);
    out.extend_from_slice(&crc.to_le_bytes());
    out
}

pub fn decode_aligned_subnet(bytes: &[u8]) -> Result<AlignedSubnetPacket, String> {
    if bytes.len() < 36 {
        return Err("subnet packet too short".to_string());
    }
    if bytes[0..8] != SUBNET_PACK_MAGIC {
        return Err("invalid T13SUB9 magic".to_string());
    }
    let crc_offset = bytes.len() - 4;
    let expected_crc = u32::from_le_bytes(bytes[crc_offset..].try_into().unwrap());
    let actual_crc = crc32_ieee(&bytes[..crc_offset]);
    if expected_crc != actual_crc {
        return Err(format!("CRC mismatch: expected {expected_crc:#x}, got {actual_crc:#x}"));
    }

    let payload = &bytes[..crc_offset];
    let layer_id = u16::from_le_bytes(payload[8..10].try_into().unwrap());
    let bit_depth = payload[10];
    let mask_len = u32::from_le_bytes(payload[12..16].try_into().unwrap()) as usize;
    let f64_len = u32::from_le_bytes(payload[16..20].try_into().unwrap()) as usize;
    let f32_len = u32::from_le_bytes(payload[20..24].try_into().unwrap()) as usize;
    let u16_len = u32::from_le_bytes(payload[24..28].try_into().unwrap()) as usize;
    let sub_len = u32::from_le_bytes(payload[28..32].try_into().unwrap()) as usize;

    let mut pos = 32usize;
    if pos + mask_len > payload.len() {
        return Err("truncated active_mask".to_string());
    }
    let active_mask = payload[pos..pos + mask_len].to_vec();
    pos += mask_len;

    if pos % 8 != 0 {
        pos += 8 - (pos % 8);
    }
    let f64_bytes = f64_len.checked_mul(8).ok_or("f64 length overflow")?;
    if pos + f64_bytes > payload.len() {
        return Err("truncated f64_params".to_string());
    }
    let mut f64_params = Vec::with_capacity(f64_len);
    for _ in 0..f64_len {
        f64_params.push(f64::from_le_bytes(payload[pos..pos + 8].try_into().unwrap()));
        pos += 8;
    }

    if pos % 4 != 0 {
        pos += 4 - (pos % 4);
    }
    let f32_bytes = f32_len.checked_mul(4).ok_or("f32 length overflow")?;
    if pos + f32_bytes > payload.len() {
        return Err("truncated f32_params".to_string());
    }
    let mut f32_params = Vec::with_capacity(f32_len);
    for _ in 0..f32_len {
        f32_params.push(f32::from_le_bytes(payload[pos..pos + 4].try_into().unwrap()));
        pos += 4;
    }

    if pos % 2 != 0 {
        pos += 2 - (pos % 2);
    }
    let u16_bytes = u16_len.checked_mul(2).ok_or("u16 length overflow")?;
    if pos + u16_bytes > payload.len() {
        return Err("truncated u16_params".to_string());
    }
    let mut u16_params = Vec::with_capacity(u16_len);
    for _ in 0..u16_len {
        u16_params.push(u16::from_le_bytes(payload[pos..pos + 2].try_into().unwrap()));
        pos += 2;
    }

    if pos + sub_len > payload.len() {
        return Err("truncated subbyte_payload".to_string());
    }
    let subbyte_payload = payload[pos..pos + sub_len].to_vec();

    Ok(AlignedSubnetPacket {
        layer_id,
        bit_depth,
        active_mask,
        f64_params,
        f32_params,
        u16_params,
        subbyte_payload,
    })
}

pub fn xor_differential_mask(base: &[u8], variant: &[u8]) -> Vec<u8> {
    let n = base.len().max(variant.len());
    (0..n)
        .map(|i| base.get(i).copied().unwrap_or(0) ^ variant.get(i).copied().unwrap_or(0))
        .collect()
}

pub fn apply_xor_differential_mask(base: &[u8], delta: &[u8]) -> Vec<u8> {
    xor_differential_mask(base, delta)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aligned_subnet_roundtrip_and_crc_check() {
        let pkt = AlignedSubnetPacket {
            layer_id: 7,
            bit_depth: 2,
            active_mask: vec![0b1011_0101, 0b0100_1110, 0b1111_0000],
            f64_params: vec![1.25, -3.5],
            f32_params: vec![0.5, -0.25, 2.0],
            u16_params: vec![1024, 2048, 4096],
            subbyte_payload: vec![0xAA, 0x55, 0x1B],
        };
        let mut encoded = encode_aligned_subnet(&pkt);
        let decoded = decode_aligned_subnet(&encoded).unwrap();
        assert_eq!(decoded, pkt);

        // Flip a byte and verify CRC rejects it
        encoded[10] ^= 0x01;
        assert!(decode_aligned_subnet(&encoded).is_err());
    }

    #[test]
    fn xor_differential_patch_recovers_variant() {
        let base = b"grace_v09_base_expert_weights_0001".to_vec();
        let variant = b"grace_v09_spec_expert_weights_0099".to_vec();
        let delta = xor_differential_mask(&base, &variant);
        assert_eq!(apply_xor_differential_mask(&base, &delta), variant);
    }
}
