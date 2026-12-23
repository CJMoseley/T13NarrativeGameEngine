import * as THREE from 'three';

/**
 * @module Rendering/ParticleAndBeamShaders
 * @description Wave 11B: GLSL + WGSL shaders for Energy/Plasma Beams,
 * Soft GPU Particles, and pulsing Interactable Selection Outlines.
 */

export const ENERGY_BEAM_WGSL = /* wgsl */ `
@fragment
fn fs_energy_beam(@location(0) uv : vec2<f32>, @location(1) time : f32) -> @location(0) vec4<f32> {
    let core = exp(-pow(abs(uv.y - 0.5) * 4.5, 2.0));
    let pulse = 0.75 + 0.25 * sin(uv.x * 20.0 - time * 12.0);
    return vec4<f32>(vec3<f32>(0.3, 0.9, 1.0) * core * pulse, core);
}
`;

export const SOFT_PARTICLE_WGSL = /* wgsl */ `
@fragment
fn fs_soft_particle(@location(0) uv : vec2<f32>, @location(1) tint : vec3<f32>) -> @location(0) vec4<f32> {
    let c = uv * 2.0 - vec2<f32>(1.0, 1.0);
    let r2 = dot(c, c);
    if (r2 > 1.0) { discard; }
    return vec4<f32>(tint, exp(-3.0 * r2));
}
`;

export const SELECTION_OUTLINE_WGSL = /* wgsl */ `
@fragment
fn fs_selection_outline(@location(0) normal : vec3<f32>, @location(1) viewDir : vec3<f32>, @location(2) time : f32) -> @location(0) vec4<f32> {
    let rim = pow(1.0 - max(dot(normalize(normal), normalize(viewDir)), 0.0), 2.0);
    let pulse = 0.75 + 0.25 * sin(time * 3.0);
    return vec4<f32>(vec3<f32>(0.22, 0.91, 1.0) * pulse, clamp(rim * pulse, 0.2, 1.0));
}
`;

export function createEnergyBeamMaterial(params = {}) {
    const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
            uTime: { value: params.time ?? 0.0 },
            uCoreColor: { value: new THREE.Color(params.coreColor ?? 0xffffff) },
            uEdgeColor: { value: new THREE.Color(params.edgeColor ?? 0x38e8ff) },
            uScrollSpeed: { value: params.scrollSpeed ?? 6.0 },
            uPulse: { value: params.pulse ?? 1.0 }
        },
        vertexShader: /* glsl */ `
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
        `,
        fragmentShader: /* glsl */ `
            uniform float uTime;
            uniform vec3 uCoreColor;
            uniform vec3 uEdgeColor;
            uniform float uScrollSpeed;
            uniform float uPulse;
            varying vec2 vUv;
            void main() {
                float d = abs(vUv.y - 0.5) * 2.0;
                float core = exp(-d * d * 6.0);
                float edge = exp(-d * d * 1.8);
                float scroll = 0.75 + 0.25 * sin(vUv.x * 24.0 - uTime * uScrollSpeed);
                vec3 col = mix(uEdgeColor, uCoreColor, core) * scroll * uPulse;
                gl_FragColor = vec4(col, clamp(edge * scroll, 0.0, 1.0));
            }
        `
    });
    mat.userData = { shaderId: 'energy_beam', wgslSource: ENERGY_BEAM_WGSL };
    return mat;
}

export function createSoftParticleMaterial(params = {}) {
    const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
            uColor: { value: new THREE.Color(params.color ?? 0xffd166) },
            uOpacity: { value: params.opacity ?? 0.85 },
            uGlow: { value: params.glow ?? 1.2 },
            uKind: { value: params.kind ?? 'sparks' }
        },
        vertexShader: /* glsl */ `
            varying vec2 vUv;
            void main() {
                vUv = uv;
                mat4 mvMat = modelViewMatrix;
                #ifdef USE_INSTANCING
                    mvMat = modelViewMatrix * instanceMatrix;
                #endif
                gl_Position = projectionMatrix * mvMat * vec4(position, 1.0);
            }
        `,
        fragmentShader: /* glsl */ `
            uniform vec3 uColor;
            uniform float uOpacity;
            uniform float uGlow;
            varying vec2 vUv;
            void main() {
                vec2 c = vUv * 2.0 - 1.0;
                float r2 = dot(c, c);
                if (r2 > 1.0) discard;
                float falloff = exp(-3.0 * r2);
                gl_FragColor = vec4(uColor * uGlow, uOpacity * falloff);
            }
        `
    });
    mat.userData = { shaderId: 'soft_particle', wgslSource: SOFT_PARTICLE_WGSL };
    return mat;
}

export function createSelectionOutlineMaterial(params = {}) {
    const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
        uniforms: {
            uTime: { value: params.time ?? 0.0 },
            uOutlineColor: { value: new THREE.Color(params.color ?? 0x38e8ff) },
            uPulseSpeed: { value: params.pulseSpeed ?? 2.8 },
            uThickness: { value: params.thickness ?? 1.03 }
        },
        vertexShader: /* glsl */ `
            uniform float uThickness;
            varying vec3 vNormal;
            varying vec3 vViewPos;
            void main() {
                vec3 expanded = position * uThickness;
                vNormal = normalize(normalMatrix * normal);
                vec4 mv = modelViewMatrix * vec4(expanded, 1.0);
                vViewPos = -mv.xyz;
                gl_Position = projectionMatrix * mv;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform float uTime;
            uniform vec3 uOutlineColor;
            uniform float uPulseSpeed;
            varying vec3 vNormal;
            varying vec3 vViewPos;
            void main() {
                float pulse = 0.72 + 0.28 * sin(uTime * uPulseSpeed);
                gl_FragColor = vec4(uOutlineColor * pulse, clamp(0.85 * pulse, 0.2, 1.0));
            }
        `
    });
    mat.userData = { shaderId: 'selection_outline', wgslSource: SELECTION_OUTLINE_WGSL };
    return mat;
}
