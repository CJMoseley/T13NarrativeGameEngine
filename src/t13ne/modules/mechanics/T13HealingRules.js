/**
 * @module Modules/Mechanics/T13HealingRules
 * @description Pure, deterministic implementation of all 11 canonical T13 Healing Modes
 * (src/t13ne/data/json/wounds/healingModes.json & docs/rules/Wounds.md).
 */

import T13Boons from './t13ne-boon.js';
import { WOUND_LEVELS } from '../systems/T13SessionRules.js';
import { findDescendantNode } from './T13CompositeDescendant.js';

export const HEALING_MODE_NAMES = Object.freeze([
    'Chirurgery',
    'First-Aid',
    'Healing',
    'Jury-rigging',
    'Medicine',
    'Narrative Healing',
    'Natural Regeneration',
    'Physical Therapy',
    'Psychotherapy',
    'Repair',
    'Surgery'
]);

export const HEALING_MODES = Object.freeze({
    Chirurgery: {
        name: 'Chirurgery',
        stakes: 'High',
        trumpSuit: 'Hearts',
        applicableTargets: ['Character', 'Descendant', 'Psych'],
        multiStage: false,
        rulesSummary: 'Beat total Pips of all Wounds with Hearts (+2) or suited cards; reduces all Wounds by 1 Level and marks Treated.'
    },
    'First-Aid': {
        name: 'First-Aid',
        stakes: 'Ordeal',
        trumpSuit: 'Hearts',
        applicableTargets: ['Character', 'Descendant'],
        multiStage: false,
        rulesSummary: 'Match/beat Pips of an individual Wound with suited/Hearts card to mark Treated; x2 Re-opened, x3 Festering.'
    },
    Healing: {
        name: 'Healing',
        stakes: 'Soul',
        trumpSuit: 'Hearts',
        applicableTargets: ['Character', 'Descendant', 'Psych'],
        multiStage: true,
        stages: ['Preparation (Diamonds)', 'Enchantment (Hearts)', 'Cleansing (Hearts)'],
        rulesSummary: '3-Stage Soul Ordeal; beat total Pips + Age of oldest Wound in Chi to remove all Wounds.'
    },
    'Jury-rigging': {
        name: 'Jury-rigging',
        stakes: 'Test',
        trumpSuit: 'Hearts',
        applicableTargets: ['Descendant', 'Character'],
        multiStage: false,
        rulesSummary: 'Beat Wound Pips (x2 Festering) to temporarily Stabilize for Extend Duration; failure Festers + adds Fresh copy.'
    },
    Medicine: {
        name: 'Medicine',
        stakes: 'Ordeal',
        trumpSuit: 'Hearts',
        applicableTargets: ['Character', 'Descendant'],
        multiStage: false,
        rulesSummary: 'Beat Wound Pips x2 (x1 if Treated/Stabilized, x3 if Festering) to mark Treated.'
    },
    'Narrative Healing': {
        name: 'Narrative Healing',
        stakes: 'Ordeal',
        trumpSuit: 'Hearts',
        applicableTargets: ['Character', 'Descendant', 'Psych'],
        multiStage: false,
        rulesSummary: 'Fresh Wounds only: play suited/Hearts card within Genre max Pips (3-13) to downgrade, or beat Pips to Stabilize.'
    },
    'Natural Regeneration': {
        name: 'Natural Regeneration',
        stakes: 'High',
        trumpSuit: 'Hearts',
        applicableTargets: ['Character', 'Descendant', 'Psych'],
        multiStage: false,
        rulesSummary: 'Phoenix-driven recovery: Stabilize with suited/Hearts >= Pips (or rolled Score >= 2*Pips) and heal over time.'
    },
    'Physical Therapy': {
        name: 'Physical Therapy',
        stakes: 'Medium',
        trumpSuit: 'Hearts',
        applicableTargets: ['Character', 'Descendant'],
        multiStage: false,
        rulesSummary: 'Stabilized Naturally Regenerating Wounds only: match/beat Pips to halve regeneration duration; failure Re-opens.'
    },
    Psychotherapy: {
        name: 'Psychotherapy',
        stakes: 'Low',
        trumpSuit: 'Hearts',
        applicableTargets: ['Psych'],
        multiStage: false,
        rulesSummary: 'Match/beat Pips (x2 Fresh/Re-opened, x3 Festering) to Stabilize Psych Wound or halve regen time; failure Festers.'
    },
    Repair: {
        name: 'Repair',
        stakes: 'Low-Extreme',
        trumpSuit: 'Hearts',
        applicableTargets: ['Descendant', 'Character'],
        multiStage: false,
        rulesSummary: 'Match/beat Wound Pips (x2 Festering) to remove Wound completely; failure Festers + adds Fresh copy.'
    },
    Surgery: {
        name: 'Surgery',
        stakes: 'Medium-Extreme',
        trumpSuit: 'Hearts',
        applicableTargets: ['Character', 'Descendant'],
        multiStage: true,
        stages: ['Preparation (Diamonds)', 'Cutting (Spades per Wound)', 'Closing (Hearts)'],
        rulesSummary: '3+ Stage Ordeal beating total Pips + Hitch/Crippled Annex Boons; converts Wounds to Treated/Stabilized Flesh.'
    }
});

