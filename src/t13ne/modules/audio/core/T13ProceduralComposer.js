/**
 * @module Modules/Audio/T13ProceduralComposer
 * @description Mode-locked, T13-tag-driven procedural music composer, Euclidean rhythm
 * generator, pure software WAV renderer, and DAW track interchange format.
 * Terminological note: uses "Mode" strictly (never "Scale", reserved for T13).
 */

import {
    ARRANGEMENT_REGISTERS,
    MODE_INTERVALS,
    getModeIntervals,
    isPitchClassInMode,
    snapNoteToMode,
    voiceLeadProgression
} from './MusicCompositionRules.js';
import { MusicRNG } from './MusicUtils.js';
import { computeNominativeGeometry, normalizeT13Tags } from '../../codex/T13TagTaxonomy.js';

export const NOTE_NAMES = Object.freeze(['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']);

export const T13_GENRE_MUSIC_PROFILES = Object.freeze({
    fantasy: {
        mode: 'Dorian',
        bpmRange: [88, 118],
        swing: 0.08,
        chordDegrees: [0, 3, 5, 4],
        kit: { pad: 'Synth_Pad', bass: 'Bass_Moog', lead: 'FM_Bell', arp: 'Synth_Pluck', kick: 'Drum_Kick', snare: 'Drum_Snare', hat: 'Drum_HiHat_Closed' }
    },
    'dark-fantasy': {
        mode: 'Phrygian',
        bpmRange: [76, 108],
        swing: 0.04,
        chordDegrees: [0, 1, 5, 4],
        kit: { pad: 'Synth_SpacePad', bass: 'Bass_Reese', lead: 'FM_Brass', arp: 'Synth_Organ', kick: 'Drum_Kick', snare: 'Drum_Snare', hat: 'Drum_HiHat_Closed' }
    },
    'gothic-horror': {
        mode: 'HarmonicMinor',
        bpmRange: [72, 102],
        swing: 0.0,
        chordDegrees: [0, 5, 3, 4],
        kit: { pad: 'Synth_Organ', bass: 'Bass_Reese', lead: 'FM_Bell', arp: 'Piano', kick: 'Drum_Kick', snare: 'Drum_Snare', hat: 'Drum_HiHat_Closed' }
    },
    'sci-fi': {
        mode: 'Lydian',
        bpmRange: [110, 134],
        swing: 0.02,
        chordDegrees: [0, 1, 4, 2],
        kit: { pad: 'Synth_SpacePad', bass: 'Bass_Moog', lead: 'Synth_SuperSaw', arp: 'FM_AlienLead', kick: 'Drum_Kick', snare: 'Drum_Clap', hat: 'Drum_HiHat_Closed' }
    },
    cyberpunk: {
        mode: 'PhrygianDominant',
        bpmRange: [118, 140],
        swing: 0.03,
        chordDegrees: [0, 1, 5, 1],
        kit: { pad: 'Synth_SuperSaw', bass: 'Bass_Acid', lead: 'Synth_Acid303', arp: 'Synth_Pluck', kick: 'Drum_Kick', snare: 'Drum_Clap', hat: 'Drum_HiHat_Closed' }
    },
    'space-opera': {
        mode: 'Lydian',
        bpmRange: [98, 126],
        swing: 0.0,
        chordDegrees: [0, 4, 5, 3],
        kit: { pad: 'Synth_SpacePad', bass: 'Bass_Reese', lead: 'FM_Brass', arp: 'FM_Bell', kick: 'Drum_Kick', snare: 'Drum_Snare', hat: 'Drum_HiHat_Closed' }
    },
    weird: {
        mode: 'WholeTone',
        bpmRange: [82, 114],
        swing: 0.14,
        chordDegrees: [0, 2, 4, 1],
        kit: { pad: 'Synth_SpacePad', bass: 'Bass_Sub808', lead: 'FM_AlienLead', arp: 'FM_Bell', kick: 'Drum_Kick', snare: 'Drum_Snare', hat: 'Drum_HiHat_Closed' }
    },
    horror: {
        mode: 'Locrian',
        bpmRange: [68, 96],
        swing: 0.0,
        chordDegrees: [0, 1, 3, 2],
        kit: { pad: 'Synth_SpacePad', bass: 'Bass_Reese', lead: 'FM_AlienLead', arp: 'Synth_Organ', kick: 'Drum_Kick', snare: 'Drum_Snare', hat: 'Drum_HiHat_Closed' }
    },
    war: {
        mode: 'Aeolian',
        bpmRange: [116, 142],
        swing: 0.0,
        chordDegrees: [0, 5, 6, 4],
        kit: { pad: 'Synth_SuperSaw', bass: 'Bass_Moog', lead: 'FM_Brass', arp: 'Synth_Pluck', kick: 'Drum_Kick', snare: 'Drum_Snare', hat: 'Drum_HiHat_Closed' }
    },
    contemporary: {
        mode: 'Mixolydian',
        bpmRange: [96, 124],
        swing: 0.12,
        chordDegrees: [0, 6, 3, 0],
        kit: { pad: 'Synth_Organ', bass: 'Bass_Sub808', lead: 'Piano', arp: 'Synth_Pluck', kick: 'Drum_Kick', snare: 'Drum_Clap', hat: 'Drum_HiHat_Closed' }
    },
    core: {
        mode: 'Ionian',
        bpmRange: [96, 122],
        swing: 0.05,
        chordDegrees: [0, 4, 5, 3],
        kit: { pad: 'Synth_Pad', bass: 'Bass_Moog', lead: 'Synth_Lead', arp: 'Piano', kick: 'Drum_Kick', snare: 'Drum_Snare', hat: 'Drum_HiHat_Closed' }
    }
});

