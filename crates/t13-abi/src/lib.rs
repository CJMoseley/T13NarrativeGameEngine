//! Shared C-ABI structs and deterministic math utilities for T13NE WASM crates.
//! Zero external dependencies (compiles offline for `wasm32-unknown-unknown`).

/// 64-byte 16-byte-aligned 4x4 column-major transform matrix.
#[repr(C, align(16))]
#[derive(Clone, Copy, Debug)]
pub struct TransformMatrix {
    pub m: [f32; 16],
}

impl TransformMatrix {
    pub const fn identity() -> Self {
        Self {
            m: [
                1.0, 0.0, 0.0, 0.0,
                0.0, 1.0, 0.0, 0.0,
                0.0, 0.0, 1.0, 0.0,
                0.0, 0.0, 0.0, 1.0,
            ],
        }
    }
}

/// 32-byte 16-byte-aligned entity pose header matching the JS/WebGPU ABI.
#[repr(C, align(16))]
#[derive(Clone, Copy, Debug)]
pub struct EntityPoseHeader {
    pub entity_id: u32,
    pub flags: u32,
    pub pos_x: f32,
    pub pos_y: f32,
    pub pos_z: f32,
    pub yaw: f32,
    pub pitch: f32,
    pub scale: f32,
}

/// 64-byte 16-byte-aligned Gaussian/Splat attribute record.
#[repr(C, align(16))]
#[derive(Clone, Copy, Debug)]
pub struct SplatAttributeStruct {
    pub position: [f32; 3],
    pub opacity: f32,
    pub scale: [f32; 3],
    pub pad0: f32,
    pub color: [f32; 4],
    pub rotation: [f32; 4],
}

/// 128-byte 16-byte-aligned material uniform block.
#[repr(C, align(16))]
#[derive(Clone, Copy, Debug)]
pub struct MaterialUniformStruct {
    pub base_color: [f32; 4],
    pub emissive_color: [f32; 4],
    pub pbr_params: [f32; 4],     // roughness, metallic, ao, clearcoat
    pub style_params: [f32; 4],   // style_id, outline_width, hatch_density, lod
    pub atmosphere: [f32; 4],     // fog_density, scatter_r, scatter_g, scatter_b
    pub custom0: [f32; 4],
    pub custom1: [f32; 4],
    pub custom2: [f32; 4],
}

// Compile-time ABI layout assertions
const _: () = assert!(core::mem::size_of::<TransformMatrix>() == 64);
const _: () = assert!(core::mem::align_of::<TransformMatrix>() == 16);
const _: () = assert!(core::mem::size_of::<EntityPoseHeader>() == 32);
const _: () = assert!(core::mem::align_of::<EntityPoseHeader>() == 16);
const _: () = assert!(core::mem::size_of::<SplatAttributeStruct>() == 64);
const _: () = assert!(core::mem::align_of::<SplatAttributeStruct>() == 16);
const _: () = assert!(core::mem::size_of::<MaterialUniformStruct>() == 128);
const _: () = assert!(core::mem::align_of::<MaterialUniformStruct>() == 16);

/// Deterministic Xoshiro256** PRNG (never uses Math.random / OS entropy).
#[derive(Clone, Copy, Debug)]
pub struct Xoshiro256ss {
    s: [u64; 4],
}

impl Xoshiro256ss {
    #[inline]
    pub fn from_seed(seed: u64) -> Self {
        let mut z = seed;
        let mut next_splitmix = || {
            z = z.wrapping_add(0x9e3779b97f4a7c15);
            let mut r = z;
            r = (r ^ (r >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
            r = (r ^ (r >> 27)).wrapping_mul(0x94d049bb133111eb);
            r ^ (r >> 31)
        };
        let s0 = next_splitmix();
        let s1 = next_splitmix();
        let s2 = next_splitmix();
        let s3 = next_splitmix();
        Self { s: [s0, s1, s2, s3] }
    }

    #[inline]
    pub fn next_u64(&mut self) -> u64 {
        let result = (self.s[1].wrapping_mul(5)).rotate_left(7).wrapping_mul(9);
        let t = self.s[1] << 17;
        self.s[2] ^= self.s[0];
        self.s[3] ^= self.s[1];
        self.s[1] ^= self.s[2];
        self.s[0] ^= self.s[3];
        self.s[2] ^= t;
        self.s[3] = self.s[3].rotate_left(45);
        result
    }

    /// Uniform float in [0.0, 1.0).
    #[inline]
    pub fn next_f32(&mut self) -> f32 {
        ((self.next_u64() >> 40) as f32) * (1.0 / (1u64 << 24) as f32)
    }

    /// Inclusive uniform integer in [0, sides - 1].
    #[inline]
    pub fn next_die(&mut self, sides: u32) -> u32 {
        if sides <= 1 {
            return 0;
        }
        (self.next_u64() % sides as u64) as u32
    }
}

/// Deterministic 64-bit FNV-1a hash.
#[inline]
pub fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}
