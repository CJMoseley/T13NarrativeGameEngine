import Logger from "../../../core/Logger.js";
import { PsychosocialSpace } from './ActionSpaces/PsychosocialSpace.js';
import T13Boons from '../../mechanics/t13ne-boon.js';
import parasocialTypesData from '../../../data/json/ordeals/socialordeals/parasocialTypes.json' with { type: 'json' };

export const CLIQUE_COLORS = Object.freeze(['Red', 'Green', 'Blue', 'Yellow']);
export const CLIQUE_LINE_STYLES = Object.freeze(['solid', 'dashed', 'dotted', 'wavy', 'arrowed', 'double']);

export function calculateParasocialContactCaps(dominionBoon = 13) {
    const boon = Math.max(1, Number(dominionBoon) || 13);
    const draw = Math.max(1, Math.floor(boon / 4));
    const score = Math.max(2, Math.floor(boon / 2));
    const value = typeof T13Boons?.getBoonValue === 'function' ? T13Boons.getBoonValue(boon) : boon;
    return {
        dominionBoon: boon,
        Attached: 1 + draw,
        Ajoining: 1 + score,
        Associated: 1 + boon,
        Easy: value,
        Known: boon,
        Strangers: Infinity,
        definitions: parasocialTypesData
    };
}

export function enforceParasocialCaps(character = {}, contacts = []) {
    const dominionBoon = character?.dominionBoon ?? character?.boons?.Dominion ?? 13;
    const caps = calculateParasocialContactCaps(dominionBoon);
    const list = Array.isArray(contacts) ? contacts.map(c => ({ ...c })) : [];
    const knownContacts = list.filter(c => c.tier === 'Known');
    const demoted = [];

    if (knownContacts.length > caps.Known) {
        const excessCount = knownContacts.length - caps.Known;
        const toDemote = knownContacts.slice(caps.Known);
        for (const contact of toDemote) {
            contact.previousTier = 'Known';
            contact.tier = 'Strangers';
            contact.impressionRisk = -2;
            demoted.push({
                id: contact.id || contact.name || 'contact',
                previousTier: 'Known',
                newTier: 'Strangers',
                impressionRisk: -2
            });
        }
        if (character && typeof character === 'object') {
            character.parasocialDemotions = (character.parasocialDemotions || []).concat(demoted);
        }
    }

    return {
        caps,
        contacts: list,
        demoted,
        excessDemotedCount: demoted.length
    };
}

/**
 * Module for handling T13NE Psychosocial Action Spaces across Classes 1-4 and all
 * canonical Empathic Map complexities (Triangular, Animal Triangular, 4-Quadrant Elemental
 * Temperaments, Hexagonal, Private Geometry, Clique Social Maps, Underworld Overlays, Mercurial).
 */
class T13NE_PsychosocialSpaces {
    constructor() {
        this.spaces = new Map();
        this.initialized = false;
        this._idCounter = 0;
    }

    _nextId(prefix) {
        this._idCounter += 1;
        return `${prefix}_${this._idCounter}`;
    }

    async initialize() {
        if (this.initialized) return;
        this.initialized = true;
        Logger.message('T13NE_PsychosocialSpaces: Initialized.');
    }

    createSpace(config) {
        const space = new PsychosocialSpace(config);
        this.spaces.set(space.id, space);
        return space;
    }

