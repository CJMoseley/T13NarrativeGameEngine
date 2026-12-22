/**
 * Pure Ordeal rules taken from the T13 rulebook (docs/rules/).
 * This module has no imports so it can run in the browser and under Node tests.
 */

/** Stage Difficulty is expressed by 1 to 3 cards (docs/rules/Ordeal-Stages.md). */
export const MIN_STAGE_CARDS = 1;
export const MAX_STAGE_CARDS = 3;

/** An Obstacle's Difficulty is given by 1 to 3 cards after its type card (docs/rules/Card-Spreads.md:357). */
export const MIN_OBSTACLE_DIFFICULTY_CARDS = 1;
export const MAX_OBSTACLE_DIFFICULTY_CARDS = 3;

/**
 * Obstacle type by card suit (Card Suit Correspondences, docs/rules/Ordeals.md).
 * Card data stores suits as "1" to "4" (Diamonds, Hearts, Clubs, Spades). Names and symbols are also accepted.
 */
const SUIT_THEMES = {
    '1': 'Travel', Diamonds: 'Travel', '♦': 'Travel',
    '2': 'Relationships', Hearts: 'Relationships', '♥': 'Relationships',
    '3': 'Power', Clubs: 'Power', '♣': 'Power',
    '4': 'Conflict', Spades: 'Conflict', '♠': 'Conflict'
};

/**
 * @param {string|number} suit
 * @returns {string} The rulebook theme for the suit, or 'Unknown'.
 */
export function suitTheme(suit) {
    return SUIT_THEMES[String(suit)] || 'Unknown';
}

/**
 * @param {Array<{pips: (string|number)}>} cards
 * @returns {number} The sum of the cards' Pips.
 */
export function sumPips(cards) {
    return cards.reduce((sum, card) => sum + (parseInt(card.pips) || 0), 0);
}

/**
 * Finds a stake record by its level name (the `Type` field in stakes.json).
 * @param {Array<object>} stakesData
 * @param {string} name
 * @returns {object|null}
 */
export function findStake(stakesData, name) {
    if (!Array.isArray(stakesData) || name == null) return null;
    const wanted = String(name).toLowerCase();
    return stakesData.find(s => [s.Type, s.Level, s.Name].some(v => v && String(v).toLowerCase() === wanted)) || null;
}

/**
 * Reads the Round Wild Pool size from a stake record, e.g. "2 Cards" -> 2 (docs/rules/Stakes.md).
 * @param {object|null} stake
 * @returns {number} The pool size, or 0 if it cannot be read.
 */
export function wildPoolSize(stake) {
    return stake ? (parseInt(stake.Round_Wild_Pool) || 0) : 0;
}

/**
 * Canonical 6 Phase Order Initiative System (POIS) modes (docs/rules/Alternate-Ordeals.md).
 */
export const POIS_MODES = Object.freeze([
    'Ordeal Pool',
    'Card',
    'Scored',
    'Pay Sway',
    'Yarn-Teller Directed',
    'Sweeping spotlight'
]);

/**
 * Canonical 4 Round-Stage flow modes (docs/rules/Alternate-Ordeals.md).
 */
export const ROUND_STAGE_FLOW_MODES = Object.freeze([
    'Sequential',
    'Simultaneous',
    'Alternating',
    'Freeform'
]);

/**
 * Canonical 4 Round-Stage relationship modes (docs/rules/Ordeal-Rounds.md:23-26).
 */
export const ROUND_STAGE_RELATIONSHIP_MODES = Object.freeze([
    'Racetrack',
    'Gradual',
    'In-Step',
    'In-Flux'
]);

/**
 * Validates whether a POIS mode is one of the 6 canonical modes.
 * @param {string} mode
 * @returns {boolean}
 */
export function isValidPOISMode(mode) {
    return POIS_MODES.includes(mode);
}

/**
 * Validates whether a Round-Stage flow mode is one of the canonical modes.
 * @param {string} mode
 * @returns {boolean}
 */
export function isValidRoundStageFlowMode(mode) {
    return ROUND_STAGE_FLOW_MODES.includes(mode) || ROUND_STAGE_RELATIONSHIP_MODES.includes(mode);
}

export function isValidRoundStageRelationshipMode(mode) {
    return ROUND_STAGE_RELATIONSHIP_MODES.includes(mode);
}

/**
 * Evaluates Round-Stage progression for Racetrack, Gradual, In-Step, and In-Flux.
 */
