/**
 * @module Modules/Characters/T13Alternates
 * @description Canonical T13 Alternate character creation, similarity scoring,
 * and integration rules driven by altTypes.json, similarityTypes.json, and
 * integrationTypes.json.
 */

import ALT_TYPES from '../../data/json/characters/altTypes.json' with { type: 'json' };
import SIMILARITY_TYPES from '../../data/json/characters/similarityTypes.json' with { type: 'json' };
import INTEGRATION_TYPES from '../../data/json/characters/integrationTypes.json' with { type: 'json' };

const DEFAULT_INTEGRATION_BY_SIMILARITY = Object.freeze({
    Original: 'Individual',
    Same: 'Coalesced',
    Similar: 'Integrated',
    Related: 'Co-dominant',
    Unrelated: 'Split'
});

const HALF_CHI_REFUND_INTEGRATIONS = Object.freeze({
    Same: new Set(['Integrated', 'Co-dominant', 'Split']),
    Similar: new Set(['Co-dominant', 'Split']),
    Related: new Set(['Split']),
    Unrelated: new Set(['Unstable'])
});

/**
 * Returns all canonical Alternate Types from altTypes.json.
 * @returns {Array<object>}
 */
export function getAlternateTypes() {
    return ALT_TYPES.map((entry) => ({ ...entry }));
}

/**
 * Finds a canonical Alternate Type by name (case-insensitive).
 * @param {string} typeName
 * @returns {object|null}
 */
export function getAlternateType(typeName) {
    if (typeof typeName !== 'string') return null;
    const needle = typeName.trim().toLowerCase();
    const found = ALT_TYPES.find((entry) => entry.Type.toLowerCase() === needle);
    return found ? { ...found } : null;
}

/**
 * Returns all canonical Similarity Types from similarityTypes.json.
 * @returns {Array<object>}
 */
export function getSimilarityTypes() {
    return SIMILARITY_TYPES.map((entry) => ({ ...entry }));
}

/**
 * Finds a canonical Similarity Type by name (case-insensitive).
 * @param {string} typeName
 * @returns {object|null}
 */
export function getSimilarityType(typeName) {
    if (typeof typeName !== 'string') return null;
    const needle = typeName.trim().toLowerCase();
    const found = SIMILARITY_TYPES.find((entry) => entry.Type.toLowerCase() === needle);
    return found ? { ...found } : null;
}

/**
 * Returns all canonical Integration Types from integrationTypes.json.
 * @returns {Array<object>}
 */
export function getIntegrationTypes() {
    return INTEGRATION_TYPES.map((entry) => ({ ...entry }));
}

/**
 * Finds a canonical Integration Type by name (case-insensitive).
 * @param {string} typeName
 * @returns {object|null}
 */
export function getIntegrationType(typeName) {
    if (typeof typeName !== 'string') return null;
    const needle = typeName.trim().toLowerCase();
    const found = INTEGRATION_TYPES.find((entry) => entry.Type.toLowerCase() === needle);
    return found ? { ...found } : null;
}

/**
 * Formats an Alternate's display name according to the canonical Name_Rule in altTypes.json.
 * @param {string} typeName
 * @param {string} characterName
 * @param {string} [nickname='Alt']
 * @param {string} [temporalQualifier='Older']
 * @returns {string}
 */
export function formatAlternateName(typeName, characterName, nickname = 'Alt', temporalQualifier = 'Older') {
    const resolved = getAlternateType(typeName);
    const charName = String(characterName || 'Character').trim();
    const nick = String(nickname || 'Alt').trim();
    const type = resolved ? resolved.Type : typeName;

    switch (type) {
        case 'Core Identity':
            return `${charName} (${nick})`;
        case 'Nominative Alternate':
            return `${charName} AKA ${nick}`;
        case 'Personality Disorder':
            return `${charName}\u2019s Identity (${nick})`;
        case 'Past-Life':
            return `${charName}\u2019s Past-Life-${nick}`;
        case 'Possessing Entity':
            return `${nick} possessing ${charName}`;
        case 'Quantum Alternate':
            return `${nick}-(${charName} Alternate)`;
        case 'Temporal Alternate':
            return `${nick}-(${temporalQualifier} ${charName})`;
        case 'Consumed Soul':
            return `${nick} (Eaten by ${charName})`;
        case 'Unknown Alternate':
            return `${charName} Unknown Alt: ${nick}`;
        case 'Alternate Form':
            return `${nick} Alternate Form of ${charName}`;
        default:
            return `${charName} (${nick})`;
    }
}