const WOUND_LEVEL_NAMES = Object.freeze({
    1: 'Distracting',
    2: 'Flesh',
    3: 'Maiming',
    4: 'Crippling',
    5: 'Mortal',
    6: 'Carnage'
});

function cloneWound(w) {
    return w ? { ...w } : w;
}

export function getWoundPips(wound) {
    if (!wound || typeof wound !== 'object') return 0;
    if (Number.isFinite(Number(wound.pips)) && Number(wound.pips) > 0) {
        return Number(wound.pips);
    }
    const lvl = Math.max(1, Math.min(6, Math.trunc(Number(wound.level) || 1)));
    return Number(WOUND_LEVELS[lvl]?.basePips ?? lvl * 2);
}

function levelFromPips(pips) {
    const p = Math.max(1, Number(pips) || 1);
    for (let lvl = 6; lvl >= 1; lvl--) {
        const base = Number(WOUND_LEVELS[lvl]?.basePips ?? lvl * 2);
        if (p >= base) return lvl;
    }
    return 1;
}

function computeEffectiveCardPips({ playedPips = 0, cardSuit = null, woundSuit = null, trumpSuit = 'Hearts' } = {}) {
    const base = Number(playedPips) || 0;
    if (!cardSuit) {
        return { effectivePips: base, suitMatched: true, trumpBonus: 0 };
    }
    const suit = String(cardSuit).trim();
    const isTrump = suit.toLowerCase() === String(trumpSuit).toLowerCase();
    const matchesWound = woundSuit && suit.toLowerCase() === String(woundSuit).toLowerCase();
    const suitMatched = isTrump || suit.toLowerCase() === 'hearts' || Boolean(matchesWound);
    const trumpBonus = isTrump ? 2 : 0;
    return {
        effectivePips: base + trumpBonus,
        suitMatched,
        trumpBonus
    };
}

/**
 * Calculates canonical difficulty and stage/cap metadata for any of the 11 Healing Modes.
 */
