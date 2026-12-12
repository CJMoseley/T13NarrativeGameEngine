/**
 * @module Games/WormholeRacers/ShieldWaveformPhysics
 * @description Unified waveform-driven shield geometry, physical traits, sympathetic chord/engine/wiring
 * resonance, slide-guitar pitch-bend boosts, and Distortion Overdrive mechanics.
 */

export const SHIELD_WAVEFORMS = Object.freeze(['sine', 'triangle', 'sawtooth', 'square', 'overdrive']);
export const SELECTABLE_SHIELD_WAVEFORMS = Object.freeze(['sine', 'triangle', 'sawtooth', 'square']);

export const SHIELD_WAVEFORM_PROFILES = Object.freeze({
    sine: Object.freeze({
        label: 'Sine',
        shortLabel: 'SIN',
        defence: 0.72,
        traction: 0.92,
        bounciness: 0.78,
        hardness: 0.45,
        rotationSpeed: 0.95,
        attackSpikes: 0.15,
        slideSpeed: 0.88,
        resonanceCurve: Object.freeze({
            peakGain: 1.05,
            bandwidth: 0.45,
            dissonanceDrive: 0.55,
            harmonicOrderWeights: [1.0, 0.2, 0.1]
        })
    }),
    triangle: Object.freeze({
        label: 'Triangle',
        shortLabel: 'TRI',
        defence: 0.78,
        traction: 0.85,
        bounciness: 0.35,
        hardness: 0.65,
        rotationSpeed: 1.18,
        attackSpikes: 0.40,
        slideSpeed: 1.15,
        resonanceCurve: Object.freeze({
            peakGain: 1.0,
            bandwidth: 0.60,
            dissonanceDrive: 0.72,
            harmonicOrderWeights: [0.85, 0.55, 0.35]
        })
    }),
    sawtooth: Object.freeze({
        label: 'Sawtooth',
        shortLabel: 'SAW',
        defence: 0.58,
        traction: 0.55,
        bounciness: 0.62,
        hardness: 0.86,
        rotationSpeed: 1.24,
        attackSpikes: 0.88,
        slideSpeed: 1.22,
        resonanceCurve: Object.freeze({
            peakGain: 0.95,
            bandwidth: 0.75,
            dissonanceDrive: 0.95,
            harmonicOrderWeights: [0.75, 0.8, 0.75]
        })
    }),
    square: Object.freeze({
        label: 'Square',
        shortLabel: 'SQR',
        defence: 0.96,
        traction: 0.64,
        bounciness: 0.82,
        hardness: 0.95,
        rotationSpeed: 0.88,
        attackSpikes: 0.55,
        slideSpeed: 0.92,
        resonanceCurve: Object.freeze({
            peakGain: 0.98,
            bandwidth: 0.55,
            dissonanceDrive: 0.82,
            harmonicOrderWeights: [0.8, 0.25, 0.85]
        })
    }),
    overdrive: Object.freeze({
        label: 'Overdrive',
        shortLabel: 'OVR',
        defence: 0.52,
        traction: 0.44,
        bounciness: 0.70,
        hardness: 0.92,
        rotationSpeed: 1.32,
        attackSpikes: 1.0,
        slideSpeed: 1.30,
        resonanceCurve: Object.freeze({
            peakGain: 0.85,
            bandwidth: 0.9,
            dissonanceDrive: 1.25,
            harmonicOrderWeights: [0.7, 0.9, 1.0]
        })
    })
});

const JUST_INTERVAL_NODES = Object.freeze([
    1.0,
    9 / 8,   // 1.125 Major 2nd
    6 / 5,   // 1.200 Minor 3rd
    5 / 4,   // 1.250 Major 3rd
    4 / 3,   // 1.333 Perfect 4th
    3 / 2,   // 1.500 Perfect 5th
    5 / 3,   // 1.667 Major 6th
    2.0      // 2.000 Octave
]);

function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, Number(v) || 0));
}

function clamp01(v) {
    return clamp(v, 0, 1);
}

/**
 * Normalizes a waveform name to a supported key.
 */
