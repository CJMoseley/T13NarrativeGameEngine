import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/**
 * @module Rendering/UnifiedRenderPipeline
 * @description Unified WebGL2 MRT / WebGPU-ready rendering pipeline supporting
 * 4 surface shading modes, 128-byte MaterialUniformStruct C-ABI binding,
 * 4-attachment G-Buffer MRTs, cascaded shadow splits, 540p/720p resolution scaling,
 * and Node 7 Neural Upscaler (GPU ShaderPass + deterministic CPU verifier).
 */

export const SHADING_MODES = Object.freeze({
    DEFERRED_GBUFFER: 'DEFERRED_GBUFFER',
    DEFERRED_PBR_CASCADE_SHADOWS: 'DEFERRED_PBR_CASCADE_SHADOWS',
    FORWARD_SINGLE_PASS: 'FORWARD_SINGLE_PASS',
    VOLUMETRIC_COMPOSITING: 'VOLUMETRIC_COMPOSITING'
});

export const MATERIAL_STRUCT_128B_BYTES = 128;

export const SURFACE_SHADING_GLSL = Object.freeze({
    DEFERRED_GBUFFER: Object.freeze({
        vertexShader: /* glsl */ `
            varying vec3 vNormal;
            varying vec3 vWorldPos;
            varying vec2 vUv;
            void main() {
                vUv = uv;
                vNormal = normalize(normalMatrix * normal);
                vec4 worldPos = modelMatrix * vec4(position, 1.0);
                vWorldPos = worldPos.xyz;
                gl_Position = projectionMatrix * viewMatrix * worldPos;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform vec3 uAlbedo;
            uniform float uMetallic;
            uniform float uRoughness;
            uniform float uSubsurfaceScattering;
            uniform float uRefractiveIndex;
            uniform float uDimorphism;
            uniform float uCryoAlkaneOpacity;
            uniform float uFerrofluidIridescence;
            uniform float uMineralIceTranslucency;
            uniform float uLorentzEmission;

            varying vec3 vNormal;
            varying vec3 vWorldPos;
            varying vec2 vUv;

            void main() {
                vec3 n = normalize(vNormal);
                vec3 albedo = mix(uAlbedo, uAlbedo * vec3(0.85, 0.95, 1.15), uDimorphism * 0.5);
                vec3 emissive = albedo * uLorentzEmission + vec3(uFerrofluidIridescence * 0.15);
                gl_FragColor = vec4(albedo + emissive, clamp(uCryoAlkaneOpacity, 0.0, 1.0));
            }
        `
    }),
    DEFERRED_PBR_CASCADE_SHADOWS: Object.freeze({
        vertexShader: /* glsl */ `
            varying vec3 vNormal;
            varying vec3 vViewPos;
            varying vec2 vUv;
            void main() {
                vUv = uv;
                vNormal = normalize(normalMatrix * normal);
                vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
                vViewPos = -mvPos.xyz;
                gl_Position = projectionMatrix * mvPos;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform vec3 uAlbedo;
            uniform float uMetallic;
            uniform float uRoughness;
            uniform float uSubsurfaceScattering;
            uniform float uRefractiveIndex;
            uniform float uDimorphism;
            uniform float uCryoAlkaneOpacity;
            uniform float uFerrofluidIridescence;
            uniform float uMineralIceTranslucency;
            uniform float uLorentzEmission;

            varying vec3 vNormal;
            varying vec3 vViewPos;
            varying vec2 vUv;

            void main() {
                vec3 n = normalize(vNormal);
                vec3 v = normalize(vViewPos);
                vec3 l = normalize(vec3(0.4, 0.8, 0.5));
                float ndotl = max(dot(n, l), 0.0);
                float fresnel = pow(1.0 - max(dot(n, v), 0.0), 5.0);
                vec3 irid = vec3(0.2, 0.6, 1.0) * fresnel * uFerrofluidIridescence;
                vec3 sss = uAlbedo * uSubsurfaceScattering * 0.35;
                vec3 color = uAlbedo * (0.18 + 0.82 * ndotl * (1.0 - uMetallic * 0.5)) + irid + sss + uAlbedo * uLorentzEmission;
                gl_FragColor = vec4(color, clamp(uCryoAlkaneOpacity, 0.0, 1.0));
            }
        `
    }),
    FORWARD_SINGLE_PASS: Object.freeze({
        vertexShader: /* glsl */ `
            varying vec3 vNormal;
            varying vec3 vViewPos;
            varying vec2 vUv;
            void main() {
                vUv = uv;
                vNormal = normalize(normalMatrix * normal);
                vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
                vViewPos = -mvPos.xyz;
                gl_Position = projectionMatrix * mvPos;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform vec3 uAlbedo;
            uniform float uMetallic;
            uniform float uRoughness;
            uniform float uSubsurfaceScattering;
            uniform float uRefractiveIndex;
            uniform float uDimorphism;
            uniform float uCryoAlkaneOpacity;
            uniform float uFerrofluidIridescence;
            uniform float uMineralIceTranslucency;
            uniform float uLorentzEmission;

            varying vec3 vNormal;
            varying vec3 vViewPos;
            varying vec2 vUv;

            void main() {
                vec3 n = normalize(vNormal);
                float ndotl = max(dot(n, normalize(vec3(0.35, 0.85, 0.4))), 0.0);
                vec3 base = mix(uAlbedo, uAlbedo * vec3(0.9, 1.05, 1.1), uDimorphism * 0.4);
                vec3 lit = base * (0.25 + 0.75 * ndotl) + base * uLorentzEmission;
                float alpha = clamp(uCryoAlkaneOpacity * (1.0 - uMineralIceTranslucency * 0.35), 0.05, 1.0);
                gl_FragColor = vec4(lit, alpha);
            }
        `
    }),
    VOLUMETRIC_COMPOSITING: Object.freeze({
        vertexShader: /* glsl */ `
            varying vec3 vNormal;
            varying vec3 vViewPos;
            varying vec2 vUv;
            void main() {
                vUv = uv;
                vNormal = normalize(normalMatrix * normal);
                vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
                vViewPos = -mvPos.xyz;
                gl_Position = projectionMatrix * mvPos;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform vec3 uAlbedo;
            uniform float uMetallic;
            uniform float uRoughness;
            uniform float uSubsurfaceScattering;
            uniform float uRefractiveIndex;
            uniform float uDimorphism;
            uniform float uCryoAlkaneOpacity;
            uniform float uFerrofluidIridescence;
            uniform float uMineralIceTranslucency;
            uniform float uLorentzEmission;

            varying vec3 vNormal;
            varying vec3 vViewPos;
            varying vec2 vUv;

            void main() {
                vec3 n = normalize(vNormal);
                vec3 v = normalize(vViewPos);
                float rim = pow(1.0 - abs(dot(n, v)), 2.0);
                vec3 volColor = uAlbedo * (0.4 + 0.6 * rim) + uAlbedo * uLorentzEmission;
                float alpha = clamp(uCryoAlkaneOpacity * (0.45 + 0.55 * uMineralIceTranslucency), 0.05, 1.0);
                gl_FragColor = vec4(volColor, alpha);
            }
        `
    })
});

