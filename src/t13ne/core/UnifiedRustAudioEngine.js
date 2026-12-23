/**
 * @module Core/UnifiedRustAudioEngine
 * @description Wave 18: High-level facade over `t13_audio.wasm` providing:
 *   - Fourier / `.asd` additive sampling & DFT spectral extraction
 *   - Full-3D head-tracked dual-ear binaural spatializer (ITD + vertical pinna EQ + Doppler)
 *   - Multi-bus stereo mixer with Voice sidechain ducking & reverb
 *   - Acoustic noise-propagation map for AI hearing ecology
 *   - Direct VoiceFX -> VTuberPortraitRig lip-sync bridge
 * Zero static node:* imports; headless-safe.
 */

import WasmManager from '../wasm/WasmManager.js';

export class UnifiedRustAudioEngine {
    constructor(options = {}) {
        this.sampleRate = options.sampleRate || 48000;
        this.earSpacing = options.earSpacing || 0.18;
        this.wasm = options.wasm || null;
    }

    async init() {
        if (!this.wasm) {
            await WasmManager.initializeRust();
            this.wasm = WasmManager.rustEngine.audio;
        }
        return this;
    }

    updateListenerFromAvatarHead(headTransform = {}, earSpacing = this.earSpacing) {
        if (!this.wasm) return null;
        this.wasm.setListenerHead(
            headTransform.position || [0, 1.7, 0],
            headTransform.forward || [0, 0, -1],
            headTransform.up || [0, 1, 0],
            earSpacing,
            headTransform.velocity || [0, 0, 0]
        );
        return this.wasm.getEarsPositions();
    }

    bakeFourierPartials(partials = [], tableLen = 2048) {
        if (!this.wasm) return 0;
        const view = this.wasm.getPartialsView(partials.length);
        for (let i = 0; i < partials.length; i++) {
            const p = partials[i];
            view[i * 3] = p.ratio ?? (i + 1);
            view[i * 3 + 1] = p.amp ?? 0;
            view[i * 3 + 2] = p.phase ?? 0;
        }
        return this.wasm.bakeFourier(partials.length, tableLen);
    }

    processVoiceForPortrait(samples, vtuberRig, emotion = 'neutral', dt = 1 / 60) {
        if (!this.wasm || !samples?.length) return { rms: 0, visemeId: 0 };
        const n = Math.min(samples.length, 512);
        const mono = this.wasm.getMonoInView(n);
        mono.set(samples.subarray ? samples.subarray(0, n) : samples.slice(0, n));
        const rms = this.wasm.voiceFxFormantBlock(n, this.sampleRate, 2.0, 2800.0);
        const res = vtuberRig ? vtuberRig.stepFromAudio(mono.subarray(0, n), emotion, dt) : { visemeId: 0 };
        return { rms, visemeId: res.visemeId };
    }
}

export default UnifiedRustAudioEngine;
