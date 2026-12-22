﻿import CodexLoader from "../codex/CodexLoader.js";
import Logger from "../../core/Logger.js";

export const CHARACTER_COMPOSITIONS = [
    { name: 'Solo', voices: 1, bars: 4, description: 'Single-character internal arc.' },
    { name: 'Duet', voices: 2, bars: 8, description: 'Two-character mirrored or contrasting arc.' },
    { name: 'Trio', voices: 3, bars: 12, description: 'Three-voice dramatic triangle.' },
    { name: 'Quartet', voices: 4, bars: 16, description: 'Four-voice ensemble arc.' },
    { name: 'Quintet', voices: 5, bars: 20, description: 'Five-voice party arc.' },
    { name: 'Sextet', voices: 6, bars: 24, description: 'Six-voice hexagrammatic arc.' },
    { name: 'Septet', voices: 7, bars: 28, description: 'Seven-voice tempo-aligned arc.' },
    { name: 'Octet', voices: 8, bars: 32, description: 'Eight-voice double-quartet arc.' },
    { name: 'Nonet', voices: 9, bars: 36, description: 'Nine-voice grand arc.' },
    { name: 'Dectet', voices: 10, bars: 40, description: 'Ten-voice decadic arc.' },
    { name: 'Undectet', voices: 11, bars: 44, description: 'Eleven-voice threshold arc.' },
    { name: 'Duodectet', voices: 12, bars: 48, description: 'Twelve-voice zodiacal/facet arc.' },
    { name: 'Tredecet', voices: 13, bars: 52, description: 'Thirteen-voice T13 master composition.' }
];

export const EXTENDED_INTERVALS = {
    13: { interval: 13, name: 'Minor Ninth', effect: 'Dissonant Revelation', description: 'Sharp tension across octave boundary.' },
    14: { interval: 14, name: 'Major Ninth', effect: 'Expansive Growth', description: 'Elevated resonance beyond the octave.' },
    15: { interval: 15, name: 'Minor Tenth', effect: 'Melancholic Echo', description: 'Deepened emotional shadow over an octave.' },
    16: { interval: 16, name: 'Major Tenth', effect: 'Radiant Triumph', description: 'Harmonic elevation and clarity.' },
    17: { interval: 17, name: 'Perfect Eleventh', effect: 'Suspended Destiny', description: 'Open-ended momentum seeking resolution.' },
    18: { interval: 18, name: 'Augmented Eleventh', effect: 'Catalytic Rupture', description: 'Compound tritone forcing dramatic change.' },
    19: { interval: 19, name: 'Perfect Twelfth', effect: 'Sovereign Resonance', description: 'Compound fifth anchoring the arc.' }
};

export const BLUES_NOTES = [
    { degree: 'b3', semitones: 3, name: 'Blue Third', effect: 'Bittersweet Grit', description: 'Bends major certainty into soulful resilience.' },
    { degree: 'b5', semitones: 6, name: 'Blue Fifth', effect: 'Shadow Pivot', description: 'Introduces perilous ambiguity and turning-point tension.' },
    { degree: 'b7', semitones: 10, name: 'Blue Seventh', effect: 'Unresolved Yearning', description: 'Sustains dramatic hunger across beats.' }
];

export const TWENTY_FOUR_TONES = [
    'C', 'C+', 'C#', 'D-', 'D', 'D+', 'D#', 'E-', 'E', 'E+', 'F', 'F+',
    'F#', 'G-', 'G', 'G+', 'G#', 'A-', 'A', 'A+', 'A#', 'B-', 'B', 'B+'
];

export const COMPOSITION_TEMPOS = [
    { name: 'Largo', bpmRange: [40, 60], beatsPerBar: 4, narrativePace: 'Glacial' },
    { name: 'Adagio', bpmRange: [60, 76], beatsPerBar: 4, narrativePace: 'Measured' },
    { name: 'Andante', bpmRange: [76, 108], beatsPerBar: 4, narrativePace: 'Walking' },
    { name: 'Moderate', bpmRange: [108, 120], beatsPerBar: 4, narrativePace: 'Steady' },
    { name: 'Allegro', bpmRange: [120, 156], beatsPerBar: 4, narrativePace: 'Brisk' },
    { name: 'Vivace', bpmRange: [156, 176], beatsPerBar: 3, narrativePace: 'Lively' },
    { name: 'Presto', bpmRange: [176, 208], beatsPerBar: 2, narrativePace: 'Frenetic' }
];

