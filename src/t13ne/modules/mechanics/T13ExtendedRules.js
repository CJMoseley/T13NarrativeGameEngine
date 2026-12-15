/**
 * @module Modules/Mechanics/T13ExtendedRules
 * @description Canonical T13 rules modules previously unimplemented in JS:
 * 1. Death, Formation-Facet Dead Hitch, Quantum Dodge, Chronolith Reload & Afterlife Cosmologies
 * 2. 24 Facet Style Reserves with canonical card-count & domain constraints
 * 3. Trophy -> Prize -> Artefact Chi Accumulation using canonical Boon->Value Glow Tier Costs
 * 4. Embedded Facet Conflict Grid & Game-Type Axes
 */

import { isRuleEnabled } from './T13RuleSettings.js';
import T13Boons from './t13ne-boon.js';

export const T13_GAME_AXES = Object.freeze({
    narrative: Object.freeze(['Not at all', 'Weak Narratives', 'Strong Narratives', 'Completely Narrative']),
    simulationist: Object.freeze(['Pure Simulation', 'Loose Simulation', 'Winging It']),
    tactical: Object.freeze(['Battle-Minis', 'Cinematic', 'Arena of the Mind', 'Theatre of the Mind']),
    creative: Object.freeze(['Fixed', 'Restricted', 'World-building', 'Reflexive Continuity', 'Fluid'])
});

export const AFTERLIFE_TYPES = Object.freeze([
    'The End',
    'Spirit',
    'Reincarnation',
    'Purgatory',
    'Paradise',
    'Hell',
    'Underworld',
    'Shades',
    'Fae Otherworld',
    'Bulmas Cycle',
    'Cyberwraith',
    'Nephillim Cradle',
    'Quantum Immortality',
    'Living Death',
    'Undeath'
]);

export const AFTERLIFE_COSMOLOGIES = Object.freeze({
    'The End': { isDead: true, resultingIncarna: null, entityType: 'Oblivion', canReturn: false, retainsMemories: false, sideStep: false },
    'Spirit': { isDead: true, resultingIncarna: 'Awe', entityType: 'Spirit', canReturn: true, retainsMemories: true, sideStep: false },
    'Reincarnation': { isDead: true, resultingIncarna: 'Nature', entityType: 'Reincarnated', canReturn: true, retainsMemories: false, sideStep: false },
    'Purgatory': { isDead: true, resultingIncarna: 'Awe', entityType: 'Penitent', canReturn: true, retainsMemories: true, sideStep: false },
    'Paradise': { isDead: true, resultingIncarna: 'Virtue', entityType: 'Blessed', canReturn: false, retainsMemories: true, sideStep: false },
    'Hell': { isDead: true, resultingIncarna: 'Sin', entityType: 'Damned', canReturn: false, retainsMemories: true, sideStep: false },
    'Underworld': { isDead: true, resultingIncarna: 'Awe', entityType: 'Shade', canReturn: true, retainsMemories: true, sideStep: false },
    'Shades': { isDead: true, resultingIncarna: 'Quiet', entityType: 'Shadow', canReturn: true, retainsMemories: false, sideStep: false },
    'Fae Otherworld': { isDead: true, resultingIncarna: 'Enigma', entityType: 'Changeling', canReturn: true, retainsMemories: false, sideStep: false },
    'Bulmas Cycle': { isDead: true, resultingIncarna: 'Wyrd', entityType: 'Cycled', canReturn: true, retainsMemories: false, sideStep: false },
    'Cyberwraith': { isDead: true, resultingIncarna: 'Orthodox', entityType: 'DigitalGhost', canReturn: true, retainsMemories: true, sideStep: false },
    'Nephillim Cradle': { isDead: true, resultingIncarna: 'Dominion', entityType: 'Nephillim', canReturn: true, retainsMemories: true, sideStep: false },
    'Quantum Immortality': { isDead: false, resultingIncarna: null, entityType: 'Living', canReturn: true, retainsMemories: true, sideStep: true },
    'Living Death': { isDead: true, resultingIncarna: 'Miasma', entityType: 'Revenant', canReturn: true, retainsMemories: true, sideStep: false },
    'Undeath': { isDead: true, resultingIncarna: 'Burden', entityType: 'Undead', canReturn: true, retainsMemories: true, sideStep: false }
});

