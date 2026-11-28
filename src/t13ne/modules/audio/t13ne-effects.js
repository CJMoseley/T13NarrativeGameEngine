import Logger from "../../core/Logger.js";

/**
 * T13NE Audio Effects System
 * Provides modular effects nodes for the synth and instrument engine.
 */
export class T13Effects {
    constructor(ctx) {
        this.ctx = ctx;
        this.bufferCache = new Map();
        this.curveCache = new Map();
    }

    /**
     * Creates a Distortion effect using a WaveShaperNode.
     * @param {number} amount - Distortion amount (0 to 100)
     */
    createDistortion(amount = 50) {
        const node = this.ctx.createWaveShaper();
        const cacheKey = Math.round(amount);

        if (!this.curveCache.has(cacheKey)) {
            this.curveCache.set(cacheKey, this._makeDistortionCurve(amount));
        }

        node.curve = this.curveCache.get(cacheKey);
        node.oversample = '4x';
        return node;
    }

    _makeDistortionCurve(amount) {
        const k = typeof amount === 'number' ? amount : 50;
        const n_samples = 44100;
        const curve = new Float32Array(n_samples);
        const deg = Math.PI / 180;
        for (let i = 0; i < n_samples; ++i) {
            const x = (i * 2) / n_samples - 1;
            // Sigmoid-style distortion curve
            curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
        }
        return curve;
    }

    /**
     * Creates an Algorithmic Reverb using a generated Impulse Response.
     * @param {number} duration - Reverb length in seconds
     * @param {number} decay - Decay rate (higher is faster)
     */
    createReverb(duration = 1.5, decay = 2.0, reverse = false) {
        const node = this.ctx.createConvolver();
        const cacheKey = `${duration.toFixed(2)}_${decay.toFixed(2)}_${reverse}`;

        if (!this.bufferCache.has(cacheKey)) {
            this.bufferCache.set(cacheKey, this._buildImpulse(duration, decay, reverse));
        }

        node.buffer = this.bufferCache.get(cacheKey);
        return node;
    }

    _buildImpulse(duration, decay, reverse) {
        const sampleRate = this.ctx.sampleRate;
        const length = Math.floor(sampleRate * duration);
        const impulse = this.ctx.createBuffer(2, length, sampleRate);
        const impulseL = impulse.getChannelData(0);
        const impulseR = impulse.getChannelData(1);

        for (let i = 0; i < length; i++) {
            const n = reverse ? length - i : i;
            const envelope = Math.pow(1 - n / length, decay);
            // White noise modulated by an exponential decay envelope
            impulseL[i] = (Math.random() * 2 - 1) * envelope;
            impulseR[i] = (Math.random() * 2 - 1) * envelope;
        }
        return impulse;
    }

    /**
     * Creates a Phaser effect using a series of All-pass filters modulated by an LFO.
     */
    createPhaser(stages = 4, feedback = 0.5, rate = 0.5) {
        const input = this.ctx.createGain();
        const output = this.ctx.createGain();
        const feedbackGain = this.ctx.createGain();
        feedbackGain.gain.value = feedback;

        const allPassFilters = [];
        for (let i = 0; i < stages; i++) {
            const filter = this.ctx.createBiquadFilter();
            filter.type = 'allpass';
            filter.frequency.value = 1000 + (i * 200);
            allPassFilters.push(filter);
        }

        // LFO
        const lfo = this.ctx.createOscillator();
        const lfoGain = this.ctx.createGain();
        lfo.type = 'sine';
        lfo.frequency.value = rate;
        lfoGain.gain.value = 800;
        lfo.connect(lfoGain);

        // Chain filters
        input.connect(allPassFilters[0]);
        for (let i = 0; i < stages - 1; i++) {
            allPassFilters[i].connect(allPassFilters[i + 1]);
            lfoGain.connect(allPassFilters[i].frequency);
        }
        lfoGain.connect(allPassFilters[stages - 1].frequency);

        allPassFilters[stages - 1].connect(output);
        allPassFilters[stages - 1].connect(feedbackGain);
        feedbackGain.connect(allPassFilters[0]);

        // Mix dry signal
        const dryGain = this.ctx.createGain();
        dryGain.gain.value = 1.0;
        input.connect(dryGain);
        dryGain.connect(output);

        lfo.start();

        return {
            input,
            output,
            lfo,
            setRate: (val) => lfo.frequency.setTargetAtTime(val, this.ctx.currentTime, 0.1),
            setFeedback: (val) => feedbackGain.gain.setTargetAtTime(val, this.ctx.currentTime, 0.1)
        };
    }

    /**
     * Creates a Noise Gate using a DynamicsCompressor with aggressive settings.
     */
    createNoiseGate(threshold = -40, ratio = 20) {
        const gate = this.ctx.createDynamicsCompressor();
        gate.threshold.value = threshold;
        gate.knee.value = 0;
        gate.ratio.value = ratio;
        gate.attack.value = 0.01;
        gate.release.value = 0.1;
        return gate;
    }

    /**
     * Creates a Stereo Chorus effect.
     */
    createChorus(rate = 1.5, depth = 3.5, delay = 0.03) {
        const input = this.ctx.createGain();
        const output = this.ctx.createGain();

        const delayNode = this.ctx.createDelay();
        delayNode.delayTime.value = delay;

        const lfo = this.ctx.createOscillator();
        const lfoGain = this.ctx.createGain();
        lfo.frequency.value = rate;
        lfoGain.gain.value = 0.002 * depth;

        lfo.connect(lfoGain);
        lfoGain.connect(delayNode.delayTime);
        lfo.start();

        input.connect(delayNode);
        delayNode.connect(output);
        input.connect(output); // Mix dry

        return { input, output, lfo };
    }

