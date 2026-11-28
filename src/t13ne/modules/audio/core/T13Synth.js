// src/t13ne/modules/audio/core/T13Synth.js
import Logger from "../../../core/Logger.js";
import { InstrumentEngine } from "../t13ne-InstrumentEngine.js";
import { T13Effects } from "../t13ne-effects.js";

/**
 * Modular WebAudio Synthesizer & Channel-Strip Mixer with shared Aux Reverb/Delay Send buses.
 */
export class T13Synth {
    constructor(audioContext, outputNode) {
        this.ctx = audioContext;
        this.outputNode = outputNode || this.ctx.destination;
        this.effects = new T13Effects(this.ctx);

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = 1.0;

        this.musicGain = this.ctx.createGain();
        this.musicGain.gain.value = 0.28;
        this.musicGain.connect(this.masterGain);

        this.sfxGain = this.ctx.createGain();
        this.sfxGain.gain.value = 1.0;
        this.sfxGain.connect(this.masterGain);

        this.dialogueGain = this.ctx.createGain();
        this.dialogueGain.gain.value = 1.0;
        this.dialogueGain.connect(this.masterGain);

        // Shared Aux Send/Return Buses (Reverb & Tempo-Synced Ping-Pong Delay)
        this.reverbSendBus = this.ctx.createGain();
        this.reverbSendBus.gain.value = 0.38;
        if (typeof this.ctx?.createConvolver === 'function') {
            try {
                const rev = this.effects.createReverb(2.1, 2.4);
                this.reverbSendBus.connect(rev);
                rev.connect(this.musicGain);
            } catch {
                this.reverbSendBus.connect(this.musicGain);
            }
        } else {
            this.reverbSendBus.connect(this.musicGain);
        }

        this.delaySendBus = this.ctx.createGain();
        this.delaySendBus.gain.value = 0.34;
        if (typeof this.ctx?.createDelay === 'function') {
            try {
                const dly = this.effects.createDelay(0.25, 0.38, 1.0, true);
                this.delaySendBus.connect(dly.input);
                dly.output.connect(this.musicGain);
                this._auxDelay = dly;
            } catch {
                this.delaySendBus.connect(this.musicGain);
            }
        } else {
            this.delaySendBus.connect(this.musicGain);
        }

        // Main Bus Compressor & Safety Limiter (guarded for minimal mock AudioContexts)
        if (typeof this.ctx?.createDynamicsCompressor === 'function') {
            this.compressor = this.ctx.createDynamicsCompressor();
            this.compressor.threshold.value = -3.0;
            this.compressor.knee.value = 0.0;
            this.compressor.ratio.value = 20.0;
            this.compressor.attack.value = 0.003;
            this.compressor.release.value = 0.1;
            this.limiter = this.ctx.createGain();
            this.limiter.gain.value = 1.0;
            this.masterGain.connect(this.compressor);
            this.compressor.connect(this.limiter);
            this.limiter.connect(this.outputNode);
        } else {
            this.compressor = null;
            this.limiter = null;
            this.masterGain.connect(this.outputNode);
        }

        this.buffers = new Map();
        this.layers = new Map();
        this.channels = new Map();

        // Sub-Engines
        this.instrumentEngine = new InstrumentEngine(this.ctx);
    }

    setMusicVolume(val) {
        this.musicGain.gain.setTargetAtTime?.(val, this.ctx.currentTime ?? 0, 0.1);
    }

    setSFXVolume(val) {
        this.sfxGain.gain.setTargetAtTime?.(val, this.ctx.currentTime ?? 0, 0.1);
    }

    setDialogueVolume(val) {
        this.dialogueGain.gain.setTargetAtTime?.(val, this.ctx.currentTime ?? 0, 0.1);
    }

    /**
     * Tempo-syncs the shared Aux Stereo Delay to an 8th-note grid for the active BPM.
     */
    setAuxDelayTempo(bpm = 120) {
        if (!this._auxDelay?.setTime) return;
        const eighthSec = (60 / Math.max(40, Math.min(240, Number(bpm) || 120))) * 0.5;
        this._auxDelay.setTime(eighthSec);
    }

