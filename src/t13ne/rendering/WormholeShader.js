import * as THREE from 'three';

/**
 * Dynamic plasma shader for the rebuilt Wormhole Racers tunnel.
 * Responds to ship standing waves, harmonic consonance/instability, gravity wells,
 * breakbeat pulses, and ship wall-contact pressure.
 */
export const WormholeShader = {
    uniforms: {
        u_time: { value: 0.0 },
        u_speed: { value: 1.0 },
        u_instability: { value: 0.2 },
        u_consonance: { value: 1.0 },
        u_turbulence: { value: 0.3 },
        u_funnelRatio: { value: 0.12 },
        u_tuningRatio: { value: 1.0 },
        u_gravityWell: { value: 0.0 },
        u_beatPulse: { value: 0.0 },
        u_noiseStrength: { value: 0.5 },
        u_shaderMode: { value: 0.0 },
        u_audioOnlyHarmonics: { value: 1.0 },
        u_waveFreqs: { value: new THREE.Vector4(1.0, 2.0, 3.0, 4.0) },
        u_waveAmps: { value: new THREE.Vector4(0.4, 0.25, 0.15, 0.1) },
        u_contactPoint: { value: new THREE.Vector3(0.5, 0.0, 0.0) },
        u_freqs: { value: new THREE.Vector4(300, 400, 150, 250) },
        u_env1: { value: new THREE.Vector4(15, 0.2, 600.0, 0.05) },
        u_baseColor: { value: new THREE.Color(0x161642) },
        u_accentColor: { value: new THREE.Color(0x38e8ff) },
        u_forkColor: { value: new THREE.Color(0xd8b236) }
    },
    vertexShader: `
        uniform float u_time;
        uniform float u_instability;
        uniform float u_turbulence;
        uniform float u_beatPulse;
        uniform vec4 u_waveFreqs;
        uniform vec4 u_waveAmps;
        uniform vec3 u_contactPoint;

        varying vec2 v_uv;
        varying float v_standingWave;
        varying float v_contactGlow;
        varying float v_instabilityBand;

        void main() {
            v_uv = uv;
            float u = uv.y;
            float theta = uv.x * 6.28318530718;

            // Standing-wave ("guitar string") vibration from active ship frequencies
            float w1 = sin(3.14159265 * 1.0 * u) * cos(u_time * u_waveFreqs.x + theta) * u_waveAmps.x;
            float w2 = sin(3.14159265 * 2.0 * u) * cos(u_time * u_waveFreqs.y + 2.0 * theta) * u_waveAmps.y;
            float w3 = sin(3.14159265 * 3.0 * u) * cos(u_time * u_waveFreqs.z + 3.0 * theta) * u_waveAmps.z;
            float w4 = sin(3.14159265 * 4.0 * u) * cos(u_time * u_waveFreqs.w + 4.0 * theta) * u_waveAmps.w;
            v_standingWave = w1 + w2 + w3 + w4;

            // Local wall-contact ripple & opposite-node counter-flex cue
            float du = u - u_contactPoint.x;
            float contactDist = abs(du);
            v_contactGlow = u_contactPoint.z * exp(-contactDist * 28.0) * max(0.0, cos(theta - u_contactPoint.y));
            v_instabilityBand = clamp(u_instability + u_turbulence * sin(3.14159265 * u) * 0.4 + u_beatPulse * 0.2, 0.0, 1.0);

            vec3 displaced = position + normal * (v_standingWave * 0.25);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
        }
    `,
    fragmentShader: `
        uniform float u_time;
        uniform float u_speed;
        uniform float u_consonance;
        uniform float u_tuningRatio;
        uniform float u_gravityWell;
        uniform float u_beatPulse;
        uniform float u_shaderMode;
        uniform float u_audioOnlyHarmonics;
        uniform vec3 u_baseColor;
        uniform vec3 u_accentColor;
        uniform vec3 u_forkColor;

        varying vec2 v_uv;
        varying float v_standingWave;
        varying float v_contactGlow;
        varying float v_instabilityBand;

        void main() {
            float u = v_uv.y;
            float theta = v_uv.x * 6.28318530718;

            // Continuous plasma currents rushing TOWARD the viewer (+u_time pulls deep throat u=1 -> mouth u=0)
            float ribCount = (u_audioOnlyHarmonics > 0.5) ? 10.0 : (8.0 + floor(u_tuningRatio * 3.0));
            float helicalTwist = theta * 3.0 - u_time * (1.25 * u_speed);
            float flowA = 0.5 + 0.5 * sin(u * 26.0 + u_time * (6.2 * u_speed) + sin(helicalTwist) * 1.45);
            float flowB = 0.5 + 0.5 * cos(u * 44.0 + u_time * (9.5 * u_speed) - theta * 5.0);
            float streaks = 0.5 + 0.5 * sin(theta * ribCount + sin(u * 14.0 + u_time * (3.6 * u_speed)) * 0.85);
            float plasma = clamp(flowA * 0.50 + flowB * 0.28 + streaks * 0.22, 0.0, 1.0);
            float harmonicVisualWeight = (u_audioOnlyHarmonics > 0.5) ? 0.65 : clamp(u_consonance, 0.25, 1.0);

            // Lift base color so the wormhole membrane stays solid & luminous with zero black wall gaps
            vec3 solidBase = max(u_baseColor, vec3(0.08, 0.14, 0.34));
            vec3 deepViolet = mix(solidBase, vec3(0.32, 0.18, 0.64), 0.35 + 0.25 * streaks);
            vec3 col = mix(deepViolet, u_accentColor, clamp(plasma * (0.48 + 0.32 * u_beatPulse), 0.0, 0.92));
            col = mix(col, u_forkColor, clamp(v_instabilityBand * 0.52 + u_gravityWell * 0.25, 0.0, 0.82));

            // Highlight standing-wave crests & wall contact pressure without dark dropouts
            col += u_accentColor * (0.06 + abs(v_standingWave) * 0.32 * harmonicVisualWeight);
            col += vec3(1.0, 0.45, 0.15) * clamp(v_contactGlow, 0.0, 1.0);

            // Shader mode stylization:
            // 0 = Cel-Shaded Cartoon | 1 = Synthwave Neon Grid | 2 = Reflective Sci-Fi
            // 3 = Flat Retro PS1/PS2 | 4 = Vector Wireframe Simulator
            if (u_shaderMode < 0.5) {
                col = max(vec3(0.08, 0.13, 0.32), floor(col * 6.0 + 0.45) / 6.0);
            } else if (u_shaderMode < 1.5) {
                float gridLine = max(pow(0.5 + 0.5 * sin(u * 110.0 + u_time * (7.5 * u_speed)), 10.0), pow(0.5 + 0.5 * sin(theta * 16.0), 10.0));
                col = mix(vec3(0.07, 0.04, 0.18), vec3(0.22, 0.92, 1.0), gridLine * 0.85) + vec3(0.95, 0.22, 0.75) * (plasma * 0.28);
            } else if (u_shaderMode < 2.5) {
                float spec = pow(clamp(0.5 + 0.5 * cos(theta - u_time * 0.4), 0.0, 1.0), 5.0);
                col = col * 0.88 + vec3(0.55, 0.78, 1.0) * (spec * 0.42);
            } else if (u_shaderMode < 3.5) {
                col = max(vec3(0.08, 0.12, 0.28), floor(col * 8.0) / 8.0);
            } else {
                float wire = max(pow(0.5 + 0.5 * sin(u * 64.0 + u_time * (5.5 * u_speed)), 10.0), pow(0.5 + 0.5 * sin(theta * 12.0), 10.0));
                col = vec3(0.18, 0.95, 0.68) * (0.28 + 0.72 * wire);
            }

            gl_FragColor = vec4(col, 0.98);
        }
    `
};

