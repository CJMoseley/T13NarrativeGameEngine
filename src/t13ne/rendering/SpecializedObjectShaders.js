import * as THREE from 'three';

/**
 * @module Rendering/SpecializedObjectShaders
 * @description Wave 11B: Specialized GLSL + WGSL shaders for Simple Water (multi-subtracted
 * sine normals & sparkles), Complex Water (Beer-Lambert depth fog, Fresnel reflection/refraction,
 * caustics), Wormhole Racers Shields (harmonic waveform hex-grid), and Alien Planetary Surfaces.
 */

export const SIMPLE_WATER_WGSL = /* wgsl */ `
@fragment
fn fs_simple_water(@location(0) uv : vec2<f32>, @location(1) time : f32) -> @location(0) vec4<f32> {
    let w = sin(uv.x * 24.0 + time * 1.4) - sin(uv.y * 18.0 - time * 1.1);
    let sparkle = pow(max(0.0, sin(uv.x * 90.0 + time) * cos(uv.y * 90.0 - time * 1.3)), 16.0);
    return vec4<f32>(vec3<f32>(0.08, 0.42, 0.68) + vec3<f32>(0.1 * w) + vec3<f32>(sparkle), 0.86);
}
`;

export const COMPLEX_WATER_WGSL = /* wgsl */ `
@fragment
fn fs_complex_water(@location(0) normal : vec3<f32>, @location(1) viewDir : vec3<f32>, @location(2) depth : f32) -> @location(0) vec4<f32> {
    let fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(normalize(normal), normalize(viewDir)), 0.0), 5.0);
    let absorption = exp(-max(depth, 0.0) * vec3<f32>(0.45, 0.12, 0.08));
    let color = mix(vec3<f32>(0.04, 0.25, 0.42) * absorption, vec3<f32>(0.55, 0.78, 0.95), fresnel);
    return vec4<f32>(color, clamp(0.65 + 0.35 * fresnel, 0.0, 1.0));
}
`;

export const WORMHOLE_SHIELD_WGSL = /* wgsl */ `
@fragment
fn fs_wormhole_shield(@location(0) normal : vec3<f32>, @location(1) viewDir : vec3<f32>, @location(2) uv : vec2<f32>) -> @location(0) vec4<f32> {
    let rim = pow(1.0 - max(dot(normalize(normal), normalize(viewDir)), 0.0), 3.0);
    let hex = abs(sin(uv.x * 36.0) * sin(uv.y * 36.0));
    return vec4<f32>(vec3<f32>(0.22, 0.9, 1.0) * (0.4 + rim + 0.35 * hex), clamp(0.25 + rim * 0.75, 0.0, 1.0));
}
`;

export const PLANETARY_SURFACE_WGSL = /* wgsl */ `
@fragment
fn fs_planetary_surface(@location(0) normal : vec3<f32>, @location(1) viewDir : vec3<f32>) -> @location(0) vec4<f32> {
    let n = normalize(normal);
    let rim = pow(1.0 - max(dot(n, normalize(viewDir)), 0.0), 4.0);
    let slope = 1.0 - clamp(n.y, 0.0, 1.0);
    let col = mix(vec3<f32>(0.25, 0.55, 0.32), vec3<f32>(0.42, 0.38, 0.34), slope) + vec3<f32>(0.2, 0.55, 0.95) * rim * 0.4;
    return vec4<f32>(col, 1.0);
}
`;

