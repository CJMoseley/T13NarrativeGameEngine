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

            // Scrolling breakbeat & velocity rings + harmonic longitudinal lanes/ribs
            float ringPhase = u * 96.0 - u_time * (6.0 * u_speed);
            float rings = pow(0.5 + 0.5 * sin(ringPhase), 6.0);
            float ribCount = (u_audioOnlyHarmonics > 0.5) ? 12.0 : (8.0 + floor(u_tuningRatio * 4.0));
            float ribs = pow(0.5 + 0.5 * sin(theta * ribCount), 4.0);
            float harmonicVisualWeight = (u_audioOnlyHarmonics > 0.5) ? 0.65 : clamp(u_consonance, 0.2, 1.0);

            vec3 col = mix(u_baseColor, u_accentColor, clamp(rings * (0.45 + 0.45 * u_beatPulse) + ribs * 0.35, 0.0, 1.0));
            col = mix(col, u_forkColor, clamp(v_instabilityBand * 0.65 + u_gravityWell * 0.25, 0.0, 1.0));

            // Highlight standing-wave crests & wall contact pressure
            col += u_accentColor * abs(v_standingWave) * 0.35 * harmonicVisualWeight;
            col += vec3(1.0, 0.45, 0.15) * clamp(v_contactGlow, 0.0, 1.0);

            // Shader mode stylization:
            // 0 = Cel-Shaded Cartoon | 1 = Synthwave Neon Grid | 2 = Reflective Sci-Fi
            // 3 = Flat Retro PS1/PS2 | 4 = Vector Wireframe Simulator
            if (u_shaderMode < 0.5) {
                col = floor(col * 4.0 + 0.25) / 4.0;
            } else if (u_shaderMode < 1.5) {
                float gridLine = max(pow(0.5 + 0.5 * sin(u * 120.0), 10.0), pow(0.5 + 0.5 * sin(theta * 16.0), 10.0));
                col = mix(vec3(0.05, 0.02, 0.12), vec3(0.22, 0.92, 1.0), gridLine * 0.85) + vec3(0.95, 0.15, 0.72) * rings * 0.35;
            } else if (u_shaderMode < 2.5) {
                float spec = pow(clamp(0.5 + 0.5 * cos(theta - u_time * 0.4), 0.0, 1.0), 6.0);
                col = col * 0.85 + vec3(0.55, 0.78, 1.0) * (spec * 0.45);
            } else if (u_shaderMode < 3.5) {
                col = floor(col * 8.0) / 8.0;
            } else {
                float wire = max(pow(0.5 + 0.5 * sin(u * 64.0), 12.0), pow(0.5 + 0.5 * sin(theta * 12.0), 12.0));
                col = vec3(0.18, 0.95, 0.68) * (0.25 + 0.75 * wire);
            }

            gl_FragColor = vec4(col, 0.92);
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