export function normalizeShieldWaveform(waveform = 'sine') {
    const key = String(waveform || 'sine').toLowerCase();
    return SHIELD_WAVEFORM_PROFILES[key] ? key : 'sine';
}

/**
 * Computes the complete physical & harmonic shield profile from a single waveform + engine tuning.
 */
export function computeShieldProfile(waveform = 'sine', {
    overdrive = false,
    tuningRatio = 1.0,
    driveFreqHz = 440,
    wiringSubharmonicFactor = 1.0
} = {}) {
    const baseKey = normalizeShieldWaveform(waveform);
    const base = SHIELD_WAVEFORM_PROFILES[baseKey];
    const isOverdrive = Boolean(overdrive) || baseKey === 'overdrive';
    const ovr = SHIELD_WAVEFORM_PROFILES.overdrive;

    const blend = isOverdrive ? 0.55 : 0.0;
    const lerpStat = (a, b) => Number((a * (1 - blend) + b * blend).toFixed(3));

    // Subharmonic wiring alignment subtly sharpens slide & resonance response
    const wiringError = Math.abs((Number(wiringSubharmonicFactor) || 1.0) - 1.0);
    const wiringClarity = clamp(1 - wiringError * 0.4, 0.7, 1.12);
    const freqFactor = clamp((Number(driveFreqHz) || 440) / 440, 0.75, 1.35);
    const ratioFactor = clamp(Number(tuningRatio) || 1.0, 0.75, 1.5);

    return {
        waveform: baseKey,
        label: isOverdrive ? `${base.label} [OVR]` : base.label,
        shortLabel: base.shortLabel,
        overdrive: isOverdrive,
        defence: lerpStat(base.defence, ovr.defence),
        traction: lerpStat(base.traction, ovr.traction),
        bounciness: lerpStat(base.bounciness, ovr.bounciness),
        hardness: lerpStat(base.hardness, ovr.hardness),
        rotationSpeed: Number((lerpStat(base.rotationSpeed, ovr.rotationSpeed) * (0.94 + 0.06 * ratioFactor)).toFixed(3)),
        attackSpikes: lerpStat(base.attackSpikes, ovr.attackSpikes),
        slideSpeed: Number((lerpStat(base.slideSpeed, ovr.slideSpeed) * (0.92 + 0.08 * freqFactor)).toFixed(3)),
        resonanceCurve: {
            peakGain: Number((base.resonanceCurve.peakGain * wiringClarity).toFixed(3)),
            bandwidth: base.resonanceCurve.bandwidth,
            dissonanceDrive: isOverdrive ? Math.max(base.resonanceCurve.dissonanceDrive, 1.2) : base.resonanceCurve.dissonanceDrive,
            harmonicOrderWeights: [...base.resonanceCurve.harmonicOrderWeights]
        }
    };
}

/**
 * Deterministic waveform sampler in [-1, 1] for both 3D shield vertex sculpting and oscilloscope plotting.
 */
export function sampleWaveformValue(waveform = 'sine', phase = 0, overdrive = false) {
    const key = normalizeShieldWaveform(waveform);
    const tau = Math.PI * 2;
    const norm = (((phase % tau) + tau) % tau) / tau; // [0, 1)
    let raw = 0;

    if (key === 'triangle') {
        raw = 1 - 4 * Math.abs(Math.round(norm - 0.25) - (norm - 0.25));
    } else if (key === 'sawtooth') {
        raw = 2 * (norm - Math.floor(norm + 0.5));
    } else if (key === 'square') {
        raw = norm < 0.5 ? 0.92 : -0.92;
    } else if (key === 'overdrive') {
        const base = Math.sin(phase) + 0.55 * Math.sin(phase * 3) + 0.32 * Math.sin(phase * 5);
        raw = Math.tanh(base * 2.4);
    } else {
        raw = Math.sin(phase);
    }

    if (overdrive || key === 'overdrive') {
        const driven = raw * 2.35 + 0.35 * Math.sin(phase * 3) + 0.2 * Math.cos(phase * 5);
        return clamp(Math.tanh(driven), -1, 1);
    }
    return clamp(raw, -1, 1);
}

