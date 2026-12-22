import * as THREE from 'three';

/**
 * @module Rendering/CelShader
 * @description Custom Cel-Shader with configurable quantization and painterly effects.
 */
export const CelShader = {
    uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.common,
        THREE.UniformsLib.lights,
        {
            uTones: { value: 3 },
            uColor: { value: new THREE.Color(0xaaaaaa) },
            uHalftone: { value: 0.0 }, // 0 to 1
            uPointillism: { value: 0.0 },
            uEdgeThreshold: { value: 0.1 },
            uDimorphism: { value: 0.0 },
            uInkRimStrength: { value: 0.35 },
            uWatercolorBleed: { value: 0.25 }
        }
    ]),

    vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewPosition;
        varying vec2 vUv;
        #include <common>
        #include <skinning_pars_vertex>

        void main() {
            #include <skinning_vertex>
            #include <begin_vertex>
            #include <project_vertex>

            vNormal = normalize(normalMatrix * normal);
            vUv = uv;
            vViewPosition = -mvPosition.xyz;
            gl_Position = projectionMatrix * mvPosition;
        }
    `,

    fragmentShader: `
        uniform vec3 uColor;
        uniform float uTones;
        uniform float uHalftone;
        uniform float uPointillism;
        uniform float uDimorphism;
        uniform float uInkRimStrength;
        uniform float uWatercolorBleed;

        varying vec3 vNormal;
        varying vec3 vViewPosition;
        varying vec2 vUv;

        #include <common>
        #include <lights_pars_begin>

        void main() {
            vec3 normal = normalize(vNormal);
            vec3 viewDir = normalize(vViewPosition);

            // Standard N dot L lighting
            float dotNL = 0.0;
            if (directionalLights.length() > 0) {
                dotNL = dot(normal, directionalLights[0].direction);
            }
            float lightIntensity = smoothstep(0.0, 0.01, dotNL);

            // Quantize light intensity for cel-shading
            if (uTones > 1.0) {
                lightIntensity = floor(lightIntensity * uTones) / (uTones - 1.0);
            }

            vec3 finalColor = uColor * lightIntensity;
            finalColor = mix(finalColor, finalColor * vec3(0.88, 0.96, 1.12), uDimorphism * 0.5);

            // Ink rim + watercolor bleed
            float rim = pow(1.0 - max(dot(normal, viewDir), 0.0), 3.0) * uInkRimStrength;
            finalColor = mix(finalColor, vec3(0.05, 0.05, 0.07), rim);
            finalColor = mix(finalColor, finalColor * 0.92, uWatercolorBleed * 0.35);

            // Painterly Effect: Halftone
            if (uHalftone > 0.0) {
                float size = 50.0;
                vec2 nearest = floor(gl_FragCoord.xy / size) * size;
                float dist = distance(gl_FragCoord.xy, nearest + size * 0.5);
                float radius = uHalftone * size * 0.5 * lightIntensity;
                if (dist > radius) finalColor *= 0.8;
            }

            // Painterly Effect: Pointillism
            if (uPointillism > 0.0) {
                float noise = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
                if (noise < uPointillism) finalColor *= 1.2;
                else finalColor *= 0.9;
            }

            gl_FragColor = vec4(finalColor, 1.0);
        }
    `
};

/**
 * Creates a Cel-Shaded Material
 * @param {object} params
 * @returns {THREE.ShaderMaterial}
 */
export function createCelMaterial(params = {}) {
    const material = new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.clone(CelShader.uniforms),
        vertexShader: CelShader.vertexShader,
        fragmentShader: CelShader.fragmentShader,
        lights: true
    });

    if (params.color) material.uniforms.uColor.value.set(params.color);
    if (params.tones) material.uniforms.uTones.value = params.tones;
    if (params.dimorphism !== undefined) material.uniforms.uDimorphism.value = params.dimorphism;
    if (params.inkRimStrength !== undefined) material.uniforms.uInkRimStrength.value = params.inkRimStrength;
    if (params.watercolorBleed !== undefined) material.uniforms.uWatercolorBleed.value = params.watercolorBleed;

    return material;
}

/**
 * Applies a 128-byte MaterialUniformStruct ArrayBuffer or JS object to a CelShader material.
 * @param {THREE.ShaderMaterial} material
 * @param {ArrayBuffer|ArrayBufferView|object} bufferOrStruct
 */
export function applyMaterialUniformBuffer(material, bufferOrStruct) {
    if (!material || !material.uniforms) return false;
    if (bufferOrStruct instanceof ArrayBuffer || ArrayBuffer.isView(bufferOrStruct)) {
        const buffer = ArrayBuffer.isView(bufferOrStruct) ? bufferOrStruct.buffer : bufferOrStruct;
        const offset = ArrayBuffer.isView(bufferOrStruct) ? bufferOrStruct.byteOffset : 0;
        const f32 = new Float32Array(buffer, offset, Math.min(32, Math.floor((buffer.byteLength - offset) / 4)));
        if (material.uniforms.uColor) material.uniforms.uColor.value.setRGB(f32[0] ?? 0.7, f32[1] ?? 0.7, f32[2] ?? 0.7);
        if (material.uniforms.uDimorphism) material.uniforms.uDimorphism.value = f32[8] ?? 0.0;
        if (material.uniforms.uInkRimStrength && f32.length > 14) material.uniforms.uInkRimStrength.value = f32[14] ?? 0.35;
        if (material.uniforms.uWatercolorBleed && f32.length > 15) material.uniforms.uWatercolorBleed.value = f32[15] ?? 0.25;
        return true;
    }
    const s = bufferOrStruct || {};
    if (s.albedo && material.uniforms.uColor) {
        material.uniforms.uColor.value.setRGB(s.albedo[0] ?? 0.7, s.albedo[1] ?? 0.7, s.albedo[2] ?? 0.7);
    }
    if (s.dimorphism !== undefined && material.uniforms.uDimorphism) material.uniforms.uDimorphism.value = s.dimorphism;
    if (s.inkRimStrength !== undefined && material.uniforms.uInkRimStrength) material.uniforms.uInkRimStrength.value = s.inkRimStrength;
    if (s.watercolorBleed !== undefined && material.uniforms.uWatercolorBleed) material.uniforms.uWatercolorBleed.value = s.watercolorBleed;
    return true;
}