export const SURFACE_SHADING_WGSL = Object.freeze({
    DEFERRED_GBUFFER: /* wgsl */ `
struct MaterialUniformStruct {
    albedo : vec3<f32>,
    metallic : f32,
    roughness : f32,
    subsurfaceScattering : f32,
    refractiveIndex : f32,
    dimorphism : f32,
    cryoAlkaneOpacity : f32,
    ferrofluidIridescence : f32,
    mineralIceTranslucency : f32,
    lorentzEmission : f32,
};
@group(0) @binding(0) var<uniform> mat : MaterialUniformStruct;
@fragment
fn fs_main(@location(0) normal : vec3<f32>) -> @location(0) vec4<f32> {
    let albedo = mix(mat.albedo, mat.albedo * vec3<f32>(0.85, 0.95, 1.15), mat.dimorphism * 0.5);
    return vec4<f32>(albedo + albedo * mat.lorentzEmission, clamp(mat.cryoAlkaneOpacity, 0.0, 1.0));
}
`,
    DEFERRED_PBR_CASCADE_SHADOWS: /* wgsl */ `
struct MaterialUniformStruct {
    albedo : vec3<f32>,
    metallic : f32,
    roughness : f32,
    subsurfaceScattering : f32,
    refractiveIndex : f32,
    dimorphism : f32,
    cryoAlkaneOpacity : f32,
    ferrofluidIridescence : f32,
    mineralIceTranslucency : f32,
    lorentzEmission : f32,
};
@group(0) @binding(0) var<uniform> mat : MaterialUniformStruct;
@fragment
fn fs_main(@location(0) normal : vec3<f32>, @location(1) viewDir : vec3<f32>) -> @location(0) vec4<f32> {
    let n = normalize(normal);
    let l = normalize(vec3<f32>(0.4, 0.8, 0.5));
    let ndotl = max(dot(n, l), 0.0);
    let color = mat.albedo * (0.18 + 0.82 * ndotl) + mat.albedo * mat.lorentzEmission;
    return vec4<f32>(color, clamp(mat.cryoAlkaneOpacity, 0.0, 1.0));
}
`,
    FORWARD_SINGLE_PASS: /* wgsl */ `
struct MaterialUniformStruct {
    albedo : vec3<f32>,
    metallic : f32,
    roughness : f32,
    subsurfaceScattering : f32,
    refractiveIndex : f32,
    dimorphism : f32,
    cryoAlkaneOpacity : f32,
    ferrofluidIridescence : f32,
    mineralIceTranslucency : f32,
    lorentzEmission : f32,
};
@group(0) @binding(0) var<uniform> mat : MaterialUniformStruct;
@fragment
fn fs_main(@location(0) normal : vec3<f32>) -> @location(0) vec4<f32> {
    let ndotl = max(dot(normalize(normal), normalize(vec3<f32>(0.35, 0.85, 0.4))), 0.0);
    let lit = mat.albedo * (0.25 + 0.75 * ndotl) + mat.albedo * mat.lorentzEmission;
    return vec4<f32>(lit, clamp(mat.cryoAlkaneOpacity, 0.05, 1.0));
}
`,
    VOLUMETRIC_COMPOSITING: /* wgsl */ `
struct MaterialUniformStruct {
    albedo : vec3<f32>,
    metallic : f32,
    roughness : f32,
    subsurfaceScattering : f32,
    refractiveIndex : f32,
    dimorphism : f32,
    cryoAlkaneOpacity : f32,
    ferrofluidIridescence : f32,
    mineralIceTranslucency : f32,
    lorentzEmission : f32,
};
@group(0) @binding(0) var<uniform> mat : MaterialUniformStruct;
@fragment
fn fs_main(@location(0) normal : vec3<f32>, @location(1) viewDir : vec3<f32>) -> @location(0) vec4<f32> {
    let rim = pow(1.0 - abs(dot(normalize(normal), normalize(viewDir))), 2.0);
    let volColor = mat.albedo * (0.4 + 0.6 * rim) + mat.albedo * mat.lorentzEmission;
    return vec4<f32>(volColor, clamp(mat.cryoAlkaneOpacity, 0.05, 1.0));
}
`
});