    /**
     * Canonical Simple Triangular Empathic Map (Extras / Grunts / Synthetic & Simplified NPCs).
     */
    createTriangularMap(ownerOrConfig = {}) {
        const cfg = ownerOrConfig?.name ? ownerOrConfig : { id: 'npc', name: 'Extra' };
        const space = this.createSpace({
            id: ownerOrConfig.spaceId || undefined,
            name: ownerOrConfig.spaceName || `${cfg.name}'s Triangular Empathic Map`,
            subType: 'Private',
            spaceClass: 'Private',
            complexity: 'triangular_basic',
            owner: cfg.id || null,
            sharedSpeciesId: ownerOrConfig.sharedSpeciesId || null
        });

        space.addState({
            id: 'thoughts_feelings',
            name: 'Thoughts and Feelings',
            description: 'Internal state processing emotions and thought.',
            facets: ['Temperament', 'Humour', 'Thoughts', 'Dreamscape', 'Broadness', 'Sickness', 'Darkness', 'Judgement'],
            behavioralBias: { dialogueTone: 'reflective', aggression: 0.25, cooperationBias: 0.5, defensiveBias: 0.5 },
            position: { x: 0, y: 10, z: 0 }
        });
        space.addState({
            id: 'intentions_reactions',
            name: 'Intentions and Reactions',
            description: 'Acting, reacting, and moving towards goals.',
            facets: ['Wishes', 'Muscle-Memory', 'Secrets', 'Principles', 'Urges', 'Passions', 'Mental Defences', 'Drives'],
            behavioralBias: { dialogueTone: 'decisive', aggression: 0.75, cooperationBias: 0.4, defensiveBias: 0.65 },
            position: { x: -10, y: -10, z: 0 }
        });
        space.addState({
            id: 'beliefs_education',
            name: 'Beliefs and Education',
            description: 'Communicating beliefs, knowledge, or debating.',
            facets: ['Supernature', 'Folk', 'Masks', 'Perceptions', 'Language', 'Knowledge', 'Memories', 'Arsenal'],
            behavioralBias: { dialogueTone: 'didactic', aggression: 0.35, cooperationBias: 0.75, defensiveBias: 0.4 },
            position: { x: 10, y: -10, z: 0 }
        });

        space.connectStates('thoughts_feelings', 'intentions_reactions');
        space.connectStates('intentions_reactions', 'beliefs_education');
        space.connectStates('beliefs_education', 'thoughts_feelings');

        return space;
    }

    /**
     * Canonical Animal / Instinctual Triangular Map (Content -> Seeking -> Agitated).
     */
    createAnimalTriangularMap(ownerOrConfig = {}) {
        const cfg = ownerOrConfig?.name ? ownerOrConfig : { id: 'animal', name: 'Fauna' };
        const space = this.createSpace({
            id: ownerOrConfig.spaceId || undefined,
            name: ownerOrConfig.spaceName || `${cfg.name} Instinctual Map`,
            subType: 'Private',
            spaceClass: 'Private',
            complexity: 'triangular_animal',
            owner: cfg.id || null,
            sharedSpeciesId: ownerOrConfig.sharedSpeciesId || null
        });

        space.addState({
            id: 'content',
            name: 'Content',
            description: 'Resting or idling until disturbed by pressure, sound, or wake.',
            facets: ['Quiet', 'Nature'],
            behavioralBias: { dialogueTone: 'calm', aggression: 0.1, cooperationBias: 0.6, defensiveBias: 0.2 },
            position: { x: 0, y: 10, z: 0 }
        });
        space.addState({
            id: 'seeking',
            name: 'Seeking',
            description: 'Alert and pursuing a biological or sensory goal.',
            facets: ['Key', 'Zeal'],
            behavioralBias: { dialogueTone: 'focused', aggression: 0.55, cooperationBias: 0.3, defensiveBias: 0.45 },
            position: { x: -10, y: -10, z: 0 }
        });
        space.addState({
            id: 'agitated',
            name: 'Agitated',
            description: 'Fight-flight-freeze threat response or feeding frenzy.',
            facets: ['Fury', 'Trial'],
            behavioralBias: { dialogueTone: 'feral', aggression: 0.95, cooperationBias: 0.05, defensiveBias: 0.8 },
            position: { x: 10, y: -10, z: 0 }
        });

        space.connectStates('content', 'seeking');
        space.connectStates('seeking', 'agitated');
        space.connectStates('agitated', 'content');
        return space;
    }

