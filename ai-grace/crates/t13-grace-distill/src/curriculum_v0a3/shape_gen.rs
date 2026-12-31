//! Pure-Rust RGB raster + PNG encoder for grounded T1-T3 vision shapes.

use std::fs;
use std::path::Path;

use super::record::CurriculumRecord;
use super::Rng;

const COLORS: &[(&str, [u8; 3])] = &[
    ("red", [239, 68, 68]),
    ("blue", [56, 189, 248]),
    ("green", [52, 211, 153]),
    ("yellow", [250, 204, 21]),
    ("violet", [167, 139, 250]),
    ("orange", [251, 146, 60]),
    ("white", [241, 245, 249]),
    ("cyan", [34, 211, 238]),
];

pub struct RgbCanvas {
    pub w: usize,
    pub h: usize,
    pub data: Vec<u8>,
}

impl RgbCanvas {
    pub fn new(w: usize, h: usize, bg: [u8; 3]) -> Self {
        let mut data = Vec::with_capacity(w * h * 3);
        for _ in 0..(w * h) {
            data.extend_from_slice(&bg);
        }
        Self { w, h, data }
    }

    pub fn set(&mut self, x: i32, y: i32, c: [u8; 3]) {
        if x >= 0 && y >= 0 && (x as usize) < self.w && (y as usize) < self.h {
            let idx = (y as usize * self.w + x as usize) * 3;
            self.data[idx..idx + 3].copy_from_slice(&c);
        }
    }

    pub fn fill_circle(&mut self, cx: i32, cy: i32, r: i32, c: [u8; 3]) {
        let r2 = r * r;
        for dy in -r..=r {
            for dx in -r..=r {
                if dx * dx + dy * dy <= r2 {
                    self.set(cx + dx, cy + dy, c);
                }
            }
        }
    }

    pub fn fill_rect(&mut self, x0: i32, y0: i32, rw: i32, rh: i32, c: [u8; 3]) {
        for y in y0..(y0 + rh) {
            for x in x0..(x0 + rw) {
                self.set(x, y, c);
            }
        }
    }

    pub fn fill_triangle(&mut self, cx: i32, cy: i32, r: i32, c: [u8; 3]) {
        for dy in -r..=r {
            let half = ((dy + r) * r) / (2 * r.max(1));
            for dx in -half..=half {
                self.set(cx + dx, cy + dy, c);
            }
        }
    }

    pub fn draw_line(&mut self, x0: i32, y0: i32, x1: i32, y1: i32, c: [u8; 3]) {
        let steps = (x1 - x0).abs().max((y1 - y0).abs()).max(1);
        for i in 0..=steps {
            let x = x0 + (x1 - x0) * i / steps;
            let y = y0 + (y1 - y0) * i / steps;
            self.set(x, y, c);
        }
    }

    pub fn encode_png(&self) -> Vec<u8> {
        let mut raw = Vec::with_capacity(self.h * (1 + self.w * 3));
        for y in 0..self.h {
            raw.push(0); // filter type None
            let start = y * self.w * 3;
            raw.extend_from_slice(&self.data[start..start + self.w * 3]);
        }
        let mut zlib = Vec::with_capacity(raw.len() + 64);
        zlib.push(0x78);
        zlib.push(0x01);
        let mut pos = 0usize;
        while pos < raw.len() {
            let chunk_len = (raw.len() - pos).min(65535);
            let is_last = pos + chunk_len >= raw.len();
            zlib.push(if is_last { 1 } else { 0 });
            let l = chunk_len as u16;
            zlib.extend_from_slice(&l.to_le_bytes());
            zlib.extend_from_slice(&(!l).to_le_bytes());
            zlib.extend_from_slice(&raw[pos..pos + chunk_len]);
            pos += chunk_len;
        }
        zlib.extend_from_slice(&adler32(&raw).to_be_bytes());

        let mut png = Vec::new();
        png.extend_from_slice(&[137, 80, 78, 71, 13, 10, 26, 10]);
        let mut ihdr = Vec::with_capacity(13);
        ihdr.extend_from_slice(&(self.w as u32).to_be_bytes());
        ihdr.extend_from_slice(&(self.h as u32).to_be_bytes());
        ihdr.extend_from_slice(&[8, 2, 0, 0, 0]); // 8-bit RGB
        write_chunk(&mut png, b"IHDR", &ihdr);
        write_chunk(&mut png, b"IDAT", &zlib);
        write_chunk(&mut png, b"IEND", &[]);
        png
    }

    pub fn save_png(&self, path: &Path) -> Result<(), String> {
        if let Some(p) = path.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        fs::write(path, self.encode_png()).map_err(|e| e.to_string())
    }
}

fn adler32(data: &[u8]) -> u32 {
    let mut a = 1u32;
    let mut b = 0u32;
    for &byte in data {
        a = (a + byte as u32) % 65521;
        b = (b + a) % 65521;
    }
    (b << 16) | a
}

fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg() & 0xEDB8_8320;
            crc = (crc >> 1) ^ mask;
        }
    }
    !crc
}