/**
 * Represents a specific Character Arc instance.
 */
export class CharacterArc {
    constructor(data) {
        this.id = data.id || `arc_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        this.characterId = data.characterId;
        this.name = data.name || 'Untitled Arc';
        this.type = data.type || 'Solo'; // Composition Type: Solo, Duet, Trio, etc.
        this.key = data.key || 'C'; // The musical key of the arc (from Character Geometry)
        this.tempo = data.tempo || 'Moderate';
        this.currentBar = data.currentBar || 1;
        this.currentBeat = data.currentBeat || 1;
        this.pitches = data.pitches || []; // Planned sequence of pitches
        this.activePitch = data.activePitch || null; // Current pitch being voiced
        this.notes = data.notes || []; // Notes applied to the arc (Character, Setting, Story, Blue)
        this.history = data.history || []; // History of beats/bars
    }
}

/**
 * Module for handling T13NE Character Arcs, Compositions, and Progressions.
 */
class T13NE_CharacterArcModule {
    constructor() {
        this.compositions = [];
        this.tempos = [];
        this.pitches = [];
        this.intervals = [];
        this.characterEffects = [];
        this.t13ne = null;
        this.initialized = false;

        // Standard Chromatic Scale for interval calculation
        this.chromaticScale = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    }

    async initialize(t13ne) {
        if (this.initialized) return;
        this.t13ne = t13ne;
        try {
            // Load definitions from Codex
            this.compositions = await CodexLoader.getData('drama', 'characterCompositions.json') || [];
            this.tempos = await CodexLoader.getData('drama', 'compositionTempos.json') || [];
            this.pitches = await CodexLoader.getData('geometry', 'pitches.json') || [];
            this.intervals = await CodexLoader.getData('geometry', 'interval_ratios.json') || [];
            this.characterEffects = await CodexLoader.getData('drama', 'character_effects.json') || [];
            this.progressions = await CodexLoader.getData('geometry', 'progressions.json') || [];

            this.initialized = true;
            Logger.message('T13NE_CharacterArc: Initialized.');
        } catch (error) {
            Logger.error(`T13NE_CharacterArc: Initialization failed: ${error}`);
        }
    }

    /**
     * Creates a new Character Arc for a character.
     * @param {object} character - The character object.
     * @param {string} [type='Solo'] - The type of composition (Solo, Duet, etc.).
     * @param {string} [name=''] - Optional name for the arc.
     * @returns {CharacterArc} The created arc.
     */
    createArc(character, type = 'Solo', name = '') {
        if (!character) return null;

        // Determine Key from Character Geometry if available
        let key = 'C';
        if (character.geometry && character.geometry.Key) {
            key = character.geometry.Key;
        } else if (character.geometry && character.geometry.Geo && character.geometry.Geo.Key) {
            key = character.geometry.Geo.Key;
        }

        const arc = new CharacterArc({
            characterId: character.id || character.name,
            name: name || `${character.name}'s ${type}`,
            type: type,
            key: key
        });

        // Generate and attach the musical composition for this arc.
        const musicModule = this.t13ne.getModule('T13NE_Music') || this.t13ne.getModule('Music');
        if (musicModule && musicModule.initialized) {
            // Create a temporary entity object that getComposition can understand
            const compositionEntity = {
                name: character.name,
                id: character.id,
                type: type,
                // Ensure geometry is available for music generation
                geometry: character.geometry || this.t13ne.getModule('T13Geometry')?.calculateFullGeo(character.name)
            };
            const composition = musicModule.getComposition(compositionEntity);
            if (composition) {
                arc.composition = composition;
                // The 'pitches' array in CharacterArc seems to expect pitch names for its internal logic.
                arc.pitches = composition.sequence.map(note => note.pitchName);
            }
        }

        if (!character.arcs) character.arcs = [];
        character.arcs.push(arc);

        Logger.message(`T13NE_CharacterArc: Created arc '${arc.name}' for ${character.name}.`);
        return arc;
    }

    /**
     * Retrieves a specific arc for a character.
     * @param {object} character 
     * @param {string} arcId 
     * @returns {CharacterArc|null}
     */
    getArc(character, arcId) {
        if (!character || !character.arcs) return null;
        return character.arcs.find(a => a.id === arcId);
    }

    /**
     * Advances the arc to the next beat or bar.
     * @param {object} character 
     * @param {string} arcId 
     * @returns {object} Result { success, message, arc }
     */
    advanceArc(character, arcId) {
        const arc = this.getArc(character, arcId);
        if (!arc) return { success: false, message: "Arc not found" };

        // Archive current state
        arc.history.push({
            bar: arc.currentBar,
            beat: arc.currentBeat,
            pitch: arc.activePitch,
            notes: [...arc.notes] // Snapshot of notes at this beat
        });

        arc.currentBeat++;
        // Default 4/4 time signature assumption for now, could be dynamic based on Composition Type
        if (arc.currentBeat > 4) {
            arc.currentBeat = 1;
            arc.currentBar++;
        }

        // Clear transient notes if necessary, or keep them. For now we keep them attached to the arc.

        return { success: true, message: `Advanced to Bar ${arc.currentBar}, Beat ${arc.currentBeat}`, arc };
    }

    /**
     * Adds a Note to the arc (Character, Setting, Story, Blue).
     * @param {object} character 
     * @param {string} arcId 
     * @param {string} noteType 
     * @param {string} content 
     */
    addNote(character, arcId, noteType, content) {
        const arc = this.getArc(character, arcId);
        if (!arc) return { success: false, message: "Arc not found" };

        const note = {
            id: `note_${Date.now()}`,
            type: noteType, // Character, Setting, Story, Blue
            content: content,
            bar: arc.currentBar,
            beat: arc.currentBeat
        };

        arc.notes.push(note);
        return { success: true, message: "Note added", note };
    }

    /**
     * Sets the active pitch for the current beat/bar and calculates effects.
     * @param {object} character 
     * @param {string} arcId 
     * @param {string} pitch 
     */
    calculatePitchEffects(character, arcId, pitch) {
        const arc = this.getArc(character, arcId);
        if (!arc) return { success: false, message: "Arc not found" };

        const pitchData = this.pitches.find(p => p.data.Pitch === pitch || p.data.Alt === pitch)?.data;
        if (!pitchData) {
            return { success: false, message: `Pitch '${pitch}' not found in codex.` };
        }

        const interval1 = this.calculateInterval(arc.key, pitch);
        const effect1 = this.getEffectForInterval(interval1);

        let interval2 = null;
        let effect2 = null;

        // If not a unison or tritone, there's an inverted interval
        if (interval1 > 0 && interval1 !== 6) {
            interval2 = 12 - interval1;
            effect2 = this.getEffectForInterval(interval2);
        } else if (interval1 === 0) {
            // Unison vs Octave
            interval2 = 12;
            effect2 = this.getEffectForInterval(interval2);
        }

        const message = `Pitch set to ${pitch}. Potential effects: ${effect1.Name} or ${effect2 ? effect2.Name : 'none'}. House: ${pitchData.House}.`;

        return {
            success: true,
            message: message,
            pitch: pitchData,
            effects: [
                { interval: interval1, effect: effect1 },
                ...(effect2 ? [{ interval: interval2, effect: effect2 }] : [])
            ]
        };
    }

    /**
     * Calculates the semi-tone interval between two keys/pitches.
     * @param {string} key1 - Base key (Character Key)
     * @param {string} key2 - Target pitch
     * @returns {number} Interval (0-11)
     */
    calculateInterval(key1, key2) {
        if (!key1 || !key2) return 0;
        // Normalize keys (handle flats if necessary, though T13 usually uses sharps in examples)
        // Simple normalization: Db->C#, Eb->D#, Gb->F#, Ab->G#, Bb->A#
        const normalize = (k) => {
            const map = { 'Db': 'C#', 'Eb': 'D#', 'Gb': 'F#', 'Ab': 'G#', 'Bb': 'A#' };
            return map[k] || k;
        };

        const k1 = normalize(key1);
        const k2 = normalize(key2);

        const idx1 = this.chromaticScale.indexOf(k1);
        const idx2 = this.chromaticScale.indexOf(k2);

        if (idx1 === -1 || idx2 === -1) return 0;

        let interval = idx2 - idx1;
        if (interval < 0) interval += 12;
        return interval;
    }

    /**
     * Returns the narrative effect for a given interval.
     * @param {number} interval 
     * @returns {string} Description of effect
     */
    getEffectForInterval(interval) {
        if (EXTENDED_INTERVALS[interval]) {
            const ext = EXTENDED_INTERVALS[interval];
            return { Name: ext.name, Effect: ext.effect, Description: ext.description, Interval: interval };
        }
        if (!this.intervals || !this.characterEffects) {
            Logger.warn('CharacterArc module data not fully loaded for getEffectForInterval.');
            return { Name: 'Unknown', Description: 'Module data not loaded.' };
        }
        // Find the interval object in this.intervals that matches the interval number.
        const intervalData = this.intervals.find(i => i.data.Interval === interval);
        if (!intervalData || !intervalData.data) {
            return { Name: 'Unknown', Description: `No interval data found for interval number ${interval}.` };
        }

        const effectId = intervalData.data.Effect;
        const effectData = this.characterEffects.find(e => e.data.Effect === effectId);

        if (!effectData || !effectData.data) {
            return { Name: 'Unknown', Description: `Interval effect ID ${effectId} not found in character_effects.json.` };
        }

        // Return the whole effect object for more context, plus the interval description
        return { ...effectData.data, IntervalDescription: intervalData.data.Description };
    }

    /**
     * Finds a progression by name.
     * @param {string} progressionName 
     * @returns {object|null}
     */
    getProgression(progressionName) {
        if (!this.progressions || this.progressions.length === 0) return null;
        // Find a progression where the name starts with the provided name, case-insensitive
        return this.progressions.find(p => p.data.Name.toLowerCase().startsWith(progressionName.toLowerCase()))?.data || null;
    }

    /**
     * Sets the pitch on a character's arc and applies the indexed effect.
     * @param {object} target - The character/entity owning the arc.
     * @param {string} arcId - The arc identifier.
     * @param {number|string} pitch - The pitch value to set.
     * @param {number} [effectIndex=0] - The effect index to apply.
     * @returns {Promise<object>} Result object.
     */
    async setAndApplyPitch(target, arcId, pitch, effectIndex = 0) {
        if (!target) {
            return { success: false, error: 'Target character is required.' };
        }
        const arcs = Array.isArray(target.arcs) ? target.arcs : (Array.isArray(target.characterArcs) ? target.characterArcs : []);
        const arc = arcs.find(a => a && (a.id === arcId || a.arcId === arcId || a.name === arcId));
        if (!arc) {
            return { success: false, error: `Arc '${arcId}' not found on target.` };
        }
        arc.pitch = pitch;
        const idx = Number.isFinite(Number(effectIndex)) ? Math.trunc(Number(effectIndex)) : 0;
        const effect = Array.isArray(arc.effects) ? (arc.effects[idx] ?? null) : null;
        return {
            success: true,
            arcId: arc.id ?? arc.arcId ?? arcId,
            pitch,
            effectIndex: idx,
            effect
        };
    }

    getAllCompositions() {
        return this.compositions && this.compositions.length >= 13 ? this.compositions : CHARACTER_COMPOSITIONS;
    }

    getCompositionType(name) {
        return this.getAllCompositions().find(c => (c.name || c.Name || '').toLowerCase() === String(name).toLowerCase()) || null;
    }

    getAllTempos() {
        return this.tempos && this.tempos.length >= 7 ? this.tempos : COMPOSITION_TEMPOS;
    }

    getTempo(name) {
        return this.getAllTempos().find(t => (t.name || t.Name || '').toLowerCase() === String(name).toLowerCase()) || null;
    }

    get24Tones() {
        return [...TWENTY_FOUR_TONES];
    }

    calculateQuarterToneInterval(tone1, tone2) {
        const idx1 = TWENTY_FOUR_TONES.indexOf(tone1);
        const idx2 = TWENTY_FOUR_TONES.indexOf(tone2);
        if (idx1 === -1 || idx2 === -1) return 0;
        let diff = idx2 - idx1;
        if (diff < 0) diff += 24;
        return diff;
    }

    isBluesNote(key, pitch) {
        const interval = this.calculateInterval(key, pitch);
        return BLUES_NOTES.some(b => b.semitones === interval);
    }

    getBluesNoteEffect(key, pitch) {
        const interval = this.calculateInterval(key, pitch);
        return BLUES_NOTES.find(b => b.semitones === interval) || null;
    }
}

export default new T13NE_CharacterArcModule();