/**
 * Evaluates multi-layer sympathetic resonance across wormhole chord consonance,
 * engine/component harmonic stack, wiring subharmonic factor, and slide-guitar pitch bend.
 * Produces wide speedMultiplier in [0.40, 2.60] plus Overdrive magnetic groove pull.
 */
export function computeSympatheticResonance({
    segConsonance = 0.7,
    engineTuning = [1, 1],
    componentFrequencies = [],
    wiringSubharmonicFactor = 1.0,
    shieldProfile = null,
    overdriveActive = false,
    slidePitchRatio = 1.0,
    laneSpeedFactor = 1.0,
    minSpeedMultiplier = 0.40,
    maxCleanMultiplier = 2.15,
    maxOverdriveMultiplier = 2.60,
    magneticPullGain = 2.4
} = {}) {
    const profile = shieldProfile || computeShieldProfile('sine', { overdrive: overdriveActive });
    const consonance = clamp01(segConsonance);

    // 1. Engine & component harmonic stack sympathy
    const ratio = (Array.isArray(engineTuning) && Number(engineTuning[1]) > 0)
        ? Number(engineTuning[0]) / Number(engineTuning[1])
        : 1.0;
    let stackSum = 0;
    let stackWeight = 0;
    if (Array.isArray(componentFrequencies) && componentFrequencies.length > 0) {
        const fundamental = 440 * ratio;
        for (const comp of componentFrequencies) {
            const f = Number(comp?.frequency) || 0;
            if (f <= 0) continue;
            const amp = clamp(comp?.amplitude ?? 0.4, 0.1, 1.5);
            const rel = f / Math.max(40, fundamental);
            // Distance to nearest power-of-2 octave or simple 3/2, 4/3, 5/4 harmonic
            const logDist = Math.abs(Math.log2(rel) - Math.round(Math.log2(rel)));
            const fifthDist = Math.abs(rel - 1.5) * 0.6;
            const align = clamp01(1 - Math.min(logDist, fifthDist) * 2.2);
            stackSum += align * amp;
            stackWeight += amp;
        }
    }
    const componentSympathy = stackWeight > 0 ? clamp01(stackSum / stackWeight) : 0.78;

    // 2. Wiring subharmonic sympathy (simple ratios like 1.0, 0.5, 0.75, 1.5 resonate)
    const wiring = Number(wiringSubharmonicFactor) || 1.0;
    let minWiringDist = 1;
    for (const node of [0.5, 0.75, 1.0, 1.25, 1.5, 2.0]) {
        minWiringDist = Math.min(minWiringDist, Math.abs(wiring - node));
    }
    const wiringSympathy = clamp01(1 - minWiringDist * 2.4);

    // 3. Slide-guitar pitch-bend sweep resonance
    const pitch = clamp(slidePitchRatio || 1.0, 1.0, 2.0);
    let minNodeDist = 1;
    for (const node of JUST_INTERVAL_NODES) {
        minNodeDist = Math.min(minNodeDist, Math.abs(pitch - node));
    }
    const slideNodeResonance = pitch > 1.01 ? clamp01(1 - minNodeDist * 8.0) : 0;

    const sympatheticResonance = clamp01(
        consonance * 0.56 +
        componentSympathy * 0.24 +
        wiringSympathy * 0.20 +
        slideNodeResonance * 0.12
    );
    const dissonance = clamp01(1 - sympatheticResonance);

    let speedMultiplier = 1.0;
    let magneticPullStrength = 0;
    let modeLabel = 'CLEAN';

    const minMult = Number.isFinite(Number(minSpeedMultiplier)) ? Number(minSpeedMultiplier) : 0.40;
    const maxClean = Number.isFinite(Number(maxCleanMultiplier)) ? Number(maxCleanMultiplier) : 2.15;
    const maxOvr = Number.isFinite(Number(maxOverdriveMultiplier)) ? Number(maxOverdriveMultiplier) : 2.60;
    const magGain = Number.isFinite(Number(magneticPullGain)) ? Number(magneticPullGain) : 2.4;

    if (overdriveActive || profile.overdrive) {
        // Overdrive (Distortion): Dissonance = massive thrust up to maxOvr;
        // Exact resonance = sticky magnetic groove drag!
        const dissonanceSurge = Math.pow(dissonance, 0.85) * (profile.resonanceCurve?.dissonanceDrive || 1.2);
        const resonantTrap = Math.pow(sympatheticResonance, 1.4);
        speedMultiplier = clamp(
            0.72 + dissonanceSurge * (maxOvr - 0.72) * 0.88 - resonantTrap * 0.42 + slideNodeResonance * 0.22,
            minMult,
            maxOvr
        );
        // Strong lateral magnetic pull toward the resonant groove when resonance is high
        magneticPullStrength = Number((sympatheticResonance * magGain).toFixed(3));
        modeLabel = dissonance >= 0.42 ? 'OVERDRIVE SURGE' : 'MAGNETIC DRAG';
    } else {
        // Clean Harmonic Mode: wide minMult (discord) to maxClean (full sympathetic chord lock)
        const peakGain = profile.resonanceCurve?.peakGain || 1.0;
        const curved = Math.pow(sympatheticResonance, 1.15);
        speedMultiplier = clamp(
            minMult + curved * (maxClean - minMult) * 0.92 * peakGain + slideNodeResonance * 0.18,
            minMult,
            maxClean
        );
        modeLabel = sympatheticResonance >= 0.72 ? 'SYMPATHETIC LOCK' : (sympatheticResonance <= 0.38 ? 'DISCORD' : 'TUNED');
    }

    speedMultiplier = clamp(speedMultiplier * clamp(laneSpeedFactor || 1.0, 0.65, 1.35), minMult, Math.max(maxClean, maxOvr));

    return {
        sympatheticResonance: Number(sympatheticResonance.toFixed(4)),
        dissonance: Number(dissonance.toFixed(4)),
        speedMultiplier: Number(speedMultiplier.toFixed(4)),
        magneticPullStrength,
        slideNodeResonance: Number(slideNodeResonance.toFixed(4)),
        modeLabel
    };
}

