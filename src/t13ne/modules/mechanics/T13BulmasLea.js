/**
 * @module Modules/Mechanics/T13BulmasLea
 * @description Workstream A3: Vermis Bulmas / Dominion swarm mechanics
 * (using bulmasArchetypes.json if present) and The Lea rules.
 */

import bulmasArchetypesData from '../../data/json/bulmas/bulmasArchetypes.json' with { type: 'json' };

export const LEA_SCALES = Object.freeze([
    'microscopic',
    'insect',
    'animal',
    'brahmanic'
]);

export const LEA_ABILITIES = Object.freeze({
    Ant: { swarmCapable: true, leaAffinity: 'insect', special: 'swarm_forms' },
    Antelope: { swarmCapable: false, leaAffinity: 'animal', special: 'lea_leap_teleport' },
    Badger: { swarmCapable: false, leaAffinity: 'animal', special: 'lea_magic' },
    Butterfly: { swarmCapable: false, leaAffinity: 'insect', special: 'lea_gates' },
    Cephalopod: { swarmCapable: false, leaAffinity: 'animal', special: 'multi_path_walking' },
    Vermis: { swarmCapable: true, leaAffinity: 'brahmanic', special: 'dominion_swarm' }
});

/**
 * Loads Bulma archetypes from bulmasArchetypes.json if present, with safe fallback.
 */
export function loadBulmasArchetypes() {
    if (Array.isArray(bulmasArchetypesData) && bulmasArchetypesData.length > 0) {
        return bulmasArchetypesData;
    }

    return [
        { Type: 'Ant', Description: 'Social, duty-bound, capable of swarm forms.' },
        { Type: 'Antelope', Description: 'Graceful, able to leap between Lea paths.' },
        { Type: 'Badger', Description: 'Quiet, skilled at manipulating the Lea.' },
        { Type: 'Butterfly', Description: 'Transformative, able to open massive Lea Gates.' },
        { Type: 'Cephalopod', Description: 'Mercurial, able to walk multiple Lea paths simultaneously.' }
    ];
}

/**
 * Looks up a Bulma archetype by Type (case-insensitive) and enriches it with Lea metadata.
 */
export function getBulmaArchetype(type, archetypes = null) {
    const list = Array.isArray(archetypes) ? archetypes : loadBulmasArchetypes();
    const target = String(type || '').trim().toLowerCase();
    const found = list.find((a) => String(a.Type || '').trim().toLowerCase() === target);
    if (!found) return null;

    const meta = LEA_ABILITIES[found.Type] || {
        swarmCapable: false,
        leaAffinity: 'animal',
        special: null
    };

    return {
        ...found,
        ...meta
    };
}

/**
 * Creates a Vermis / Dominion swarm state.
 * Ants and Vermis-linked swarms can coordinate multiple bodies, though large swarms
 * suffer precision/coordination penalties.
 */
export function createDominionSwarm({
    id = 'swarm-1',
    archetype = 'Ant',
    bodyCount = 1,
    incarnaScore = 1,
    dominionControl = 1
} = {}) {
    const count = Math.max(1, Math.trunc(Number(bodyCount) || 1));
    const incarna = Math.max(1, Math.trunc(Number(incarnaScore) || 1));
    const control = Math.max(1, Math.trunc(Number(dominionControl) || 1));

    const maxPrecisionBodies = incarna * 3 + control * 2;
    const coordinationPenalty = count > maxPrecisionBodies
        ? Math.ceil((count - maxPrecisionBodies) / 2)
        : 0;

    return {
        id: String(id),
        archetype: String(archetype),
        bodyCount: count,
        incarnaScore: incarna,
        dominionControl: control,
        maxPrecisionBodies,
        coordinationPenalty,
        coherent: coordinationPenalty === 0
    };
}

/**
 * Resolves a Lea traversal or Lea magic action.
 */