    ensureChannel(channelId, opts = {}) {
        if (!channelId) return null;
        if (this.channels.has(channelId)) return this.channels.get(channelId);

        const input = this.ctx.createGain();
        const fader = this.ctx.createGain();
        const reverbSend = this.ctx.createGain();
        const delaySend = this.ctx.createGain();
        const panner = typeof this.ctx?.createStereoPanner === 'function' ? this.ctx.createStereoPanner() : null;
        const analyser = typeof this.ctx?.createAnalyser === 'function' ? this.ctx.createAnalyser() : null;
        if (analyser) analyser.fftSize = 256;

        const eq = this.effects.createThreeBandEQ(opts.lowGain || 0, opts.midGain || 0, opts.highGain || 0);
        input.connect(eq.input);

        let chainOut = eq.output;
        if (panner) {
            panner.pan.value = Number(opts.pan ?? 0);
            chainOut.connect(panner);
            chainOut = panner;
        }
        chainOut.connect(fader);

        if (analyser) {
            fader.connect(analyser);
            analyser.connect(this.musicGain);
        } else {
            fader.connect(this.musicGain);
        }

        // Aux sends
        chainOut.connect(reverbSend);
        reverbSend.connect(this.reverbSendBus);
        chainOut.connect(delaySend);
        delaySend.connect(this.delaySendBus);

        const volume = Number.isFinite(opts.volume) ? Math.max(0, Math.min(1.5, opts.volume)) : 0.85;
        const ch = {
            id: channelId,
            input,
            gain: fader,
            panner,
            eq,
            analyser,
            reverbSend,
            delaySend,
            volume,
            pan: Number(opts.pan ?? 0),
            reverbAmount: Number(opts.reverbSend ?? 0.2),
            delayAmount: Number(opts.delaySend ?? 0.1),
            mute: Boolean(opts.mute),
            solo: Boolean(opts.solo)
        };
        reverbSend.gain.value = ch.mute ? 0 : ch.reverbAmount;
        delaySend.gain.value = ch.mute ? 0 : ch.delayAmount;
        this.channels.set(channelId, ch);
        this._syncSoloMuteGains();
        return ch;
    }

    _syncSoloMuteGains() {
        const hasSolo = Array.from(this.channels.values()).some(c => c.solo);
        const now = this.ctx.currentTime ?? 0;
        for (const ch of this.channels.values()) {
            const audible = !ch.mute && (!hasSolo || ch.solo);
            const target = audible ? ch.volume : 0;
            if (typeof ch.gain.gain.setTargetAtTime === 'function') {
                ch.gain.gain.setTargetAtTime(target, now, 0.02);
                ch.reverbSend.gain.setTargetAtTime(audible ? ch.reverbAmount : 0, now, 0.02);
                ch.delaySend.gain.setTargetAtTime(audible ? ch.delayAmount : 0, now, 0.02);
            } else {
                ch.gain.gain.value = target;
            }
        }
    }

    setChannelParams(channelId, params = {}) {
        const ch = this.ensureChannel(channelId);
        if (!ch) return null;
        if (Number.isFinite(params.volume)) ch.volume = Math.max(0, Math.min(1.5, Number(params.volume)));
        if (Number.isFinite(params.pan)) {
            ch.pan = Math.max(-1, Math.min(1, Number(params.pan)));
            if (ch.panner) ch.panner.pan.value = ch.pan;
        }
        if (Number.isFinite(params.reverbSend)) ch.reverbAmount = Math.max(0, Math.min(1, Number(params.reverbSend)));
        if (Number.isFinite(params.delaySend)) ch.delayAmount = Math.max(0, Math.min(1, Number(params.delaySend)));
        if (params.mute !== undefined) ch.mute = Boolean(params.mute);
        if (params.solo !== undefined) ch.solo = Boolean(params.solo);
        if (params.eq) ch.eq?.setGains?.(params.eq.low || 0, params.eq.mid || 0, params.eq.high || 0);
        this._syncSoloMuteGains();
        return ch;
    }