    /**
     * Creates a stereo / ping-pong delay effect with feedback safety cap (<= 0.9).
     */
    createDelay(time = 0.25, feedback = 0.35, wet = 0.3, pingPong = true) {
        if (typeof this.ctx?.createDelay !== 'function') {
            const pass = this.ctx.createGain();
            return { input: pass, output: pass };
        }
        const input = this.ctx.createGain();
        const output = this.ctx.createGain();
        const dryGain = this.ctx.createGain();
        const wetGain = this.ctx.createGain();
        const clampedWet = Math.max(0, Math.min(1, Number(wet ?? 0.3)));
        const clampedFb = Math.max(0, Math.min(0.9, Number(feedback ?? 0.35)));
        const delaySec = Math.max(0.01, Math.min(4.0, Number(time ?? 0.25)));

        dryGain.gain.value = pingPong && wet >= 0.99 ? 0 : 1 - clampedWet * 0.5;
        wetGain.gain.value = clampedWet;

        const delayL = this.ctx.createDelay(4.0);
        const delayR = this.ctx.createDelay(4.0);
        delayL.delayTime.value = delaySec;
        delayR.delayTime.value = pingPong ? delaySec * 0.75 : delaySec;

        const fbL = this.ctx.createGain();
        const fbR = this.ctx.createGain();
        fbL.gain.value = clampedFb;
        fbR.gain.value = clampedFb;

        input.connect(dryGain);
        dryGain.connect(output);

        input.connect(delayL);
        if (pingPong) {
            delayL.connect(fbL);
            fbL.connect(delayR);
            delayR.connect(fbR);
            fbR.connect(delayL);
        } else {
            input.connect(delayR);
            delayL.connect(fbL);
            fbL.connect(delayL);
            delayR.connect(fbR);
            fbR.connect(delayR);
        }

        if (typeof this.ctx.createChannelMerger === 'function') {
            const merger = this.ctx.createChannelMerger(2);
            delayL.connect(merger, 0, 0);
            delayR.connect(merger, 0, 1);
            merger.connect(wetGain);
        } else {
            delayL.connect(wetGain);
            delayR.connect(wetGain);
        }
        wetGain.connect(output);

        return {
            input,
            output,
            setTime: (t) => {
                const safeT = Math.max(0.01, Math.min(4.0, Number(t)));
                delayL.delayTime.setTargetAtTime(safeT, this.ctx.currentTime ?? 0, 0.05);
                delayR.delayTime.setTargetAtTime(pingPong ? safeT * 0.75 : safeT, this.ctx.currentTime ?? 0, 0.05);
            },
            setFeedback: (fb) => {
                const safeFb = Math.max(0, Math.min(0.9, Number(fb)));
                fbL.gain.setTargetAtTime(safeFb, this.ctx.currentTime ?? 0, 0.05);
                fbR.gain.setTargetAtTime(safeFb, this.ctx.currentTime ?? 0, 0.05);
            }
        };
    }

    /**
     * Creates a 3-band EQ channel strip (Low 180Hz, Mid 1.2kHz, High 6kHz).
     */
    createThreeBandEQ(lowGain = 0, midGain = 0, highGain = 0) {
        if (typeof this.ctx?.createBiquadFilter !== 'function') {
            const pass = this.ctx.createGain();
            return { input: pass, output: pass, setGains: () => {} };
        }
        const low = this.ctx.createBiquadFilter();
        low.type = 'lowshelf';
        low.frequency.value = 180;
        low.gain.value = Number(lowGain) || 0;

        const mid = this.ctx.createBiquadFilter();
        mid.type = 'peaking';
        mid.frequency.value = 1200;
        mid.Q.value = 1.0;
        mid.gain.value = Number(midGain) || 0;

        const high = this.ctx.createBiquadFilter();
        high.type = 'highshelf';
        high.frequency.value = 6000;
        high.gain.value = Number(highGain) || 0;

        low.connect(mid);
        mid.connect(high);
        return {
            input: low,
            output: high,
            setGains: (l = 0, m = 0, h = 0) => {
                const now = this.ctx.currentTime ?? 0;
                low.gain.setTargetAtTime(l, now, 0.02);
                mid.gain.setTargetAtTime(m, now, 0.02);
                high.gain.setTargetAtTime(h, now, 0.02);
            }
        };
    }

    /**
     * Creates a stepped WaveShaper bitcrusher for retro lo-fi / weirdfiction textures.
     */
    createBitcrusher(bits = 6) {
        if (typeof this.ctx?.createWaveShaper !== 'function') {
            return this.ctx.createGain();
        }
        const clampedBits = Math.max(2, Math.min(16, Math.round(bits)));
        const key = `crush_${clampedBits}`;
        if (!this.curveCache.has(key)) {
            const n = 2048;
            const steps = Math.pow(2, clampedBits - 1);
            const curve = new Float32Array(n);
            for (let i = 0; i < n; i++) {
                const x = (i * 2) / (n - 1) - 1;
                curve[i] = Math.round(x * steps) / steps;
            }
            this.curveCache.set(key, curve);
        }
        const node = this.ctx.createWaveShaper();
        node.curve = this.curveCache.get(key);
        node.oversample = 'none';
        return node;
    }
}