export function resolveLeaAction({
    archetype = 'Antelope',
    action = 'walk',
    scale = 'animal',
    incarnaScore = 1,
    targetPaths = 1
} = {}) {
    const normalizedScale = LEA_SCALES.includes(scale) ? scale : 'animal';
    const incarna = Math.max(1, Math.trunc(Number(incarnaScore) || 1));
    const requestedPaths = Math.max(1, Math.trunc(Number(targetPaths) || 1));
    const ability = LEA_ABILITIES[archetype] || { swarmCapable: false, leaAffinity: 'animal', special: null };

    if (action === 'multi_path') {
        const maxPaths = archetype === 'Cephalopod' ? incarna : 1;
        const allowed = requestedPaths <= maxPaths;
        return {
            allowed,
            action,
            archetype,
            scale: normalizedScale,
            activePaths: allowed ? requestedPaths : maxPaths,
            maxPaths,
            reason: allowed
                ? 'Simultaneous Lea paths established.'
                : `Requested ${requestedPaths} paths exceeds max ${maxPaths} for ${archetype}.`
        };
    }

    if (action === 'open_gate') {
        const canOpenGate = archetype === 'Butterfly' || incarna >= 4;
        return {
            allowed: canOpenGate,
            action,
            archetype,
            scale: normalizedScale,
            gateStrength: canOpenGate ? incarna * 2 : 0,
            reason: canOpenGate
                ? 'Lea Gate opened.'
                : `${archetype} requires Incarna 4+ or Butterfly soul to open a Lea Gate.`
        };
    }

    if (action === 'lea_magic') {
        const bonus = archetype === 'Badger' ? 2 : 0;
        return {
            allowed: true,
            action,
            archetype,
            scale: normalizedScale,
            magicBonus: bonus,
            reason: bonus > 0 ? 'Badger Lea manipulation bonus applied.' : 'Standard Lea weaving.'
        };
    }

    return {
        allowed: true,
        action,
        archetype,
        scale: normalizedScale,
        special: ability.special,
        reason: 'Lea path traversed.'
    };
}

export default {
    LEA_SCALES,
    LEA_ABILITIES,
    loadBulmasArchetypes,
    getBulmaArchetype,
    createDominionSwarm,
    resolveLeaAction
};


// ---------------------------------------------------------------------------
// Wave 5: Lea Path Colours, Scale Shift, Bulmas Form & Hitch Compensation
// ---------------------------------------------------------------------------

export const LEA_PATH_COLOURS = Object.freeze([
    'Red',
    'Orange',
    'Yellow',
    'Green',
    'Blue',
    'Indigo',
    'Violet'
]);

/**
 * Evaluates a scale shift along The Lea.
 */
export function evaluateLeaScaleShift(fromScale, toScale) {
    const fromIdx = LEA_SCALES.indexOf(fromScale);
    const toIdx = LEA_SCALES.indexOf(toScale);
    if (fromIdx === -1 || toIdx === -1) {
        throw new Error(`Invalid Lea scale: ${fromScale} -> ${toScale}`);
    }
    const steps = toIdx - fromIdx;
    return {
        fromScale,
        toScale,
        steps,
        direction: steps > 0 ? 'ascend' : steps < 0 ? 'descend' : 'none',
        chiCost: Math.abs(steps) * 2
    };
}

/**
 * Transforms an entity into a Bulmas form.
 */
export function transformToBulmasForm(entity, archetypeName = 'Vermis') {
    const ability = LEA_ABILITIES[archetypeName] || LEA_ABILITIES.Vermis;
    return {
        entityId: entity?.id || entity?.name || 'unknown',
        archetype: archetypeName,
        swarmCapable: ability.swarmCapable,
        leaAffinity: ability.leaAffinity,
        special: ability.special,
        transformed: true
    };
}

/**
 * Calculates Bulmas hitch compensation when riding or hitching across Lea paths.
 */
export function calculateBulmasHitchCompensation({ basePips = 0, swarmCount = 1, pathColour = 'Green' } = {}) {
    const colourIndex = Math.max(0, LEA_PATH_COLOURS.indexOf(pathColour));
    const compensation = Math.max(0, Number(basePips) || 0) + Math.max(0, (Number(swarmCount) || 1) - 1) + colourIndex;
    return {
        basePips,
        swarmCount,
        pathColour,
        compensation
    };
}
