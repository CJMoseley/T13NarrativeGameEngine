/**
 * @module Games/WormholeRacers/IntroSoundtrackEngine
 * @description Leak-free procedural Web Audio breakbeat theme for the Wormhole Racers intro.
 * 160 BPM E minor: chopped 2-bar breakbeat (kick / crunchy snare / ghost notes / hats / crash),
 * driven distorted bass with clean sine sub, and dark minor rave stabs. The intro "build" is a
 * drum-bus filter sweep that opens with tension. Every voice graph is fully disconnected when it
 * ends, a master limiter prevents clipping, and the scheduler never fires notes in the past.
 * Safe in headless Node (no DOM/AudioContext required).
 */
import { EventBus } from '../../core/EventBus.js';
import { midiToFreq } from '../../modules/audio/core/T13ProceduralComposer.js';

function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, Number(v) || 0));
}

export const INTRO_BPM = 160;
const STEPS_PER_BAR = 16;
const BAR_COUNT = 8;
const TOTAL_STEPS = STEPS_PER_BAR * BAR_COUNT;
const STEP_SEC = (60 / INTRO_BPM) / 4; // 0.09375s per 16th
const LOOKAHEAD_SEC = 0.5;
const SCHEDULER_MS = 30;
const MAX_ACTIVE_VOICES = 64;

// 8-bar dark E minor phrase: Em | Em | C | D | Em | Em | C | B
const CHORDS = Object.freeze({
    Em: { bass: 40, stab: [52, 55, 59, 64] },
    C:  { bass: 36, stab: [48, 52, 55, 60] },
    D:  { bass: 38, stab: [50, 54, 57, 62] },
    B:  { bass: 35, stab: [47, 51, 54, 59] }
});
const PROGRESSION = Object.freeze(['Em', 'Em', 'C', 'D', 'Em', 'Em', 'C', 'B']);

// 2-bar chopped break (A/B), sample-accurate on the 16th grid
const BREAK = Object.freeze([
    { // Bar A
        kick: new Set([0, 2, 10]),
        snare: new Set([4, 12]),
        ghost: new Set([7, 9, 15]),
        openHat: new Set([])
    },
    { // Bar B (classic double-kick turnaround)
        kick: new Set([0, 2, 10, 11]),
        snare: new Set([4, 12, 14]),
        ghost: new Set([7, 9]),
        openHat: new Set([6])
    }
]);

// Bass riff locked to the kick pattern ([step]: [semitoneOffset, durSteps]), in-chord intervals only
const BASS_RIFF = Object.freeze({
    0: [0, 3], 3: [0, 2], 6: [12, 1], 7: [0, 2], 10: [0, 2], 12: [7, 2], 14: [12, 2]
});

const STAB_STEPS = Object.freeze(new Set([6, 14]));
const SECTIONS = Object.freeze(['build', 'drop', 'breakdown', 'peak']);

export class IntroSoundtrackEngine {
    constructor({ audioContext = null, settingsStore = null } = {}) {
        this.ctx = audioContext || null;
        this.settingsStore = settingsStore || null;
        this.bpm = INTRO_BPM;
        this.initialized = false;
        this.started = false;
        this.disposed = false;
        this.tensionLevel = 1;
        this.menuMode = false;
        this.activeMenuDrawer = null;
        this.droppedLateSteps = 0;

        this._stepIndex = 0;
        this._nextStepTime = 0;
        this._schedulerTimer = null;
        this._activeVoices = new Set();
        this._persistentNodes = new Set();

        this._masterGain = null;
        this._musicGain = null;
        this._limiter = null;
        this._drumBus = null;
        this._drumFilter = null;
        this._bassDrive = null;
        this._bassPost = null;
        this._stabBus = null;
        this._noiseBuffer = null;
        this._unsubTension = null;

        this.masterVolume = 0.55;
        this.musicVolume = 0.8;
        if (settingsStore?.getSettings) {
            this.applyAudioSettings(settingsStore.getSettings().audio);
        }
    }

    get activeVoiceCount() {
        return this._activeVoices.size;
    }

