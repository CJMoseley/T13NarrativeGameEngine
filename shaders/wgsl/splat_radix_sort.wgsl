// W4a — splat_radix_sort.wgsl
// 4-pass LSD 8-bit radix sort of 32-bit splat depth keys, fully in VRAM (no CPU readback).
// Per pass: histogram -> scan -> scatter (stable). Dispatch order per pass:
//   histogram: numBlocks workgroups     scan: 1 workgroup     scatter: numBlocks workgroups
// A block = 256 threads x 16 items = 4096 keys. 500k splats => 123 blocks.
// Stable local ranking uses 256-bit per-digit occupancy masks (O(8) per key, no subgroup size assumptions).
// SUBGROUPS variant accelerates the 256-wide workgroup scans with subgroupExclusiveAdd.

//#if SUBGROUPS
enable subgroups;
//#endif

const WG: u32 = 256u;
const ITEMS: u32 = 16u;
const BLOCK: u32 = 4096u;   // WG * ITEMS
const RADIX: u32 = 256u;

struct SortUniforms {
    count: u32,
    shift: u32,       // 0, 8, 16, 24
    numBlocks: u32,
    _pad: u32,
};

// Key generation uniforms (separate entry point)
struct KeyUniforms {
    view: mat4x4<f32>,
    count: u32,
    splatStride: u32,   // in vec4 units: 4 for 64 B splats, 2 for 32 B packed splats
    _p0: u32,
    _p1: u32,
};

@group(0) @binding(0) var<uniform> su: SortUniforms;
@group(0) @binding(1) var<storage, read> keysIn: array<u32>;
@group(0) @binding(2) var<storage, read> valsIn: array<u32>;
@group(0) @binding(3) var<storage, read_write> keysOut: array<u32>;
@group(0) @binding(4) var<storage, read_write> valsOut: array<u32>;
@group(0) @binding(5) var<storage, read_write> blockHist: array<u32>; // RADIX * numBlocks, digit-major

var<workgroup> wHist: array<atomic<u32>, RADIX>;
var<workgroup> wScan: array<u32, WG>;
var<workgroup> wMask: array<atomic<u32>, 2048>; // RADIX digits x 8 words (256 bits)
var<workgroup> wOffset: array<u32, RADIX>;
//#if SUBGROUPS
var<workgroup> wSubTotals: array<u32, 64>;
//#endif

// Exclusive scan across the 256 threads of a workgroup. Returns exclusive prefix; wScan[WG-1] path gives total.
fn workgroupExclusiveScan(lid: u32, value: u32, sgId: u32, sgSize: u32) -> u32 {
//#if SUBGROUPS
    let inclusiveSg = subgroupInclusiveAdd(value);
    let sgIndex = lid / sgSize;
    if (sgId == sgSize - 1u) { wSubTotals[sgIndex] = inclusiveSg; }
    workgroupBarrier();
    if (lid == 0u) {
        var acc = 0u;
        let n = WG / sgSize;
        for (var i = 0u; i < n; i++) { let t = wSubTotals[i]; wSubTotals[i] = acc; acc += t; }
    }
    workgroupBarrier();
    let result = wSubTotals[sgIndex] + inclusiveSg - value;
    workgroupBarrier();
    return result;
//#else
    wScan[lid] = value;
    workgroupBarrier();
    for (var off = 1u; off < WG; off = off << 1u) {
        var add = 0u;
        if (lid >= off) { add = wScan[lid - off]; }
        workgroupBarrier();
        wScan[lid] += add;
        workgroupBarrier();
    }
    let result = wScan[lid] - value;
    workgroupBarrier();
    return result;
//#endif
}