export function createSimpleWaterMaterial(params = {}) {
    const mat = new THREE.ShaderMaterial({
        transparent: true,
        uniforms: {
            uTime: { value: params.time ?? 0.0 },
            uShallowColor: { value: new THREE.Color(params.shallowColor ?? 0x2ec4e8) },
            uDeepColor: { value: new THREE.Color(params.deepColor ?? 0x0b3c5d) },
            uSparkleStrength: { value: params.sparkleStrength ?? 0.85 },
            uWaveScale: { value: params.waveScale ?? 12.0 }
        },
        vertexShader: /* glsl */ `
            varying vec2 vUv;
            varying vec3 vNormal;
            varying vec3 vViewPos;
            void main() {
                vUv = uv;
                vNormal = normalize(normalMatrix * normal);
                vec4 mv = modelViewMatrix * vec4(position, 1.0);
                vViewPos = -mv.xyz;
                gl_Position = projectionMatrix * mv;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform float uTime;
            uniform vec3 uShallowColor;
            uniform vec3 uDeepColor;
            uniform float uSparkleStrength;
            uniform float uWaveScale;
            varying vec2 vUv;
            varying vec3 vNormal;
            varying vec3 vViewPos;
            void main() {
                float s1 = sin(vUv.x * uWaveScale + uTime * 1.4);
                float s2 = sin(vUv.y * (uWaveScale * 0.8) - uTime * 1.1);
                float s3 = sin((vUv.x + vUv.y) * (uWaveScale * 1.6) + uTime * 0.7);
                float waveMix = clamp((s1 - s2 - s3) * 0.25 + 0.5, 0.0, 1.0);
                vec3 col = mix(uDeepColor, uShallowColor, waveMix);
                float sparkle = pow(max(0.0, sin(vUv.x * 95.0 + uTime * 2.1) * cos(vUv.y * 95.0 - uTime * 1.7)), 14.0) * uSparkleStrength;
                col += vec3(sparkle);
                gl_FragColor = vec4(col, 0.85);
            }
        `
    });
    mat.userData = { shaderId: 'simple_water', wgslSource: SIMPLE_WATER_WGSL };
    return mat;
}

export function createComplexWaterMaterial(params = {}) {
    const mat = new THREE.ShaderMaterial({
        transparent: true,
        uniforms: {
            uTime: { value: params.time ?? 0.0 },
            uDepthFogDensity: { value: params.depthFogDensity ?? 0.35 },
            uRefractionIOR: { value: params.refractionIOR ?? 1.333 },
            uCausticIntensity: { value: params.causticIntensity ?? 0.45 },
            uDeepColor: { value: new THREE.Color(params.deepColor ?? 0x06243d) },
            uReflectColor: { value: new THREE.Color(params.reflectColor ?? 0x8cc8f5) }
        },
        vertexShader: /* glsl */ `
            varying vec2 vUv;
            varying vec3 vNormal;
            varying vec3 vViewPos;
            void main() {
                vUv = uv;
                vNormal = normalize(normalMatrix * normal);
                vec4 mv = modelViewMatrix * vec4(position, 1.0);
                vViewPos = -mv.xyz;
                gl_Position = projectionMatrix * mv;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform float uTime;
            uniform float uDepthFogDensity;
            uniform float uRefractionIOR;
            uniform float uCausticIntensity;
            uniform vec3 uDeepColor;
            uniform vec3 uReflectColor;
            varying vec2 vUv;
            varying vec3 vNormal;
            varying vec3 vViewPos;
            void main() {
                vec3 n = normalize(vNormal);
                vec3 v = normalize(vViewPos);
                float f0 = pow((1.0 - uRefractionIOR) / (1.0 + uRefractionIOR), 2.0);
                float fresnel = f0 + (1.0 - f0) * pow(1.0 - max(dot(n, v), 0.0), 5.0);
                float depth = clamp(length(vViewPos) * 0.02 * uDepthFogDensity, 0.0, 1.0);
                vec3 beer = exp(-depth * vec3(1.8, 0.65, 0.35));
                float caustic = pow(max(0.0, sin(vUv.x * 40.0 + uTime) * sin(vUv.y * 40.0 - uTime * 1.2)), 6.0) * uCausticIntensity;
                vec3 col = mix(uDeepColor * beer + vec3(caustic * 0.6, caustic * 0.85, caustic), uReflectColor, fresnel);
                gl_FragColor = vec4(col, clamp(0.65 + 0.35 * fresnel, 0.0, 1.0));
            }
        `
    });
    mat.userData = { shaderId: 'complex_water', wgslSource: COMPLEX_WATER_WGSL };
    return mat;
}