function shallowEqualRecords(a = {}, b = {}) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => a[k] === b[k]);
}

function normalizeNameSet(items = []) {
    return new Set(
        (Array.isArray(items) ? items : [])
            .map((item) => (typeof item === 'string' ? item : item?.name || item?.Name || ''))
            .filter(Boolean)
            .map((s) => s.toLowerCase())
    );
}

function hasSetOverlap(setA, setB) {
    for (const item of setA) {
        if (setB.has(item)) return true;
    }
    return false;
}

/**
 * Scores similarity between an original character and an alternate, returning
 * one of the 5 canonical Similarity Types: Original, Same, Similar, Related, Unrelated.
 * @param {object} original
 * @param {object} alternate
 * @returns {{ similarityType: string, score: number, matches: string[], differences: string[] }}
 */
export function scoreSimilarity(original = {}, alternate = {}) {
    if (alternate.isOriginal || (original.id && alternate.id && original.id === alternate.id)) {
        return {
            similarityType: 'Original',
            score: 1.0,
            matches: ['identity'],
            differences: []
        };
    }

    const matches = [];
    const differences = [];

    const sameFacets = shallowEqualRecords(original.facetBoons || {}, alternate.facetBoons || {});
    if (sameFacets) matches.push('facetBoons');
    else differences.push('facetBoons');

    const samePersona = Boolean(original.persona && alternate.persona && original.persona === alternate.persona);
    if (samePersona) matches.push('persona');
    else if (original.persona || alternate.persona) differences.push('persona');

    const sameCore = Boolean(original.core && alternate.core && original.core === alternate.core);
    if (sameCore) matches.push('core');
    else if (original.core || alternate.core) differences.push('core');

    const origHitches = normalizeNameSet(original.hitches);
    const altHitches = normalizeNameSet(alternate.hitches);
    const hitchOverlap = hasSetOverlap(origHitches, altHitches);
    const sameHitches = origHitches.size === altHitches.size && [...origHitches].every((h) => altHitches.has(h));
    if (sameHitches) matches.push('hitches');
    else if (hitchOverlap) matches.push('sharedHitch');
    else if (origHitches.size || altHitches.size) differences.push('hitches');

    const origAnnexes = normalizeNameSet(original.annexes);
    const altAnnexes = normalizeNameSet(alternate.annexes);
    const sameAnnexes = origAnnexes.size === altAnnexes.size && [...origAnnexes].every((a) => altAnnexes.has(a));
    if (sameAnnexes) matches.push('annexes');
    else if (origAnnexes.size || altAnnexes.size) differences.push('annexes');

    const sameIChing = Boolean(original.iching && alternate.iching && original.iching === alternate.iching);
    if (sameIChing) matches.push('iching');

    const samePersonalityBoon =
        original.personalityBoon !== undefined &&
        alternate.personalityBoon !== undefined &&
        original.personalityBoon === alternate.personalityBoon;
    if (samePersonalityBoon) matches.push('personalityBoon');

    let similarityType = 'Unrelated';
    let score = 0.0;

    if (sameFacets && samePersona && sameCore && sameHitches && sameAnnexes) {
        similarityType = 'Same';
        score = 0.95;
    } else if (sameFacets && (samePersonalityBoon || samePersona || sameCore)) {
        similarityType = 'Similar';
        score = 0.7;
    } else if (samePersona || sameCore || hitchOverlap || sameIChing) {
        similarityType = 'Related';
        score = 0.4;
    } else {
        similarityType = 'Unrelated';
        score = 0.1;
    }

    return { similarityType, score, matches, differences };
}

/**
 * Returns the default Integration Type for a given Similarity Type.
 * @param {string} similarityType
 * @returns {string}
 */
