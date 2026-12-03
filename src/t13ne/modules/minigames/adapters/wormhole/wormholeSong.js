/**
 * Song structure for the Wormhole Racers adapter.
 * Section order follows src/t13ne/04_Wormhole_Mechanics.md.
 *
 * A key is a mode on its root. The root defaults to the mode's own tonic, and a key may transpose it with `root`.
 * A section may keep one key, modulate once, or change key several times.
 * Each key segment has its own resonance, so a modulation can change the tunnel surfaces mid-section.
 * Choruses share one Stage key, so the Stage is drawn once and repeated.
 * A section's Stage is separate from its musical key, so a repeated Stage may use a different key.
 * Note: "Mode" is used throughout for musical scales/modes to avoid confusion with T13 Scale.
 */

export const SONG_TOTAL_BEATS = 288;

/**
 * Tonic of each mode in the Wormhole mechanics table, as a just-intonation ratio above C.
 * @type {Record<string, {tonic: string, ratio: [number, number]}>}
 */
export const MODE_TONICS = {
    Ionian: { tonic: 'C', ratio: [1, 1] },
    Dorian: { tonic: 'D', ratio: [9, 8] },
    Phrygian: { tonic: 'E', ratio: [5, 4] },
    Lydian: { tonic: 'F', ratio: [4, 3] },
    Mixolydian: { tonic: 'G', ratio: [3, 2] },
    Aeolian: { tonic: 'A', ratio: [5, 3] }
};

export const EXTENDED_MODE_TONICS = Object.freeze({
    Locrian: { tonic: 'B', ratio: [15, 8] },
    'Harmonic Minor': { tonic: 'A', ratio: [5, 3] },
    'Melodic Minor': { tonic: 'A', ratio: [5, 3] },
    'Major Pentatonic': { tonic: 'C', ratio: [1, 1] },
    'Minor Pentatonic': { tonic: 'A', ratio: [5, 3] },
    Blues: { tonic: 'E', ratio: [5, 4] },
    Chromatic: { tonic: 'C', ratio: [1, 1] },
    'Whole Tone': { tonic: 'D', ratio: [9, 8] },
    Diminished: { tonic: 'C#', ratio: [16, 15] },
    Hirajoshi: { tonic: 'A', ratio: [5, 3] },
    Iwato: { tonic: 'B', ratio: [15, 8] },
    Yo: { tonic: 'D', ratio: [9, 8] },
    Yaman: { tonic: 'F', ratio: [4, 3] },
    Hijaz: { tonic: 'E', ratio: [5, 4] }
});

export const ALL_MODE_TONICS = Object.freeze({
    ...MODE_TONICS,
    ...EXTENDED_MODE_TONICS
});

export const ALL_MODE_NAMES = Object.freeze(Object.keys(ALL_MODE_TONICS));

/**
 * Interval ratios of all 20 modes, relative to tonic.
 * @type {Record<string, Array<[number, number]>>}
 */
export const MODE_INTERVALS = {
    Ionian: [[1, 1], [9, 8], [5, 4], [4, 3], [3, 2], [5, 3], [15, 8], [2, 1]],
    Dorian: [[1, 1], [9, 8], [6, 5], [4, 3], [3, 2], [5, 3], [9, 5], [2, 1]],
    Phrygian: [[1, 1], [16, 15], [6, 5], [4, 3], [3, 2], [8, 5], [9, 5], [2, 1]],
    Lydian: [[1, 1], [9, 8], [5, 4], [45, 32], [3, 2], [5, 3], [15, 8], [2, 1]],
    Mixolydian: [[1, 1], [9, 8], [5, 4], [4, 3], [3, 2], [5, 3], [9, 5], [2, 1]],
    Aeolian: [[1, 1], [9, 8], [6, 5], [4, 3], [3, 2], [8, 5], [9, 5], [2, 1]],
    Locrian: [[1, 1], [16, 15], [6, 5], [4, 3], [64, 45], [8, 5], [9, 5], [2, 1]],
    'Harmonic Minor': [[1, 1], [9, 8], [6, 5], [4, 3], [3, 2], [8, 5], [15, 8], [2, 1]],
    'Melodic Minor': [[1, 1], [9, 8], [6, 5], [4, 3], [3, 2], [5, 3], [15, 8], [2, 1]],
    'Major Pentatonic': [[1, 1], [9, 8], [5, 4], [3, 2], [5, 3], [2, 1]],
    'Minor Pentatonic': [[1, 1], [6, 5], [4, 3], [3, 2], [9, 5], [2, 1]],
    Blues: [[1, 1], [6, 5], [4, 3], [45, 32], [3, 2], [9, 5], [2, 1]],
    Chromatic: [[1, 1], [16, 15], [9, 8], [6, 5], [5, 4], [4, 3], [45, 32], [3, 2], [8, 5], [5, 3], [9, 5], [15, 8], [2, 1]],
    'Whole Tone': [[1, 1], [9, 8], [5, 4], [45, 32], [8, 5], [9, 5], [2, 1]],
    Diminished: [[1, 1], [9, 8], [6, 5], [4, 3], [45, 32], [8, 5], [5, 3], [15, 8], [2, 1]],
    Hirajoshi: [[1, 1], [9, 8], [6, 5], [3, 2], [8, 5], [2, 1]],
    Iwato: [[1, 1], [16, 15], [4, 3], [64, 45], [9, 5], [2, 1]],
    Yo: [[1, 1], [9, 8], [4, 3], [3, 2], [5, 3], [2, 1]],
    Yaman: [[1, 1], [9, 8], [5, 4], [45, 32], [3, 2], [5, 3], [15, 8], [2, 1]],
    Hijaz: [[1, 1], [16, 15], [5, 4], [4, 3], [3, 2], [8, 5], [9, 5], [2, 1]]
};

