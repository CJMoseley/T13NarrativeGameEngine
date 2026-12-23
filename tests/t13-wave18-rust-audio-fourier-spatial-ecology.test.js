import test from 'node:test';
import assert from 'node:assert/strict';

import WasmManager from '../src/t13ne/wasm/WasmManager.js';
import { UnifiedRustAudioEngine } from '../src/t13ne/core/UnifiedRustAudioEngine.js';
import { VTuberPortraitRig } from '../src/t13ne/rendering/VTuberPortraitRig.js';

test('Wave 18.1: Fourier / .asd additive sampler & real DFT spectral analyzer', async () => {
  await WasmManager.initializeRust();
  const audio = WasmManager.rustEngine.audio;
  assert.ok(audio, 'WasmManager.rustEngine.audio must be loaded');

  const eng = new UnifiedRustAudioEngine({ wasm: audio });
  const peak = eng.bakeFourierPartials([
    { ratio: 1, amp: 1.0, phase: 0 },
    { ratio: 2, amp: 0.4, phase: 0 },
    { ratio: 3, amp: 0.2, phase: 0 },
  ], 512);
  assert.ok(peak > 1.0, 'Pre-normalization peak should exceed 1.0');

  // Synthesize exactly 1 cycle across 256 samples -> bin 1 dominates DFT
  const nextPh = audio.sampleFourierBlock(256, 256, 1.0, 512, 0, 1.0);
  assert.ok(nextPh >= 0 && nextPh < 512);
  const bins = audio.analyzeFourierDft(256, 8);
  assert.equal(bins, 8);
  const partials = audio.getPartialsView(8);
  assert.ok(partials[1] > partials[4] && partials[4] > partials[7], 'DFT should recover harmonic hierarchy (1 > 2 > 3)');
});

test('Wave 18.2: Head-tracked dual-ear full-3D binaural spatializer with vertical separation & Doppler', async () => {
  await WasmManager.initializeRust();
  const audio = WasmManager.rustEngine.audio;
  const eng = new UnifiedRustAudioEngine({ wasm: audio });

  // Head at (0, 1.7, 0) facing -Z, up +Y -> ears at (-0.09, 1.7, 0) and (+0.09, 1.7, 0)
  const ears = eng.updateListenerFromAvatarHead({
    position: [0, 1.7, 0],
    forward: [0, 0, -1],
    up: [0, 1, 0],
    velocity: [0, 0, 0],
  }, 0.18);
  assert.ok(Math.abs(ears[0] - (-0.09)) < 1e-4, 'Left ear X should be -0.09');
  assert.ok(Math.abs(ears[3] - 0.09) < 1e-4, 'Right ear X should be +0.09');

  // Put test tone in mono buffer
  const mono = audio.getMonoInView(256);
  for (let i = 0; i < 256; i++) mono[i] = Math.sin(i * 0.25) * 0.6;

  // Horizontal right (+X)
  audio.spatializeStereoBlock(256, 48000, [5, 1.7, 0], [0, 0, 0], 343);
  const tRight = Array.from(audio.getSpatialTelemetry());
  assert.ok(tRight[1] > tRight[0], 'Right source should have gain_R > gain_L');
  assert.ok(tRight[2] > 0, 'Right source should have positive ITD (left ear further)');

  // Vertical separation: above (+Y) vs below (-Y)
  audio.spatializeStereoBlock(256, 48000, [0, 6.7, -1], [0, 0, 0], 343);
  const tAbove = Array.from(audio.getSpatialTelemetry());
  audio.spatializeStereoBlock(256, 48000, [0, -3.3, -1], [0, 0, 0], 343);
  const tBelow = Array.from(audio.getSpatialTelemetry());
  assert.ok(tAbove[3] > 0.7 && tBelow[3] < -0.7, 'Elevation should cleanly distinguish above vs below');
  assert.ok(tAbove[5] > tBelow[5] + 2000, 'Above-head pinna cutoff should be markedly brighter than below-head');

  // Doppler shift: approaching vs receding
  const dopApproach = audio.spatializeStereoBlock(128, 48000, [0, 1.7, -10], [0, 0, 50], 343);
  const dopRecede = audio.spatializeStereoBlock(128, 48000, [0, 1.7, -10], [0, 0, -50], 343);
  assert.ok(dopApproach > 1.0 && dopRecede < 1.0, 'Doppler should raise approaching and lower receding pitch');
});

test('Wave 18.3-18.4: Multi-bus ducking mixer, AI acoustic ecology, adaptive Mode & VoiceFX->V-Tuber', async () => {
  await WasmManager.initializeRust();
  const audio = WasmManager.rustEngine.audio;
  const vfx = WasmManager.rustVfx;

  // Multi-bus mixer with Voice sidechain ducking
  const music = audio.getBusBufView(0, 128);
  const voice = audio.getBusBufView(3, 128);
  music.fill(0.5);
  voice.fill(0.0);
  const peakNoVoice = audio.mixBusesStereo(128, 48000, 0.0, 0.0);
  voice.fill(0.4);
  const peakWithVoice = audio.mixBusesStereo(128, 48000, 0.0, 0.0);
  assert.ok(peakNoVoice > 0 && peakWithVoice <= 1.0, 'Mixed stereo output must stay within [-1, 1]');

  // Acoustic noise-propagation ecology map
  audio.noiseClear();
  audio.noiseEmit([2, 0, 0], 70, 101, 1);  // faction 1, close
  audio.noiseEmit([50, 0, 0], 60, 202, 2); // faction 2, far/quiet
  assert.equal(audio.noiseQueryLoudest([0, 0, 0], 30, -1), 101);
  assert.equal(audio.noiseQueryLoudest([0, 0, 0], 30, 1), -1, 'Ignoring faction 1 leaves far quiet noise inaudible');

  // Adaptive Mode composer + VoiceFX -> VTuberPortraitRig
  audio.adaptiveModeStep(256, 48000, 220, 0.7, 0.4, 0.0);
  const samples = new Float32Array(audio.getMonoInView(256));
  const eng = new UnifiedRustAudioEngine({ wasm: audio });
  const rig = new VTuberPortraitRig(vfx, { materialMode: 'etching_engraving' });
  const out = eng.processVoiceForPortrait(samples, rig, 'joy', 0.1);
  assert.ok(out.rms > 0.05);
  assert.ok(out.visemeId >= 1 && out.visemeId <= 5);
});