export function getDefaultIntegrationForSimilarity(similarityType) {
    return DEFAULT_INTEGRATION_BY_SIMILARITY[similarityType] || 'Split';
}

/**
 * Calculates the Chi refund (half Chi back) when choosing a more distant
 * Integration Type than the default for the Alternate's Similarity Type.
 * @param {string} similarityType
 * @param {string} integrationType
 * @param {number} chiSpent
 * @returns {number}
 */
export function calculateAlternateChiRefund(similarityType, integrationType, chiSpent = 0) {
    const spent = Math.max(0, Number(chiSpent) || 0);
    const eligible = HALF_CHI_REFUND_INTEGRATIONS[similarityType];
    if (eligible && eligible.has(integrationType)) {
        return Math.floor(spent / 2);
    }
    return 0;
}

/**
 * Computes the cost in Sway, Chi, and Yarn to wrest control of the body
 * for a Split Alternate, per the canonical table in integrationTypes.json.
 * @param {number} activePersonalityBoon
 * @param {object} [options]
 * @param {boolean} [options.isOwnBody=false]
 * @param {boolean} [options.gainingChiFromPersonaOrCore=false]
 * @param {number} [options.triggeredHitchBoon=0]
 * @param {number} [options.triggeredHitchBane=0]
 * @returns {{ sway: number, chi: number, yarn: number }}
 */
export function calculateSplitControlCost(activePersonalityBoon, options = {}) {
    const apb = Math.max(0, Number(activePersonalityBoon) || 0);
    let sway = apb * 2;
    let chi = apb;
    let yarn = apb;

    if (options.isOwnBody) {
        sway = Math.floor(sway / 2);
        chi = Math.floor(chi / 2);
        yarn = Math.floor(yarn / 2);
    }
    if (options.gainingChiFromPersonaOrCore) {
        sway = Math.floor(sway / 2);
        chi = Math.floor(chi / 2);
        yarn = Math.floor(yarn / 2);
    }
    if (options.triggeredHitchBoon) {
        const hb = Math.max(0, Number(options.triggeredHitchBoon) || 0);
        const hBane = Math.max(0, Number(options.triggeredHitchBane ?? hb) || 0);
        sway = Math.max(0, sway - hb * 2);
        chi = Math.max(0, chi - hb);
        yarn = Math.max(0, yarn - hBane);
    }

    return { sway, chi, yarn };
}

/**
 * Creates a canonical Alternate character record.
 * @param {object} original
 * @param {object} [options]
 * @returns {object}
 */
export function createAlternate(original = {}, options = {}) {
    const altTypeObj = getAlternateType(options.type || 'Quantum Alternate');
    if (!altTypeObj) {
        throw new Error(`Unknown Alternate Type: ${options.type}`);
    }

    const characterName = original.name || options.characterName || 'Character';
    const nickname = options.nickname || 'Alt';
    const formattedName = formatAlternateName(
        altTypeObj.Type,
        characterName,
        nickname,
        options.temporalQualifier
    );

    const candidate = {
        id: options.id || `${characterName.toLowerCase().replace(/\s+/g, '-')}-${nickname.toLowerCase().replace(/\s+/g, '-')}`,
        type: altTypeObj.Type,
        typeDescription: altTypeObj.Description,
        characterName,
        nickname,
        formattedName,
        isOriginal: Boolean(options.isOriginal || altTypeObj.Type === 'Core Identity'),
        facetBoons: options.facetBoons ? { ...options.facetBoons } : { ...(original.facetBoons || {}) },
        persona: options.persona ?? original.persona ?? null,
        core: options.core ?? original.core ?? null,
        personalityBoon: options.personalityBoon ?? original.personalityBoon ?? 0,
        hitches: Array.isArray(options.hitches) ? [...options.hitches] : [...(original.hitches || [])],
        annexes: Array.isArray(options.annexes) ? [...options.annexes] : [...(original.annexes || [])],
        proficiencies: Array.isArray(options.proficiencies)
            ? [...options.proficiencies]
            : [...(original.proficiencies || [])],
        geometry: options.geometry ?? original.geometry ?? null,
        iching: options.iching ?? original.iching ?? null
    };

    const similarity = options.similarityType
        ? { similarityType: options.similarityType, score: 1.0, matches: [], differences: [] }
        : scoreSimilarity(original, candidate);

    const integrationType = options.integrationType || getDefaultIntegrationForSimilarity(similarity.similarityType);
    const integrationObj = getIntegrationType(integrationType);
    if (!integrationObj) {
        throw new Error(`Unknown Integration Type: ${integrationType}`);
    }

    const chiSpent = Math.max(0, Number(options.chiSpent) || 0);
    const chiRefund = calculateAlternateChiRefund(similarity.similarityType, integrationObj.Type, chiSpent);

    return {
        ...candidate,
        similarityType: similarity.similarityType,
        similarityScore: similarity.score,
        similarityMatches: similarity.matches,
        similarityDifferences: similarity.differences,
        integrationType: integrationObj.Type,
        chiSpent,
        chiRefund,
        netChiCost: Math.max(0, chiSpent - chiRefund)
    };
}