/**
 * Instantiates a configured Three.js ShaderMaterial backed by WormholeShader.
 * @param {object} [options]
 * @returns {THREE.ShaderMaterial}
 */
export function createWormholeShaderMaterial(options = {}) {
    const uniforms = THREE.UniformsUtils.clone(WormholeShader.uniforms);
    if (Number.isFinite(options.noiseStrength)) uniforms.u_noiseStrength.value = options.noiseStrength;
    if (Number.isFinite(options.funnelRatio)) uniforms.u_funnelRatio.value = options.funnelRatio;
    if (Number.isFinite(options.speed)) uniforms.u_speed.value = options.speed;
    if (Number.isFinite(options.instability)) uniforms.u_instability.value = options.instability;
    if (Number.isFinite(options.consonance)) uniforms.u_consonance.value = options.consonance;
    if (Number.isFinite(options.tuningRatio)) uniforms.u_tuningRatio.value = options.tuningRatio;
    if (Number.isFinite(options.shaderModeIndex)) uniforms.u_shaderMode.value = options.shaderModeIndex;
    if (options.audioOnlyHarmonics !== undefined) uniforms.u_audioOnlyHarmonics.value = options.audioOnlyHarmonics ? 1.0 : 0.0;
    if (options.baseColor) uniforms.u_baseColor.value = new THREE.Color(options.baseColor);
    if (options.accentColor) uniforms.u_accentColor.value = new THREE.Color(options.accentColor);
    if (options.forkColor) uniforms.u_forkColor.value = new THREE.Color(options.forkColor);

    return new THREE.ShaderMaterial({
        uniforms,
        vertexShader: WormholeShader.vertexShader,
        fragmentShader: WormholeShader.fragmentShader,
        transparent: options.transparent !== false,
        side: options.side ?? THREE.DoubleSide
    });
}