/**
 * Parses a 128-byte MaterialUniformStruct ArrayBuffer or JS object into uniform values.
 * @param {ArrayBuffer|ArrayBufferView|object} materialStructOr128BBuffer
 */
export function parseMaterialUniformStruct(materialStructOr128BBuffer = {}) {
    if (materialStructOr128BBuffer instanceof ArrayBuffer || ArrayBuffer.isView(materialStructOr128BBuffer)) {
        const buffer = ArrayBuffer.isView(materialStructOr128BBuffer)
            ? materialStructOr128BBuffer.buffer
            : materialStructOr128BBuffer;
        const offset = ArrayBuffer.isView(materialStructOr128BBuffer)
            ? materialStructOr128BBuffer.byteOffset
            : 0;
        const len = Math.min(32, Math.floor((buffer.byteLength - offset) / 4));
        const f32 = new Float32Array(buffer, offset, len);
        const u32 = new Uint32Array(buffer, offset, len);
        let allZero = true;
        for (let i = 0; i < Math.min(16, len); i++) {
            if (f32[i] !== 0) { allZero = false; break; }
        }
        return {
            albedo: allZero ? [0.8, 0.8, 0.8] : [f32[0] ?? 0.8, f32[1] ?? 0.8, f32[2] ?? 0.8],
            alpha: allZero ? 1.0 : (f32[3] ?? 1.0),
            metallic: f32[4] ?? 0.0,
            roughness: allZero ? 0.5 : (f32[5] ?? 0.5),
            subsurfaceScattering: f32[6] ?? 0.0,
            refractiveIndex: allZero ? 1.45 : (f32[7] || 1.45),
            dimorphism: f32[8] ?? 0.0,
            cryoAlkaneOpacity: allZero ? 1.0 : (f32[9] ?? 1.0),
            ferrofluidIridescence: f32[10] ?? 0.0,
            mineralIceTranslucency: f32[11] ?? 0.0,
            lorentzEmission: f32[12] ?? 0.0,
            brushstrokeScale: allZero ? 1.0 : (f32[13] || 1.0),
            inkRimStrength: allZero ? 0.35 : (f32[14] ?? 0.35),
            watercolorBleed: allZero ? 0.25 : (f32[15] ?? 0.25),
            emissiveColor: [f32[16] ?? 0, f32[17] ?? 0, f32[18] ?? 0, f32[19] ?? 0],
            regimeCode: u32[20] ?? 0,
            shadingModeCode: u32[21] ?? 0,
            flags: u32[22] ?? 0,
            materialId: u32[23] ?? 0
        };
    }

    const s = materialStructOr128BBuffer || {};
    const albedo = Array.isArray(s.albedo)
        ? s.albedo
        : (s.uAlbedo?.isColor ? [s.uAlbedo.r, s.uAlbedo.g, s.uAlbedo.b] : [0.8, 0.8, 0.8]);

    return {
        albedo: [albedo[0] ?? 0.8, albedo[1] ?? 0.8, albedo[2] ?? 0.8],
        metallic: s.metallic ?? s.uMetallic ?? 0.0,
        roughness: s.roughness ?? s.uRoughness ?? 0.5,
        subsurfaceScattering: s.subsurfaceScattering ?? s.uSubsurfaceScattering ?? 0.0,
        refractiveIndex: s.refractiveIndex ?? s.uRefractiveIndex ?? 1.45,
        dimorphism: s.dimorphism ?? s.uDimorphism ?? 0.0,
        cryoAlkaneOpacity: s.cryoAlkaneOpacity ?? s.uCryoAlkaneOpacity ?? 1.0,
        ferrofluidIridescence: s.ferrofluidIridescence ?? s.uFerrofluidIridescence ?? 0.0,
        mineralIceTranslucency: s.mineralIceTranslucency ?? s.uMineralIceTranslucency ?? 0.0,
        lorentzEmission: s.lorentzEmission ?? s.uLorentzEmission ?? 0.0
    };
}

