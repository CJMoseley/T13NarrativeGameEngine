import * as THREE from 'three';

/**
 * Dynamic plasma shader for the rebuilt Wormhole Racers tunnel.
 * Responds to ship standing waves, harmonic consonance/instability, gravity wells,
 * breakbeat pulses, and ship wall-contact pressure.
 */
export const WormholeShader = {
    uniforms: {
        u_time: { value: 0.0 },
        u_playerU: { value: -1.0 },
        u_uWindow: { value: 0.085 },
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
        uniform float u_playerU;
        uniform float u_uWindow;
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
        varying vec3 v_viewNormal;
        varying vec3 v_viewPos;

        // Seamless 360-degree Gaussian colour wheel (Red -> Orange -> Yellow -> Green -> Cyan -> Blue -> Violet -> Red)
        vec3 spectrumColor(float phase) {
            float t = fract(phase / 6.28318530718);
            float dR = abs(fract(t - 0.000 + 0.5) - 0.5);
            float dG = abs(fract(t - 0.333 + 0.5) - 0.5);
            float dB = abs(fract(t - 0.667 + 0.5) - 0.5);
            float r = exp(-0.5 * pow(dR / 0.19, 2.0));
            float g = exp(-0.5 * pow(dG / 0.19, 2.0));
            float b = exp(-0.5 * pow(dB / 0.19, 2.0));
            float peak = max(0.001, max(r, max(g, b)));
            return clamp(vec3(r, g, b) / peak, 0.0, 1.0);
        }

        void main() {
            v_uv = uv;
            float u = uv.y;
            float theta = uv.x * 6.28318530718;

            // Standing-wave ("guitar string") vibration from active ship frequencies
            float w1 = sin(3.14159265 * 1.0 * u) * cos(u_time * 0.35 * u_waveFreqs.x + theta) * u_waveAmps.x;
            float w2 = sin(3.14159265 * 2.0 * u) * cos(u_time * 0.35 * u_waveFreqs.y + 2.0 * theta) * u_waveAmps.y;
            float w3 = sin(3.14159265 * 3.0 * u) * cos(u_time * 0.35 * u_waveFreqs.z + 3.0 * theta) * u_waveAmps.z;
            float w4 = sin(3.14159265 * 4.0 * u) * cos(u_time * 0.35 * u_waveFreqs.w + 4.0 * theta) * u_waveAmps.w;
            v_standingWave = w1 + w2 + w3 + w4;

            // Local wall-contact ripple & opposite-node counter-flex cue
            float du = u - u_contactPoint.x;
            float contactDist = abs(du);
            float contactRipple = sin(du * 420.0 - u_time * 6.0) * exp(-contactDist * 65.0) * u_contactPoint.z * 0.6;
            v_contactGlow = u_contactPoint.z * exp(-contactDist * 28.0) * max(0.0, cos(theta - u_contactPoint.y));
            v_instabilityBand = clamp(u_instability + u_turbulence * sin(3.14159265 * u) * 0.4 + u_beatPulse * 0.2, 0.0, 1.0);

            vec3 displaced = position;
            vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
            v_viewPos = mvPos.xyz;
            v_viewNormal = normalize(normalMatrix * normal);
            gl_Position = projectionMatrix * mvPos;
        }
    `,
    fragmentShader: `
        uniform float u_time;
        uniform float u_playerU;
        uniform float u_uWindow;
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
        varying vec3 v_viewNormal;
        varying vec3 v_viewPos;

        // Seamless 360-degree Gaussian colour wheel (Red -> Orange -> Yellow -> Green -> Cyan -> Blue -> Violet -> Red)
        vec3 spectrumColor(float phase) {
            float t = fract(phase / 6.28318530718);
            float dR = abs(fract(t - 0.000 + 0.5) - 0.5);
            float dG = abs(fract(t - 0.333 + 0.5) - 0.5);
            float dB = abs(fract(t - 0.667 + 0.5) - 0.5);
            float r = exp(-0.5 * pow(dR / 0.19, 2.0));
            float g = exp(-0.5 * pow(dG / 0.19, 2.0));
            float b = exp(-0.5 * pow(dB / 0.19, 2.0));
            float peak = max(0.001, max(r, max(g, b)));
            return clamp(vec3(r, g, b) / peak, 0.0, 1.0);
        }

        void main() {
            float u = v_uv.y;
            float theta = v_uv.x * 6.28318530718;

            // Organic swirling helical plasma currents & membrane ripples rushing TOWARD the viewer (zero grid lines)
            float warpA = sin(u * 38.0 - theta * 3.0 + u_time * (0.7 * u_speed));
            float warpB = cos(u * 62.0 + theta * 2.0 - u_time * (0.7 * u_speed));
            float currentA = 0.5 + 0.5 * sin(u * 135.0 + u_time * (16.0 * u_speed) + theta * 2.0 + warpA * 2.4);
            float currentB = 0.5 + 0.5 * cos(u * 210.0 + u_time * (24.0 * u_speed) - theta * 4.0 + warpB * 1.9);
            float eddy = 0.5 + 0.5 * sin((u * 95.0 + theta * 3.0) + u_time * (12.0 * u_speed) + warpA * 1.6);
            float plasma = clamp(currentA * 0.45 + currentB * 0.32 + eddy * 0.23, 0.0, 1.0);
            float harmonicVisualWeight = (u_audioOnlyHarmonics > 0.5) ? 0.65 : clamp(u_consonance, 0.25, 1.0);

            // Glossy gel specular + Fresnel sheen + topographic crest contour lines on standing-wave hills
            vec3 N = normalize(v_viewNormal);
            vec3 V = normalize(-v_viewPos);
            vec3 L = normalize(vec3(0.35, 0.65, 0.68));
            vec3 H = normalize(L + V);
            float spec = pow(max(0.0, dot(N, H)), 24.0);
            float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.2);
            float crest = smoothstep(0.18, 0.42, abs(v_standingWave));
            float contourEdge = smoothstep(0.16, 0.24, abs(v_standingWave)) * (1.0 - smoothstep(0.24, 0.34, abs(v_standingWave)));

            // Static spatial surface features anchored to (u, theta) so the ship physically flies past them
            float staticPatch = 0.5 + 0.5 * (sin(u * 320.0 + sin(theta * 3.0) * 1.8) * cos(theta * 4.0 + cos(u * 140.0) * 1.4));
            float staticSpots = pow(max(0.0, sin(u * 240.0 + theta * 5.0) * cos(u * 165.0 - theta * 7.0)), 3.0);
            float staticVeins = pow(0.5 + 0.5 * sin(theta * 9.0 + sin(u * 210.0) * 2.2), 6.0);

            // Moving harmonic pulses & streaks rushing toward the viewer
            float pulseWave = pow(0.5 + 0.5 * sin(u * 190.0 + u_time * (14.0 * u_speed)), 5.0);
            float streakGlint = pow(0.5 + 0.5 * sin(theta * 14.0 + u * 85.0 + u_time * (18.0 * u_speed)), 8.0);

            // Deep cosmic indigo/violet base with full-spectrum harmonic colour bands + static solidity contrast
            float spectralPhase = theta + sin(u * 28.0 + u_time * (0.7 * u_speed)) * 0.65;
            vec3 harmonicBand = spectrumColor(spectralPhase);
            vec3 dimSoft = vec3(0.04, 0.04, 0.11);
            vec3 solidVibrant = mix(harmonicBand, vec3(1.0, 0.96, 0.85), staticSpots * 0.35);
            float solidityVis = smoothstep(0.22, 0.78, staticPatch);
            vec3 col = mix(dimSoft, solidVibrant, 0.25 + 0.72 * solidityVis);
            col = mix(col, u_forkColor, clamp(v_instabilityBand * 0.22 + u_gravityWell * 0.18, 0.0, 0.45));
            col += harmonicBand * (staticVeins * 0.18);

            // 3D surface shading: Lambertian diffuse + valley AO + subtle specular gel sheen
            float diffuse = 0.55 + 0.45 * max(0.0, dot(N, L));
            float valleyAO = 0.72 + 0.28 * clamp(v_standingWave * 0.5 + 0.5, 0.0, 1.0);
            col *= diffuse * valleyAO;

            // Highlight standing-wave crests, contour edges, specular gel sheen & wall contact pressure
            col += u_accentColor * (crest * 0.26 * harmonicVisualWeight + fresnel * 0.22);
            col += vec3(0.82, 0.95, 1.0) * (spec * 0.32 + contourEdge * 0.22);
            col += vec3(1.0, 0.45, 0.15) * clamp(v_contactGlow, 0.0, 1.0);

            // Shader mode stylization:
            // 0 = Cel-Shaded Cartoon | 1 = Synthwave Neon Grid | 2 = Reflective Sci-Fi
            // 3 = Flat Retro PS1/PS2 | 4 = Vector Wireframe Simulator
            if (u_shaderMode < 0.5) {
                col = max(vec3(0.08, 0.13, 0.32), floor(col * 6.0 + 0.45) / 6.0);
                col += vec3(0.65, 0.95, 1.0) * contourEdge * 0.25;
            } else if (u_shaderMode < 1.5) {
                float gridLine = max(pow(0.5 + 0.5 * sin(u * 110.0 + u_time * (7.5 * u_speed)), 10.0), pow(0.5 + 0.5 * sin(theta * 16.0), 10.0));
                col = mix(vec3(0.07, 0.04, 0.18), vec3(0.22, 0.92, 1.0), gridLine * 0.85) + vec3(0.95, 0.22, 0.75) * (plasma * 0.28);
            } else if (u_shaderMode < 2.5) {
                float specGlow = pow(clamp(0.5 + 0.5 * cos(theta - u_time * 0.4), 0.0, 1.0), 5.0);
                col = col * 0.85 + vec3(0.18, 0.45, 0.85) * (specGlow * 0.24);
            } else if (u_shaderMode < 3.5) {
                col = max(vec3(0.08, 0.12, 0.28), floor(col * 8.0) / 8.0);
            } else {
                float wire = max(pow(0.5 + 0.5 * sin(u * 64.0 + u_time * (5.5 * u_speed)), 10.0), pow(0.5 + 0.5 * sin(theta * 12.0), 10.0));
                col = vec3(0.18, 0.95, 0.68) * (0.28 + 0.72 * wire);
            }

            if (u_playerU >= 0.0) {
                float duAhead = u - u_playerU;
                if (duAhead < -0.025 || duAhead > u_uWindow) discard;
                float edgeFade = smoothstep(u_uWindow, u_uWindow * 0.65, duAhead) * smoothstep(-0.025, -0.005, duAhead);
                col *= edgeFade;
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