/**
 * Applies canonical Integration rules between an original character and an alternate.
 * @param {object} original
 * @param {object} alternate
 * @param {string} integrationType
 * @param {object} [options]
 * @returns {object}
 */
export function applyIntegration(original = {}, alternate = {}, integrationType, options = {}) {
    const resolved = getIntegrationType(integrationType || alternate.integrationType || 'Individual');
    if (!resolved) {
        throw new Error(`Unknown Integration Type: ${integrationType}`);
    }

    const mergedProficiencies = Array.from(
        new Set([...(original.proficiencies || []), ...(alternate.proficiencies || [])])
    );

    switch (resolved.Type) {
        case 'Coalesced': {
            const doublePersonalityBoon =
                original.persona && alternate.persona && original.persona === alternate.persona;
            const combinedPersonalityBoon = doublePersonalityBoon
                ? (original.personalityBoon || 0) + (alternate.personalityBoon || 0)
                : Math.max(original.personalityBoon || 0, alternate.personalityBoon || 0);
            return {
                integrationType: 'Coalesced',
                merged: true,
                combinedPersonalityBoon,
                annexPool: [...(original.annexes || []), ...(alternate.annexes || [])],
                proficiencies: mergedProficiencies,
                swapCostRule: 'Chi equal to Annex Type'
            };
        }
        case 'Integrated': {
            const annexCost = Math.max(0, Number(options.annexCost) || 0);
            return {
                integrationType: 'Integrated',
                merged: false,
                canSwapAnnexes: true,
                annexSwapChiCost: annexCost * 2,
                proficiencies: mergedProficiencies
            };
        }
        case 'Co-dominant': {
            const durationHours = Math.max(1, Number(options.durationHours) || 12);
            return {
                integrationType: 'Co-dominant',
                merged: false,
                separateControl: true,
                handoffChiCost: durationHours,
                earlyEndFree: true
            };
        }
        case 'Split': {
            return {
                integrationType: 'Split',
                merged: false,
                separateChi: true,
                wrestControlCost: calculateSplitControlCost(
                    options.activePersonalityBoon ?? alternate.personalityBoon ?? original.personalityBoon ?? 0,
                    options
                )
            };
        }
        case 'Unstable':
            return {
                integrationType: 'Unstable',
                merged: false,
                separateChi: true,
                competitiveControl: true
            };
        case 'Subsumed': {
            const absorbedHitch = options.absorbedHitch || (alternate.hitches && alternate.hitches[0]) || null;
            return {
                integrationType: 'Subsumed',
                dormant: true,
                absorbedHitch,
                proficiencies: mergedProficiencies
            };
        }
        case 'Individual':
        default:
            return {
                integrationType: 'Individual',
                merged: false,
                unaware: true
            };
    }
}

export default {
    getAlternateTypes,
    getAlternateType,
    getSimilarityTypes,
    getSimilarityType,
    getIntegrationTypes,
    getIntegrationType,
    formatAlternateName,
    scoreSimilarity,
    getDefaultIntegrationForSimilarity,
    calculateAlternateChiRefund,
    calculateSplitControlCost,
    createAlternate,
    applyIntegration
};