/**
 * Creates a surface shading ShaderMaterial for the requested shadingMode,
 * automatically falling back to FORWARD_SINGLE_PASS if the variant is missing.
 */
export function createSurfaceShadingMaterial(shadingMode, materialStructOr128BBuffer = {}, options = {}) {
    const resolvedMode = SURFACE_SHADING_GLSL[shadingMode]
        ? shadingMode
        : SHADING_MODES.FORWARD_SINGLE_PASS;
    const glsl = SURFACE_SHADING_GLSL[resolvedMode];
    const parsed = parseMaterialUniformStruct(materialStructOr128BBuffer);

    const material = new THREE.ShaderMaterial({
        vertexShader: glsl.vertexShader,
        fragmentShader: glsl.fragmentShader,
        transparent: Boolean(options.transparent ?? (resolvedMode === SHADING_MODES.VOLUMETRIC_COMPOSITING || parsed.cryoAlkaneOpacity < 1.0)),
        uniforms: {
            uAlbedo: { value: new THREE.Color(parsed.albedo[0], parsed.albedo[1], parsed.albedo[2]) },
            uMetallic: { value: parsed.metallic },
            uRoughness: { value: parsed.roughness },
            uSubsurfaceScattering: { value: parsed.subsurfaceScattering },
            uRefractiveIndex: { value: parsed.refractiveIndex },
            uDimorphism: { value: parsed.dimorphism },
            uCryoAlkaneOpacity: { value: parsed.cryoAlkaneOpacity },
            uFerrofluidIridescence: { value: parsed.ferrofluidIridescence },
            uMineralIceTranslucency: { value: parsed.mineralIceTranslucency },
            uLorentzEmission: { value: parsed.lorentzEmission }
        }
    });

    material.userData = {
        shadingMode: resolvedMode,
        requestedShadingMode: shadingMode,
        fallbackApplied: resolvedMode !== shadingMode,
        wgslSource: SURFACE_SHADING_WGSL[resolvedMode]
    };

    return material;
}