    getChannelLevel(channelId) {
        const ch = this.channels.get(channelId);
        if (!ch?.analyser || typeof ch.analyser.getByteTimeDomainData !== 'function') return 0;
        const data = new Uint8Array(ch.analyser.frequencyBinCount || 128);
        ch.analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
            const norm = (data[i] - 128) / 128;
            sum += norm * norm;
        }
        return Math.min(1, Math.sqrt(sum / Math.max(1, data.length)));
    }

    async loadAudio(name, url) {
        try {
            const response = await fetch(url);
            const arrayBuffer = await response.arrayBuffer();
            const audioBuffer = await this.ctx.decodeAudioData(arrayBuffer);
            this.buffers.set(name, audioBuffer);
            Logger.message(`T13Synth: Loaded audio '${name}'`);
            return audioBuffer;
        } catch (e) {
            Logger.error(`T13Synth: Failed to load audio '${name}'`, e);
            return null;
        }
    }

    playNote(frequency, startTime, duration, type = 'Piano', detune = 0, instrument = null, channelId = null, pan = 0, velocity = 0.3) {
        if (!Number.isFinite(frequency) || frequency <= 0) return;

        let dest = this.musicGain;
        if (channelId) {
            const ch = this.ensureChannel(channelId);
            dest = ch.input;
        }

        const safeVelocity = Math.max(0, Math.min(1.0, velocity));
        const targetInst = instrument || type;
        this.instrumentEngine.playNote(targetInst, frequency, startTime, duration, safeVelocity, dest, pan, { detune });
    }

    pruneChannels(activeIds) {
        const activeSet = new Set(activeIds);
        for (const [id, ch] of this.channels) {
            if (!activeSet.has(id)) {
                if (this.instrumentEngine && this.instrumentEngine.stopVoices) {
                    this.instrumentEngine.stopVoices(id);
                }
                try {
                    ch.input.disconnect();
                    ch.gain.disconnect();
                    ch.reverbSend?.disconnect();
                    ch.delaySend?.disconnect();
                    ch.panner?.disconnect();
                    ch.analyser?.disconnect();
                } catch (e) {}
                this.channels.delete(id);
            }
        }
    }

    playSample(name, frequency, startTime, duration, detune) {
        this.instrumentEngine.playNote(name, frequency, startTime, duration, 0.3, this.musicGain);
    }

    playLayer(layerName, buffer, volume = 1.0, loop = true, fadeTime = 2.0) {
        if (this.layers.has(layerName)) return;

        const now = this.ctx.currentTime;
        const source = this.ctx.createBufferSource();
        const gainNode = this.ctx.createGain();

        source.buffer = buffer;
        source.loop = loop;

        gainNode.gain.setValueAtTime(0, now);
        gainNode.gain.linearRampToValueAtTime(volume, now + fadeTime);

        source.connect(gainNode);
        gainNode.connect(this.musicGain);
        source.start(now);

        this.layers.set(layerName, { source, gainNode });
        Logger.message(`T13Synth: Started layer ''`);
    }

    stopLayer(layerName, fadeTime = 2.0) {
        if (!this.layers.has(layerName)) return;

        const layer = this.layers.get(layerName);
        const now = this.ctx.currentTime;

        layer.gainNode.gain.cancelScheduledValues(now);
        layer.gainNode.gain.setValueAtTime(layer.gainNode.gain.value, now);
        layer.gainNode.gain.linearRampToValueAtTime(0, now + fadeTime);

        layer.source.stop(now + fadeTime + 0.1);

        this.layers.delete(layerName);
        Logger.message(`T13Synth: Stopped layer ''`);
    }

    playFX(buffer, volume = 0.5) {
        if (!buffer) return;
        const now = this.ctx.currentTime;
        const source = this.ctx.createBufferSource();
        const gain = this.ctx.createGain();
        gain.gain.value = volume;

        source.buffer = buffer;
        source.connect(gain);
        gain.connect(this.sfxGain);
        source.start(now);
    }

    playBridge(baseFreq, direction) {
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.connect(gain);
        gain.connect(this.musicGain);

        osc.type = direction === 'rising' ? 'sawtooth' : 'sine';

        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(0.15, now + 1.0);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 3.0);

        osc.frequency.setValueAtTime(baseFreq, now);
        if (direction === 'rising') {
            osc.frequency.exponentialRampToValueAtTime(baseFreq * 2, now + 3.0);
        } else {
            osc.frequency.setValueAtTime(baseFreq * 1.5, now);
            osc.frequency.exponentialRampToValueAtTime(baseFreq, now + 3.0);
        }

        osc.start(now);
        osc.stop(now + 3.0);
    }

    stopAll(immediate = false) {
        this.layers.forEach((layer, name) => {
            if (immediate) {
                layer.source.stop();
                layer.gainNode.disconnect();
                this.layers.delete(name);
            } else {
                this.stopLayer(name, 0.5);
            }
        });

        // Kill all procedurally generated instrument voices
        this.instrumentEngine.stopAll(immediate);

        const now = this.ctx.currentTime;
        // Reset sub-buses to safe defaults
        this.musicGain.gain.cancelScheduledValues(now);
        this.musicGain.gain.setValueAtTime(0.5, now);
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(1.0, now);
    }
}