    /**
     * Canonical 4-Quadrant Elemental Temperaments Map (Water/Phlegmatic, Air/Sanguine, Earth/Melancholic, Fire/Choleric).
     * Adjacent moves take 1 transition; diagonal opposites require 2 transitions.
     */
    createElementalTemperamentsMap(ownerOrConfig = {}) {
        const cfg = ownerOrConfig?.name ? ownerOrConfig : { id: 'cast', name: 'Temperament' };
        const space = this.createSpace({
            id: ownerOrConfig.spaceId || undefined,
            name: ownerOrConfig.spaceName || `${cfg.name} Elemental Temperaments Map`,
            subType: 'Private',
            spaceClass: 'Private',
            complexity: 'elemental_temperaments',
            owner: cfg.id || null,
            sharedSpeciesId: ownerOrConfig.sharedSpeciesId || null
        });

        space.addState({
            id: 'phlegmatic',
            name: 'Water / Phlegmatic (Hearts)',
            description: 'Calm, rational, unemotional, dry humour or recovering.',
            facets: ['Secrets', 'Masks', 'Humour', 'Dreamscape', 'Urges', 'Passions'],
            suit: 'Hearts',
            behavioralBias: { dialogueTone: 'measured', aggression: 0.3, cooperationBias: 0.75, defensiveBias: 0.6 },
            position: { x: -10, y: 10, z: 0 }
        });
        space.addState({
            id: 'sanguine',
            name: 'Air / Sanguine (Spades)',
            description: 'Optimistic, curious, socially engaged, focused positive flow.',
            facets: ['Language', 'Memories', 'Perceptions', 'Sickness', 'Arsenal', 'Broadness'],
            suit: 'Spades',
            behavioralBias: { dialogueTone: 'upbeat', aggression: 0.55, cooperationBias: 0.9, defensiveBias: 0.35 },
            position: { x: 10, y: 10, z: 0 }
        });
        space.addState({
            id: 'melancholic',
            name: 'Earth / Melancholic (Diamonds)',
            description: 'Methodical, brooding, diligent routine, cautious or mild stress.',
            facets: ['Supernature', 'Muscle-Memory', 'Knowledge', 'Thoughts', 'Principles', 'Drives'],
            suit: 'Diamonds',
            behavioralBias: { dialogueTone: 'guarded', aggression: 0.45, cooperationBias: 0.45, defensiveBias: 0.75 },
            position: { x: -10, y: -10, z: 0 }
        });
        space.addState({
            id: 'choleric',
            name: 'Fire / Choleric (Clubs)',
            description: 'Agitated, irritable, combative, paranoid, high-stress action.',
            facets: ['Wishes', 'Folk', 'Temperament', 'Mental Defences', 'Darkness', 'Judgement'],
            suit: 'Clubs',
            behavioralBias: { dialogueTone: 'combative', aggression: 0.92, cooperationBias: 0.2, defensiveBias: 0.65 },
            position: { x: 10, y: -10, z: 0 }
        });

        // Ring edges ONLY (diagonal opposite Phlegmatic <-> Choleric and Sanguine <-> Melancholic take 2 moves!)
        space.connectStates('phlegmatic', 'sanguine');
        space.connectStates('sanguine', 'choleric');
        space.connectStates('choleric', 'melancholic');
        space.connectStates('melancholic', 'phlegmatic');

        return space;
    }

    /**
     * Canonical Hexagonal Empathic Map for Complex Cast / PCs / Major Species.
     */
    createHexagonalMap(ownerOrConfig = {}) {
        const cfg = ownerOrConfig?.name ? ownerOrConfig : { id: 'pc', name: 'Character' };
        const space = this.createSpace({
            id: ownerOrConfig.spaceId || undefined,
            name: ownerOrConfig.spaceName || `${cfg.name} Mindscape`,
            subType: 'Private',
            spaceClass: 'Private',
            complexity: 'hexagonal',
            owner: cfg.id || null,
            sharedSpeciesId: ownerOrConfig.sharedSpeciesId || null
        });

        const radius = 10;
        const states = [
            {
                id: 'socializing',
                name: 'Socializing',
                description: 'Making friends, chatting, crew banter, negotiation.',
                facets: ['Folk', 'Masks', 'Secrets', 'Language'],
                behavioralBias: { dialogueTone: 'gregarious', aggression: 0.3, cooperationBias: 0.9, defensiveBias: 0.3 }
            },
            {
                id: 'mood',
                name: 'Mood',
                description: 'Experiencing a reactive emotional state.',
                facets: ['Temperament', 'Humour', 'Sickness', 'Darkness'],
                behavioralBias: { dialogueTone: 'emotional', aggression: 0.55, cooperationBias: 0.45, defensiveBias: 0.5 }
            },
            {
                id: 'considering',
                name: 'Considering',
                description: 'Weighing consequences, defending a position, or debating.',
                facets: ['Thoughts', 'Mental Defences', 'Judgement', 'Principles'],
                behavioralBias: { dialogueTone: 'analytical', aggression: 0.35, cooperationBias: 0.6, defensiveBias: 0.7 }
            },
            {
                id: 'aware',
                name: 'Aware',
                description: 'Attuned to subtle external telemetry, intuition, or surroundings.',
                facets: ['Perceptions', 'Supernature', 'Dreamscape', 'Arsenal'],
                behavioralBias: { dialogueTone: 'alert', aggression: 0.5, cooperationBias: 0.55, defensiveBias: 0.85 }
            },
            {
                id: 'focused',
                name: 'Focused',
                description: 'Locked onto execution, muscle-memory, and technical execution.',
                facets: ['Knowledge', 'Muscle-Memories', 'Memories', 'Broadness'],
                behavioralBias: { dialogueTone: 'tersely_focused', aggression: 0.72, cooperationBias: 0.65, defensiveBias: 0.65 }
            },
            {
                id: 'yearning',
                name: 'Yearning',
                description: 'Driven by ambition, victory, or personal desire.',
                facets: ['Urges', 'Wishes', 'Drives', 'Passions'],
                behavioralBias: { dialogueTone: 'driven', aggression: 0.85, cooperationBias: 0.4, defensiveBias: 0.35 }
            }
        ];

        states.forEach((s, i) => {
            const angle = (i / 6) * Math.PI * 2;
            space.addState({
                ...s,
                position: {
                    x: Math.cos(angle) * radius,
                    y: Math.sin(angle) * radius,
                    z: 0
                }
            });
        });

        for (let i = 0; i < states.length; i++) {
            const next = (i + 1) % states.length;
            space.connectStates(states[i].id, states[next].id);
        }

        space.connectStates('considering', 'focused');
        space.connectStates('yearning', 'socializing');
        space.connectStates('mood', 'aware');

        return space;
    }