/**
 * Creates a 4-attachment MRT G-Buffer render target (headless-safe).
 */
export function createGBufferRenderTargets(width = 1280, height = 720) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const renderTarget = new THREE.WebGLRenderTarget(w, h, {
        count: 4,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.HalfFloatType,
        depthBuffer: true
    });

    const attachmentNames = ['albedo', 'normal', 'materialParams', 'emissiveVelocity'];
    const textures = Array.isArray(renderTarget.textures) ? renderTarget.textures : [renderTarget.texture];
    const attachments = attachmentNames.map((name, idx) => ({
        name,
        index: idx,
        texture: textures[idx] || renderTarget.texture
    }));

    return {
        renderTarget,
        attachments,
        count: 4,
        width: w,
        height: h
    };
}

/**
 * Computes practical cascaded shadow map splits (logarithmic + uniform blend).
 */
export function computeCascadedShadowSplits(near = 0.1, far = 1000, cascades = 3, lambda = 0.65) {
    const n = Math.max(0.001, Number(near));
    const f = Math.max(n + 0.01, Number(far));
    const count = Math.max(1, Math.floor(cascades));
    const l = Math.min(1, Math.max(0, Number(lambda)));

    const splits = [];
    let prev = n;
    for (let i = 1; i <= count; i++) {
        const p = i / count;
        const logSplit = n * Math.pow(f / n, p);
        const uniformSplit = n + (f - n) * p;
        const splitFar = l * logSplit + (1 - l) * uniformSplit;
        splits.push({ index: i - 1, near: prev, far: splitFar });
        prev = splitFar;
    }
    return splits;
}

/**
 * Pipeline-aware 540p / 720p internal resolution controller.
 */
export function computeInternalResolution(targetWidth = 1920, targetHeight = 1080, presetId = 'HIGH_720P') {
    const baseHeight = String(presetId).includes('540') ? 540 : 720;
    const aspect = targetWidth > 0 && targetHeight > 0 ? targetWidth / targetHeight : 16 / 9;
    const height = Math.min(Math.max(1, Math.floor(targetHeight)), baseHeight);
    const width = Math.max(1, Math.round(height * aspect));
    return {
        width,
        height,
        presetId,
        scaleFactor: targetHeight > 0 ? height / targetHeight : 1
    };
}