    _ensureContextAndNodes() {
        if (this.disposed) return false;
        if (this.initialized) return true;

        const AudioCtx = typeof window !== 'undefined'
            ? (window.AudioContext || window.webkitAudioContext)
            : (typeof globalThis !== 'undefined' ? (globalThis.AudioContext || globalThis.webkitAudioContext) : null);

        if (!this.ctx && typeof AudioCtx === 'function') {
            try { this.ctx = new AudioCtx(); } catch { this.ctx = null; }
        }
        if (!this.ctx || typeof this.ctx.createGain !== 'function') return false;

        const ctx = this.ctx;
        const now = ctx.currentTime || 0;
        const keep = (n) => { if (n) this._persistentNodes.add(n); return n; };

        // Master chain: musicGain -> limiter -> masterGain -> destination
        this._masterGain = keep(ctx.createGain());
        this._musicGain = keep(ctx.createGain());
        this._masterGain.gain.setValueAtTime(0.0001, now);
        if (typeof ctx.createDynamicsCompressor === 'function') {
            this._limiter = keep(ctx.createDynamicsCompressor());
            this._limiter.threshold?.setValueAtTime(-6, now);
            this._limiter.knee?.setValueAtTime(8, now);
            this._limiter.ratio?.setValueAtTime(6, now);
            this._limiter.attack?.setValueAtTime(0.002, now);
            this._limiter.release?.setValueAtTime(0.1, now);
            this._musicGain.connect(this._limiter);
            this._limiter.connect(this._masterGain);
        } else {
            this._musicGain.connect(this._masterGain);
        }
        this._masterGain.connect(ctx.destination);

        // Drum bus with the tension "build" filter sweep
        this._drumBus = keep(ctx.createGain());
        this._drumBus.gain.setValueAtTime(0.72, now);
        this._drumFilter = keep(ctx.createBiquadFilter());
        this._drumFilter.type = 'lowpass';
        this._drumFilter.Q.setValueAtTime(0.9, now);
        this._drumFilter.frequency.setValueAtTime(this._drumCutoffForTension(this.tensionLevel), now);
        this._drumBus.connect(this._drumFilter);
        this._drumFilter.connect(this._musicGain);

        // Shared bass drive (soft-clip waveshaper) — one node, not per note
        this._bassPost = keep(ctx.createGain());
        this._bassPost.gain.setValueAtTime(0.42, now);
        this._bassPost.connect(this._musicGain);
        if (typeof ctx.createWaveShaper === 'function') {
            this._bassDrive = keep(ctx.createWaveShaper());
            const n = 1024;
            const curve = new Float32Array(n);
            const k = 6;
            const norm = Math.tanh(k);
            for (let i = 0; i < n; i++) {
                const x = (i / (n - 1)) * 2 - 1;
                curve[i] = Math.tanh(k * x) / norm;
            }
            this._bassDrive.curve = curve;
            this._bassDrive.oversample = '4x';
            this._bassDrive.connect(this._bassPost);
        }

        this._stabBus = keep(ctx.createGain());
        this._stabBus.gain.setValueAtTime(0.48, now);
        this._stabBus.connect(this._musicGain);

        // One pre-baked noise buffer (1.5s) reused for snare, hats and crash
        if (typeof ctx.createBuffer === 'function') {
            const sampleRate = ctx.sampleRate || 44100;
            const len = Math.floor(sampleRate * 1.5);
            this._noiseBuffer = ctx.createBuffer(1, len, sampleRate);
            const data = this._noiseBuffer.getChannelData(0);
            let s = 0x2468ace1;
            for (let i = 0; i < len; i++) {
                s = (s * 1664525 + 1013904223) >>> 0;
                data[i] = (s / 0x80000000) - 1.0;
            }
        }

        this.initialized = true;
        this._syncVolumes(0.18);
        return true;
    }

    _drumCutoffForTension(level) {
        const table = { 1: 1100, 2: 3200, 3: 9000, 4: 16000, 5: 18000 };
        return table[level] || 3200;
    }

    isAudioLocked() {
        return Boolean(this.ctx && this.ctx.state === 'suspended');
    }

    async unlock() {
        if (this.disposed) return false;
        this._ensureContextAndNodes();
        if (this.ctx?.state === 'suspended' && typeof this.ctx.resume === 'function') {
            try { await this.ctx.resume(); } catch { return false; }
        }
        if (this.started && this.ctx?.state === 'running') {
            this._nextStepTime = Math.max(this._nextStepTime, (this.ctx.currentTime || 0) + 0.03);
            this._scheduleAhead();
        }
        this._syncVolumes(0.2);
        return this.ctx ? this.ctx.state === 'running' : false;
    }

