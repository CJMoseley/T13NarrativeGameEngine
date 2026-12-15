/**
 * @module Games/WormholeRacers/WormholeRaceAudioEngine
 * @description Live diegetic Web Audio synthesizer and SFX engine for Wormhole Racers.
 * Renders the wormhole's active musical Mode bed alongside the player ship's tuned
 * resonance drone (preserving u_audioOnlyHarmonics = 1.0) plus procedural race SFX.
 * Gracefully operates as a deterministic telemetry tracker in headless Node tests.
 */

function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, Number(v) || 0));
}

function getRatioValue(tuning) {
    if (Array.isArray(tuning) && tuning.length >= 2 && Number(tuning[1]) > 0) {
        return Math.max(0.25, Math.min(4, Number(tuning[0]) / Number(tuning[1])));
    }
    return 1.0;
}

export class WormholeRaceAudioEngine {
    constructor({ audioContext = null, settingsStore = null } = {}) {
        this.settingsStore = settingsStore;
        this.ctx = audioContext || null;
        this.initialized = false;
        this.disposed = false;
        this.paused = false;

        this.masterVolume = 0.75;
        this.musicVolume = 0.8;
        this.sfxVolume = 1.0;
        if (settingsStore?.getSettings) {
            this.applyAudioSettings(settingsStore.getSettings().audio);
        }

        // Web Audio nodes (only allocated in browser contexts with AudioContext)
        this._masterGain = null;
        this._musicGain = null;
        this._sfxGain = null;
        this._limiter = null;
        this._tunnelBedFilter = null;
        this._tunnelRootOsc = null;
        this._tunnelFifthOsc = null;
        this._tunnelModeOsc = null;
        this._engineFilter = null;
        this._engineOsc = null;
        this._discordLfo = null;
        this._discordLfoGain = null;
        this._noiseBuffer = null;
        this._activeTones = new Set();

        this.lastStepIndex = -1;
        this.lastEvent = null;
        this._schedulerTimer = null;
        this._nextStepTime = 0;
        this._schedStepIndex = 0;
        this._liveState = {
            baseTonicHz: 110,
            bentEngineHz: 110,
            wallNoteHz: 110,
            speedRatio: 0.6,
            overdriveActive: false,
            shieldWaveform: 'sawtooth',
            slidePitchRatio: 1.0,
            airborne: false
        };
        this.lastHarmonicState = {
            tonicHz: 110,
            engineHz: 110,
            harmonyScore: 1.0,
            inHarmony: true,
            mode: 'Ionian'
        };
    }

