import T13Boons from '../../../mechanics/t13ne-boon.js';

/**
 * Physical Action Spaces, Terrain Math, Reach Actions, Motion Types, and Engagement States.
 * Authoritative reference: docs/rules/Action-Spaces.md
 */

export const PHYSICAL_ACTION_SPACES = Object.freeze({
    THEATRE_OF_THE_MIND: 'Theatre of the Mind',
    RANGE_SPACE: 'Range Space',
    SHOT_ZONES: 'Shot-Zones',
    NODE_MAP: 'Node-Map',
    SKETCHED_ARENA: 'Sketched Arena',
    BATTLE_BOARD: 'Battle-board',
    SIMULATION: 'Simulation'
});

export const TERRAIN_TYPES = Object.freeze({
    OPEN: 'Open',
    CLOSED: 'Closed',
    CONFINED: 'Confined'
});

export const FIRING_TYPES = Object.freeze({
    HIP_FIRE: 'Hip-Fire',
    BRACED: 'Braced',
    PRONE_TRIPOD: 'Prone/Tripod'
});

export const RANGE_RINGS = Object.freeze([
    'Melee',
    'Measure',
    'Close',
    'Medium',
    'Long',
    'Far',
    'Horizon'
]);

export const SHOT_ZONES = Object.freeze({
    CLOSE_UP: 'Close-up',
    NORMAL_MEDIUM: 'Normal Medium-shot',
    REVERSE_MEDIUM: 'Reverse Medium-shot',
    NORMAL_LEFT_LONG: 'Normal Left Long-shot',
    NORMAL_RIGHT_LONG: 'Normal Right Long-shot',
    REVERSE_LEFT_LONG: 'Reverse Left Long-shot',
    REVERSE_RIGHT_LONG: 'Reverse Right Long-shot'
});

export const REACH_ACTIONS = Object.freeze({
    'Full Lunge': { name: 'Full Lunge', requiredProfs: 3, reachModifier: 3, rtModifier: '+1d6 RT (5-6 adds +1 GRT)', attackPipBonus: 3 },
    'Lunge': { name: 'Lunge', requiredProfs: 2, reachModifier: 2, rtModifier: 3, attackPipBonus: 2 },
    'Extended': { name: 'Extended', requiredProfs: 1, reachModifier: 1, rtModifier: 1, attackPipBonus: 0 },
    'Standing': { name: 'Standing', requiredProfs: 0, reachModifier: 0, rtModifier: 0, attackPipBonus: 0 },
    'Halving': { name: 'Halving', requiredProfs: 1, reachModifier: -1, rtModifier: -1, attackPipBonus: 0 },
    'Pressed': { name: 'Pressed', requiredProfs: 2, reachModifier: -2, rtModifier: -3, attackPipBonus: 0 },
    'Fall-back': { name: 'Fall-back', requiredProfs: 3, reachModifier: -3, rtModifier: '-5 RT or -1 GRT', attackPipBonus: 0 }
});

export const MOTION_TYPES = Object.freeze({
    FLIGHT: 'Flight',
    RUN: 'Run',
    MARCH_SNEAK: 'March/Sneak',
    WALK: 'Walk',
    CRAWL_CREEP: 'Crawl/Creep'
});

export const ENGAGEMENT_STATES = Object.freeze({
    EMBRACED: { name: 'Embraced', autoFailureLevels: 5, requiresDisengageAction: true },
    LOCKED: { name: 'Locked', autoFailureLevels: 2, requiresDisengageAction: true },
    ENGAGED: { name: 'Engaged', autoFailureLevels: 1, requiresDisengageAction: true },
    SUPPRESSING: { name: 'Suppressing', autoFailureLevels: 0, requiresDisengageAction: true },
    THREATENING: { name: 'Threatening', autoFailureLevels: 0, requiresDisengageAction: true },
    THREATENED: { name: 'Threatened', autoFailureLevels: 0, requiresDisengageAction: true },
    DISENGAGING: { name: 'Disengaging', autoFailureLevels: 0, requiresDisengageAction: true },
    DISENGAGED: { name: 'Disengaged', autoFailureLevels: 0, requiresDisengageAction: false }
});