export function calculateHealingDifficulty({
    mode,
    wound = null,
    wounds = null,
    phoenixBoon = 13,
    oldestWoundAgeChi = 0,
    hitchAndCrippledBoons = 0
} = {}) {
    if (!HEALING_MODES[mode]) {
        throw new Error(`Unknown Healing Mode '${mode}'.`);
    }

    const list = Array.isArray(wounds) ? wounds.filter(Boolean) : (wound ? [wound] : []);
    const basePips = list.reduce((sum, w) => sum + getWoundPips(w), 0);
    const modifiers = [];
    let difficulty = basePips;
    let maxHealableLevel = 6;
    const autoStabilizeBelowPips = Math.floor((Number(phoenixBoon) || 13) / 2);
    let stagePlan = HEALING_MODES[mode].stages ? [...HEALING_MODES[mode].stages] : null;

    switch (mode) {
        case 'Chirurgery': {
            maxHealableLevel = Math.max(1, Math.min(6, Number(T13Boons.getBoonReduced(phoenixBoon)) || 4));
            const allTreatedOrStab = list.length > 0 && list.every(w => w.freshness === 'Treated' || w.freshness === 'Stabilized');
            const anyFestering = list.some(w => w.freshness === 'Festering');
            if (allTreatedOrStab) {
                difficulty = Math.ceil(difficulty / 2);
                modifiers.push('halved:all-treated-or-stabilized');
            }
            if (anyFestering) {
                difficulty *= 2;
                modifiers.push('x2:festering');
            }
            break;
        }
        case 'First-Aid': {
            const w = list[0];
            if (w?.freshness === 'Re-opened') {
                difficulty *= 2;
                modifiers.push('x2:re-opened');
            } else if (w?.freshness === 'Festering') {
                difficulty *= 3;
                modifiers.push('x3:festering');
            }
            break;
        }
        case 'Healing': {
            const age = Math.max(0, Number(oldestWoundAgeChi) || 0);
            difficulty += age;
            if (age > 0) modifiers.push(`+${age}:oldest-wound-age-chi`);
            break;
        }
        case 'Jury-rigging':
        case 'Repair': {
            const w = list[0];
            if (w?.freshness === 'Festering') {
                difficulty *= 2;
                modifiers.push('x2:festering');
            }
            break;
        }
        case 'Medicine': {
            const w = list[0];
            if (w?.freshness === 'Treated' || w?.freshness === 'Stabilized') {
                modifiers.push('x1:treated-or-stabilized');
            } else if (w?.freshness === 'Festering') {
                difficulty *= 3;
                modifiers.push('x3:festering');
            } else {
                difficulty *= 2;
                modifiers.push('x2:base');
            }
            break;
        }
        case 'Natural Regeneration': {
            const phoenixScore = Number(T13Boons.getBoonReduced(phoenixBoon)) || 4;
            maxHealableLevel = Math.max(1, Math.min(6, phoenixScore * 2));
            break;
        }
        case 'Psychotherapy': {
            const w = list[0];
            if (w?.freshness === 'Festering') {
                difficulty *= 3;
                modifiers.push('x3:festering');
            } else if (w?.freshness === 'Fresh' || w?.freshness === 'Re-opened') {
                difficulty *= 2;
                modifiers.push(`x2:${w.freshness.toLowerCase()}`);
            }
            break;
        }
        case 'Surgery': {
            const extra = Math.max(0, Number(hitchAndCrippledBoons) || 0);
            difficulty += extra;
            if (extra > 0) modifiers.push(`+${extra}:hitch-and-crippled-boons`);
            stagePlan = [
                'Preparation (Diamonds)',
                ...list.map((_, i) => `Cutting #${i + 1} (Spades)`),
                'Closing (Hearts)'
            ];
            break;
        }
        default:
            break;
    }

    return {
        mode,
        difficulty,
        basePips,
        modifiers,
        maxHealableLevel,
        autoStabilizeBelowPips,
        stagePlan
    };
}

/**
 * Calculates Natural Regeneration duration in Pips (Yarn Extend Duration).
 */
export function calculateNaturalRegenDurationPips(wound, { phoenixDraw = 1 } = {}) {
    let pips = getWoundPips(wound);
    if (wound?.freshness === 'Treated') pips -= 2;
    else if (wound?.freshness === 'Stabilized') pips -= 3;
    return Math.max(1, pips - (Number(phoenixDraw) || 1));
}

/**
 * Resolves an attempt under any of the 11 canonical T13 Healing Modes.
 */