    _ensureNodes() {
        if (this.disposed || this.initialized) return this.initialized;

        const AudioCtx = typeof window !== 'undefined'
            ? (window.AudioContext || window.webkitAudioContext)
            : (typeof globalThis !== 'undefined' ? (globalThis.AudioContext || globalThis.webkitAudioContext) : null);

        if (!this.ctx && typeof AudioCtx === 'function') {
            try {
                this.ctx = new AudioCtx();
            } catch {
                this.ctx = null;
            }
        }
        if (!this.ctx || typeof this.ctx.createGain !== 'function') {
            return false;
        }

        const ctx = this.ctx;
        const now = ctx.currentTime || 0;

        this._masterGain = ctx.createGain();
        this._musicGain = ctx.createGain();
        this._sfxGain = ctx.createGain();

        if (typeof ctx.createDynamicsCompressor === 'function') {
            this._limiter = ctx.createDynamicsCompressor();
            this._limiter.threshold?.setValueAtTime(-8, now);
            this._limiter.knee?.setValueAtTime(10, now);
            this._limiter.ratio?.setValueAtTime(8, now);
            this._limiter.attack?.setValueAtTime(0.003, now);
            this._limiter.release?.setValueAtTime(0.12, now);
            this._musicGain.connect(this._limiter);
            this._sfxGain.connect(this._limiter);
            this._limiter.connect(this._masterGain);
        } else {
            this._musicGain.connect(this._masterGain);
            this._sfxGain.connect(this._masterGain);
        }
        this._masterGain.connect(ctx.destination);

        // Wormhole Mode harmonic bed (subtle warm sub-pad)
        this._tunnelBedFilter = ctx.createBiquadFilter();
        this._tunnelBedFilter.type = 'lowpass';
        this._tunnelBedFilter.frequency.setValueAtTime(200, now);
        const bedGain = ctx.createGain();
        bedGain.gain.setValueAtTime(0.07, now);
        this._tunnelBedFilter.connect(bedGain);
        bedGain.connect(this._musicGain);

        this._tunnelRootOsc = ctx.createOscillator();
        this._tunnelRootOsc.type = 'triangle';
        this._tunnelRootOsc.frequency.setValueAtTime(110, now);

        this._tunnelFifthOsc = ctx.createOscillator();
        this._tunnelFifthOsc.type = 'sine';
        this._tunnelFifthOsc.frequency.setValueAtTime(165, now);

        this._tunnelModeOsc = ctx.createOscillator();
        this._tunnelModeOsc.type = 'sine';
        this._tunnelModeOsc.frequency.setValueAtTime(220, now);

        this._tunnelRootOsc.connect(this._tunnelBedFilter);
        this._tunnelFifthOsc.connect(this._tunnelBedFilter);
        this._tunnelModeOsc.connect(this._tunnelBedFilter);

        // Player engine resonance sinewave (two-sinewave wall-contact system per design doc)
        this._engineFilter = ctx.createBiquadFilter();
        this._engineFilter.type = 'lowpass';
        this._engineFilter.frequency.setValueAtTime(1200, now);
        this._engineGain = ctx.createGain();
        this._engineGain.gain.setValueAtTime(0.16, now);
        this._engineFilter.connect(this._engineGain);
        this._engineGain.connect(this._musicGain);

        this._engineOsc = ctx.createOscillator();
        this._engineOsc.type = 'sine';
        this._engineOsc.frequency.setValueAtTime(110, now);

        this._engineFifthOsc = ctx.createOscillator();
        this._engineFifthOsc.type = 'sine';
        this._engineFifthOsc.frequency.setValueAtTime(165, now);

        this._wallNoteOsc = ctx.createOscillator();
        this._wallNoteOsc.type = 'sine';
        this._wallNoteOsc.frequency.setValueAtTime(110, now);
        const wallFilter = ctx.createBiquadFilter();
        wallFilter.type = 'lowpass';
        wallFilter.frequency.setValueAtTime(1200, now);
        this._wallGain = ctx.createGain();
        this._wallGain.gain.setValueAtTime(0.14, now);
        this._wallNoteOsc.connect(wallFilter);
        wallFilter.connect(this._wallGain);
        this._wallGain.connect(this._musicGain);

        this._overdriveDryGain = ctx.createGain();
        this._overdriveDryGain.gain.setValueAtTime(1.0, now);
        this._overdriveWetGain = ctx.createGain();
        this._overdriveWetGain.gain.setValueAtTime(0.0, now);

        this._engineOsc.connect(this._engineFilter);

        // Discordance wobble LFO when ship is out of Mode harmony
        this._discordLfo = ctx.createOscillator();
        this._discordLfo.type = 'sine';
        this._discordLfo.frequency.setValueAtTime(5.5, now);
        this._discordLfoGain = ctx.createGain();
        this._discordLfoGain.gain.setValueAtTime(0, now);
        this._discordLfo.connect(this._discordLfoGain);
        this._discordLfoGain.connect(this._engineOsc.detune);

        // Continuous sustained high-gain electric lead guitar chain (Overdrive)
        this._leadOsc1 = ctx.createOscillator();
        this._leadOsc1.type = 'sawtooth';
        this._leadOsc1.frequency.setValueAtTime(440, now);

        this._leadOsc2 = ctx.createOscillator();
        this._leadOsc2.type = 'sawtooth';
        this._leadOsc2.frequency.setValueAtTime(660, now);
        this._leadOsc2.detune?.setValueAtTime?.(6, now);

        this._leadOsc3 = ctx.createOscillator();
        this._leadOsc3.type = 'sawtooth';
        this._leadOsc3.frequency.setValueAtTime(880, now);
        this._leadOsc3.detune?.setValueAtTime?.(-4, now);

        const leadMix1 = ctx.createGain();
        leadMix1.gain.setValueAtTime(0.7, now);
        const leadMix2 = ctx.createGain();
        leadMix2.gain.setValueAtTime(0.45, now);
        const leadMix3 = ctx.createGain();
        leadMix3.gain.setValueAtTime(0.25, now);

        this._leadDriveGain = ctx.createGain();
        this._leadDriveGain.gain.setValueAtTime(1.8, now);

        this._leadOsc1.connect(leadMix1);
        this._leadOsc2.connect(leadMix2);
        this._leadOsc3.connect(leadMix3);
        leadMix1.connect(this._leadDriveGain);
        leadMix2.connect(this._leadDriveGain);
        leadMix3.connect(this._leadDriveGain);

        this._leadHpFilter = ctx.createBiquadFilter();
        this._leadHpFilter.type = 'highpass';
        this._leadHpFilter.frequency.setValueAtTime(260, now);

        this._leadMidFilter = ctx.createBiquadFilter();
        this._leadMidFilter.type = 'peaking';
        this._leadMidFilter.frequency.setValueAtTime(1150, now);
        this._leadMidFilter.Q?.setValueAtTime?.(1.4, now);
        this._leadMidFilter.gain?.setValueAtTime?.(6, now);

        this._leadCabFilter = ctx.createBiquadFilter();
        this._leadCabFilter.type = 'lowpass';
        this._leadCabFilter.frequency.setValueAtTime(3200, now);
        this._leadCabFilter.Q?.setValueAtTime?.(1.2, now);

        this._leadGain = ctx.createGain();
        this._leadGain.gain.setValueAtTime(0.0, now);

        if (typeof ctx.createWaveShaper === 'function') {
            this._leadShaper = ctx.createWaveShaper();
            const leadCurve = new Float32Array(256);
            for (let i = 0; i < 256; i++) {
                const x = (i * 2) / 256 - 1;
                leadCurve[i] = x >= 0 ? Math.tanh(x * 5.2) : Math.tanh(x * 3.8) * 0.9;
            }
            this._leadShaper.curve = leadCurve;
            this._leadDriveGain.connect(this._leadShaper);
            this._leadShaper.connect(this._leadHpFilter);
        } else {
            this._leadShaper = null;
            this._leadDriveGain.connect(this._leadHpFilter);
        }

        this._leadHpFilter.connect(this._leadMidFilter);
        this._leadMidFilter.connect(this._leadCabFilter);
        this._leadCabFilter.connect(this._leadGain);
        this._leadGain.connect(this._musicGain);

        this._leadVibLfo = ctx.createOscillator();
        this._leadVibLfo.type = 'sine';
        this._leadVibLfo.frequency.setValueAtTime(5.6, now);
        this._leadVibGain = ctx.createGain();
        this._leadVibGain.gain.setValueAtTime(14, now);
        this._leadVibLfo.connect(this._leadVibGain);
        if (this._leadOsc1.detune) this._leadVibGain.connect(this._leadOsc1.detune);
        if (this._leadOsc2.detune) this._leadVibGain.connect(this._leadOsc2.detune);
        if (this._leadOsc3.detune) this._leadVibGain.connect(this._leadOsc3.detune);

        this._tunnelRootOsc.start(now);
        this._tunnelFifthOsc.start(now);
        this._tunnelModeOsc.start(now);
        this._engineOsc.start(now);
        this._engineFifthOsc.start(now);
        this._wallNoteOsc.start(now);
        this._discordLfo.start(now);
        this._leadOsc1.start(now);
        this._leadOsc2.start(now);
        this._leadOsc3.start(now);
        this._leadVibLfo.start(now);

        if (typeof ctx.createBuffer === 'function') {
            const sampleRate = ctx.sampleRate || 44100;
            const len = Math.max(1024, Math.floor(sampleRate * 0.14));
            this._noiseBuffer = ctx.createBuffer(1, len, sampleRate);
            const data = this._noiseBuffer.getChannelData(0);
            let s = 0x13579bdf;
            for (let i = 0; i < len; i++) {
                s = (s * 1664525 + 1013904223) >>> 0;
                data[i] = (s / 0x80000000) - 1.0;
            }
        }

        this.initialized = true;
        this._syncGains();
        return true;
    }

