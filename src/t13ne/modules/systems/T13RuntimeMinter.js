/**
 * @module Modules/Systems/T13RuntimeMinter
 * @description Deterministic save-scoped minting of procedural Proficiencies, Hitches,
 * and Locations without mutating immutable Core Codex files.
 */

function fnv1a32(str) {
    let h = 0x811c9dc5;
    const s = String(str);
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
}

function mulberry32(seed) {
    let a = seed >>> 0;
    return function next() {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function deepClone(value) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(deepClone);
    const out = {};
    for (const k of Object.keys(value)) {
        out[k] = deepClone(value[k]);
    }
    return out;
}

const DEFAULT_FACETS = Object.freeze(['Body', 'Mind', 'Soul', 'Shadow', 'Craft']);
const DEFAULT_GNARLS = Object.freeze(['Fracture', 'Echo', 'Drift', 'Static', 'Debt']);
const DEFAULT_TRIGGERS = Object.freeze(['OnRoll', 'OnWound', 'OnThreshold', 'OnAtmosphereShift', 'OnDrama']);
const DEFAULT_ATMOSPHERES = Object.freeze(['Calm', 'Tense', 'Volatile', 'Liminal', 'Collapsed']);

export class T13RuntimeMinter {
    constructor({ saveId = 'default-save', seed = 1337, counter = 0, minted = null } = {}) {
        this.saveId = String(saveId);
        this.seed = Number.isFinite(Number(seed)) ? (Number(seed) >>> 0) : fnv1a32(String(seed));
        this._counter = Math.max(0, Math.trunc(Number(counter) || 0));
        this._minted = {
            proficiencies: minted?.proficiencies ? deepClone(minted.proficiencies) : [],
            hitches: minted?.hitches ? deepClone(minted.hitches) : [],
            locations: minted?.locations ? deepClone(minted.locations) : []
        };
    }

    _nextRng(kind) {
        this._counter += 1;
        const combinedSeed = fnv1a32(`${this.saveId}:${this.seed}:${kind}:${this._counter}`);
        return {
            seq: this._counter,
            rngSeed: combinedSeed,
            rand: mulberry32(combinedSeed)
        };
    }

    _pick(rand, list) {
        if (!Array.isArray(list) || list.length === 0) return null;
        const idx = Math.floor(rand() * list.length);
        return list[idx];
    }

    mintProficiency({ name = null, facet = null, tier = null, tags = [], sourceCodex = null } = {}) {
        const { seq, rngSeed, rand } = this._nextRng('proficiency');
        const resolvedFacet = facet || this._pick(rand, DEFAULT_FACETS);
        const resolvedTier = tier !== null && tier !== undefined ? Number(tier) : (1 + Math.floor(rand() * 3));
        const id = `mint_prof_${this.saveId}_${seq}_${rngSeed.toString(16)}`;
        const resolvedName = name || `Procedural ${resolvedFacet} Spec #${seq}`;

        const record = Object.freeze({
            id,
            kind: 'proficiency',
            saveId: this.saveId,
            seq,
            rngSeed,
            name: String(resolvedName),
            facet: String(resolvedFacet),
            tier: resolvedTier,
            tags: Object.freeze(Array.isArray(tags) ? tags.map(String) : []),
            codexReadOnlyRef: sourceCodex && sourceCodex.id ? String(sourceCodex.id) : null
        });

        this._minted.proficiencies.push(record);
        return record;
    }

    mintHitch({ name = null, facet = null, gnarl = null, trigger = null, severity = null, sourceCodex = null } = {}) {
        const { seq, rngSeed, rand } = this._nextRng('hitch');
        const resolvedFacet = facet || this._pick(rand, DEFAULT_FACETS);
        const resolvedGnarl = gnarl || this._pick(rand, DEFAULT_GNARLS);
        const resolvedTrigger = trigger || this._pick(rand, DEFAULT_TRIGGERS);
        const resolvedSeverity = severity !== null && severity !== undefined ? Number(severity) : (1 + Math.floor(rand() * 3));
        const id = `mint_hitch_${this.saveId}_${seq}_${rngSeed.toString(16)}`;
        const resolvedName = name || `${resolvedGnarl} of ${resolvedFacet} #${seq}`;

        const record = Object.freeze({
            id,
            kind: 'hitch',
            saveId: this.saveId,
            seq,
            rngSeed,
            name: String(resolvedName),
            facet: String(resolvedFacet),
            gnarl: String(resolvedGnarl),
            trigger: String(resolvedTrigger),
            severity: resolvedSeverity,
            codexReadOnlyRef: sourceCodex && sourceCodex.id ? String(sourceCodex.id) : null
        });

        this._minted.hitches.push(record);
        return record;
    }

    mintLocation({ name = null, region = null, atmosphere = null, hazards = null, tags = [], sourceCodex = null } = {}) {
        const { seq, rngSeed, rand } = this._nextRng('location');
        const resolvedAtmosphere = atmosphere || this._pick(rand, DEFAULT_ATMOSPHERES);
        const resolvedRegion = region || `Sector-${1 + Math.floor(rand() * 9)}`;
        const resolvedHazards = Array.isArray(hazards) ? hazards.map(String) : [this._pick(rand, DEFAULT_GNARLS)];
        const id = `mint_loc_${this.saveId}_${seq}_${rngSeed.toString(16)}`;
        const resolvedName = name || `${resolvedRegion} ${resolvedAtmosphere} Node #${seq}`;

        const record = Object.freeze({
            id,
            kind: 'location',
            saveId: this.saveId,
            seq,
            rngSeed,
            name: String(resolvedName),
            region: String(resolvedRegion),
            atmosphere: String(resolvedAtmosphere),
            hazards: Object.freeze(resolvedHazards),
            tags: Object.freeze(Array.isArray(tags) ? tags.map(String) : []),
            codexReadOnlyRef: sourceCodex && sourceCodex.id ? String(sourceCodex.id) : null
        });

        this._minted.locations.push(record);
        return record;
    }

    getMinted(kind = null) {
        if (!kind) return this.getAllMinted();
        const key = String(kind);
        if (!Object.prototype.hasOwnProperty.call(this._minted, key)) {
            throw new Error(`T13RuntimeMinter.getMinted: unknown kind "${key}".`);
        }
        return deepClone(this._minted[key]);
    }

    getAllMinted() {
        return {
            proficiencies: deepClone(this._minted.proficiencies),
            hitches: deepClone(this._minted.hitches),
            locations: deepClone(this._minted.locations)
        };
    }

    exportDeltaPackage() {
        return {
            schema: 't13-content-package',
            version: '1.0.0',
            scope: 'save-delta',
            saveId: this.saveId,
            seed: this.seed,
            counter: this._counter,
            proficiencies: deepClone(this._minted.proficiencies),
            hitches: deepClone(this._minted.hitches),
            locations: deepClone(this._minted.locations)
        };
    }

    serialize() {
        return {
            saveId: this.saveId,
            seed: this.seed,
            counter: this._counter,
            minted: this.getAllMinted()
        };
    }

    static deserialize(data) {
        if (!data || typeof data !== 'object') {
            throw new Error('T13RuntimeMinter.deserialize: invalid data.');
        }
        return new T13RuntimeMinter({
            saveId: data.saveId,
            seed: data.seed,
            counter: data.counter,
            minted: data.minted
        });
    }
}

export function createRuntimeMinter(options = {}) {
    return new T13RuntimeMinter(options);
}

export default {
    T13RuntimeMinter,
    createRuntimeMinter
};