    start() {
        if (this.disposed) return false;
        this.started = true;
        this._ensureContextAndNodes();

        if (!this._unsubTension) {
            const handler = (payload) => {
                if (payload && Number.isFinite(Number(payload.level))) {
                    this.setTensionLevel(Number(payload.level));
                }
            };
            EventBus.on('tension:update', handler);
            this._unsubTension = () => EventBus.off('tension:update', handler);
        }

        if (this.ctx) {
            this._stepIndex = 0;
            this._nextStepTime = (this.ctx.currentTime || 0) + 0.04;
        }
        if (!this._schedulerTimer && typeof setInterval === 'function') {
            this._schedulerTimer = setInterval(() => this._scheduleAhead(), SCHEDULER_MS);
        }
        this.setTensionLevel(this.tensionLevel);
        this._scheduleAhead();
        return true;
    }

    _cleanupVoice(voice) {
        if (!voice || voice.cleaned) return;
        voice.cleaned = true;
        this._activeVoices.delete(voice);
        for (const node of voice.nodes) {
            try { node.disconnect?.(); } catch {}
        }
    }

    _registerVoice(sources, allNodes, stopTime) {
        while (this._activeVoices.size >= MAX_ACTIVE_VOICES) {
            const oldest = this._activeVoices.values().next().value;
            if (!oldest) break;
            for (const src of oldest.sources) { try { src.stop?.(); } catch {} }
            this._cleanupVoice(oldest);
        }
        const voice = {
            sources: Array.isArray(sources) ? sources : [sources],
            nodes: Array.isArray(allNodes) ? allNodes : [allNodes],
            cleaned: false
        };
        this._activeVoices.add(voice);

        // The voice is only released once EVERY source has ended
        let remaining = voice.sources.length;
        for (const src of voice.sources) {
            src.onended = () => {
                remaining -= 1;
                if (remaining <= 0) this._cleanupVoice(voice);
            };
            try { src.stop(stopTime + 0.015); } catch {}
        }
        return voice;
    }

    _scheduleAhead() {
        if (this.disposed || !this.started || !this.initialized || !this.ctx || !this._musicGain) return;
        if (this.ctx.state === 'suspended') return;

        const now = this.ctx.currentTime || 0;
        // Hitch guard: never schedule into the past; snap to the next beat instead of bursting
        if (this._nextStepTime < now + 0.01) {
            const skipped = Math.max(1, Math.floor((now - this._nextStepTime) / STEP_SEC));
            this.droppedLateSteps += skipped;
            const quantForward = (4 - (this._stepIndex % 4)) % 4;
            this._stepIndex = (this._stepIndex + quantForward) % TOTAL_STEPS;
            this._nextStepTime = now + 0.025;
        }
        while (this._nextStepTime < now + LOOKAHEAD_SEC) {
            this._scheduleStep(this._stepIndex, this._nextStepTime);
            this._nextStepTime += STEP_SEC;
            this._stepIndex = (this._stepIndex + 1) % TOTAL_STEPS;
        }
    }

