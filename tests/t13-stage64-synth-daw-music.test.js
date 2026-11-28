import test from 'node:test';
import assert from 'node:assert/strict';

import { T13Synth } from '../src/t13ne/modules/audio/core/T13Synth.js';
import { T13Effects } from '../src/t13ne/modules/audio/t13ne-effects.js';
import { WavetableBaker } from '../src/t13ne/modules/audio/t13ne-wavetable-baker.js';
import { isPitchClassInMode } from '../src/t13ne/modules/audio/core/MusicCompositionRules.js';
import {
    encodeWavFromPCM,
    generateEuclideanPattern,
    generateStructuredTrack,
    renderTrackToPCM,
    resolveMusicalProfileFromT13Tags
} from '../src/t13ne/modules/audio/core/T13ProceduralComposer.js';

function createRichMockAudioContext() {
    const ops = [];
    const makeParam = (init = 0) => ({
        value: init,
        setValueAtTime(v, t) { this.value = v; ops.push({ op: 'setValue', v, t }); },
        linearRampToValueAtTime(v, t) { this.value = v; },
        exponentialRampToValueAtTime(v, t) { this.value = v; },
        setTargetAtTime(v, t) { this.value = v; },
        cancelScheduledValues() {}
    });
    const makeNode = (kind, extra = {}) => ({
        kind,
        gain: makeParam(extra.gain ?? 1),
        frequency: makeParam(extra.freq ?? 440),
        Q: makeParam(1),
        detune: makeParam(0),
        pan: makeParam(0),
        playbackRate: makeParam(1),
        delayTime: makeParam(0.25),
        threshold: makeParam(-24),
        knee: makeParam(0),
        ratio: makeParam(12),
        attack: makeParam(0.01),
        release: makeParam(0.1),
        curve: null,
        buffer: null,
        oversample: 'none',
        type: 'sine',
        onended: null,
        connect(dest) { ops.push({ op: 'connect', from: kind, to: dest?.kind || 'dest' }); return dest; },
        disconnect() {},
        start(t = 0) { ops.push({ op: 'start', kind, t }); },
        stop(t = 0) { ops.push({ op: 'stop', kind, t }); },
        setPeriodicWave() {}
    });
    return {
        currentTime: 0,
        sampleRate: 44100,
        state: 'running',
        ops,
        destination: makeNode('destination'),
        createGain: () => makeNode('gain'),
        createOscillator: () => makeNode('osc'),
        createBiquadFilter: () => makeNode('biquad'),
        createStereoPanner: () => makeNode('panner'),
        createDelay: () => makeNode('delay'),
        createWaveShaper: () => makeNode('waveshaper'),
        createConvolver: () => makeNode('convolver'),
        createDynamicsCompressor: () => makeNode('compressor'),
        createAnalyser: () => ({ fftSize: 256, frequencyBinCount: 128, connect() {}, disconnect() {}, getByteTimeDomainData() {} }),
        createBuffer: (ch, len, sr) => ({ numberOfChannels: ch, length: len, sampleRate: sr, getChannelData: () => new Float32Array(len) }),
        createBufferSource: () => makeNode('bufferSource')
    };
}