export function createWormholeShieldMaterial(params = {}) {
    const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
            uTime: { value: params.time ?? 0.0 },
            uColor: { value: new THREE.Color(params.color ?? 0x38e8ff) },
            uWaveformMode: { value: params.waveformMode ?? 0 }, // 0=sine, 1=triangle, 2=saw, 3=square
            uOverdrive: { value: params.overdrive ?? 0.0 },
            uImpactPoint: { value: new THREE.Vector3(...(params.impactPoint || [0, 0, 0])) },
            uImpactTime: { value: params.impactTime ?? 0.0 }
        },
        vertexShader: /* glsl */ `
            varying vec2 vUv;
            varying vec3 vNormal;
            varying vec3 vViewPos;
            varying vec3 vLocalPos;
            void main() {
                vUv = uv;
                vLocalPos = position;
                vNormal = normalize(normalMatrix * normal);
                vec4 mv = modelViewMatrix * vec4(position, 1.0);
                vViewPos = -mv.xyz;
                gl_Position = projectionMatrix * mv;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform float uTime;
            uniform vec3 uColor;
            uniform float uWaveformMode;
            uniform float uOverdrive;
            uniform vec3 uImpactPoint;
            uniform float uImpactTime;
            varying vec2 vUv;
            varying vec3 vNormal;
            varying vec3 vViewPos;
            varying vec3 vLocalPos;
            void main() {
                vec3 n = normalize(vNormal);
                vec3 v = normalize(vViewPos);
                float rim = pow(1.0 - max(dot(n, v), 0.0), 2.5);
                float hex = abs(sin(vUv.x * 36.0) * sin(vUv.y * 36.0));
                float impactDist = distance(vLocalPos, uImpactPoint);
                float ripple = exp(-abs(impactDist - uImpactTime * 3.0) * 6.0) * max(0.0, 1.0 - uImpactTime);
                vec3 col = mix(uColor, vec3(1.0, 0.35, 0.55), uOverdrive) * (0.35 + rim + 0.3 * hex + ripple * 1.5);
                gl_FragColor = vec4(col, clamp(0.2 + rim * 0.75 + ripple * 0.6, 0.0, 1.0));
            }
        `
    });
    mat.userData = { shaderId: 'wormhole_shield', wgslSource: WORMHOLE_SHIELD_WGSL };
    return mat;
}

export function createPlanetarySurfaceMaterial(params = {}) {
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uBiomeTint: { value: new THREE.Color(params.biomeTint ?? 0x4b8f5a) },
            uRockColor: { value: new THREE.Color(params.rockColor ?? 0x6b625a) },
            uAtmosColor: { value: new THREE.Color(params.atmosColor ?? 0x5ab0ff) },
            uCryoSheen: { value: params.cryoSheen ?? 0.0 },
            uVolcanicGlow: { value: params.volcanicGlow ?? 0.0 }
        },
        vertexShader: /* glsl */ `
            varying vec3 vNormal;
            varying vec3 vViewPos;
            varying vec3 vWorldNormal;
            void main() {
                vNormal = normalize(normalMatrix * normal);
                vWorldNormal = normalize(mat3(modelMatrix) * normal);
                vec4 mv = modelViewMatrix * vec4(position, 1.0);
                vViewPos = -mv.xyz;
                gl_Position = projectionMatrix * mv;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform vec3 uBiomeTint;
            uniform vec3 uRockColor;
            uniform vec3 uAtmosColor;
            uniform float uCryoSheen;
            uniform float uVolcanicGlow;
            varying vec3 vNormal;
            varying vec3 vViewPos;
            varying vec3 vWorldNormal;
            void main() {
                vec3 n = normalize(vNormal);
                vec3 v = normalize(vViewPos);
                float slope = 1.0 - clamp(vWorldNormal.y, 0.0, 1.0);
                float rim = pow(1.0 - max(dot(n, v), 0.0), 4.0);
                vec3 col = mix(uBiomeTint, uRockColor, slope);
                col += uAtmosColor * rim * (0.35 + uCryoSheen * 0.5);
                col += vec3(1.0, 0.32, 0.06) * uVolcanicGlow * slope;
                gl_FragColor = vec4(col, 1.0);
            }
        `
    });
    mat.userData = { shaderId: 'planetary_surface', wgslSource: PLANETARY_SURFACE_WGSL };
    return mat;
}