    unlock() {
        if (this.disposed) return false;
        const ok = this._ensureNodes();
        if (this.ctx?.state === 'suspended' && typeof this.ctx.resume === 'function') {
            this.ctx.resume().catch?.(() => {});
        }
        if (ok && !this._schedulerTimer && typeof setInterval === 'function') {
            const now = this.ctx?.currentTime || 0;
            this._nextStepTime = Math.max(this._nextStepTime, now + 0.03);
            this._schedulerTimer = setInterval(() => this._scheduleAhead(), 30);
        }
        return ok;
    }

    _scheduleAhead() {
        if (this.disposed || !this.initialized || !this.ctx || this.paused || this.ctx.state !== 'running') return;
        const now = this.ctx.currentTime || 0;
        const stepSec = 0.09375; // 160 BPM 16th-note
        const lookahead = 0.45;
        if (this._nextStepTime < now - 0.1) {
            this._nextStepTime = now + 0.02;
        }
        while (this._nextStepTime < now + lookahead) {
            this._scheduleStep(this._schedStepIndex++, this._nextStepTime);
            this._nextStepTime += stepSec;
        }
    }

    _scheduleStep(_stepIndex, _when) {
        // Diegetic audio uses continuous two-sinewave wall-contact resonance + Overdrive lead guitar
    }