/**
 * Dynamically sculpts a Three.js SphereGeometry shield mesh from the active waveform + overdrive.
 */
export function deformShieldGeometry(shieldMesh, waveform = 'sine', overdrive = false, time = 0, {
    baseRadius = 2.2,
    slideCompress = 0
} = {}) {
    const geom = shieldMesh?.geometry;
    const posAttr = geom?.attributes?.position;
    if (!posAttr || !posAttr.array) return false;

    const count = posAttr.count || Math.floor(posAttr.array.length / 3);
    if (!geom.userData) geom.userData = {};
    if (!geom.userData._baseUnitDirs || geom.userData._baseUnitDirs.length !== count * 3) {
        const dirs = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            const x = posAttr.getX(i);
            const y = posAttr.getY(i);
            const z = posAttr.getZ(i);
            const len = Math.hypot(x, y, z) || 1;
            dirs[i * 3] = x / len;
            dirs[i * 3 + 1] = y / len;
            dirs[i * 3 + 2] = z / len;
        }
        geom.userData._baseUnitDirs = dirs;
    }

    const dirs = geom.userData._baseUnitDirs;
    const key = normalizeShieldWaveform(waveform);
    const isOvr = Boolean(overdrive) || key === 'overdrive';
    const spikeAmp = isOvr ? 0.26 : (key === 'sawtooth' ? 0.18 : (key === 'square' ? 0.12 : (key === 'triangle' ? 0.08 : 0.02)));
    const compressSquash = 1 - clamp01(slideCompress) * 0.22;

    for (let i = 0; i < count; i++) {
        const ux = dirs[i * 3];
        const uy = dirs[i * 3 + 1];
        const uz = dirs[i * 3 + 2];
        const theta = Math.atan2(uy, ux);
        const phi = Math.acos(clamp(uz, -1, 1));
        const phase = theta * 4.0 + phi * 3.0 + time * (isOvr ? 3.5 : 1.4);
        const wave = sampleWaveformValue(key, phase, isOvr);
        const r = baseRadius * (1 + wave * spikeAmp) * compressSquash;
        posAttr.setXYZ(i, ux * r, uy * r, uz * r);
    }

    posAttr.needsUpdate = true;
    return true;
}
