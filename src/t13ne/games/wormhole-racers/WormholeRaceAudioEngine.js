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
        this._tunnelBedFilter = null;
        this._tunnelRootOsc = null;
        this._tunnelFifthOsc = null;
        this._tunnelModeOsc = null;
        this._engineFilter = null;
        this._engineOsc = null;
        this._discordLfo = null;
        this._discordLfoGain = null;

        this.lastStepIndex = -1;
        this.lastEvent = null;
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

        this._musicGain.connect(this._masterGain);
        this._sfxGain.connect(this._masterGain);
        this._masterGain.connect(ctx.destination);

        // Wormhole Mode harmonic bed (root + fifth + modal color voice)
        this._tunnelBedFilter = ctx.createBiquadFilter();
        this._tunnelBedFilter.type = 'lowpass';
        this._tunnelBedFilter.frequency.setValueAtTime(520, now);
        const bedGain = ctx.createGain();
        bedGain.gain.setValueAtTime(0.11, now);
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

        // Player engine resonance drone
        this._engineFilter = ctx.createBiquadFilter();
        this._engineFilter.type = 'lowpass';
        this._engineFilter.frequency.setValueAtTime(420, now);
        const engineGain = ctx.createGain();
        engineGain.gain.setValueAtTime(0.09, now);
        this._engineFilter.connect(engineGain);
        engineGain.connect(this._musicGain);

        this._engineOsc = ctx.createOscillator();
        this._engineOsc.type = 'sawtooth';
        this._engineOsc.frequency.setValueAtTime(110, now);
        this._engineOsc.connect(this._engineFilter);

        // Discordance wobble LFO when ship is out of Mode harmony
        this._discordLfo = ctx.createOscillator();
        this._discordLfo.type = 'sine';
        this._discordLfo.frequency.setValueAtTime(5.5, now);
        this._discordLfoGain = ctx.createGain();
        this._discordLfoGain.gain.setValueAtTime(0, now);
        this._discordLfo.connect(this._discordLfoGain);
        this._discordLfoGain.connect(this._engineOsc.detune);

        this._tunnelRootOsc.start(now);
        this._tunnelFifthOsc.start(now);
        this._tunnelModeOsc.start(now);
        this._engineOsc.start(now);
        this._discordLfo.start(now);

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
        return ok;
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

        const now = (this.ctx.currentTime || 0) + delay;
        const osc = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(Math.max(40, freq), now);
        if (endFreq && endFreq > 0) {
            osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
        }

        const safeGain = Math.max(0.001, gain);
        env.gain.setValueAtTime(0.0001, now);
        env.gain.exponentialRampToValueAtTime(safeGain, now + 0.012);
        env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        osc.connect(env);
        env.connect(this._sfxGain);
        osc.start(now);
        osc.stop(now + duration + 0.02);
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
        const baseTonicHz = clamp(rawHz * 0.25, 55, 220);
        const engineRatio = getRatioValue(telemetry?.engineTuning);
        const engineHz = clamp(baseTonicHz * engineRatio, 55, 660);
        const harmonyScore = clamp(telemetry?.harmonyScore ?? 1.0, 0, 1);
        const inHarmony = telemetry?.inHarmony !== false;
        const mode = musicCue?.mode || telemetry?.engineMode || 'Ionian';

        this.lastHarmonicState = {
            tonicHz: Number(baseTonicHz.toFixed(2)),
            engineHz: Number(engineHz.toFixed(2)),
            harmonyScore: Number(harmonyScore.toFixed(3)),
            inHarmony,
            mode
        };

        if (this.initialized && this.ctx && !this.paused && this.ctx.state !== 'suspended') {
            const now = this.ctx.currentTime || 0;
            this._tunnelRootOsc.frequency.setTargetAtTime(baseTonicHz, now, 0.08);
            this._tunnelFifthOsc.frequency.setTargetAtTime(baseTonicHz * 1.5, now, 0.08);
            const leadHz = Number(musicCue?.activeHits?.leadHz) > 0
                ? clamp(musicCue.activeHits.leadHz * 0.5, 90, 660)
                : baseTonicHz * 1.25;
            this._tunnelModeOsc.frequency.setTargetAtTime(leadHz, now, 0.06);

            const speedRatio = clamp((telemetry?.forwardSpeed || 0) / 420, 0, 1.2);
            this._engineOsc.frequency.setTargetAtTime(engineHz * (0.95 + speedRatio * 0.2), now, 0.05);
            this._engineFilter.frequency.setTargetAtTime(280 + speedRatio * 720, now, 0.08);

            // Hear clear beat/detune wobble when discordant, silky lock when harmonious
            const wobbleCents = inHarmony ? (1 - harmonyScore) * 18 : 65 + (1 - harmonyScore) * 90;
            this._discordLfoGain.gain.setTargetAtTime(wobbleCents, now, 0.08);
            this._discordLfo.frequency.setTargetAtTime(inHarmony ? 3.5 : 8.5, now, 0.08);

            // Subtle rhythmic Mode pulse synced to wormhole 16th steps
            if (musicCue && Number.isInteger(musicCue.step) && musicCue.step !== this.lastStepIndex) {
                this.lastStepIndex = musicCue.step;
                if (musicCue.activeHits?.kick) {
                    this._triggerTone({ freq: baseTonicHz * 1.1, endFreq: 48, duration: 0.11, gain: 0.12, type: 'sine' });
                } else if (musicCue.activeHits?.tom && !inHarmony) {
                    this._triggerTone({ freq: baseTonicHz * 1.41, endFreq: baseTonicHz, duration: 0.07, gain: 0.06, type: 'triangle' });
                }
            }
        }
        return this.lastHarmonicState;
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
        if (this.initialized) {
            for (const osc of [this._tunnelRootOsc, this._tunnelFifthOsc, this._tunnelModeOsc, this._engineOsc, this._discordLfo]) {
                try { osc?.stop?.(); osc?.disconnect?.(); } catch {}
            }
            try { this._masterGain?.disconnect?.(); } catch {}
        }
        this.initialized = false;
    }
}