    /**
     * Class 1 Private Mindscape anchored by Character Geometry, Incarna, Persona, Core, and Hitches.
     * Supports 3-12 Facet Spaces, compressedSubSpaces, and hiddenSubSpaces.
     */
    createPrivateGeometryMap(character = {}, options = {}) {
        const space = this.createSpace({
            id: options.spaceId || `private_${character.id || character.name || this._nextId('char')}`,
            name: `${character.name || 'Character'} Private Mindscape`,
            subType: 'Private',
            spaceClass: 'Private',
            complexity: 'private_geometry',
            owner: character.id || null,
            eidolon: character.id || character.name || null
        });

        const providedFacets = Array.isArray(character.facets) && character.facets.length > 0
            ? character.facets
            : [
                character.incarnaFacet || 'Nature',
                character.personaFacet || 'Zeal',
                character.coreFacet || 'Virtue',
                character.hitchFacet || 'Burden'
            ];
        const fallbackFacets = ['Nature', 'Zeal', 'Virtue'];
        const uniqueList = Array.from(new Set(providedFacets));
        while (uniqueList.length < 3) {
            uniqueList.push(fallbackFacets[uniqueList.length % fallbackFacets.length] + `_${uniqueList.length + 1}`);
        }
        const uniqueFacets = uniqueList.slice(0, 12);

        uniqueFacets.forEach((facet, idx) => {
            const id = `facet_${String(facet).toLowerCase().replace(/[^a-z0-9_]+/g, '_')}`;
            space.addState({
                id,
                name: `${facet} Center`,
                description: `Private psychic territory governed by ${facet}.`,
                facets: [facet],
                behavioralBias: { dialogueTone: idx === 0 ? 'authentic' : 'intense', aggression: 0.6, cooperationBias: 0.55, defensiveBias: 0.6 },
                position: { x: Math.cos(idx) * 8, y: Math.sin(idx) * 8, z: 0 }
            });
            if (idx > 0) {
                const prevId = `facet_${String(uniqueFacets[idx - 1]).toLowerCase().replace(/[^a-z0-9_]+/g, '_')}`;
                space.connectStates(prevId, id);
            }
        });
        if (uniqueFacets.length > 2) {
            const lastId = `facet_${String(uniqueFacets[uniqueFacets.length - 1]).toLowerCase().replace(/[^a-z0-9_]+/g, '_')}`;
            const firstId = `facet_${String(uniqueFacets[0]).toLowerCase().replace(/[^a-z0-9_]+/g, '_')}`;
            space.connectStates(lastId, firstId);
        }

        space.compressedSubSpaces = Array.isArray(options.compressedSubSpaces || character.compressedSubSpaces)
            ? [...(options.compressedSubSpaces || character.compressedSubSpaces)]
            : [];
        space.hiddenSubSpaces = Array.isArray(options.hiddenSubSpaces || character.hiddenSubSpaces)
            ? [...(options.hiddenSubSpaces || character.hiddenSubSpaces)]
            : [];

        return space;
    }