// ---- Pass A: per-block digit histogram -------------------------------------------------------
@compute @workgroup_size(256, 1, 1)
fn histogram(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
    atomicStore(&wHist[lid], 0u);
    workgroupBarrier();
    let base = wg.x * BLOCK;
    for (var i = 0u; i < ITEMS; i++) {
        let idx = base + i * WG + lid;
        if (idx < su.count) {
            let d = (keysIn[idx] >> su.shift) & 0xFFu;
            atomicAdd(&wHist[d], 1u);
        }
    }
    workgroupBarrier();
    blockHist[lid * su.numBlocks + wg.x] = atomicLoad(&wHist[lid]);
}

// ---- Pass B: global exclusive scan over RADIX * numBlocks (single workgroup) -----------------
@compute @workgroup_size(256, 1, 1)
fn scan(
//#if SUBGROUPS
        @builtin(subgroup_invocation_id) sgId: u32,
        @builtin(subgroup_size) sgSize: u32,
//#endif
        @builtin(local_invocation_index) lid: u32) {
//#if !SUBGROUPS
    let sgId = 0u;
    let sgSize = 1u;
//#endif
    let total = RADIX * su.numBlocks;
    let chunk = (total + WG - 1u) / WG;
    let start = lid * chunk;
    let end = min(start + chunk, total);
    var sum = 0u;
    for (var i = start; i < end; i++) { sum += blockHist[i]; }
    var running = workgroupExclusiveScan(lid, sum, sgId, sgSize);
    for (var i = start; i < end; i++) {
        let v = blockHist[i];
        blockHist[i] = running;
        running += v;
    }
}

// ---- Pass C: stable scatter ------------------------------------------------------------------
@compute @workgroup_size(256, 1, 1)
fn scatter(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
    wOffset[lid] = blockHist[lid * su.numBlocks + wg.x];
    let base = wg.x * BLOCK;
    let word = lid >> 5u;
    let bit = 1u << (lid & 31u);
    let lowerBits = bit - 1u;

    for (var t = 0u; t < ITEMS; t++) {
        for (var w = 0u; w < 8u; w++) { atomicStore(&wMask[lid * 8u + w], 0u); }
        workgroupBarrier();

        let idx = base + t * WG + lid;
        let valid = idx < su.count;
        var key = 0u;
        var val = 0u;
        var digit = 0u;
        if (valid) {
            key = keysIn[idx];
            val = valsIn[idx];
            digit = (key >> su.shift) & 0xFFu;
            atomicOr(&wMask[digit * 8u + word], bit);
        }
        workgroupBarrier();

        if (valid) {
            var rank = countOneBits(atomicLoad(&wMask[digit * 8u + word]) & lowerBits);
            for (var w = 0u; w < word; w++) { rank += countOneBits(atomicLoad(&wMask[digit * 8u + w])); }
            let dst = wOffset[digit] + rank;
            keysOut[dst] = key;
            valsOut[dst] = val;
        }
        workgroupBarrier();

        var tileCount = 0u;
        for (var w = 0u; w < 8u; w++) { tileCount += countOneBits(atomicLoad(&wMask[lid * 8u + w])); }
        wOffset[lid] += tileCount;
        workgroupBarrier();
    }
}

// ---- Key generation: back-to-front view depth -> sortable u32 --------------------------------
@group(1) @binding(0) var<uniform> ku: KeyUniforms;
@group(1) @binding(1) var<storage, read> splatWords: array<vec4<f32>>;
@group(1) @binding(2) var<storage, read_write> genKeys: array<u32>;
@group(1) @binding(3) var<storage, read_write> genVals: array<u32>;

@compute @workgroup_size(256, 1, 1)
fn compute_keys(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= ku.count) { return; }
    let p = splatWords[i * ku.splatStride].xyz;
    let viewZ = (ku.view * vec4<f32>(p, 1.0)).z; // right-handed: more negative = farther
    // Float -> order-preserving uint. Ascending viewZ == farthest first => back-to-front blending order.
    let b = bitcast<u32>(viewZ);
    let ordered = select(b | 0x80000000u, ~b, (b & 0x80000000u) != 0u);
    genKeys[i] = ordered;
    genVals[i] = i;
}