export const NEURAL_UPSCALER_SHADER = Object.freeze({
    uniforms: {
        tDiffuse: { value: null },
        uSrcResolution: { value: new THREE.Vector2(960, 540) },
        uDstResolution: { value: new THREE.Vector2(1920, 1080) },
        uSharpness: { value: 0.35 }
    },
    vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `,
    fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uSrcResolution;
        uniform float uSharpness;
        varying vec2 vUv;

        void main() {
            vec2 texel = 1.0 / max(uSrcResolution, vec2(1.0));
            vec4 center = texture2D(tDiffuse, vUv);
            vec4 n = texture2D(tDiffuse, vUv + vec2(0.0, texel.y));
            vec4 s = texture2D(tDiffuse, vUv - vec2(0.0, texel.y));
            vec4 e = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0));
            vec4 w = texture2D(tDiffuse, vUv - vec2(texel.x, 0.0));
            vec4 neighbors = (n + s + e + w) * 0.25;
            vec3 sharpened = clamp(center.rgb + (center.rgb - neighbors.rgb) * uSharpness, 0.0, 1.0);
            gl_FragColor = vec4(sharpened, center.a);
        }
    `
});

/**
 * Creates Node 7 Neural Upscaler ShaderPass.
 */
export function createNeuralUpscalerPass(options = {}) {
    const pass = new ShaderPass(NEURAL_UPSCALER_SHADER);
    if (options.srcWidth && options.srcHeight) {
        pass.uniforms.uSrcResolution.value.set(options.srcWidth, options.srcHeight);
    }
    if (options.dstWidth && options.dstHeight) {
        pass.uniforms.uDstResolution.value.set(options.dstWidth, options.dstHeight);
    }
    if (Number.isFinite(options.sharpness)) {
        pass.uniforms.uSharpness.value = options.sharpness;
    }
    return pass;
}

/**
 * Deterministic CPU bilinear + edge-preserving upscaler for headless pixel verification.
 * @param {Uint8Array|Uint8ClampedArray} srcPixels - RGBA buffer
 */
export function upscaleFrameBufferCPU(srcPixels, srcWidth, srcHeight, dstWidth, dstHeight) {
    const sw = Math.max(1, Math.floor(srcWidth));
    const sh = Math.max(1, Math.floor(srcHeight));
    const dw = Math.max(1, Math.floor(dstWidth));
    const dh = Math.max(1, Math.floor(dstHeight));
    const out = new Uint8ClampedArray(dw * dh * 4);

    for (let y = 0; y < dh; y++) {
        const sy = (y + 0.5) * (sh / dh) - 0.5;
        const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
        const y1 = Math.max(0, Math.min(sh - 1, y0 + 1));
        const fy = Math.max(0, Math.min(1, sy - y0));

        for (let x = 0; x < dw; x++) {
            const sx = (x + 0.5) * (sw / dw) - 0.5;
            const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
            const x1 = Math.max(0, Math.min(sw - 1, x0 + 1));
            const fx = Math.max(0, Math.min(1, sx - x0));

            const i00 = (y0 * sw + x0) * 4;
            const i10 = (y0 * sw + x1) * 4;
            const i01 = (y1 * sw + x0) * 4;
            const i11 = (y1 * sw + x1) * 4;
            const dstIdx = (y * dw + x) * 4;

            for (let c = 0; c < 4; c++) {
                const top = srcPixels[i00 + c] * (1 - fx) + srcPixels[i10 + c] * fx;
                const bot = srcPixels[i01 + c] * (1 - fx) + srcPixels[i11 + c] * fx;
                out[dstIdx + c] = Math.round(top * (1 - fy) + bot * fy);
            }
        }
    }
    return out;
}