    _scheduleStep(stepIdx, time) {
        const barIdx = Math.floor(stepIdx / STEPS_PER_BAR) % BAR_COUNT;
        const sectionIdx = Math.floor(stepIdx / (STEPS_PER_BAR * BAR_COUNT)) % SECTIONS.length;
        const section = this.menuMode ? 'breakdown' : SECTIONS[sectionIdx];
        const step = stepIdx % STEPS_PER_BAR;
        const chord = CHORDS[PROGRESSION[barIdx]];
        const brk = BREAK[barIdx % 2];
        const t = this.tensionLevel;
        const mixScale = this.menuMode ? 0.65 : 1.0;

        // --- Break ---
        if (brk.kick.has(step) && (section !== 'breakdown' || step === 0 || step === 10)) {
            this._triggerKick(time, (step === 0 ? 0.95 : 0.8) * mixScale);
        }
        if (brk.snare.has(step)) {
            this._triggerSnare(time, 0.62 * mixScale);
        } else if (brk.ghost.has(step) && section !== 'breakdown') {
            this._triggerSnare(time, 0.17 * mixScale);
        }
        if (brk.openHat.has(step) && section !== 'build') {
            this._triggerHat(time, 0.13 * mixScale, true);
        } else if (step % 2 === 0) {
            this._triggerHat(time, (step % 4 === 0 ? 0.09 : 0.12) * mixScale, false);
        } else if (t >= 4 && (section === 'drop' || section === 'peak')) {
            this._triggerHat(time, 0.045 * mixScale, false);
        }
        if (t >= 3 && barIdx === 0 && step === 0 && !this.menuMode) {
            this._triggerCrash(time, 0.16);
        }

        // --- Bass ---
        const riff = BASS_RIFF[step];
        if (riff && (section !== 'breakdown' || step === 0 || step === 10)) {
            const octaveShift = (section === 'peak' && step === 14) ? 12 : 0;
            this._triggerBass(chord.bass + riff[0] + octaveShift, time, riff[1] * STEP_SEC, (step === 0 ? 1.0 : 0.85) * mixScale);
        }

        // --- Rave stabs ---
        if (t >= 3 && STAB_STEPS.has(step) && section !== 'breakdown') {
            this._triggerStab(chord.stab, time, STEP_SEC * 1.6, 0.85 * mixScale);
        } else if ((t >= 4 || this.menuMode) && step === 0 && barIdx % 2 === 0) {
            this._triggerStab(chord.stab, time, STEP_SEC * 2.2, (this.menuMode ? 0.52 : 1.0) * mixScale);
        }
    }

    _triggerKick(time, vel) {
        const ctx = this.ctx;
        const body = ctx.createOscillator();
        body.type = 'sine';
        body.frequency.setValueAtTime(165, time);
        body.frequency.exponentialRampToValueAtTime(48, time + 0.09);
        const bodyEnv = ctx.createGain();
        bodyEnv.gain.setValueAtTime(0.0001, time);
        bodyEnv.gain.linearRampToValueAtTime(0.42 * vel, time + 0.002);
        bodyEnv.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);

        // Short transient click so the kick punches through the bass
        const click = ctx.createOscillator();
        click.type = 'triangle';
        click.frequency.setValueAtTime(1800, time);
        click.frequency.exponentialRampToValueAtTime(400, time + 0.012);
        const clickEnv = ctx.createGain();
        clickEnv.gain.setValueAtTime(0.0001, time);
        clickEnv.gain.linearRampToValueAtTime(0.12 * vel, time + 0.001);
        clickEnv.gain.exponentialRampToValueAtTime(0.0001, time + 0.016);