test('Stage 6.4 Pillar 1: T13Synth aux reverb/delay sends, FM, Unison Subtractive, single-cycle wavetable, and baseFreq sampler', async () => {
    const ctx = createRichMockAudioContext();
    const synth = new T13Synth(ctx, ctx.destination);
    await synth.instrumentEngine.init();

    // Shared aux sends and 3-band EQ channel strip
    assert.ok(synth.reverbSendBus);
    assert.ok(synth.delaySendBus);
    synth.setAuxDelayTempo(140);
    const ch = synth.setChannelParams('lead_ch', { volume: 0.9, pan: -0.35, reverbSend: 0.3, delaySend: 0.2, solo: true });
    assert.equal(ch.solo, true);
    assert.equal(ch.pan, -0.35);

    // Built-in rich presets exist
    assert.equal(synth.instrumentEngine.instruments.get('FM_Bell')?.type, 'fm');
    assert.equal(synth.instrumentEngine.instruments.get('Synth_SuperSaw')?.unisonVoices, 5);

    // Single-cycle band-limited wavetable baking (2048 samples normalized <= 0.9)
    const baker = new WavetableBaker();
    const wt = baker.bakeSingleCycle([{ freq: 1, amp: 1 }, { freq: 2, amp: 0.5 }, { freq: 99, amp: 1 }], 2048, 32);
    assert.equal(wt.length, 2048);
    assert.ok(Math.max(...wt.map(Math.abs)) <= 0.9001);

    // Play FM Bell, SuperSaw Unison, and pitched Sampler (verify non-C4 baseFreq pitch tracking)
    synth.playNote(440, 0, 0.25, 'Piano', 12, 'FM_Bell', 'lead_ch', 0.2, 0.8);
    synth.playNote(220, 0.1, 0.3, 'Piano', 0, 'Synth_SuperSaw', 'lead_ch', -0.2, 0.75);

    synth.instrumentEngine.samples.set('flute_a4', { duration: 1, sampleRate: 44100 });
    synth.instrumentEngine.defineInstrument('flute_a4', { type: 'sampler', sampleId: 'flute_a4', baseFreq: 440 });
    ctx.ops.length = 0;
    synth.playNote(880, 0, 0.2, 'Piano', 0, 'flute_a4');
    // 880 / baseFreq(440) = 2.0 (rather than 880 / 261.63 = 3.36)
    const activeVoice = synth.instrumentEngine.activeVoices[synth.instrumentEngine.activeVoices.length - 1];
    assert.equal(activeVoice.sources[0].playbackRate.value, 2);

    // Pooled worklet cleanup preserves poolItem.node -> poolItem.env connection
    const fakeWorkletNode = { stopCalled: false, disconnectCalled: false, stop() { this.stopCalled = true; }, disconnect() { this.disconnectCalled = true; } };
    const fakeEnv = { gain: ctx.createGain().gain, disconnected: false, disconnect() { this.disconnected = true; } };
    synth.instrumentEngine.applyEnvelope(fakeEnv, null, { attack: 0.01, release: 0.05 }, 0, 0.05, 0.8, fakeWorkletNode);
    const timerOsc = ctx.ops.find(o => o.op === 'stop' && o.kind === 'osc');
    assert.ok(timerOsc);
    assert.equal(fakeWorkletNode.disconnectCalled, false);

    // T13Effects delay + bitcrusher + 3-band EQ
    const fx = new T13Effects(ctx);
    const delay = fx.createDelay(0.25, 0.99, 0.4, true); // clamped <= 0.9 feedback
    const crush = fx.createBitcrusher(4);
    const eq = fx.createThreeBandEQ(2, -1, 3);
    assert.ok(delay.input && delay.output);
    assert.equal(crush.curve.length, 2048);
    assert.ok(eq.input && eq.output);
});

test('Stage 6.4 Pillar 2: T13ProceduralComposer Mode-locked generation, Euclidean patterns, PCM & WAV export', () => {
    const euc = generateEuclideanPattern(16, 4, 0);
    assert.equal(euc.length, 16);
    assert.equal(euc.filter(Boolean).length, 4);

    const profile = resolveMusicalProfileFromT13Tags({
        name: "Vampire Lord's Castle",
        tags: { genres: ['gothic-horror'], eras: ['medieval'], facets: ['Miasma'] }
    }, 6);
    assert.equal(profile.mode, 'HarmonicMinor');

    const track = generateStructuredTrack({
        name: 'castle_omen',
        tags: { genres: ['gothic-horror'], eras: ['medieval'], facets: ['Miasma'] },
        measures: 4,
        tension: 7,
        seed: 'castle-seed'
    });
    assert.equal(track.format, 't13-daw-track');
    assert.equal(track.mode, 'HarmonicMinor');
    assert.equal(track.sections.length, 4);
    assert.ok(track.voices.length >= 6);

    // Every pitched non-drum note stays strictly inside the active Mode
    for (const v of track.voices) {
        if (v.isDrum) continue;
        assert.ok(v.sequence.length > 0, `Expected notes in ${v.id}`);
        for (const n of v.sequence) {
            assert.equal(isPitchClassInMode(n.midi, track.rootPitchClass, track.mode), true,
                `Note ${n.note} (midi ${n.midi}) escaped Mode ${track.mode} root ${track.rootNote}`);
        }
    }

    // Pure software render + RIFF/WAVE encoding produces valid non-silent stereo WAV
    const pcm = renderTrackToPCM(track, { sampleRate: 11025, maxDurationSec: 4 });
    assert.ok(pcm.left.length > 5000);
    const peak = pcm.left.reduce((m, s) => Math.max(m, Math.abs(s)), 0);
    assert.ok(peak > 0.02, `Expected non-silent rendered PCM, got peak ${peak}`);

    const wav = encodeWavFromPCM(pcm.left, pcm.right, pcm.sampleRate);
    assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
    assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
    assert.equal(wav.byteLength, 44 + pcm.left.length * 4);
});