export function resolveRoundStageProgression(mode = 'Gradual', {
    currentStageIndex = 0,
    numStages = 3,
    stageProgress = 0,
    stageDifficulty = 10,
    carryOverPips = 0,
    wildPoolSize = 3,
    loopTrack = false
} = {}) {
    const totalStages = Math.max(1, Math.trunc(Number(numStages) || 1));
    const diff = Math.max(1, Number(stageDifficulty) || 1);
    const totalProgress = Math.max(0, Number(stageProgress) || 0) + Math.max(0, Number(carryOverPips) || 0);
    let nextStageIndex = Math.max(0, Math.trunc(Number(currentStageIndex) || 0));
    let stagesCleared = 0;
    let remainingProgress = totalProgress;
    let effectiveWildPoolSize = Math.max(0, Math.trunc(Number(wildPoolSize) || 0));

    switch (mode) {
        case 'In-Step': {
            effectiveWildPoolSize = Math.min(2, Math.max(1, effectiveWildPoolSize || 2));
            if (totalProgress >= diff) stagesCleared = 1;
            nextStageIndex = Math.min(totalStages - 1, nextStageIndex + 1);
            remainingProgress = 0;
            return {
                mode,
                stagesCleared,
                nextStageIndex,
                remainingProgress,
                effectiveWildPoolSize,
                roundAdvances: true,
                stageAdvances: true,
                stageSucceeded: totalProgress >= diff
            };
        }
        case 'Racetrack': {
            while (remainingProgress >= diff && (loopTrack || nextStageIndex < totalStages - 1 || stagesCleared === 0)) {
                remainingProgress -= diff;
                stagesCleared += 1;
                if (loopTrack) {
                    nextStageIndex = (nextStageIndex + 1) % totalStages;
                } else if (nextStageIndex < totalStages - 1) {
                    nextStageIndex += 1;
                } else {
                    break;
                }
            }
            return {
                mode,
                stagesCleared,
                nextStageIndex,
                remainingProgress,
                effectiveWildPoolSize,
                roundAdvances: true,
                stageAdvances: stagesCleared > 0
            };
        }
        case 'In-Flux': {
            if (totalProgress >= diff) {
                stagesCleared = 1;
                remainingProgress -= diff;
                nextStageIndex = Math.min(totalStages - 1, nextStageIndex + 1);
            }
            return {
                mode,
                stagesCleared,
                nextStageIndex,
                remainingProgress,
                effectiveWildPoolSize,
                roundAdvances: true,
                stageAdvances: stagesCleared > 0,
                decoupled: true
            };
        }
        case 'Gradual':
        default: {
            if (totalProgress >= diff) {
                stagesCleared = 1;
                remainingProgress -= diff;
                nextStageIndex = Math.min(totalStages - 1, nextStageIndex + 1);
            }
            return {
                mode: 'Gradual',
                stagesCleared,
                nextStageIndex,
                remainingProgress,
                effectiveWildPoolSize,
                roundAdvances: true,
                stageAdvances: stagesCleared > 0
            };
        }
    }
}

const SUIT_INITIATIVE_RANK = {
    Wildcard: 5,
    Spades: 4, '♠': 4, '4': 4,
    Clubs: 3, '♣': 3, '3': 3,
    Hearts: 2, '♥': 2, '2': 2,
    Diamonds: 1, '♦': 1, '1': 1
};

function cardInitiativeTuple(card) {
    if (!card) return [0, 0];
    const pips = parseInt(card.pips ?? card.Pips ?? 0, 10) || 0;
    const suitRank = SUIT_INITIATIVE_RANK[String(card.suit ?? card.Suit ?? '')] || 0;
    return [pips, suitRank];
}

/**
 * Resolves participant turn order across all 6 canonical POIS modes (docs/rules/Ordeal-Rounds.md, Alternate-Ordeals.md).
 */