/**
 * Just-intonation ratios above C for standard note names.
 */
export const NOTE_RATIOS = {
    C: [1, 1],
    'C#': [16, 15],
    Db: [16, 15],
    D: [9, 8],
    'D#': [6, 5],
    Eb: [6, 5],
    E: [5, 4],
    F: [4, 3],
    'F#': [45, 32],
    Gb: [45, 32],
    G: [3, 2],
    'G#': [8, 5],
    Ab: [8, 5],
    A: [5, 3],
    'A#': [9, 5],
    Bb: [9, 5],
    B: [15, 8]
};

const MODE_NAMES = Object.keys(MODE_TONICS);
const CHROMATIC_NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/**
 * @typedef {{mode: string, beats: number, root?: [number, number], systemId?: string, systemName?: string, tonic?: string, tuningHz?: number}} KeySegment
 * @typedef {{id: string, kind: string, beats: number, stageKey: string, keys: KeySegment[]}} SongSection
 */

/** Chorus 3 and 4 lift a whole step from the verses: Mixolydian on A, whose root is 27/16 above C. @type {SongSection[]} */
export const SONG_SECTIONS = [
    { id: 'intro', kind: 'intro', beats: 16, stageKey: 'intro', keys: [{ mode: 'Ionian', beats: 16 }] },
    { id: 'verse-1', kind: 'verse', beats: 40, stageKey: 'verse', keys: [{ mode: 'Mixolydian', beats: 40 }] },
    { id: 'chorus-1', kind: 'chorus', beats: 32, stageKey: 'chorus', keys: [{ mode: 'Ionian', beats: 32 }] },
    { id: 'verse-2', kind: 'verse', beats: 40, stageKey: 'verse', keys: [{ mode: 'Mixolydian', beats: 40 }] },
    { id: 'chorus-2', kind: 'chorus', beats: 32, stageKey: 'chorus', keys: [{ mode: 'Ionian', beats: 32 }] },
    {
        id: 'bridge',
        kind: 'bridge',
        beats: 24,
        stageKey: 'bridge',
        keys: [{ mode: 'Phrygian', beats: 12 }, { mode: 'Lydian', beats: 12 }]
    },
    {
        id: 'solo',
        kind: 'solo',
        beats: 24,
        stageKey: 'solo',
        keys: [{ mode: 'Dorian', beats: 8 }, { mode: 'Mixolydian', beats: 8 }, { mode: 'Lydian', beats: 8 }]
    },
    { id: 'chorus-3', kind: 'chorus', beats: 32, stageKey: 'chorus', keys: [{ mode: 'Mixolydian', beats: 32, root: [27, 16] }] },
    { id: 'chorus-4', kind: 'chorus', beats: 32, stageKey: 'chorus', keys: [{ mode: 'Mixolydian', beats: 32, root: [27, 16] }] },
    { id: 'outro', kind: 'outro', beats: 16, stageKey: 'outro', keys: [{ mode: 'Ionian', beats: 16 }] }
];