export function resolveHealingAttempt({
    mode,
    wound = null,
    wounds = null,
    playedPips = 0,
    cardSuit = null,
    rolledScore = null,
    phoenixBoon = 13,
    phoenixDraw = 1,
    oldestWoundAgeChi = 0,
    hitchAndCrippledBoons = 0,
    genreMaxNarrativePips = 8,
    stageResults = null,
    healingFailureChoice = 'Fester'
} = {}) {
    const diffInfo = calculateHealingDifficulty({
        mode,
        wound,
        wounds,
        phoenixBoon,
        oldestWoundAgeChi,
        hitchAndCrippledBoons
    });

    const inputList = (Array.isArray(wounds) ? wounds.filter(Boolean) : (wound ? [wound] : [])).map(cloneWound);
    const primary = inputList[0] || null;
    const { effectivePips, suitMatched, trumpBonus } = computeEffectiveCardPips({
        playedPips,
        cardSuit,
        woundSuit: primary?.suit || null,
        trumpSuit: HEALING_MODES[mode].trumpSuit
    });

    const removedWoundIds = [];
    const addedWounds = [];
    const metadata = { trumpBonus, suitMatched, modifiers: diffInfo.modifiers };
    let updatedWounds = inputList;
    let success = false;

    const stagesPassed = Array.isArray(stageResults)
        ? stageResults.every(Boolean)
        : true;

    switch (mode) {
        case 'Chirurgery': {
            success = suitMatched && effectivePips > diffInfo.difficulty;
            if (success) {
                const remaining = [];
                for (const w of updatedWounds) {
                    const pips = getWoundPips(w);
                    if (pips < diffInfo.autoStabilizeBelowPips) {
                        w.freshness = 'Stabilized';
                    }
                    if (w.level <= diffInfo.maxHealableLevel) {
                        if (w.level <= 1) {
                            removedWoundIds.push(w.id);
                            continue;
                        }
                        w.level -= 1;
                        w.levelName = WOUND_LEVEL_NAMES[w.level];
                    }
                    if (w.freshness !== 'Stabilized') w.freshness = 'Treated';
                    remaining.push(w);
                }
                updatedWounds = remaining;
            } else {
                const anyFestering = updatedWounds.some(w => w.freshness === 'Festering');
                for (const w of updatedWounds) {
                    w.level = Math.min(6, (Number(w.level) || 1) + 1);
                    w.levelName = WOUND_LEVEL_NAMES[w.level];
                    if (anyFestering) w.freshness = 'Festering';
                }
            }
            break;
        }
        case 'First-Aid': {
            success = Boolean(primary) && suitMatched && effectivePips >= diffInfo.difficulty;
            if (primary) {
                if (success) {
                    primary.freshness = 'Treated';
                } else {
                    primary.level = Math.min(6, (Number(primary.level) || 1) + 1);
                    primary.levelName = WOUND_LEVEL_NAMES[primary.level];
                }
            }
            break;
        }
        case 'Healing': {
            success = stagesPassed && suitMatched && effectivePips > diffInfo.difficulty;
            if (success) {
                for (const w of updatedWounds) removedWoundIds.push(w.id);
                updatedWounds = [];
            } else {
                if (healingFailureChoice === 'Fester') {
                    for (const w of updatedWounds) w.freshness = 'Festering';
                } else if (healingFailureChoice === 'Re-open') {
                    for (const w of updatedWounds) w.freshness = 'Re-opened';
                } else if (healingFailureChoice === 'DuplicateToHealer') {
                    metadata.duplicatedToHealer = true;
                } else if (healingFailureChoice === 'PsychAttack') {
                    metadata.healerPsychAttack = true;
                }
            }
            break;
        }
        case 'Jury-rigging': {
            success = Boolean(primary) && suitMatched && effectivePips > diffInfo.difficulty;
            if (primary) {
                if (success) {
                    primary.freshness = 'Stabilized';
                    primary.temporaryStabilize = true;
                    primary.extendDurationPips = effectivePips - diffInfo.difficulty;
                    primary.festersOnExpiry = true;
                } else {
                    primary.freshness = 'Festering';
                    const copy = {
                        ...primary,
                        id: `${primary.id}-copy`,
                        freshness: 'Fresh',
                        source: `JuryRigFailure:${primary.id}`
                    };
                    addedWounds.push(copy);
                    updatedWounds.push(copy);
                }
            }
            break;
        }
        case 'Medicine': {
            success = Boolean(primary) && suitMatched && effectivePips > diffInfo.difficulty;
            if (primary) {
                if (success) {
                    primary.freshness = 'Treated';
                } else {
                    primary.level = Math.min(6, (Number(primary.level) || 1) + 1);
                    primary.levelName = WOUND_LEVEL_NAMES[primary.level];
                }
            }
            break;
        }
        case 'Narrative Healing': {
            if (!primary || primary.freshness !== 'Fresh') {
                success = false;
                metadata.reason = 'Only Fresh wounds can be Narratively Healed.';
                break;
            }
            const woundPips = getWoundPips(primary);
            const maxGap = Math.max(3, Math.min(13, Number(genreMaxNarrativePips) || 8));
            if (suitMatched && effectivePips > woundPips) {
                success = true;
                primary.freshness = 'Stabilized';
            } else if (suitMatched && effectivePips > 0 && (woundPips - effectivePips) <= maxGap) {
                success = true;
                primary.pips = effectivePips;
                primary.level = levelFromPips(effectivePips);
                primary.levelName = WOUND_LEVEL_NAMES[primary.level];
                primary.freshness = 'Fresh';
            }
            break;
        }
        case 'Natural Regeneration': {
            const woundPips = primary ? getWoundPips(primary) : 0;
            const autoStab = Boolean(primary) && woundPips < diffInfo.autoStabilizeBelowPips;
            const scorePass = rolledScore !== null && Number(rolledScore) >= diffInfo.difficulty * 2;
            success = Boolean(primary) && (autoStab || scorePass || (suitMatched && effectivePips >= diffInfo.difficulty));
            if (primary) {
                if (success) {
                    primary.freshness = 'Stabilized';
                    primary.regenDurationPips = calculateNaturalRegenDurationPips(primary, { phoenixDraw });
                } else {
                    primary.freshness = 'Festering';
                }
            }
            break;
        }
        case 'Physical Therapy': {
            if (!primary || primary.freshness !== 'Stabilized') {
                success = false;
                metadata.reason = 'Physical Therapy requires a Stabilized Naturally Regenerating wound.';
                break;
            }
            success = suitMatched && effectivePips >= diffInfo.difficulty;
            if (success) {
                const prev = Number(primary.regenDurationPips) || calculateNaturalRegenDurationPips(primary, { phoenixDraw });
                primary.regenDurationPips = Math.max(1, Math.ceil(prev / 2));
            } else {
                primary.freshness = 'Re-opened';
            }
            break;
        }
        case 'Psychotherapy': {
            success = Boolean(primary) && suitMatched && effectivePips >= diffInfo.difficulty;
            if (primary) {
                if (success) {
                    if (primary.freshness === 'Stabilized') {
                        const prev = Number(primary.regenDurationPips) || calculateNaturalRegenDurationPips(primary, { phoenixDraw });
                        primary.regenDurationPips = Math.max(1, Math.ceil(prev / 2));
                    } else {
                        primary.freshness = 'Stabilized';
                    }
                } else {
                    primary.freshness = 'Festering';
                }
            }
            break;
        }
        case 'Repair': {
            success = Boolean(primary) && suitMatched && effectivePips >= diffInfo.difficulty;
            if (primary) {
                if (success) {
                    removedWoundIds.push(primary.id);
                    updatedWounds = updatedWounds.filter(w => w.id !== primary.id);
                } else {
                    primary.freshness = 'Festering';
                    const copy = {
                        ...primary,
                        id: `${primary.id}-copy`,
                        freshness: 'Fresh',
                        source: `RepairFailure:${primary.id}`
                    };
                    addedWounds.push(copy);
                    updatedWounds.push(copy);
                }
            }
            break;
        }
        case 'Surgery': {
            success = stagesPassed && suitMatched && effectivePips > diffInfo.difficulty;
            if (success) {
                for (const w of updatedWounds) {
                    w.level = 2;
                    w.levelName = WOUND_LEVEL_NAMES[2];
                    w.freshness = 'Stabilized';
                    w.surgicalScar = true;
                    w.unlockedAnnexOrSlot = true;
                }
            } else {
                const copies = [];
                for (const w of updatedWounds) {
                    w.freshness = 'Re-opened';
                    const fleshCopy = {
                        id: `${w.id}-surgical-flesh`,
                        name: `Surgical Flesh Wound (${w.name})`,
                        level: 2,
                        levelName: WOUND_LEVEL_NAMES[2],
                        freshness: 'Fresh',
                        source: `SurgeryFailure:${w.id}`
                    };
                    copies.push(fleshCopy);
                    addedWounds.push(fleshCopy);
                }
                updatedWounds.push(...copies);
            }
            break;
        }
    }

    return {
        mode,
        success,
        difficulty: diffInfo.difficulty,
        effectivePips,
        updatedWounds,
        removedWoundIds,
        addedWounds,
        metadata
    };
}