const GEO_TO_PITCH_CLASS = Object.freeze([0, 2, 4, 5, 7, 9, 11, 1, 3, 6, 8, 10, 7]);

export function midiToFreq(midi) {
    return 440 * Math.pow(2, (Number(midi) - 69) / 12);
}

export function midiToNoteName(midi) {
    const m = Math.max(0, Math.min(127, Math.round(midi)));
    const oct = Math.floor(m / 12) - 1;
    return `${NOTE_NAMES[m % 12]}${oct}`;
}

export function noteNameToMidi(noteName = 'C4') {
    const m = String(noteName).trim().match(/^([A-G][#b]?)(-?\d+)$/i);
    if (!m) return 60;
    let pcName = m[1].toUpperCase();
    const flatMap = { DB: 'C#', EB: 'D#', GB: 'F#', AB: 'G#', BB: 'A#' };
    if (flatMap[pcName]) pcName = flatMap[pcName];
    const pc = NOTE_NAMES.indexOf(pcName);
    const oct = parseInt(m[2], 10);
    return (pc >= 0 ? pc : 0) + (oct + 1) * 12;
}

/**
 * Generates an evenly spaced Euclidean rhythm using Bjorklund's algorithm.
 */
export function generateEuclideanPattern(steps = 16, pulses = 4, rotation = 0) {
    const s = Math.max(1, Math.round(steps));
    const p = Math.max(0, Math.min(s, Math.round(pulses)));
    if (p === 0) return new Array(s).fill(false);
    if (p === s) return new Array(s).fill(true);

    const pattern = [];
    for (let i = 0; i < s; i++) {
        pattern.push(((i * p) % s) < p);
    }
    const rot = ((Math.round(rotation) % s) + s) % s;
    if (rot === 0) return pattern;
    return [...pattern.slice(rot), ...pattern.slice(0, rot)];
}

/**
 * Resolves a musical profile (Mode, BPM, Swing, Root Pitch Class, Instrument Kit) from canonical T13 tags.
 */
export function resolveMusicalProfileFromT13Tags(tagsOrEntity = {}, tension = 4) {
    const tags = normalizeT13Tags(tagsOrEntity?.tags || tagsOrEntity || {});
    let profileKey = 'core';
    for (const g of tags.genres) {
        if (T13_GENRE_MUSIC_PROFILES[g]) {
            profileKey = g;
            break;
        }
    }
    const base = T13_GENRE_MUSIC_PROFILES[profileKey] || T13_GENRE_MUSIC_PROFILES.core;
    const clampedTension = Math.max(0, Math.min(10, Number(tension) || 4));
    const tRatio = clampedTension / 10;

    let mode = base.mode;
    if (tags.facets.includes('Miasma') || tags.facets.includes('Sin')) {
        if (profileKey === 'core' || profileKey === 'contemporary') mode = 'Aeolian';
    } else if (tags.facets.includes('Wyrd') || tags.facets.includes('Enigma')) {
        if (profileKey === 'core') mode = 'Dorian';
    } else if (clampedTension >= 8 && mode === 'Ionian') {
        mode = 'HarmonicMinor';
    }

    const geo = tags.geometry
        || (tagsOrEntity?.name ? computeNominativeGeometry(tagsOrEntity.name) : 0)
        || 1;
    const rootPitchClass = GEO_TO_PITCH_CLASS[(Math.max(1, geo) - 1) % GEO_TO_PITCH_CLASS.length];
    const [minBpm, maxBpm] = base.bpmRange;
    const bpm = Math.round(minBpm + (maxBpm - minBpm) * tRatio);

    return {
        profileKey,
        mode,
        rootPitchClass,
        rootNote: NOTE_NAMES[rootPitchClass],
        bpm,
        swing: base.swing,
        chordDegrees: base.chordDegrees,
        kit: { ...base.kit },
        tags
    };
}

function buildSectionPlan(measures = 4) {
    const m = Math.max(1, Math.round(measures));
    if (m <= 2) return [{ name: 'Loop', startBar: 0, bars: m, density: 0.9 }];
    if (m === 4) {
        return [
            { name: 'Intro', startBar: 0, bars: 1, density: 0.55 },
            { name: 'Verse', startBar: 1, bars: 1, density: 0.8 },
            { name: 'Chorus', startBar: 2, bars: 1, density: 1.0 },
            { name: 'Bridge', startBar: 3, bars: 1, density: 0.72 }
        ];
    }
    const introBars = 1;
    const chorusBars = Math.max(2, Math.floor(m / 3));
    const bridgeBars = 1;
    const verseBars = Math.max(1, m - introBars - chorusBars - bridgeBars);
    return [
        { name: 'Intro', startBar: 0, bars: introBars, density: 0.55 },
        { name: 'Verse', startBar: introBars, bars: verseBars, density: 0.82 },
        { name: 'Chorus', startBar: introBars + verseBars, bars: chorusBars, density: 1.0 },
        { name: 'Bridge', startBar: introBars + verseBars + chorusBars, bars: bridgeBars, density: 0.7 }
    ];
}

/**
 * Generates a complete multi-track DAW-compatible procedural track strictly locked to a T13 Mode.
 */
export function generateStructuredTrack(options = {}) {
    const resolved = resolveMusicalProfileFromT13Tags(options.tags || options.entity || {}, options.tension ?? 4);
    const mode = MODE_INTERVALS[options.mode] ? options.mode : resolved.mode;
    const rootPitchClass = Number.isInteger(options.rootPitchClass)
        ? ((options.rootPitchClass % 12) + 12) % 12
        : resolved.rootPitchClass;
    const bpm = Math.max(50, Math.min(220, Math.round(Number(options.bpm ?? resolved.bpm))));
    const swing = Math.max(0, Math.min(0.45, Number(options.swing ?? resolved.swing)));
    const measures = Math.max(1, Math.min(16, Math.round(Number(options.measures ?? 4))));
    const tension = Math.max(0, Math.min(10, Number(options.tension ?? 4)));
    const stepsPerMeasure = 16;
    const totalSteps = measures * stepsPerMeasure;
    const stepTimeSec = (60 / bpm) / 4;
    const seed = String(options.seed || options.name || `${resolved.profileKey}:${mode}:${rootPitchClass}:${tension}`);
    const rng = new MusicRNG(seed);

    const modeIntervals = getModeIntervals(mode);
    const sections = buildSectionPlan(measures);
    const kit = { ...resolved.kit, ...(options.kit || {}) };

    // Build Mode diatonic triads for every bar
    const chordDegrees = resolved.chordDegrees;
    const barChordsPcs = [];
    for (let bar = 0; bar < measures; bar++) {
        const deg = chordDegrees[bar % chordDegrees.length];
        const d0 = modeIntervals[deg % modeIntervals.length];
        const d2 = modeIntervals[(deg + 2) % modeIntervals.length];
        const d4 = modeIntervals[(deg + 4) % modeIntervals.length];
        barChordsPcs.push([
            (rootPitchClass + d0) % 12,
            (rootPitchClass + d2) % 12,
            (rootPitchClass + d4) % 12
        ]);
    }
    const voicedPads = voiceLeadProgression(barChordsPcs, mode, rootPitchClass, 'pad');

    const padSeq = [];
    const bassSeq = [];
    const leadSeq = [];
    const arpSeq = [];
    const kickSeq = [];
    const snareSeq = [];
    const hatSeq = [];

    const sectionForBar = (bar) => sections.find(s => bar >= s.startBar && bar < s.startBar + s.bars) || sections[0];
    const kickHits = generateEuclideanPattern(16, tension >= 6 ? 5 : 4, 0);
    const snareHits = generateEuclideanPattern(16, tension >= 7 ? 3 : 2, 4);
    const hatHits = generateEuclideanPattern(16, tension >= 5 ? 11 : 8, 1);

    const makeNote = (step, midi, durationSteps, velocity) => {
        const clampedMidi = snapNoteToMode(midi, rootPitchClass, mode);
        const oddSwingOffset = (step % 2 === 1) ? swing * stepTimeSec : 0;
        return {
            step,
            midi: clampedMidi,
            note: midiToNoteName(clampedMidi),
            freq: Number(midiToFreq(clampedMidi).toFixed(3)),
            durationSteps,
            duration: Number((durationSteps * stepTimeSec).toFixed(4)),
            velocity: Number(Math.max(0.15, Math.min(1.0, velocity)).toFixed(3)),
            stepOffsetSec: Number(oddSwingOffset.toFixed(4))
        };
    };

    for (let bar = 0; bar < measures; bar++) {
        const sec = sectionForBar(bar);
        const barStart = bar * stepsPerMeasure;
        const chordMidi = voicedPads[bar] || [60, 64, 67];
        const chordRootPc = barChordsPcs[bar][0];

        // 1. Pad: sustained voice-led chord per bar (or half-bar in Chorus)
        for (const m of chordMidi) {
            padSeq.push(makeNote(barStart, m, sec.name === 'Bridge' ? 8 : 14, 0.42 * sec.density));
        }

        // 2. Bassline in Bass register (MIDI 28..52)
        const bassRootMidi = snapNoteToMode(36 + chordRootPc, rootPitchClass, mode, ARRANGEMENT_REGISTERS.bass);
        const bassFifthMidi = snapNoteToMode(bassRootMidi + 7, rootPitchClass, mode, ARRANGEMENT_REGISTERS.bass);
        const bassPattern = sec.name === 'Intro' ? [0, 8] : (tension >= 6 ? [0, 3, 6, 8, 10, 14] : [0, 6, 8, 12]);
        for (const localStep of bassPattern) {
            const pitch = (localStep === 8 || localStep === 14) && rng.next() > 0.35 ? bassFifthMidi : bassRootMidi;
            bassSeq.push(makeNote(barStart + localStep, pitch, 2, (localStep === 0 ? 0.88 : 0.72) * sec.density));
        }

        // 3. Lead Melody (active from Verse onwards, expressive in Chorus)
        if (sec.name !== 'Intro') {
            let cursor = 0;
            let prevLeadMidi = snapNoteToMode(60 + chordRootPc, rootPitchClass, mode, ARRANGEMENT_REGISTERS.lead);
            while (cursor < stepsPerMeasure) {
                const restChance = sec.name === 'Chorus' ? 0.18 : 0.38;
                if (rng.next() > restChance) {
                    const stepChoices = [-3, -2, 0, 2, 3, 4, 5];
                    const delta = rng.pick(stepChoices);
                    const targetMidi = snapNoteToMode(prevLeadMidi + delta, rootPitchClass, mode, ARRANGEMENT_REGISTERS.lead);
                    const durSteps = sec.name === 'Chorus' ? rng.pick([2, 2, 4]) : rng.pick([2, 4, 4]);
                    leadSeq.push(makeNote(barStart + cursor, targetMidi, Math.min(durSteps, stepsPerMeasure - cursor), (0.65 + rng.next() * 0.25) * sec.density));
                    prevLeadMidi = targetMidi;
                    cursor += durSteps;
                } else {
                    cursor += 2;
                }
            }
        }

        // 4. Mode Arpeggio (Chorus + Verse texture)
        if (sec.name === 'Chorus' || (sec.name === 'Verse' && tension >= 4)) {
            const arpPool = [
                ...chordMidi.map(m => snapNoteToMode(m, rootPitchClass, mode, ARRANGEMENT_REGISTERS.rhythm)),
                snapNoteToMode(chordMidi[0] + 12, rootPitchClass, mode, ARRANGEMENT_REGISTERS.lead)
            ];
            for (let s = 0; s < stepsPerMeasure; s += 2) {
                const m = arpPool[(s / 2) % arpPool.length];
                arpSeq.push(makeNote(barStart + s, m, 1, (s % 4 === 0 ? 0.62 : 0.44) * sec.density));
            }
        }

        // 5. Drums (Euclidean grooves + fills on bar 4 boundaries)
        const isFillBar = (bar + 1) % 4 === 0;
        for (let s = 0; s < stepsPerMeasure; s++) {
            const stepIdx = barStart + s;
            if (sec.name !== 'Bridge' && kickHits[s]) {
                kickSeq.push({ step: stepIdx, midi: 36, note: 'C2', freq: midiToFreq(36), durationSteps: 1, duration: 0.14, velocity: s === 0 ? 0.95 : 0.8 });
            }
            if (sec.name !== 'Intro' && (snareHits[s] || (isFillBar && s >= 12 && s % 2 === 0))) {
                snareSeq.push({ step: stepIdx, midi: 38, note: 'D2', freq: midiToFreq(38), durationSteps: 1, duration: 0.12, velocity: isFillBar && s >= 12 ? 0.85 : 0.72 });
            }
            if (hatHits[s] && sec.density >= 0.5) {
                hatSeq.push({ step: stepIdx, midi: 42, note: 'F#2', freq: midiToFreq(42), durationSteps: 1, duration: 0.06, velocity: s % 4 === 0 ? 0.55 : 0.34, stepOffsetSec: (s % 2 === 1) ? swing * stepTimeSec : 0 });
            }
        }
    }

    const voices = [
        { id: 'v_pad', name: 'Pad Harmony', role: 'pad', instrument: kit.pad, volume: 0.72, pan: -0.15, reverbSend: 0.42, delaySend: 0.15, mute: false, solo: false, loopLength: totalSteps, sequence: padSeq },
        { id: 'v_bass', name: 'Bassline', role: 'bass', instrument: kit.bass, volume: 0.88, pan: 0, reverbSend: 0.04, delaySend: 0.0, mute: false, solo: false, loopLength: totalSteps, sequence: bassSeq },
        { id: 'v_lead', name: 'Lead Synth', role: 'lead', instrument: kit.lead, volume: 0.82, pan: 0.12, reverbSend: 0.25, delaySend: 0.28, mute: false, solo: false, loopLength: totalSteps, sequence: leadSeq },
        { id: 'v_arp', name: 'Mode Arpeggio', role: 'rhythm', instrument: kit.arp, volume: 0.68, pan: 0.28, reverbSend: 0.22, delaySend: 0.32, mute: false, solo: false, loopLength: totalSteps, sequence: arpSeq },
        { id: 'v_kick', name: 'Kick', role: 'percussion', isDrum: true, instrument: kit.kick, volume: 0.92, pan: 0, reverbSend: 0.02, delaySend: 0.0, mute: false, solo: false, loopLength: totalSteps, sequence: kickSeq },
        { id: 'v_snare', name: 'Snare', role: 'percussion', isDrum: true, instrument: kit.snare, volume: 0.82, pan: -0.05, reverbSend: 0.18, delaySend: 0.06, mute: false, solo: false, loopLength: totalSteps, sequence: snareSeq },
        { id: 'v_hat', name: 'Hi-Hat', role: 'percussion', isDrum: true, instrument: kit.hat, volume: 0.65, pan: 0.2, reverbSend: 0.12, delaySend: 0.08, mute: false, solo: false, loopLength: totalSteps, sequence: hatSeq }
    ];

    return {
        format: 't13-daw-track',
        schemaVersion: 1,
        name: String(options.name || `t13_${resolved.profileKey}_${mode.toLowerCase()}`),
        bpm,
        swing,
        rootPitchClass,
        rootNote: NOTE_NAMES[rootPitchClass],
        mode,
        timeSignature: [4, 4],
        measures,
        totalSteps,
        patternLength: stepsPerMeasure,
        sections,
        tags: resolved.tags,
        voices
    };
}

/**
 * Pure deterministic stereo PCM renderer for DAW tracks (works in Node & Browser offline export).
 */
export function renderTrackToPCM(track, { sampleRate = 22050, maxDurationSec = 30 } = {}) {
    const bpm = Math.max(40, Number(track?.bpm) || 120);
    const stepSec = (60 / bpm) / 4;
    const totalSteps = Math.max(16, Number(track?.totalSteps) || ((track?.measures || 4) * 16));
    const totalSec = Math.min(maxDurationSec, totalSteps * stepSec + 0.6);
    const totalSamples = Math.max(1, Math.floor(totalSec * sampleRate));

    const left = new Float32Array(totalSamples);
    const right = new Float32Array(totalSamples);
    const voices = Array.isArray(track?.voices) ? track.voices : [];
    const hasSolo = voices.some(v => v.solo);
    const twoPi = Math.PI * 2;

    // Deterministic noise lookup for snare/hat drums
    const noiseLen = Math.min(totalSamples, sampleRate);
    const noiseBuf = new Float32Array(noiseLen);
    let seed = 0x13579bdf;
    for (let i = 0; i < noiseLen; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        noiseBuf[i] = (seed / 2147483648) - 1;
    }

    for (const voice of voices) {
        if (voice.mute || (hasSolo && !voice.solo)) continue;
        const vol = Number.isFinite(voice.volume) ? voice.volume : 0.8;
        const pan = Math.max(-1, Math.min(1, Number(voice.pan ?? 0)));
        const panL = Math.cos((pan + 1) * Math.PI * 0.25) * vol;
        const panR = Math.sin((pan + 1) * Math.PI * 0.25) * vol;
        const instName = String(voice.instrument || '').toLowerCase();
        const isFM = instName.startsWith('fm_');
        const isDrum = Boolean(voice.isDrum || instName.startsWith('drum_'));
        const isKick = instName.includes('kick');
        const isNoiseDrum = isDrum && !isKick && !instName.includes('tom');

        for (const n of (voice.sequence || [])) {
            const step = Number(n.step ?? 0);
            if (step < 0 || step >= totalSteps) continue;
            const startSec = step * stepSec + Number(n.stepOffsetSec || 0);
            const durSec = Math.max(0.04, Math.min(4.0, Number(n.duration || (n.durationSteps || 1) * stepSec)));
            const releaseSec = voice.role === 'pad' ? 0.25 : 0.08;
            const startSample = Math.max(0, Math.floor(startSec * sampleRate));
            const lenSamples = Math.min(totalSamples - startSample, Math.floor((durSec + releaseSec) * sampleRate));
            if (lenSamples <= 0) continue;

            const freq = Number(n.freq || (n.midi ? midiToFreq(n.midi) : 261.63));
            const vel = Number.isFinite(n.velocity) ? n.velocity : 0.75;
            const amp = vel * 0.22;
            const attackSamples = Math.max(1, Math.floor((voice.role === 'pad' ? 0.08 : 0.008) * sampleRate));
            const sustainStart = attackSamples;

            let phase = 0;
            for (let i = 0; i < lenSamples; i++) {
                const env = i < sustainStart
                    ? (i / attackSamples)
                    : Math.max(0, 1 - ((i - sustainStart) / Math.max(1, lenSamples - sustainStart)));

                let sample;
                if (isNoiseDrum) {
                    sample = noiseBuf[(startSample + i) % noiseLen] * Math.exp(-i / (sampleRate * (instName.includes('hat') ? 0.025 : 0.09)));
                } else if (isKick) {
                    const t = i / sampleRate;
                    const fInst = freq * (1 + 2.8 * Math.exp(-t * 38));
                    phase += (twoPi * fInst) / sampleRate;
                    sample = Math.sin(phase) * Math.exp(-t * 14);
                } else if (isFM) {
                    const t = i / sampleRate;
                    const modSig = Math.sin(twoPi * (freq * 2.0) * t) * 1.6 * Math.exp(-t * 4);
                    sample = Math.sin(twoPi * freq * t + modSig);
                } else {
                    const t = i / sampleRate;
                    sample = Math.sin(twoPi * freq * t) * 0.65
                        + Math.sin(twoPi * freq * 2 * t) * 0.25
                        + Math.sin(twoPi * freq * 3 * t) * 0.12;
                }

                const out = sample * amp * env;
                const idx = startSample + i;
                left[idx] += out * panL;
                right[idx] += out * panR;
            }
        }
    }

    // Soft-clip master safety limiter
    for (let i = 0; i < totalSamples; i++) {
        left[i] = Math.tanh(left[i]);
        right[i] = Math.tanh(right[i]);
    }

    return { left, right, sampleRate, durationSec: totalSamples / sampleRate };
}

/**
 * Encodes stereo Float32 PCM buffers into a standard 16-bit RIFF/WAVE Uint8Array.
 */
export function encodeWavFromPCM(left, right = left, sampleRate = 44100) {
    const length = left.length;
    const dataBytes = length * 4; // 2 channels * 16-bit (2 bytes)
    const buf = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buf);

    const writeStr = (offset, str) => {
        for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true);  // AudioFormat = PCM
    view.setUint16(22, 2, true);  // NumChannels = 2
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 4, true); // ByteRate
    view.setUint16(32, 4, true);  // BlockAlign
    view.setUint16(34, 16, true); // BitsPerSample
    writeStr(36, 'data');
    view.setUint32(40, dataBytes, true);

    let offset = 44;
    for (let i = 0; i < length; i++) {
        const l = Math.max(-1, Math.min(1, left[i]));
        const r = Math.max(-1, Math.min(1, right[i] ?? l));
        view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7FFF, true);
        view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7FFF, true);
        offset += 4;
    }

    return new Uint8Array(buf);
}

export default {
    NOTE_NAMES,
    T13_GENRE_MUSIC_PROFILES,
    midiToFreq,
    midiToNoteName,
    noteNameToMidi,
    generateEuclideanPattern,
    resolveMusicalProfileFromT13Tags,
    generateStructuredTrack,
    renderTrackToPCM,
    encodeWavFromPCM
};