    _triggerOverdriveChord(rootHz, duration = 0.14, gain = 0.11, when = null) {
        if (this.disposed || !this.initialized || !this.ctx || !this._musicGain) return;
        if (this.ctx.state === 'suspended') return;
        const now = Number.isFinite(when) ? Math.max(this.ctx.currentTime || 0, when) : (this.ctx.currentTime || 0);
        const dur = Math.max(0.05, duration);
        const osc1 = this.ctx.createOscillator();
        const osc2 = this.ctx.createOscillator();
        const osc3 = this.ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc2.type = 'sawtooth';
        osc3.type = 'triangle';
        osc1.frequency.setValueAtTime(Math.max(40, rootHz), now);
        osc2.frequency.setValueAtTime(Math.max(60, rootHz * 1.5), now);
        osc3.frequency.setValueAtTime(Math.max(80, rootHz * 2.0), now);

        const hpFilter = this.ctx.createBiquadFilter();
        hpFilter.type = 'highpass';
        hpFilter.frequency.setValueAtTime(380, now);

        const cabFilter = this.ctx.createBiquadFilter();
        cabFilter.type = 'lowpass';
        cabFilter.Q.setValueAtTime(2.0, now);
        cabFilter.frequency.setValueAtTime(3200, now);
        cabFilter.frequency.exponentialRampToValueAtTime(1600, now + dur);

        const env = this.ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(Math.max(0.001, gain), now + 0.006);
        env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

        let shaper = null;
        if (typeof this.ctx.createWaveShaper === 'function') {
            shaper = this.ctx.createWaveShaper();
            const curve = new Float32Array(256);
            for (let i = 0; i < 256; i++) {
                const x = (i * 2) / 256 - 1;
                curve[i] = x >= 0 ? Math.tanh(x * 4.8) : Math.tanh(x * 3.4) * 0.88;
            }
            shaper.curve = curve;
            osc1.connect(shaper);
            osc2.connect(shaper);
            osc3.connect(shaper);
            shaper.connect(hpFilter);
        } else {
            osc1.connect(hpFilter);
            osc2.connect(hpFilter);
            osc3.connect(hpFilter);
        }
        hpFilter.connect(cabFilter);
        cabFilter.connect(env);
        env.connect(this._musicGain);

        const entry = { osc: osc1, env, filter: cabFilter, shaper };
        this._activeTones.add(entry);
        osc1.onended = () => {
            this._activeTones.delete(entry);
            try { osc1.disconnect(); } catch {}
            try { osc2.disconnect(); } catch {}
            try { osc3.disconnect(); } catch {}
            try { shaper?.disconnect(); } catch {}
            try { hpFilter.disconnect(); } catch {}
            try { cabFilter.disconnect(); } catch {}
            try { env.disconnect(); } catch {}
        };
        osc1.start(now);
        osc2.start(now);
        osc3.start(now);
        osc1.stop(now + dur + 0.02);
        osc2.stop(now + dur + 0.02);
        osc3.stop(now + dur + 0.02);
    }

