/**
 * @module Modules/Systems/T13DiegeticMaskRegistry
 * @description Per-game UI terminology skinning (Diegetic Mask) over canonical T13 mechanics.
 * Pure, deterministic, zero-DOM registry with built-in canonical and Wormhole Racers presets.
 */

export const CANONICAL_T13_TERMS = Object.freeze({
    wound: 'Wound',
    wounds: 'Wounds',
    hitch: 'Hitch',
    hitches: 'Hitches',
    drama: 'Drama',
    shock: 'Shock',
    atmosphere: 'Atmosphere',
    twist: 'Twist',
    twists: 'Twists',
    threshold: 'Threshold',
    proficiency: 'Proficiency',
    proficiencies: 'Proficiencies',
    facet: 'Facet',
    gnarl: 'Gnarl',
    knot: 'Knot',
    descendant: 'Descendant',
    incarna: 'Incarna',
    rival: 'Rival',
    alternate: 'Alternate',
    component: 'Component'
});

export const WORMHOLE_RACERS_SKIN = Object.freeze({
    id: 'wormhole-racers',
    name: 'Wormhole Racers',
    description: 'Sci-fi slipstream racing diegetic terminology over T13 mechanics.',
    terms: Object.freeze({
        wound: 'Hull Breach',
        wounds: 'Hull Breaches',
        hitch: 'Slipstream Glitch',
        hitches: 'Slipstream Glitches',
        drama: 'Telemetry Spike',
        shock: 'G-Force Shock',
        atmosphere: 'Sector Resonance',
        twist: 'Overdrive Charge',
        twists: 'Overdrive Charges',
        threshold: 'Gate Lock',
        proficiency: 'Flight Spec',
        proficiencies: 'Flight Specs',
        facet: 'Vector',
        gnarl: 'Anomaly',
        knot: 'Nav-Lock',
        descendant: 'Pilot',
        incarna: 'Core Rig',
        rival: 'Apex Rival',
        alternate: 'Ghost Telemetry',
        component: 'Chassis Module'
    })
});

export const CORE_DEFAULT_SKIN = Object.freeze({
    id: 't13-core',
    name: 'T13 Core',
    description: 'Canonical T13 Narrative Game Engine terminology.',
    terms: CANONICAL_T13_TERMS
});

export class T13DiegeticMaskRegistry {
    constructor({ activeSkinId = 't13-core' } = {}) {
        this._skins = new Map();
        this.registerSkin(CORE_DEFAULT_SKIN);
        this.registerSkin(WORMHOLE_RACERS_SKIN);
        this._activeSkinId = this._skins.has(activeSkinId) ? activeSkinId : 't13-core';
    }

    registerSkin(skin) {
        if (!skin || typeof skin !== 'object' || !skin.id) {
            throw new Error('T13DiegeticMaskRegistry.registerSkin: skin must be an object with a non-empty id.');
        }
        const id = String(skin.id);
        const mergedTerms = {
            ...CANONICAL_T13_TERMS,
            ...(skin.terms && typeof skin.terms === 'object' ? skin.terms : {})
        };
        this._skins.set(id, Object.freeze({
            id,
            name: String(skin.name || id),
            description: String(skin.description || ''),
            terms: Object.freeze(mergedTerms)
        }));
        return this._skins.get(id);
    }

    setActiveSkin(skinId) {
        const id = String(skinId);
        if (!this._skins.has(id)) {
            throw new Error(`T13DiegeticMaskRegistry.setActiveSkin: unknown skin "${id}".`);
        }
        this._activeSkinId = id;
        return this.getActiveSkin();
    }

    getActiveSkin() {
        return this._skins.get(this._activeSkinId);
    }

    getSkin(skinId) {
        return this._skins.get(String(skinId)) || null;
    }

    listSkins() {
        return [...this._skins.values()];
    }

    /**
     * Translate a canonical T13 term key into the active (or specified) skin's diegetic term.
     */
    term(canonicalKey, { skinId = null, fallback = null } = {}) {
        const skin = skinId ? this.getSkin(skinId) : this.getActiveSkin();
        const key = String(canonicalKey);
        if (skin && Object.prototype.hasOwnProperty.call(skin.terms, key)) {
            return skin.terms[key];
        }
        if (Object.prototype.hasOwnProperty.call(CANONICAL_T13_TERMS, key)) {
            return CANONICAL_T13_TERMS[key];
        }
        return fallback !== null ? String(fallback) : key;
    }

    /**
     * Format a template string containing {{key}} tokens using the active (or specified) skin.
     */
    format(template, { skinId = null, vars = {} } = {}) {
        return String(template).replace(/\{\{([a-zA-Z0-9_.-]+)\}\}/g, (_, key) => {
            if (vars && Object.prototype.hasOwnProperty.call(vars, key)) {
                return String(vars[key]);
            }
            return this.term(key, { skinId });
        });
    }
}

export function createDiegeticMaskRegistry(options = {}) {
    return new T13DiegeticMaskRegistry(options);
}

export default {
    CANONICAL_T13_TERMS,
    CORE_DEFAULT_SKIN,
    WORMHOLE_RACERS_SKIN,
    T13DiegeticMaskRegistry,
    createDiegeticMaskRegistry
};