export const STYLE_RESERVE_RULES = Object.freeze({
    Elegant: { facet: 'Awe', bonusDomain: ['movement', 'perception', 'ranged', 'dodge'], forbidden: ['soak', 'heal', 'melee'], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Descendant: { facet: 'Burden', bonusDomain: ['soak', 'carrying', 'prop_use'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Finesse: { facet: 'Craft', bonusDomain: ['craft', 'precision', 'repair'], forbidden: ['brute_force'], minCardsPerPlay: 1, maxCardsPerPlay: 1, pipBonus: 1 },
    Strategy: { facet: 'Dominion', bonusDomain: ['command', 'group', 'tactics'], forbidden: [], requiresPrePlanned: true, minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 2 },
    Enigmatic: { facet: 'Enigma', bonusDomain: ['stealth', 'mystery', 'misdirection'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Furious: { facet: 'Fury', bonusDomain: ['attack', 'sonic', 'charge'], forbidden: ['calm_defend'], minCardsPerPlay: 2, maxCardsPerPlay: Infinity, pipBonus: 2 },
    Grapple: { facet: 'Gossamer', bonusDomain: ['grapple', 'tether', 'close'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Misdirection: { facet: 'Heresy', bonusDomain: ['dodge', 'feint', 'spoof'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Momentum: { facet: 'Inertia', bonusDomain: ['speed', 'movement', 'charge'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Trickster: { facet: 'Jeer', bonusDomain: ['psych', 'distract', 'feint'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Observant: { facet: 'Key', bonusDomain: ['perception', 'aim', 'spot'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Loose: { facet: 'Liberty', bonusDomain: ['dodge', 'acrobatics', 'escape'], forbidden: ['braced_lock'], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Foul: { facet: 'Miasma', bonusDomain: ['toxic', 'dirty_trick', 'sabotage'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Natural: { facet: 'Nature', bonusDomain: ['survival', 'reflex', 'instinct'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Traditional: { facet: 'Orthodox', bonusDomain: ['discipline', 'parry', 'procedure'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Comforting: { facet: 'Phoenix', bonusDomain: ['heal', 'morale', 'rally'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Restrained: { facet: 'Quiet', bonusDomain: ['stealth', 'silence', 'precision'], forbidden: ['loud_charge'], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Defensive: { facet: 'Rook', bonusDomain: ['soak', 'parry', 'shield', 'defend'], forbidden: ['reckless_attack'], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 2 },
    Dreadful: { facet: 'Sin', bonusDomain: ['intimidate', 'psych', 'extreme_stakes'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Tactical: { facet: 'Trial', bonusDomain: ['attack', 'ordnance', 'parry'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Dazzling: { facet: 'Virtue', bonusDomain: ['flash', 'shield', 'command'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Balance: { facet: 'Wyrd', bonusDomain: ['counter', 'dodge', 'fate'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Aiming: { facet: 'Yonder', bonusDomain: ['ranged', 'long_range', 'navigation'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 1 },
    Speed: { facet: 'Zeal', bonusDomain: ['movement', 'speed', 'initiative'], forbidden: [], minCardsPerPlay: 1, maxCardsPerPlay: Infinity, pipBonus: 2 }
});

export class DeathAndImmortalitySystem {
    static applyDeadHitch(character, { ruleSettings = null, condition = 'Dead' } = {}) {
        if (!isRuleEnabled(ruleSettings, 'deathAndImmortality')) {
            return { ok: false, disabled: true };
        }
        if (!character) return { ok: false, error: 'CHARACTER_REQUIRED' };
        if (!Array.isArray(character.hitches)) character.hitches = [];
        const formationFacet = character.formationFacet || character.incarna || 'Nature';
        const hitch = {
            id: `hitch_dead_${Date.now()}`,
            name: condition,
            facet: formationFacet,
            tier: 'Woe',
            stopsLivingFunctions: true
        };
        character.hitches.push(hitch);
        character.isDead = true;
        return { ok: true, hitch, formationFacet, isDead: true };
    }

    static attemptAvoidDeath(character, method = 'chi_negation', { chiCost = 3, anchor = null, ruleSettings = null } = {}) {
        if (!isRuleEnabled(ruleSettings, 'deathAndImmortality')) {
            return { ok: false, disabled: true, survived: false };
        }
        if (!character) return { ok: false, survived: false, error: 'CHARACTER_REQUIRED' };

        if (method === 'quantum_dodge') {
            if (character.quantumCharges !== undefined) {
                if (character.quantumCharges <= 0) {
                    return { ok: false, survived: false, error: 'NO_QUANTUM_CHARGES' };
                }
                character.quantumCharges -= 1;
            }
            character.isDead = false;
            character.quantumBranch = (character.quantumBranch || 0) + 1;
            return {
                ok: true,
                survived: true,
                method,
                remainedAliveViaSideStep: true,
                branchShifted: true,
                quantumBranch: character.quantumBranch
            };
        }

        if (method === 'chronolith_reload' || method === 'chronolith') {
            const targetAnchor = anchor || character.chronolithAnchor;
            if (!targetAnchor) {
                return { ok: false, survived: false, error: 'NO_CHRONOLITH_ANCHOR' };
            }
            if (character.chronolithCharges !== undefined) {
                if (character.chronolithCharges <= 0) {
                    return { ok: false, survived: false, error: 'NO_CHRONOLITH_CHARGES' };
                }
                character.chronolithCharges -= 1;
            }
            if (targetAnchor.hp !== undefined) character.hp = targetAnchor.hp;
            if (targetAnchor.chi !== undefined) character.chi = targetAnchor.chi;
            if (Array.isArray(targetAnchor.hitches)) character.hitches = [...targetAnchor.hitches];
            character.isDead = false;
            return {
                ok: true,
                survived: true,
                method,
                reloadedFromChronolith: true,
                restoredAnchor: targetAnchor
            };
        }

        const currentChi = Number(character.chi ?? character.storedChi ?? 0);
        const cost = Math.max(1, Math.trunc(Number(chiCost) || 1));
        if (currentChi < cost) {
            return { ok: false, survived: false, error: 'INSUFFICIENT_CHI', availableChi: currentChi, requiredChi: cost };
        }
        if (character.chi !== undefined) character.chi = currentChi - cost;
        else character.storedChi = currentChi - cost;
        character.isDead = false;
        return {
            ok: true,
            survived: true,
            method,
            chiSpent: cost,
            chiRemaining: currentChi - cost
        };
    }

    static resolveCharacterDeath(character, {
        afterlifeType = 'The End',
        deathAction = false,
        ruleSettings = null
    } = {}) {
        if (!isRuleEnabled(ruleSettings, 'deathAndImmortality')) {
            return { ok: false, disabled: true };
        }
        if (!character) return { ok: false, error: 'CHARACTER_REQUIRED' };
        const effectiveAfterlife = AFTERLIFE_TYPES.includes(afterlifeType) ? afterlifeType : 'The End';
        const cosmology = AFTERLIFE_COSMOLOGIES[effectiveAfterlife];

        const chiBurst = Math.max(0, Number(character.chi ?? character.storedChi ?? 0));
        const swayBurst = Math.max(0, Number(character.taoSway ?? 0)) + Math.max(0, Number(character.facetSway ?? 0));
        const rawBurstValue = Math.max(1, Math.round(chiBurst + swayBurst + (deathAction ? 5 : 0)));
        const yarnBurstBoon = T13Boons.getBoonReduced(rawBurstValue);
        const totalYarnBurst = Math.max(1, Math.round(chiBurst + swayBurst * 0.5 + (deathAction ? 5 : 0)));

        character.isDead = cosmology.isDead;
        if (character.chi !== undefined) character.chi = 0;
        if (character.storedChi !== undefined) character.storedChi = 0;

        const newIncarna = cosmology.resultingIncarna || character.incarna || character.formationFacet || 'Nature';
        character.afterlifeState = {
            type: effectiveAfterlife,
            entityType: cosmology.entityType,
            canReturn: cosmology.canReturn,
            retainsMemories: cosmology.retainsMemories,
            resultingIncarna: newIncarna
        };

        const deathWishEffect = deathAction
            ? { failureLevelsAddedToOpposition: Math.max(1, Math.floor(totalYarnBurst / 3)), delayRounds: 1 }
            : null;

        return {
            ok: true,
            afterlifeType: effectiveAfterlife,
            cosmology,
            yarnBurst: totalYarnBurst,
            yarnBurstBoon,
            rawBurstValue,
            resultingIncarna: newIncarna,
            remainedAliveViaSideStep: cosmology.sideStep,
            deathWishEffect
        };
    }
}

export class StyleReserveSystem {
    static prepareCard(character, styleName = 'Elegant', card = { name: '5♠', pips: 5 }, { ruleSettings = null } = {}) {
        if (!isRuleEnabled(ruleSettings, 'styleReserves')) {
            return { ok: false, disabled: true };
        }
        const rule = STYLE_RESERVE_RULES[styleName] || STYLE_RESERVE_RULES.Tactical;
        if (!character.styleReserves) character.styleReserves = {};
        if (!Array.isArray(character.styleReserves[styleName])) character.styleReserves[styleName] = [];
        if (styleName === 'Finesse' && character.styleReserves[styleName].length >= 1) {
            return { ok: false, error: 'FINESSE_RESERVE_MAX_ONE_PREPARED_CARD', styleName };
        }
        character.styleReserves[styleName].push(card);
        return {
            ok: true,
            styleName,
            facet: rule.facet,
            count: character.styleReserves[styleName].length,
            totalPips: character.styleReserves[styleName].reduce((s, c) => s + Number(c?.pips || 0), 0)
        };
    }

    static spendFromReserve(character, styleName = 'Elegant', actionType = 'movement', {
        cardsToPlay = 1,
        prePlanned = true,
        ruleSettings = null
    } = {}) {
        if (!isRuleEnabled(ruleSettings, 'styleReserves')) {
            return { ok: false, disabled: true, totalPips: 0 };
        }
        const rule = STYLE_RESERVE_RULES[styleName];
        if (!rule) return { ok: false, error: 'UNKNOWN_STYLE' };
        if (rule.forbidden.includes(actionType)) {
            return { ok: false, error: 'ACTION_FORBIDDEN_FOR_STYLE', styleName, actionType };
        }
        const requestedCount = Math.max(1, Math.trunc(Number(cardsToPlay) || 1));
        if (requestedCount < (rule.minCardsPerPlay || 1)) {
            return { ok: false, error: 'STYLE_REQUIRES_MORE_CARDS', styleName, minCardsPerPlay: rule.minCardsPerPlay };
        }
        if (requestedCount > (rule.maxCardsPerPlay || Infinity)) {
            return { ok: false, error: 'STYLE_EXCEEDS_MAX_CARDS', styleName, maxCardsPerPlay: rule.maxCardsPerPlay };
        }
        const reserve = character?.styleReserves?.[styleName];
        if (!Array.isArray(reserve) || reserve.length < requestedCount) {
            return { ok: false, error: 'EMPTY_STYLE_RESERVE', styleName };
        }
        const played = reserve.splice(0, requestedCount);
        const bonusPerCard = (rule.bonusDomain.includes(actionType) && (!rule.requiresPrePlanned || prePlanned))
            ? rule.pipBonus
            : 0;
        const basePips = played.reduce((s, c) => s + Number(c?.pips || 0), 0);
        const totalBonus = bonusPerCard * played.length;
        return {
            ok: true,
            styleName,
            actionType,
            cards: played,
            card: played[0],
            bonusPips: totalBonus,
            effectivePips: basePips + totalBonus,
            remaining: reserve.length
        };
    }
}

export class TrophyProgressionSystem {
    static computeTierCosts(descendant = {}) {
        const masterMax = Math.max(1, Number(descendant.masterMaxRoll || 19));
        const subMax = Math.max(0, Number(descendant.subAnnexMaxRoll || 0));
        const edgeTierCost = Math.max(1, Math.round(masterMax + subMax));
        // Canonical rule: Glow Tier Cost is the Boon Value of Edge Tier Cost (Boons.md: e.g. Boon 27 -> Value 216)
        const glowTierCost = Number(T13Boons.getBoonValue(edgeTierCost)) || 0;
        return { edgeTierCost, glowTierCost };
    }

    static infuseChi(descendant, amount = 1, {
        isHero = false,
        isYarnTeller = false,
        desiredEdge = 'Effective',
        ruleSettings = null
    } = {}) {
        if (!isRuleEnabled(ruleSettings, 'trophyEdgeGlowProgression')) {
            return { ok: false, disabled: true };
        }
        if (!descendant || typeof descendant !== 'object') {
            return { ok: false, error: 'DESCENDANT_REQUIRED' };
        }
        const { edgeTierCost, glowTierCost } = this.computeTierCosts(descendant);
        if (!Array.isArray(descendant.edges)) descendant.edges = [];
        if (!Array.isArray(descendant.glows)) descendant.glows = [];

        const prevChi = Number(descendant.storedChi || 0);
        const rawNext = Math.max(0, prevChi + Number(amount || 0));
        const maxAllowed = isYarnTeller ? Infinity : (isHero ? glowTierCost : edgeTierCost);
        const capped = Math.min(rawNext, maxAllowed);
        descendant.storedChi = capped;

        const maxEdgesTotal = Math.max(1, Math.min(9, Math.floor(glowTierCost / Math.max(1, edgeTierCost))));
        if (capped > 0 && descendant.edges.length + descendant.glows.length === 0) {
            descendant.edges.push(desiredEdge || 'Effective');
        }
        if (amount > 0 && isHero && capped >= edgeTierCost && (descendant.edges.length + descendant.glows.length) < maxEdgesTotal) {
            if (!descendant.edges.includes(desiredEdge)) {
                descendant.edges.push(desiredEdge || 'Better');
            }
        }

        if (capped >= glowTierCost && descendant.edges.length > descendant.glows.length) {
            const promoted = descendant.edges.shift();
            if (promoted) descendant.glows.push(promoted);
        } else if (capped < glowTierCost && descendant.glows.length > 0) {
            const demoted = descendant.glows.pop();
            if (demoted) descendant.edges.push(demoted);
        }

        const tier = descendant.glows.length > 0 && isYarnTeller && capped > glowTierCost
            ? 'Artefact'
            : descendant.glows.length > 0 || capped >= glowTierCost || (isHero && descendant.edges.length >= 2)
                ? 'Prize'
                : descendant.storedChi > 0
                    ? 'Trophy'
                    : 'Standard';
        descendant.progressionTier = tier;

        return {
            ok: true,
            tier,
            storedChi: descendant.storedChi,
            edgeTierCost,
            glowTierCost,
            edges: [...descendant.edges],
            glows: [...descendant.glows]
        };
    }
}

const YIN_FACETS = Object.freeze(['Jeer', 'Nature', 'Yonder', 'Quiet', 'Burden', 'Orthodox', 'Enigma', 'Wyrd', 'Miasma', 'Virtue', 'Rook', 'Inertia']);
const YANG_FACETS = Object.freeze(['Awe', 'Craft', 'Dominion', 'Fury', 'Gossamer', 'Heresy', 'Key', 'Liberty', 'Phoenix', 'Sin', 'Trial', 'Zeal']);

export class EmbeddedFacetConflictGrid {
    static generate({ seed = 13, randomOffsetRange = 5, authorOverrides = {}, ruleSettings = null } = {}) {
        if (!isRuleEnabled(ruleSettings, 'embeddedFacetConflicts')) {
            return { ok: false, disabled: true, matrix: {} };
        }
        let state = (Number(seed) || 13) >>> 0;
        const nextRand = () => {
            state = (Math.imul(1664525, state) + 1013904223) >>> 0;
            return state / 4294967296;
        };

        const matrix = {};
        YANG_FACETS.forEach((yang, yi) => {
            matrix[yang] = {};
            YIN_FACETS.forEach((yin, xi) => {
                const directAnti = yi === xi;
                const base = directAnti ? -5 : -2;
                const span = Math.max(0, Math.min(5, Math.trunc(Number(randomOffsetRange) || 0)));
                const variance = span === 0 ? 0 : Math.floor(nextRand() * (span * 2 + 1)) - span;
                const override = authorOverrides?.[`${yang}:${yin}`];
                const raw = override !== undefined ? Number(override) : base + variance;
                matrix[yang][yin] = Math.max(-10, Math.min(10, raw));
            });
        });
        return { ok: true, yinFacets: YIN_FACETS, yangFacets: YANG_FACETS, matrix };
    }
}