export function resolvePOISInitiative(mode = 'Ordeal Pool', participants = [], options = {}) {
    const list = Array.isArray(participants) ? [...participants] : [];
    const phaseNumber = Math.max(1, Math.trunc(Number(options.phaseNumber) || 1));
    const surpriseSide = options.surpriseSide ?? null;
    const minBlind = Math.max(0, Number(options.minBlind) || 0);

    let ordered = [];
    if (mode === 'Sweeping spotlight') {
        const startIdx = options.spotlightActorId
            ? Math.max(0, list.findIndex(p => p.id === options.spotlightActorId || p.actorId === options.spotlightActorId))
            : Math.max(0, Math.trunc(Number(options.spotlightIndex) || 0) % Math.max(1, list.length));
        const shift = (startIdx + (phaseNumber - 1)) % Math.max(1, list.length);
        ordered = [...list.slice(shift), ...list.slice(0, shift)];
    } else if (mode === 'Yarn-Teller Directed') {
        const dir = Array.isArray(options.directedOrder) ? options.directedOrder : [];
        ordered = [...list].sort((a, b) => {
            const ia = dir.indexOf(a.id ?? a.actorId);
            const ib = dir.indexOf(b.id ?? b.actorId);
            return (ia === -1 ? Infinity : ia) - (ib === -1 ? Infinity : ib);
        });
    } else if (mode === 'Ordeal Pool') {
        ordered = [...list].sort((a, b) => {
            const lenDiff = (b.ordealPool?.length ?? 0) - (a.ordealPool?.length ?? 0);
            if (lenDiff !== 0) return lenDiff;
            const bestA = (a.ordealPool || []).reduce((m, c) => {
                const [p, s] = cardInitiativeTuple(c);
                return p > m[0] || (p === m[0] && s > m[1]) ? [p, s] : m;
            }, [0, 0]);
            const bestB = (b.ordealPool || []).reduce((m, c) => {
                const [p, s] = cardInitiativeTuple(c);
                return p > m[0] || (p === m[0] && s > m[1]) ? [p, s] : m;
            }, [0, 0]);
            return bestB[0] - bestA[0] || bestB[1] - bestA[1];
        });
    } else if (mode === 'Card') {
        ordered = [...list].sort((a, b) => {
            const [pa, sa] = cardInitiativeTuple(a.initiativeCard);
            const [pb, sb] = cardInitiativeTuple(b.initiativeCard);
            return pb - pa || sb - sa;
        });
    } else if (mode === 'Scored') {
        ordered = [...list].sort((a, b) => (Number(b.initiativeScore) || 0) - (Number(a.initiativeScore) || 0));
    } else if (mode === 'Pay Sway') {
        ordered = [...list].sort((a, b) => (Number(b.swayPaid) || 0) - (Number(a.swayPaid) || 0));
    } else {
        ordered = list;
    }

    return ordered.map((p, idx) => {
        const isSurprisedOut = Boolean(phaseNumber === 1 && surpriseSide && p.side && p.side !== surpriseSide);
        const underBlind = mode === 'Pay Sway' && (Number(p.swayPaid) || 0) < minBlind;
        return {
            ...p,
            initiativeRank: idx + 1,
            canActInPhase: !isSurprisedOut && !underBlind,
            blockedReason: isSurprisedOut ? 'SURPRISED_PHASE_1' : (underBlind ? 'INSUFFICIENT_BLIND' : null)
        };
    });
}

/**
 * Resolves Obstacle Spot, Pass, and Disable actions (docs/rules/Ordeal-Rounds.md:202-206).
 */
export function resolveObstacleAction({
    obstacle = {},
    action = 'pass',
    cards = [],
    spotScore = 0,
    trumpSuit = null,
    varianceD6Plus = 0,
    varianceD6Minus = 0
} = {}) {
    const baseDiff = Math.max(1, Number(obstacle.difficulty) || 1);
    const effectiveDifficulty = Math.max(1, baseDiff + (Number(varianceD6Plus) || 0) - (Number(varianceD6Minus) || 0));
    const act = String(action || 'pass').toLowerCase();

    if (act === 'spot') {
        const success = Number(spotScore) >= effectiveDifficulty;
        return { action: 'spot', success, effectiveDifficulty, spotScore: Number(spotScore) || 0 };
    }

    const list = Array.isArray(cards) ? cards : [];
    const totalPips = sumPips(list);
    const targetSuit = obstacle.suit ?? null;
    const matchesSuit = list.some(c => {
        const s = String(c?.suit ?? c?.Suit ?? '');
        return s === 'Wildcard' || (targetSuit && s === String(targetSuit)) || (trumpSuit && s === String(trumpSuit));
    });

    if (act === 'disable') {
        const requiredPips = effectiveDifficulty * 2;
        const success = matchesSuit && totalPips >= requiredPips;
        return { action: 'disable', success, effectiveDifficulty, requiredPips, totalPips, matchesSuit, disabled: success };
    }

    const success = matchesSuit ? (totalPips >= effectiveDifficulty) : (totalPips > effectiveDifficulty);
    return { action: 'pass', success, effectiveDifficulty, totalPips, matchesSuit };
}

/**
 * Creates a per-Annex Round-Tracker (RT) state object.
 * @returns {object}
 */
export function createAnnexRTTracker() {
    return { annexes: new Map() };
}

/**
 * Records or increments Round-Tracker (RT) for a specific Annex.
 * @param {object} tracker
 * @param {string} annexId
 * @param {number} [delta=1]
 * @returns {number} Updated RT value for the Annex.
 */
export function advanceAnnexRT(tracker, annexId, delta = 1) {
    if (!tracker || !tracker.annexes) return 0;
    const key = String(annexId || 'default');
    const next = Math.max(0, (tracker.annexes.get(key) || 0) + delta);
    tracker.annexes.set(key, next);
    return next;
}

/**
 * Gets the current Round-Tracker (RT) value for a specific Annex.
 * @param {object} tracker
 * @param {string} annexId
 * @returns {number}
 */
export function getAnnexRT(tracker, annexId) {
    if (!tracker || !tracker.annexes) return 0;
    return tracker.annexes.get(String(annexId || 'default')) || 0;
}

/**
 * Resets Round-Tracker (RT) for a specific Annex or all Annexes.
 * @param {object} tracker
 * @param {string|null} [annexId=null]
 */
export function resetAnnexRT(tracker, annexId = null) {
    if (!tracker || !tracker.annexes) return;
    if (annexId == null) {
        tracker.annexes.clear();
    } else {
        tracker.annexes.delete(String(annexId));
    }
}