    /**
     * Class 2 Clique Impressions Grid (-10 Violent to +10 Kinship) + Social Map Edges (4 colors x 6 line styles) + Venn overlaps.
     */
    createCliqueSocialMap(characters = [], impressions = {}, options = {}) {
        const space = this.createSpace({
            id: options.spaceId || this._nextId('clique'),
            name: options.name || 'Clique Social Map',
            subType: 'Clique',
            spaceClass: 'Clique',
            complexity: 'clique'
        });

        characters.forEach((c, idx) => {
            const id = typeof c === 'string' ? c : (c.id || c.name);
            const name = typeof c === 'string' ? c : (c.name || c.id);
            const angle = (idx / Math.max(1, characters.length)) * Math.PI * 2;
            space.addState({
                id,
                name,
                description: `Social presence of ${name}`,
                position: { x: Math.cos(angle) * 10, y: Math.sin(angle) * 10, z: 0 }
            });
        });

        for (const [key, val] of Object.entries(impressions || {})) {
            const [from, to] = key.split('->');
            if (!from || !to) continue;
            const score = Number(val?.level ?? val ?? 0);
            const color = CLIQUE_COLORS.includes(val?.color)
                ? val.color
                : (score <= -4 ? 'Red' : score >= 4 ? 'Green' : val?.mixed ? 'Blue' : 'Yellow');
            const lineStyle = CLIQUE_LINE_STYLES.includes(val?.lineStyle)
                ? val.lineStyle
                : (Math.abs(score) >= 7 ? 'solid' : Math.abs(score) >= 3 ? 'dashed' : 'wavy');
            space.connectStates(from, to, `Impression:${score}`, Math.abs(score) + 1, {
                bidirectional: false,
                color,
                lineStyle
            });
        }

        space.overlaps = Array.isArray(options.overlaps) ? [...options.overlaps] : [];
        return space;
    }

    /**
     * Class 3 Underworld Territorial Overlay with Descendant masterAnnex, edges, and glows.
     */
    createUnderworldOverlay(territories = [], options = {}) {
        const space = this.createSpace({
            id: options.spaceId || this._nextId('underworld'),
            name: options.name || 'Underworld Territorial Overlay',
            subType: 'Underworld',
            spaceClass: 'Underworld',
            complexity: 'underworld'
        });
        const edges = Array.isArray(options.edges) ? [...options.edges] : [];
        const glows = Array.isArray(options.glows) ? [...options.glows] : [];

        territories.forEach((t, idx) => {
            const id = t.id || `terr_${idx}`;
            space.addState({
                id,
                name: t.name || id,
                description: t.description || 'Underworld overlay faction node',
                facets: t.facets || ['Dominion'],
                position: t.position || { x: idx * 5, y: 0, z: 0 }
            });
            for (const linkId of (t.allies || [])) {
                space.connectStates(id, linkId, 'AlliedTerritory', 2, { color: 'Green', lineStyle: 'solid' });
                edges.push({ from: id, to: linkId, type: 'AlliedTerritory', color: 'Green' });
            }
            for (const enemyId of (t.rivals || [])) {
                space.connectStates(id, enemyId, 'HostileTerritory', 2, { color: 'Red', lineStyle: 'solid' });
                edges.push({ from: id, to: enemyId, type: 'HostileTerritory', color: 'Red' });
            }
            if (t.glow) {
                glows.push({ territoryId: id, ...t.glow });
            }
        });

        space.masterAnnex = options.masterAnnex || null;
        space.edges = edges;
        space.glows = glows;
        return space;
    }

    /**
     * Class 4 Mercurial Space (Shifting / Chaotic States).
     */
    createMercurialSpace(config = {}) {
        const space = this.createSpace({
            id: config.id || this._nextId('mercurial'),
            name: config.name || 'Mercurial Space',
            subType: 'Mercurial',
            spaceClass: 'Mercurial',
            complexity: 'mercurial'
        });
        const poles = ['flux_apex', 'echo_drift', 'inversion_node', 'maelstrom_core'];
        poles.forEach((p, idx) => {
            space.addState({
                id: p,
                name: p.replace('_', ' '),
                description: 'Volatile shifting psychosocial node',
                facets: ['Wyrd', 'Liberty'],
                position: { x: Math.cos(idx * 1.57) * 9, y: Math.sin(idx * 1.57) * 9, z: 0 }
            });
        });
        for (let i = 0; i < poles.length; i++) {
            space.connectStates(poles[i], poles[(i + 1) % poles.length], 'MercurialShift', 1, {
                color: 'Blue',
                lineStyle: 'wavy'
            });
        }
        return space;
    }
}

export default new T13NE_PsychosocialSpaces();