/**
 * Applies a T13 Healing Mode (e.g., Repair or Jury-rigging) directly to a target
 * node inside a Composite Descendant tree.
 */
export function applyHealingToCompositeTarget(
    root,
    { targetChildId = null, slotId = null, woundId = null, mode = 'Repair', ...attemptOptions } = {}
) {
    if (!root) throw new Error('applyHealingToCompositeTarget: root is required.');

    let target = root;
    if (targetChildId) {
        const found = findDescendantNode(root, targetChildId);
        if (!found) throw new Error(`applyHealingToCompositeTarget: targetChildId '${targetChildId}' not found.`);
        target = found.node;
    } else if (slotId) {
        const foundChild = (root.mountedDescendants || []).find(c => c.mountedSlotId === String(slotId));
        if (!foundChild) throw new Error(`applyHealingToCompositeTarget: no child in slot '${slotId}'.`);
        target = foundChild;
    }

    const wounds = Array.isArray(target.wounds) ? target.wounds : [];
    const targetWound = woundId
        ? wounds.find(w => w.id === woundId)
        : wounds.find(w => w.freshness !== 'Stabilized') || wounds[0];

    if (!targetWound) {
        throw new Error(`applyHealingToCompositeTarget: no wound found on '${target.id}'.`);
    }

    const result = resolveHealingAttempt({
        mode,
        wound: targetWound,
        ...attemptOptions
    });

    const otherWounds = wounds.filter(w => w.id !== targetWound.id);
    target.wounds = [...otherWounds, ...result.updatedWounds];

    return { target, result };
}

export default {
    HEALING_MODE_NAMES,
    HEALING_MODES,
    getWoundPips,
    calculateHealingDifficulty,
    calculateNaturalRegenDurationPips,
    resolveHealingAttempt,
    applyHealingToCompositeTarget
};