function hashString(input) {
    let h = 2166136261;
    const str = String(input || 'system');
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

/**
 * Resolves a stellar system's musical Key (Mode, tonic note, just-intonation root ratio above C,
 * and concert reference tuning in Hz) so every system traversed by a wormhole contributes a key.
 *
 * @param {object} system
 * @param {number} [index=0]
 * @returns {{systemId: string, systemName: string, mode: string, tonic: string, root: [number, number], tuningHz: number}}
 */
export function resolveSystemMusicalKey(system = {}, index = 0) {
    const keySpec = system?.musicalKey && typeof system.musicalKey === 'object' ? system.musicalKey : system;
    const coords = system?.coords
        ? String(system.coords)
        : `${Number(system?.x) || 0},${Number(system?.y) || 0},${Number(system?.z) || 0}`;
    const systemId = String(system?.id || system?.systemId || system?.name || `system-${index}`);
    const systemName = String(system?.name || system?.systemName || systemId);
    const seed = hashString(`${systemId}|${coords}|${index}`);

    let mode = keySpec?.mode || keySpec?.scaleName;
    if (!MODE_TONICS[mode]) {
        mode = MODE_NAMES[seed % MODE_NAMES.length];
    }

    let tonic = keySpec?.tonic || keySpec?.key || system?.speciesCore?.derivedTraits?.keyNote;
    if (!NOTE_RATIOS[tonic]) {
        const fallbackIndex = (seed >>> 5) % CHROMATIC_NOTES.length;
        tonic = tonic && NOTE_RATIOS[tonic] ? tonic : (keySpec?.mode ? MODE_TONICS[mode].tonic : CHROMATIC_NOTES[fallbackIndex]);
    }

    let root = Array.isArray(keySpec?.root) && keySpec.root.length === 2 ? [...keySpec.root] : null;
    if (!root) {
        root = NOTE_RATIOS[tonic] ? [...NOTE_RATIOS[tonic]] : [...MODE_TONICS[mode].ratio];
    }

    const explicitTuningHz = Number(keySpec?.tuningHz || system?.tuningHz || system?.resonanceHz);
    const tuningHz = Number.isFinite(explicitTuningHz) && explicitTuningHz > 20
        ? explicitTuningHz
        : Number((432 + ((seed % 21))).toFixed(2));

    return {
        systemId,
        systemName,
        mode,
        tonic,
        root,
        tuningHz
    };
}

function splitBeatsEvenly(totalBeats, count) {
    const base = Math.floor(totalBeats / count);
    const rem = totalBeats % count;
    const result = [];
    for (let i = 0; i < count; i++) {
        result.push(base + (i < rem ? 1 : 0));
    }
    return result.filter(b => b > 0);
}

/**
 * Builds a 288-beat wormhole song plan where every stellar system in the route adds
 * its musical Key (Mode, root ratio, and reference tuningHz) to the track's key changes.
 *
 * @param {Array<object>} systems
 * @param {Array<object>} [baseSections=SONG_SECTIONS]
 * @returns {Array<SongSection>}
 */
export function buildSongSectionsForSystems(systems = [], baseSections = SONG_SECTIONS) {
    if (!Array.isArray(systems) || systems.length === 0) {
        return baseSections.map(s => ({
            ...s,
            keys: s.keys.map(k => ({ ...k, root: k.root ? [...k.root] : undefined }))
        }));
    }

    const resolved = systems.map((sys, idx) => resolveSystemMusicalKey(sys, idx));

    if (resolved.length === 1) {
        const s0 = resolved[0];
        const nextMode = MODE_NAMES[(MODE_NAMES.indexOf(s0.mode) + 2) % MODE_NAMES.length];
        return baseSections.map(sec => {
            if (sec.kind === 'bridge' || sec.kind === 'solo') {
                const counts = splitBeatsEvenly(sec.beats, sec.keys.length);
                return {
                    ...sec,
                    keys: counts.map((beats, i) => ({
                        mode: i % 2 === 0 ? s0.mode : nextMode,
                        root: [...s0.root],
                        beats,
                        systemId: s0.systemId,
                        systemName: s0.systemName,
                        tonic: s0.tonic,
                        tuningHz: s0.tuningHz
                    }))
                };
            }
            const isLiftedChorus = sec.id === 'chorus-3' || sec.id === 'chorus-4';
            const root = isLiftedChorus ? [27, 16] : [...s0.root];
            return {
                ...sec,
                keys: [{
                    mode: isLiftedChorus && s0.mode === 'Ionian' ? 'Mixolydian' : s0.mode,
                    root,
                    beats: sec.beats,
                    systemId: s0.systemId,
                    systemName: s0.systemName,
                    tonic: s0.tonic,
                    tuningHz: s0.tuningHz
                }]
            };
        });
    }

    if (resolved.length === 2) {
        const [startKey, endKey] = resolved;
        return baseSections.map(sec => {
            if (sec.id === 'intro' || sec.id === 'verse-1' || sec.id === 'chorus-1' || sec.id === 'verse-2' || sec.id === 'chorus-2') {
                return {
                    ...sec,
                    keys: [{
                        mode: startKey.mode,
                        root: [...startKey.root],
                        beats: sec.beats,
                        systemId: startKey.systemId,
                        systemName: startKey.systemName,
                        tonic: startKey.tonic,
                        tuningHz: startKey.tuningHz
                    }]
                };
            }
            if (sec.kind === 'bridge' || sec.kind === 'solo') {
                const halfA = Math.floor(sec.beats / 2);
                const halfB = sec.beats - halfA;
                return {
                    ...sec,
                    keys: [
                        {
                            mode: startKey.mode,
                            root: [...startKey.root],
                            beats: halfA,
                            systemId: startKey.systemId,
                            systemName: startKey.systemName,
                            tonic: startKey.tonic,
                            tuningHz: startKey.tuningHz
                        },
                        {
                            mode: endKey.mode,
                            root: [...endKey.root],
                            beats: halfB,
                            systemId: endKey.systemId,
                            systemName: endKey.systemName,
                            tonic: endKey.tonic,
                            tuningHz: endKey.tuningHz
                        }
                    ]
                };
            }
            // Final choruses & outro lock into destination system's musical Key (transposed lift if identical)
            const identicalRoot = endKey.root[0] === startKey.root[0] && endKey.root[1] === startKey.root[1] && endKey.mode === startKey.mode;
            const resolvedRoot = identicalRoot && (sec.id === 'chorus-3' || sec.id === 'chorus-4') ? [27, 16] : [...endKey.root];
            return {
                ...sec,
                keys: [{
                    mode: endKey.mode,
                    root: resolvedRoot,
                    beats: sec.beats,
                    systemId: endKey.systemId,
                    systemName: endKey.systemName,
                    tonic: endKey.tonic,
                    tuningHz: endKey.tuningHz
                }]
            };
        });
    }

    // Multi-system route (N >= 3): guarantee every system owns contiguous key segment(s) across the 288 beats
    const totalBeats = baseSections.reduce((sum, s) => sum + s.beats, 0);
    const systemWindows = resolved.map((sysKey, idx) => ({
        sysKey,
        start: Math.round((idx / resolved.length) * totalBeats),
        end: Math.round(((idx + 1) / resolved.length) * totalBeats)
    }));

    let cursor = 0;
    return baseSections.map(sec => {
        const secStart = cursor;
        const secEnd = cursor + sec.beats;
        cursor = secEnd;

        const keys = [];
        for (const win of systemWindows) {
            const overlapStart = Math.max(secStart, win.start);
            const overlapEnd = Math.min(secEnd, win.end);
            const overlapBeats = overlapEnd - overlapStart;
            if (overlapBeats > 0) {
                keys.push({
                    mode: win.sysKey.mode,
                    root: [...win.sysKey.root],
                    beats: overlapBeats,
                    systemId: win.sysKey.systemId,
                    systemName: win.sysKey.systemName,
                    tonic: win.sysKey.tonic,
                    tuningHz: win.sysKey.tuningHz
                });
            }
        }
        return {
            ...sec,
            keys
        };
    });
}

function generateEuclideanArray(pulses, steps, rotation = 0) {
    const p = Math.max(0, Math.min(steps, Math.round(pulses)));
    const pattern = new Array(steps).fill(0);
    if (p === 0) return pattern;
    for (let i = 0; i < steps; i++) {
        const prev = Math.floor((i * p) / steps);
        const cur = Math.floor(((i + 1) * p) / steps);
        if (cur > prev) pattern[(i + rotation) % steps] = 1;
    }
    return pattern;
}

/**
 * Generates a fast, complex breakbeat soundtrack plan synchronized beat-for-beat to
 * a built Wormhole course so music and track topology/instability evolve together.
 *
 * @param {object} course Built course from buildWormholeCourse().
 * @param {object} [options]
 * @param {number} [options.bpm=172] Breakbeat tempo in BPM (typically 168-178).
 * @returns {object}
 */
export function generateBreakbeatTrackPlan(course, options = {}) {
    const bpm = Number.isFinite(options.bpm) ? Math.max(120, Math.min(210, options.bpm)) : 172;
    const stepsPerBar = 16;
    const totalTicks = course?.totalTicks || SONG_TOTAL_BEATS;
    const sections = Array.isArray(course?.sections) ? course.sections : [];

    const segments = sections.map((sec, idx) => {
        const instability = Number(sec.instability) || 0;
        const difficulty = Number(sec.difficulty) || 0;
        const forkCount = Math.max(0, (sec.lanes?.length || 1) - 1);
        const twists = Number(sec.twistsPerSection) || 0;
        const baseHz = Number(sec.tuningHz) || 440;
        const rootFactor = sec.root ? sec.root[0] / sec.root[1] : 1;

        // Amen/Neurofunk core 16-step skeleton + dynamic instability chop overlays
        const kickPattern = [1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0];
        const snarePattern = [0, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1]; // includes ghost hits
        const extraChop = generateEuclideanArray(3 + Math.round(instability * 5) + forkCount, stepsPerBar, idx % 4);
        const hatPattern = generateEuclideanArray(10 + Math.round(difficulty * 5), stepsPerBar, (idx * 3) % stepsPerBar);
        const tomFill = generateEuclideanArray(2 + twists, stepsPerBar, 1);

        for (let step = 0; step < stepsPerBar; step++) {
            if (instability >= 0.45 && extraChop[step] && step % 2 === 1) {
                snarePattern[step] = 1;
            }
            if (difficulty >= 0.6 && step === 14 && idx % 2 === 1) {
                kickPattern[step] = 1;
            }
        }

        const modeNotes = Array.isArray(sec.notes) && sec.notes.length > 0 ? sec.notes : [[1, 1], [3, 2]];
        const bassNotesHz = [];
        const leadNotesHz = [];
        for (let step = 0; step < stepsPerBar; step++) {
            const bassIdx = (step * 2 + idx) % modeNotes.length;
            const leadIdx = (step * 3 + twists + idx) % modeNotes.length;
            const [bN, bD] = modeNotes[bassIdx];
            const [lN, lD] = modeNotes[leadIdx];
            const bassActive = kickPattern[step] || (step % 4 === 2 && (instability > 0.25 || difficulty > 0.4));
            const leadActive = snarePattern[step] || (step % 3 === 0 && (forkCount > 0 || sec.kind === 'solo' || sec.kind === 'chorus'));

            bassNotesHz.push(bassActive ? Number(((baseHz * 0.25) * rootFactor * (bN / bD)).toFixed(2)) : 0);
            leadNotesHz.push(leadActive ? Number(((baseHz * 1.0) * rootFactor * (lN / lD)).toFixed(2)) : 0);
        }

        const chopDensity = Number((
            (kickPattern.reduce((a, b) => a + b, 0) + snarePattern.reduce((a, b) => a + b, 0) + tomFill.reduce((a, b) => a + b, 0)) /
            (stepsPerBar * 2)
        ).toFixed(3));

        return {
            sectionId: sec.id,
            songSection: sec.songSection,
            kind: sec.kind,
            mode: sec.mode,
            tonic: sec.tonic || MODE_TONICS[sec.mode]?.tonic || 'C',
            root: [...(sec.root || [1, 1])],
            tuningHz: baseHz,
            systemId: sec.systemId || null,
            systemName: sec.systemName || null,
            keyChangeFromPrevious: Boolean(sec.keyChangeFromPrevious),
            startProgress: sec.startTick / totalTicks,
            endProgress: (sec.startTick + sec.ticks) / totalTicks,
            chopDensity,
            energy: Number((0.45 + difficulty * 0.3 + instability * 0.25).toFixed(3)),
            patterns: {
                kick: kickPattern,
                snare: snarePattern,
                hat: hatPattern,
                tom: tomFill,
                bassNotesHz,
                leadNotesHz
            }
        };
    });

    return {
        style: 'fast-complex-breakbeat',
        bpm,
        stepsPerBar,
        totalBeats: totalTicks,
        segments
    };
}