export const ETCHING_ENGRAVING_WGSL = /* wgsl */ `
@fragment
fn fs_etching_engraving(@location(0) uv : vec2<f32>, @location(1) normal : vec3<f32>, @location(2) viewDir : vec3<f32>) -> @location(0) vec4<f32> {
    let n = normalize(normal);
    let l = normalize(vec3<f32>(0.45, 0.78, 0.42));
    let luma = max(dot(n, l), 0.0);
    let rim = pow(1.0 - max(dot(n, normalize(viewDir)), 0.0), 3.0);
    let hatchA = step(0.5, fract((uv.x + uv.y) * 48.0));
    let hatchB = step(0.5, fract((uv.x - uv.y) * 48.0));
    var ink = 0.0;
    if (luma < 0.72) { ink = max(ink, hatchA * 0.55); }
    if (luma < 0.42) { ink = max(ink, hatchB * 0.85); }
    ink = clamp(ink + rim * 0.85, 0.0, 1.0);
    let paper = vec3<f32>(0.95, 0.91, 0.85);
    let inkCol = vec3<f32>(0.09, 0.08, 0.06);
    return vec4<f32>(mix(paper, inkCol, ink), 1.0);
}
`;

export function createEtchingPortraitMaterial(params = {}) {
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uLineDensity: { value: params.lineDensity ?? 48.0 },
            uCrossHatchThreshold: { value: params.crossHatchThreshold ?? 0.45 },
            uInkColor: { value: new THREE.Color(params.inkColor ?? 0x181410) },
            uPaperColor: { value: new THREE.Color(params.paperColor ?? 0xf2e9d8) },
            uPaperGrain: { value: params.paperGrain ?? 0.18 },
            uContourStrength: { value: params.contourStrength ?? 0.85 }
        },
        vertexShader: /* glsl */ `
            varying vec2 vUv;
            varying vec3 vNormal;
            varying vec3 vViewPos;
            void main() {
                vUv = uv;
                vNormal = normalize(normalMatrix * normal);
                vec4 mv = modelViewMatrix * vec4(position, 1.0);
                vViewPos = -mv.xyz;
                gl_Position = projectionMatrix * mv;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform float uLineDensity;
            uniform float uCrossHatchThreshold;
            uniform vec3 uInkColor;
            uniform vec3 uPaperColor;
            uniform float uPaperGrain;
            uniform float uContourStrength;
            varying vec2 vUv;
            varying vec3 vNormal;
            varying vec3 vViewPos;
            void main() {
                vec3 n = normalize(vNormal);
                vec3 v = normalize(vViewPos);
                float ndotl = max(dot(n, normalize(vec3(0.45, 0.78, 0.42))), 0.0);
                float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0) * uContourStrength;
                float hatchA = step(0.55, fract((vUv.x + vUv.y) * uLineDensity));
                float hatchB = step(0.55, fract((vUv.x - vUv.y) * uLineDensity));
                float stipple = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
                float ink = 0.0;
                if (ndotl < 0.75) ink = max(ink, hatchA * 0.65);
                if (ndotl < uCrossHatchThreshold) ink = max(ink, hatchB * 0.9);
                if (ndotl < 0.18 && stipple > 0.35) ink = 1.0;
                ink = clamp(ink + rim, 0.0, 1.0);
                vec3 paper = uPaperColor * (1.0 - (stipple - 0.5) * uPaperGrain * 0.25);
                gl_FragColor = vec4(mix(paper, uInkColor, ink), 1.0);
            }
        `
    });
    mat.userData = { shaderId: 'etching_engraving', wgslSource: ETCHING_ENGRAVING_WGSL };
    return mat;
}