        body.connect(bodyEnv);
        bodyEnv.connect(this._drumBus);
        click.connect(clickEnv);
        clickEnv.connect(this._drumBus);
        body.start(time);
        click.start(time);
        this._registerVoice([body, click], [body, bodyEnv, click, clickEnv], time + 0.23);
    }

    _triggerSnare(time, vel) {
        const ctx = this.ctx;
        const body = ctx.createOscillator();
        body.type = 'triangle';
        body.frequency.setValueAtTime(230, time);
        body.frequency.exponentialRampToValueAtTime(165, time + 0.05);
        const bodyEnv = ctx.createGain();
        bodyEnv.gain.setValueAtTime(0.0001, time);
        bodyEnv.gain.linearRampToValueAtTime(0.2 * vel, time + 0.002);
        bodyEnv.gain.exponentialRampToValueAtTime(0.0001, time + 0.09);
        body.connect(bodyEnv);
        bodyEnv.connect(this._drumBus);
        body.start(time);

        const sources = [body];
        const nodes = [body, bodyEnv];
        let stopAt = time + 0.1;

        if (this._noiseBuffer && typeof ctx.createBufferSource === 'function') {
            const noise = ctx.createBufferSource();
            noise.buffer = this._noiseBuffer;
            const hp = ctx.createBiquadFilter();
            hp.type = 'highpass';
            hp.frequency.setValueAtTime(1200, time);
            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.setValueAtTime(3200, time);
            bp.Q.setValueAtTime(0.7, time);
            const nEnv = ctx.createGain();
            const decay = vel > 0.3 ? 0.17 : 0.07;
            nEnv.gain.setValueAtTime(0.0001, time);
            nEnv.gain.linearRampToValueAtTime(0.34 * vel, time + 0.002);
            nEnv.gain.exponentialRampToValueAtTime(0.0001, time + decay);
            noise.connect(hp);
            hp.connect(bp);
            bp.connect(nEnv);
            nEnv.connect(this._drumBus);
            noise.start(time, (Math.floor(time * 997) % 7) * 0.1);
            sources.push(noise);
            nodes.push(noise, hp, bp, nEnv);
            stopAt = time + decay + 0.01;
        }
        this._registerVoice(sources, nodes, stopAt);
    }

    _triggerHat(time, vel, open) {
        const ctx = this.ctx;
        if (!this._noiseBuffer || typeof ctx.createBufferSource !== 'function') return;
        const noise = ctx.createBufferSource();
        noise.buffer = this._noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(open ? 7000 : 8500, time);
        const env = ctx.createGain();
        const decay = open ? 0.2 : 0.035;
        env.gain.setValueAtTime(0.0001, time);
        env.gain.linearRampToValueAtTime(vel, time + 0.001);
        env.gain.exponentialRampToValueAtTime(0.0001, time + decay);
        noise.connect(hp);
        hp.connect(env);
        env.connect(this._drumBus);
        noise.start(time, 0.3 + (Math.floor(time * 613) % 5) * 0.15);
        this._registerVoice([noise], [noise, hp, env], time + decay + 0.01);
    }

    _triggerCrash(time, vel) {
        const ctx = this.ctx;
        if (!this._noiseBuffer || typeof ctx.createBufferSource !== 'function') return;
        const noise = ctx.createBufferSource();
        noise.buffer = this._noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(5200, time);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, time);
        env.gain.linearRampToValueAtTime(vel, time + 0.003);
        env.gain.exponentialRampToValueAtTime(0.0001, time + 1.2);
        noise.connect(hp);
        hp.connect(env);
        env.connect(this._drumBus);
        noise.start(time);
        this._registerVoice([noise], [noise, hp, env], time + 1.22);
    }

    _triggerBass(midi, time, durSec, vel) {
        const ctx = this.ctx;
        const freq = midiToFreq(midi);
        const end = time + durSec;

        // Growl layer: saw + square an octave down, filter-enveloped, into shared soft-clip drive
        const saw = ctx.createOscillator();
        saw.type = 'sawtooth';
        saw.frequency.setValueAtTime(freq, time);
        const sq = ctx.createOscillator();
        sq.type = 'square';
        sq.frequency.setValueAtTime(freq * 0.5, time);
        const sqGain = ctx.createGain();
        sqGain.gain.setValueAtTime(0.5, time);

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.setValueAtTime(5, time);
        lp.frequency.setValueAtTime(1600, time);
        lp.frequency.exponentialRampToValueAtTime(260, time + Math.max(0.06, durSec * 0.9));

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, time);
        env.gain.linearRampToValueAtTime(0.24 * vel, time + 0.004);
        env.gain.linearRampToValueAtTime(0.18 * vel, end);
        env.gain.exponentialRampToValueAtTime(0.0001, end + 0.04);

        saw.connect(lp);
        sq.connect(sqGain);
        sqGain.connect(lp);
        lp.connect(env);
        env.connect(this._bassDrive || this._bassPost);

        // Clean sine sub an octave below, kept out of the drive so the low end stays solid
        const sub = ctx.createOscillator();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(freq * 0.5, time);
        const subEnv = ctx.createGain();
        subEnv.gain.setValueAtTime(0.0001, time);
        subEnv.gain.linearRampToValueAtTime(0.3 * vel, time + 0.006);
        subEnv.gain.linearRampToValueAtTime(0.26 * vel, end);
        subEnv.gain.exponentialRampToValueAtTime(0.0001, end + 0.05);
        sub.connect(subEnv);
        subEnv.connect(this._musicGain);

        saw.start(time);
        sq.start(time);
        sub.start(time);
        this._registerVoice([saw, sq, sub], [saw, sq, sqGain, lp, env, sub, subEnv], end + 0.06);
    }

    _triggerStab(midiNotes, time, durSec, vel) {
        const ctx = this.ctx;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.setValueAtTime(3, time);
        lp.frequency.setValueAtTime(3400, time);
        lp.frequency.exponentialRampToValueAtTime(700, time + durSec);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, time);
        env.gain.linearRampToValueAtTime(0.13 * vel, time + 0.003);
        env.gain.exponentialRampToValueAtTime(0.0001, time + durSec);
        lp.connect(env);
        env.connect(this._stabBus);

        const oscs = [];
        for (const midi of midiNotes) {
            const osc = ctx.createOscillator();
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(midiToFreq(midi), time);
            osc.connect(lp);
            osc.start(time);
            oscs.push(osc);
        }
        this._registerVoice(oscs, [...oscs, lp, env], time + durSec + 0.01);
    }

    setTensionLevel(level = 1) {
        this.tensionLevel = clamp(Math.round(level), 1, 5);
        if (this.initialized && this.ctx && !this.disposed && this._drumFilter && !this.menuMode) {
            const now = this.ctx.currentTime || 0;
            this._drumFilter.frequency.setTargetAtTime(this._drumCutoffForTension(this.tensionLevel), now, 0.6);
        }
        return this.tensionLevel;
    }

    setMenuMode(active, drawerId = null) {
        this.menuMode = Boolean(active);
        this.activeMenuDrawer = drawerId || null;
        if (this.initialized && this.ctx && !this.disposed) {
            const now = this.ctx.currentTime || 0;
            const targetMusic = this.menuMode ? this.musicVolume * 0.62 : this.musicVolume;
            const targetCutoff = this.menuMode
                ? (this.activeMenuDrawer ? 2400 : 1500)
                : this._drumCutoffForTension(this.tensionLevel);
            this._musicGain?.gain?.setTargetAtTime(targetMusic, now, 0.35);
            this._drumFilter?.frequency?.setTargetAtTime(targetCutoff, now, 0.35);
        }
        return { menuMode: this.menuMode, activeMenuDrawer: this.activeMenuDrawer };
    }

    playMenuCue(kind = 'select') {
        if (this.disposed || !this.initialized || !this.ctx || !this._musicGain) return false;
        if (this.ctx.state === 'suspended') return false;
        const now = this.ctx.currentTime || 0;
        const osc = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        osc.type = 'triangle';
        const f0 = kind === 'drawer' ? 520 : 660;
        const f1 = kind === 'drawer' ? 780 : 990;
        osc.frequency.setValueAtTime(f0, now);
        osc.frequency.exponentialRampToValueAtTime(f1, now + 0.055);
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.08, now + 0.005);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
        osc.connect(env);
        env.connect(this._musicGain);
        osc.start(now);
        this._registerVoice([osc], [osc, env], now + 0.08);
        return true;
    }

    applyAudioSettings(audioConfig = {}) {
        if (!audioConfig || typeof audioConfig !== 'object') return;
        if (Number.isFinite(Number(audioConfig.masterVolume))) {
            this.masterVolume = clamp(audioConfig.masterVolume, 0, 1);
        }
        if (Number.isFinite(Number(audioConfig.musicVolume))) {
            this.musicVolume = clamp(audioConfig.musicVolume, 0, 1);
        }
        this._syncVolumes(0.12);
    }

    _syncVolumes(rampSec = 0.2) {
        if (!this.initialized || !this.ctx || !this._masterGain || !this._musicGain) return;
        const now = this.ctx.currentTime || 0;
        const t = Math.max(0.02, rampSec);
        this._masterGain.gain.setTargetAtTime(this.masterVolume, now, t);
        this._musicGain.gain.setTargetAtTime(this.musicVolume, now, t);
    }

    fadeOut(durationSec = 0.9) {
        this.started = false;
        if (this._schedulerTimer) {
            clearInterval(this._schedulerTimer);
            this._schedulerTimer = null;
        }
        if (this.initialized && this.ctx && this._masterGain) {
            const now = this.ctx.currentTime || 0;
            this._masterGain.gain.setTargetAtTime(0.0001, now, Math.max(0.06, durationSec * 0.35));
        }
    }

    dispose() {
        this.disposed = true;
        this.started = false;
        if (this._schedulerTimer) {
            clearInterval(this._schedulerTimer);
            this._schedulerTimer = null;
        }
        if (this._unsubTension) {
            this._unsubTension();
            this._unsubTension = null;
        }
        for (const voice of Array.from(this._activeVoices)) {
            for (const src of voice.sources) { try { src.stop?.(); } catch {} }
            this._cleanupVoice(voice);
        }
        this._activeVoices.clear();
        for (const node of this._persistentNodes) {
            try { node.disconnect?.(); } catch {}
        }
        this._persistentNodes.clear();
        this._noiseBuffer = null;
        this.initialized = false;
    }
}

export default IntroSoundtrackEngine;