fn write_chunk(out: &mut Vec<u8>, tag: &[u8; 4], payload: &[u8]) {
    out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    out.extend_from_slice(tag);
    out.extend_from_slice(payload);
    let mut crc_buf = Vec::with_capacity(4 + payload.len());
    crc_buf.extend_from_slice(tag);
    crc_buf.extend_from_slice(payload);
    out.extend_from_slice(&crc32(&crc_buf).to_be_bytes());
}

pub fn generate_vision_shapes(
    out_dir: &Path,
    per_tier: usize,
    rng: &mut Rng,
) -> Result<Vec<CurriculumRecord>, String> {
    let img_dir = out_dir.join("assets").join("images");
    fs::create_dir_all(&img_dir).map_err(|e| e.to_string())?;
    let mut recs = Vec::new();
    let bg = [10, 14, 24];

    // T1: count scenes (1..=10 balls sharing num_<n>) + single shapes
    for i in 0..per_tier {
        let mut c = RgbCanvas::new(64, 64, bg);
        let (text, gid, fname) = if i < 10 {
            let n = i + 1;
            let (cname, col) = COLORS[i % COLORS.len()];
            for k in 0..n {
                let col_idx = k % 4;
                let row_idx = k / 4;
                c.fill_circle(12 + (col_idx as i32) * 14, 14 + (row_idx as i32) * 16, 5, col);
            }
            (
                format!("Here is a picture of {n} {cname} balls. voice_pending: Here is a picture of {n} {cname} balls."),
                Some(format!("num_{n}")),
                format!("t1_count_{n}.png"),
            )
        } else {
            let (cname, col) = COLORS[(rng.next_u64() as usize) % COLORS.len()];
            match i % 3 {
                0 => {
                    c.fill_circle(32, 32, 16, col);
                    (format!("A {cname} circle."), None, format!("t1_shape_{i}.png"))
                }
                1 => {
                    c.fill_rect(18, 18, 28, 28, col);
                    (format!("A {cname} square."), None, format!("t1_shape_{i}.png"))
                }
                _ => {
                    c.fill_triangle(32, 32, 16, col);
                    (format!("A {cname} triangle."), None, format!("t1_shape_{i}.png"))
                }
            }
        };
        let rel = format!("assets/images/{fname}");
        c.save_png(&img_dir.join(&fname))?;
        recs.push(CurriculumRecord {
            id: format!("vis_t1_{i}"),
            tier: 1,
            domain: "vision".to_string(),
            modality: "image_text".to_string(),
            group_id: gid,
            text,
            asset: Some(rel),
            content_tag: "image/png/rgb8".to_string(),
            source: "curriculum_v0a3::shape_gen".to_string(),
        });
    }

    // T2: relational 2-shape scenes
    for i in 0..per_tier {
        let mut c = RgbCanvas::new(128, 128, bg);
        let (c1n, c1) = COLORS[(rng.next_u64() as usize) % COLORS.len()];
        let (c2n, c2) = COLORS[(rng.next_u64() as usize) % COLORS.len()];
        c.fill_rect(22, 44, 34, 34, c1);
        c.fill_triangle(92, 62, 20, c2);
        let fname = format!("t2_rel_{i}.png");
        c.save_png(&img_dir.join(&fname))?;
        recs.push(CurriculumRecord {
            id: format!("vis_t2_{i}"),
            tier: 2,
            domain: "vision".to_string(),
            modality: "image_text".to_string(),
            group_id: None,
            text: format!("The {c1n} square is left of the {c2n} triangle."),
            asset: Some(format!("assets/images/{fname}")),
            content_tag: "image/png/rgb8".to_string(),
            source: "curriculum_v0a3::shape_gen".to_string(),
        });
    }

    // T3: composed overlapping occlusion scene
    for i in 0..per_tier {
        let mut c = RgbCanvas::new(128, 128, bg);
        let (c1n, c1) = COLORS[i % COLORS.len()];
        let (c2n, c2) = COLORS[(i + 2) % COLORS.len()];
        let (c3n, c3) = COLORS[(i + 4) % COLORS.len()];
        c.fill_rect(28, 30, 52, 52, c1);
        c.fill_circle(68, 66, 26, c2);
        c.fill_triangle(84, 82, 20, c3);
        let fname = format!("t3_occ_{i}.png");
        c.save_png(&img_dir.join(&fname))?;
        recs.push(CurriculumRecord {
            id: format!("vis_t3_{i}"),
            tier: 3,
            domain: "vision".to_string(),
            modality: "image_text".to_string(),
            group_id: None,
            text: format!(
                "Composed scene: {c3n} triangle in front of {c2n} circle, which overlaps a {c1n} square."
            ),
            asset: Some(format!("assets/images/{fname}")),
            content_tag: "image/png/rgb8".to_string(),
            source: "curriculum_v0a3::shape_gen".to_string(),
        });
    }
    Ok(recs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn png_signature_and_ihdr_valid() {
        let mut c = RgbCanvas::new(8, 8, [0, 0, 0]);
        c.fill_circle(4, 4, 2, [255, 0, 0]);
        let bytes = c.encode_png();
        assert_eq!(&bytes[..8], &[137, 80, 78, 71, 13, 10, 26, 10]);
        assert_eq!(&bytes[12..16], b"IHDR");
        assert!(bytes.len() > 64);
    }
}