/**
 * Triangular Value of n: n * (n + 1) / 2.
 * e.g., Value(11) = 66.
 * @param {number} n
 * @returns {number}
 */
export function triangularValue(n) {
    if (n <= 0) return 0;
    return Math.floor((n * (n + 1)) / 2);
}

/**
 * Inverse triangular (Value to Score): largest integer s such that s*(s+1)/2 <= val,
 * or standard approximation floor((sqrt(8*val + 1) - 1) / 2).
 * @param {number} val
 * @returns {number}
 */
export function valueToScore(val) {
    if (val <= 0) return 0;
    return Math.floor((Math.sqrt(8 * val + 1) - 1) / 2);
}

/**
 * Boon to Score: ceil(val / 2) or floor(val / 2).
 * @param {number} val
 * @returns {number}
 */
export function boonToScore(val) {
    if (val <= 0) return 0;
    return Math.ceil(val / 2);
}

/**
 * Reduces a value by one tier (halved, rounded down, minimum 1 if input > 0).
 * @param {number} val
 * @returns {number}
 */
export function reduceTier(val) {
    if (val <= 0) return 0;
    return Math.max(1, Math.floor(val / 2));
}

/**
 * Calculates Base Range Difficulty and Base Movement Distance for Open, Closed, or Confined terrain.
 * @param {string} terrain One of TERRAIN_TYPES
 * @param {{ distanceMetres?: number, pips?: number, firingType?: string }} params
 * @returns {{ rangeDiff: number, movementMetres: number }}
 */
export function calculateTerrainMath(
    terrain,
    {
        distanceMetres = 0,
        pips = 0,
        isTrump = false,
        firingType = FIRING_TYPES.BRACED,
        weaponReach = 0,
        handsUsed = 2
    } = {}
) {
    const effectivePips = Math.max(0, Number(pips) || 0) + (isTrump ? 2 : 0);
    let effectiveFiringType = firingType;
    let baseRangeDiff = 0;
    let movementMetres = 0;
    let rangeDiff = 0;

    switch (terrain) {
        case TERRAIN_TYPES.OPEN: {
            const singleRed = T13Boons.getBoonReduced(distanceMetres);
            baseRangeDiff = T13Boons.getBoonReduced(singleRed);
            movementMetres = T13Boons.getBoonValue(effectivePips);
            if (effectiveFiringType === FIRING_TYPES.HIP_FIRE) {
                rangeDiff = Math.max(singleRed, baseRangeDiff * 2);
            } else if (effectiveFiringType === FIRING_TYPES.PRONE_TRIPOD) {
                rangeDiff = T13Boons.getBoonReduced(baseRangeDiff);
            } else {
                rangeDiff = baseRangeDiff;
            }
            break;
        }
        case TERRAIN_TYPES.CLOSED: {
            baseRangeDiff = T13Boons.getBoonReduced(distanceMetres);
            movementMetres = effectivePips;
            if (effectiveFiringType === FIRING_TYPES.HIP_FIRE) {
                rangeDiff = Math.max(distanceMetres, baseRangeDiff * 2);
            } else if (effectiveFiringType === FIRING_TYPES.PRONE_TRIPOD) {
                rangeDiff = T13Boons.getBoonReduced(baseRangeDiff);
            } else {
                rangeDiff = baseRangeDiff;
            }
            break;
        }
        case TERRAIN_TYPES.CONFINED: {
            if (weaponReach > 1 && handsUsed < 2) {
                effectiveFiringType = FIRING_TYPES.HIP_FIRE;
            }
            baseRangeDiff = distanceMetres;
            movementMetres = T13Boons.getBoonReduced(effectivePips);
            if (effectiveFiringType === FIRING_TYPES.HIP_FIRE) {
                rangeDiff = distanceMetres * 2;
            } else if (effectiveFiringType === FIRING_TYPES.PRONE_TRIPOD) {
                rangeDiff = T13Boons.getBoonReduced(distanceMetres);
            } else {
                rangeDiff = baseRangeDiff;
            }
            break;
        }
        default:
            throw new Error(`Unknown terrain type: ${terrain}`);
    }

    return { rangeDiff, movementMetres, effectivePips, firingType: effectiveFiringType };
}

