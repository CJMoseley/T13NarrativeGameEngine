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
export function calculateTerrainMath(terrain, { distanceMetres = 0, pips = 0, firingType = FIRING_TYPES.BRACED } = {}) {
    let baseRangeDiff = 0;
    let movementMetres = 0;

    switch (terrain) {
        case TERRAIN_TYPES.OPEN:
            baseRangeDiff = reduceTier(reduceTier(valueToScore(distanceMetres)));
            movementMetres = triangularValue(pips);
            break;
        case TERRAIN_TYPES.CLOSED:
            baseRangeDiff = reduceTier(boonToScore(distanceMetres));
            movementMetres = pips;
            break;
        case TERRAIN_TYPES.CONFINED:
            baseRangeDiff = distanceMetres;
            movementMetres = reduceTier(pips);
            break;
        default:
            throw new Error(`Unknown terrain type: ${terrain}`);
    }

    let rangeDiff = baseRangeDiff;
    if (firingType === FIRING_TYPES.HIP_FIRE) {
        // Reduced one LESS tier than normal or Doubled, whichever is more
        const oneLessTier = baseRangeDiff * 2;
        rangeDiff = Math.max(oneLessTier, baseRangeDiff * 2);
    } else if (firingType === FIRING_TYPES.PRONE_TRIPOD) {
        rangeDiff = reduceTier(baseRangeDiff);
    }

    return { rangeDiff, movementMetres };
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
            return { movementPips: reduceTier(pips), concurrentPips: pips, prepared: true };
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