    applyAudioSettings(audioConfig = {}) {
        if (!audioConfig || typeof audioConfig !== 'object') return;
        if (Number.isFinite(Number(audioConfig.masterVolume))) {
            this.masterVolume = clamp(audioConfig.masterVolume, 0, 1);
        }
        if (Number.isFinite(Number(audioConfig.musicVolume))) {
            this.musicVolume = clamp(audioConfig.musicVolume, 0, 1);
        }
        if (Number.isFinite(Number(audioConfig.sfxVolume))) {
            this.sfxVolume = clamp(audioConfig.sfxVolume, 0, 1);
        }
        this._syncGains();
    }

    setPaused(paused) {
        this.paused = Boolean(paused);
        this._syncGains();
    }

    _syncGains() {
        if (!this.initialized || !this.ctx || !this._masterGain) return;
        const now = this.ctx.currentTime || 0;
        const master = this.paused ? this.masterVolume * 0.15 : this.masterVolume;
        this._masterGain.gain.setTargetAtTime(master, now, 0.04);
        this._musicGain.gain.setTargetAtTime(this.musicVolume, now, 0.05);
        this._sfxGain.gain.setTargetAtTime(this.sfxVolume, now, 0.03);
    }

    _triggerTone({ freq = 440, endFreq = null, duration = 0.14, gain = 0.18, type = 'sine', delay = 0 } = {}) {
        if (this.disposed || !this.initialized || !this.ctx || !this._sfxGain) return;
        if (this.ctx.state === 'suspended') return;

        const baseNow = this.ctx.currentTime || 0;
        const startTime = Math.max(baseNow, baseNow + Math.max(0, Number(delay) || 0));
        const dur = Math.max(0.03, Number(duration) || 0.14);
        const osc = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(Math.max(40, freq), startTime);
        if (endFreq && endFreq > 0) {
            osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), startTime + dur);
        }

        const safeGain = Math.max(0.001, gain);
        env.gain.setValueAtTime(0.0001, startTime);
        env.gain.linearRampToValueAtTime(safeGain, startTime + 0.01);
        env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

        const toneEntry = { osc, env };
        this._activeTones.add(toneEntry);
        osc.onended = () => {
            this._activeTones.delete(toneEntry);
            try { osc.disconnect(); } catch {}
            try { env.disconnect(); } catch {}
        };

        osc.connect(env);
        env.connect(this._sfxGain);
        osc.start(startTime);
        osc.stop(startTime + dur + 0.025);
    }

    /**
     * Updates live Mode bed & ship engine resonance from active wormhole cue + telemetry.
     */
    update({ musicCue = null, telemetry = null, paused = null } = {}) {
        if (this.disposed) return this.lastHarmonicState;
        if (paused !== null) {
            this.paused = Boolean(paused);
        }

        const rawHz = Number(musicCue?.tuningHz) || 440;
        // Map vocal/concert pitch down two octaves into a warm bass-baritone bed
        const baseTonicHz = clamp(rawHz * 0.5, 110, 330);
        const engineRatio = getRatioValue(telemetry?.engineTuning);
        const engineHz = clamp(baseTonicHz * engineRatio, 55, 660);
        const harmonyScore = clamp(telemetry?.harmonyScore ?? 1.0, 0, 1);
        const inHarmony = telemetry?.inHarmony !== false;
        const mode = musicCue?.mode || telemetry?.engineMode || 'Ionian';
        const overdriveActive = Boolean(telemetry?.overdriveActive);
        const shieldWaveform = ['sine', 'triangle', 'sawtooth', 'square'].includes(telemetry?.shieldWaveform)
            ? telemetry.shieldWaveform
            : 'sawtooth';
        const slidePitchRatio = clamp(telemetry?.slidePitchRatio ?? 1.0, 1.0, 2.0);
        const bentEngineHz = clamp(engineHz * slidePitchRatio, 55, 1320);

        this.lastHarmonicState = {
            tonicHz: Number(baseTonicHz.toFixed(2)),
            engineHz: Number(bentEngineHz.toFixed(2)),
            harmonyScore: Number(harmonyScore.toFixed(3)),
            inHarmony,
            mode,
            overdriveActive,
            shieldWaveform,
            slidePitchRatio: Number(slidePitchRatio.toFixed(3)),
            speedMultiplier: Number(telemetry?.speedMultiplier ?? 1.0)
        };

        if (this.ctx?.state === 'suspended' && !this.paused && typeof this.ctx.resume === 'function') {
            this.ctx.resume().catch(() => {});
        }
        if (this.initialized && this.ctx && !this.paused && this.ctx.state !== 'suspended') {
            const now = this.ctx.currentTime || 0;
            this._tunnelRootOsc.frequency.setTargetAtTime(baseTonicHz, now, 0.08);
            this._tunnelFifthOsc.frequency.setTargetAtTime(baseTonicHz * 1.5, now, 0.08);
            const leadHz = Number(musicCue?.activeHits?.leadHz) > 0
                ? clamp(musicCue.activeHits.leadHz * 0.5, 90, 660)
                : baseTonicHz * 1.25;
            this._tunnelModeOsc.frequency.setTargetAtTime(leadHz, now, 0.06);

            const speedRatio = clamp((telemetry?.forwardSpeed || 0) / 420, 0, 1.8);
            const wallRatio = clamp(telemetry?.wallNoteRatio ?? 1.0, 0.5, 2.5);
            const engineWallHz = clamp(bentEngineHz * wallRatio, 55, 660);
            const isAirborne = Boolean(telemetry?.airborne);
            const isOverheated = Boolean(telemetry?.overheated);
            this._engineOsc.frequency.setTargetAtTime(engineWallHz, now, 0.04);
            this._engineFifthOsc?.frequency.setTargetAtTime(engineWallHz * 1.5, now, 0.04);
            this._wallNoteOsc?.frequency.setTargetAtTime(clamp(baseTonicHz * wallRatio, 55, 660), now, 0.05);
            if (this._engineGain) {
                this._engineGain.gain.setTargetAtTime(isAirborne ? 0.09 : 0.28, now, 0.04);
            }
            if (this._wallGain) {
                this._wallGain.gain.setTargetAtTime(isAirborne ? 0.0 : 0.26, now, 0.04);
            }
            this._engineFilter.frequency.setTargetAtTime(overdriveActive ? 1400 : 1200, now, 0.06);
            if (this._overdriveWetGain && this._overdriveDryGain) {
                this._overdriveWetGain.gain.setTargetAtTime(overdriveActive ? 0.25 : 0.0, now, 0.04);
                this._overdriveDryGain.gain.setTargetAtTime(1.0, now, 0.04);
            }
            this._discordLfoGain.gain.setTargetAtTime(0, now, 0.05);
            if (this._leadGain) {
                const leadOn = overdriveActive && !isOverheated && !isAirborne;
                this._leadGain.gain.setTargetAtTime(leadOn ? 0.32 : 0.0, now, leadOn ? 0.035 : 0.08);
            }
            const leadFreq = clamp(baseTonicHz * 4.0 * wallRatio * slidePitchRatio, 220, 1100);
            this._leadOsc1?.frequency.setTargetAtTime(leadFreq, now, 0.035);
            this._leadOsc2?.frequency.setTargetAtTime(leadFreq * 1.5, now, 0.035);
            this._leadOsc3?.frequency.setTargetAtTime(leadFreq * 2.0, now, 0.035);

            this._liveState.baseTonicHz = baseTonicHz;
            this._liveState.bentEngineHz = bentEngineHz;
            this._liveState.engineWallHz = engineWallHz;
            this._liveState.wallNoteHz = clamp(baseTonicHz * wallRatio * 2.0, 65, 660);
            this._liveState.speedRatio = speedRatio;
            this._liveState.overdriveActive = overdriveActive;
            this._liveState.shieldWaveform = shieldWaveform;
            this._liveState.slidePitchRatio = slidePitchRatio;
            this._liveState.airborne = Boolean(telemetry?.airborne);
        }
        return this.lastHarmonicState;
    }

    _triggerFilteredVoice({ freq = 110, duration = 0.14, gain = 0.12, type = 'sawtooth', cutoffStart = 1200, cutoffEnd = 280, overdrive = false, when = null } = {}) {
        if (this.disposed || !this.initialized || !this.ctx || !this._musicGain) return;
        if (this.ctx.state === 'suspended') return;
        const now = Number.isFinite(when) ? Math.max(this.ctx.currentTime || 0, when) : (this.ctx.currentTime || 0);
        const dur = Math.max(0.04, duration);
        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const env = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(Math.max(40, freq), now);
        filter.type = 'lowpass';
        filter.Q.setValueAtTime(overdrive ? 1.3 : 2.2, now);
        filter.frequency.setValueAtTime(cutoffStart, now);
        filter.frequency.exponentialRampToValueAtTime(Math.max(80, cutoffEnd), now + dur);

        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(Math.max(0.001, gain), now + 0.006);
        env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

        const entry = { osc, env, filter };
        this._activeTones.add(entry);
        osc.onended = () => {
            this._activeTones.delete(entry);
            try { osc.disconnect(); } catch {}
            try { filter.disconnect(); } catch {}
            try { env.disconnect(); } catch {}
        };
        if (overdrive && this._overdriveShaper) {
            osc.connect(this._overdriveShaper);
            this._overdriveShaper.connect(filter);
        } else {
            osc.connect(filter);
        }
        filter.connect(env);
        env.connect(this._musicGain);
        osc.start(now);
        osc.stop(now + dur + 0.02);
    }

    _triggerNoiseHit({ freq = 2400, filterType = 'bandpass', duration = 0.08, gain = 0.1 } = {}) {
        if (this.disposed || !this.initialized || !this.ctx || !this._musicGain || !this._noiseBuffer) return;
        if (this.ctx.state === 'suspended' || typeof this.ctx.createBufferSource !== 'function') return;
        const now = this.ctx.currentTime || 0;
        const src = this.ctx.createBufferSource();
        src.buffer = this._noiseBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = filterType;
        filter.frequency.setValueAtTime(freq, now);
        const env = this.ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(Math.max(0.001, gain), now + 0.003);
        env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        const entry = { osc: src, env, filter };
        this._activeTones.add(entry);
        src.onended = () => {
            this._activeTones.delete(entry);
            try { src.disconnect(); } catch {}
            try { filter.disconnect(); } catch {}
            try { env.disconnect(); } catch {}
        };
        src.connect(filter);
        filter.connect(env);
        env.connect(this._musicGain);
        src.start(now);
        src.stop(now + duration + 0.015);
    }

    playRetuneStep(ratio = [1, 1], inHarmony = true) {
        const hz = 220 * getRatioValue(ratio);
        this.lastEvent = { type: 'retune', hz: Number(hz.toFixed(2)), inHarmony: Boolean(inHarmony) };
        this._triggerTone({
            freq: hz,
            endFreq: hz * (inHarmony ? 1.02 : 0.94),
            duration: 0.14,
            gain: 0.16,
            type: inHarmony ? 'triangle' : 'sawtooth'
        });
        return this.lastEvent;
    }

    playShieldJump(isJumpCancel = false) {
        this.lastEvent = { type: isJumpCancel ? 'jump-cancel-boost' : 'shield-jump', isJumpCancel: Boolean(isJumpCancel) };
        this._triggerTone({
            freq: isJumpCancel ? 260 : 180,
            endFreq: isJumpCancel ? 780 : 420,
            duration: isJumpCancel ? 0.22 : 0.16,
            gain: isJumpCancel ? 0.24 : 0.16,
            type: 'triangle'
        });
        return this.lastEvent;
    }

    playWeaponFire(weaponKind = 'cannon') {
        this.lastEvent = { type: 'weapon-fire', weaponKind };
        this._triggerTone({
            freq: 680,
            endFreq: 130,
            duration: 0.16,
            gain: 0.22,
            type: 'sawtooth'
        });
        return this.lastEvent;
    }

    playImpact({ shieldSoaked = true, hullHit = false, systemDamaged = null } = {}) {
        this.lastEvent = { type: 'impact', shieldSoaked: Boolean(shieldSoaked), hullHit: Boolean(hullHit), systemDamaged };
        this._triggerTone({
            freq: hullHit ? 140 : 320,
            endFreq: hullHit ? 52 : 160,
            duration: hullHit ? 0.26 : 0.15,
            gain: hullHit ? 0.28 : 0.18,
            type: hullHit ? 'square' : 'triangle'
        });
        return this.lastEvent;
    }

    playCountdownTick(isGo = false) {
        this.lastEvent = { type: isGo ? 'countdown-go' : 'countdown-tick', isGo: Boolean(isGo) };
        this._triggerTone({
            freq: isGo ? 880 : 440,
            endFreq: isGo ? 1100 : 440,
            duration: isGo ? 0.28 : 0.12,
            gain: 0.22,
            type: 'triangle'
        });
        return this.lastEvent;
    }

    playFinishFanfare(placement = 1) {
        this.lastEvent = { type: 'finish-fanfare', placement: Number(placement) || 1 };
        const notes = placement === 1 ? [440, 554.37, 659.25, 880] : [330, 392, 493.88];
        notes.forEach((f, idx) => {
            this._triggerTone({
                freq: f,
                duration: 0.22,
                gain: 0.18,
                type: 'triangle',
                delay: idx * 0.11
            });
        });
        return this.lastEvent;
    }

    dispose() {
        this.disposed = true;
        if (this._schedulerTimer) {
            clearInterval(this._schedulerTimer);
            this._schedulerTimer = null;
        }
        for (const entry of Array.from(this._activeTones)) {
            try { entry.osc?.stop?.(); entry.osc?.disconnect?.(); } catch {}
            try { entry.env?.disconnect?.(); } catch {}
        }
        this._activeTones.clear();
        if (this.initialized) {
            for (const osc of [this._tunnelRootOsc, this._tunnelFifthOsc, this._tunnelModeOsc, this._engineOsc, this._discordLfo, this._leadOsc1, this._leadOsc2, this._leadOsc3, this._leadVibLfo]) {
                try { osc?.stop?.(); osc?.disconnect?.(); } catch {}
            }
            for (const node of [this._tunnelBedFilter, this._engineFilter, this._discordLfoGain, this._leadVibGain, this._leadDriveGain, this._leadShaper, this._leadHpFilter, this._leadMidFilter, this._leadCabFilter, this._leadGain, this._musicGain, this._sfxGain, this._limiter, this._masterGain]) {
                try { node?.disconnect?.(); } catch {}
            }
        }
        this.initialized = false;
    }
}