/**
 * Calculates effective movement Pips and concurrent action Pips for a Motion Type.
 * @param {string} motionType One of MOTION_TYPES
 * @param {number} pips Card Pips
 * @param {{ turnDegrees?: number }} [options]
 * @returns {{ movementPips: number, concurrentPips: number, prepared: boolean }}
 */
export function calculateMotionPips(motionType, pips, options = {}) {
    const turn = options.turnDegrees ?? 0;

    switch (motionType) {
        case MOTION_TYPES.FLIGHT: {
            if (turn > 60) {
                return { movementPips: Math.max(0, pips - 2), concurrentPips: 0, prepared: false };
            }
            const turnCost = turn >= 15 ? 2 : 0;
            return { movementPips: Math.max(0, pips * 2 - turnCost), concurrentPips: 0, prepared: false };
        }
        case MOTION_TYPES.RUN: {
            const turnCost = turn > 45 ? 1 : 0;
            return { movementPips: Math.max(0, pips - turnCost), concurrentPips: 0, prepared: false };
        }
        case MOTION_TYPES.MARCH_SNEAK: {
            const movementPips = Math.round((pips * 2) / 3);
            return { movementPips, concurrentPips: pips - movementPips, prepared: false };
        }
        case MOTION_TYPES.WALK: {
            const movementPips = Math.floor(pips / 2);
            return { movementPips, concurrentPips: pips - movementPips, prepared: false };
        }
        case MOTION_TYPES.CRAWL_CREEP: {
            return { movementPips: T13Boons.getBoonReduced(pips), concurrentPips: pips, prepared: true };
        }
        default:
            throw new Error(`Unknown motion type: ${motionType}`);
    }
}

/**
 * Battle-board square-to-metre conversion (1 square = 1.5m, 1 diagonal = 2m).
 * @param {number} orthogonalSquares
 * @param {number} [diagonalSquares=0]
 * @returns {number}
 */
export function battleBoardDistanceMetres(orthogonalSquares, diagonalSquares = 0) {
    return orthogonalSquares * 1.5 + diagonalSquares * 2;
}

/**
 * Shot-Zone transition minimum Pip cost.
 * @param {string} fromZone
 * @param {string} toZone
 * @returns {number}
 */
export function shotZoneTransitionCost(fromZone, toZone) {
    if (fromZone === toZone) return 0;
    if (fromZone === SHOT_ZONES.CLOSE_UP) return 5;
    if (fromZone.includes('Medium-shot')) return 10;
    return 20; // From Long-shot
}

/**
 * Resolves a disengagement step from an engagement state.
 */
export function resolveDisengagementStep(engagementState, { pipsSpent = 0, success = true } = {}) {
    const state = typeof engagementState === 'string'
        ? ENGAGEMENT_STATES[engagementState.toUpperCase()] || { requiresDisengageAction: true }
        : (engagementState || { requiresDisengageAction: true });
    if (!state.requiresDisengageAction) {
        return { disengaged: true, freeAction: true, pipsSpent: 0 };
    }
    return {
        disengaged: Boolean(success && pipsSpent >= 0),
        freeAction: false,
        pipsSpent
    };
}

/**
 * Resolves a threat reaction when an opponent moves through or exits a threatened zone.
 */
export function resolveThreatReaction({ actorReach = 1, targetReach = 1, reactionAvailable = true } = {}) {
    if (!reactionAvailable) {
        return { triggered: false, reason: 'No reaction available' };
    }
    return {
        triggered: true,
        reachAdvantage: actorReach - targetReach,
        freeAttack: actorReach >= targetReach
    };
}

/**
 * Resolves collateral attack risk when attacking into an Embraced engagement.
 */
export function resolveEmbracedCollateralAttack({ missedBy = 0, embracedCount = 2 } = {}) {
    const collateralTriggered = missedBy > 0 && embracedCount >= 2;
    return {
        collateralTriggered,
        autoFailureLevels: ENGAGEMENT_STATES.EMBRACED.autoFailureLevels,
        hitAlly: collateralTriggered
    };
}
