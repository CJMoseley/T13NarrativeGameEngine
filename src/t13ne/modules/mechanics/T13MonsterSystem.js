/**
 * @module Modules/Mechanics/T13MonsterSystem
 * @description Canonical T13 Boon/Value/Score/Draw lookup helpers, all 24 Facet Monster
 * Profiles, the 5 canonical Monster Tiers (Banal, Intrepid, Bold, Monstrous, Twisted) from
 * monsterRules.json, Monster Pool math, and Monstrous Edge/Glow restrictions.
 */

import { isRuleEnabled } from './T13RuleSettings.js';

/**
 * Canonical Boon Table from docs/rules/Boons.md (Boon 1..40, index = Boon).
 */
export const CANONICAL_BOON_TABLE = Object.freeze([
    null,
    { boon: 1, draw: 0.25, score: 0.5, value: 2 },
    { boon: 2, draw: 0.5, score: 1, value: 5 },
    { boon: 3, draw: 0.5, score: 1, value: 8 },
    { boon: 4, draw: 0.5, score: 1, value: 12 },
    { boon: 5, draw: 1, score: 2, value: 16 },
    { boon: 6, draw: 1, score: 2, value: 21 },
    { boon: 7, draw: 1, score: 2, value: 26 },
    { boon: 8, draw: 1, score: 3, value: 32 },
    { boon: 9, draw: 1, score: 3, value: 38 },
    { boon: 10, draw: 1, score: 3, value: 45 },
    { boon: 11, draw: 1, score: 3, value: 51 },
    { boon: 12, draw: 1, score: 4, value: 59 },
    { boon: 13, draw: 1, score: 4, value: 66 },
    { boon: 14, draw: 1, score: 4, value: 74 },
    { boon: 15, draw: 1, score: 4, value: 83 },
    { boon: 16, draw: 2, score: 5, value: 92 },
    { boon: 17, draw: 2, score: 5, value: 101 },
    { boon: 18, draw: 2, score: 5, value: 111 },
    { boon: 19, draw: 2, score: 5, value: 121 },
    { boon: 20, draw: 2, score: 5, value: 131 },
    { boon: 21, draw: 2, score: 6, value: 142 },
    { boon: 22, draw: 2, score: 6, value: 153 },
    { boon: 23, draw: 2, score: 6, value: 165 },
    { boon: 24, draw: 2, score: 6, value: 177 },
    { boon: 25, draw: 2, score: 6, value: 190 },
    { boon: 26, draw: 2, score: 7, value: 203 },
    { boon: 27, draw: 2, score: 7, value: 216 },
    { boon: 28, draw: 2, score: 7, value: 230 },
    { boon: 29, draw: 2, score: 7, value: 244 },
    { boon: 30, draw: 2, score: 7, value: 259 },
    { boon: 31, draw: 2, score: 7, value: 274 },
    { boon: 32, draw: 3, score: 8, value: 289 },
    { boon: 33, draw: 3, score: 8, value: 305 },
    { boon: 34, draw: 3, score: 8, value: 321 },
    { boon: 35, draw: 3, score: 8, value: 338 },
    { boon: 36, draw: 3, score: 8, value: 355 },
    { boon: 37, draw: 3, score: 8, value: 373 },
    { boon: 38, draw: 3, score: 9, value: 391 },
    { boon: 39, draw: 3, score: 9, value: 409 },
    { boon: 40, draw: 3, score: 9, value: 428 },
    { boon: 41, draw: 3, score: 9, value: 448 }
]);

export function boonToValue(boon) {
    const b = Math.max(0, Math.round(Number(boon) || 0));
    if (b === 0) return 0;
    if (b < CANONICAL_BOON_TABLE.length) return CANONICAL_BOON_TABLE[b].value;
    // Smooth quadratic extrapolation above Boon 41 matching Value ~= round(b^1.7 / 1.15)
    return Math.round(448 + ((b - 41) * 20) + Math.pow(b - 41, 1.55));
}

export function valueToBoon(value) {
    const v = Math.max(0, Number(value) || 0);
    if (v <= 0) return 0;
    let best = 1;
    for (let b = 1; b <= 120; b++) {
        const tableVal = boonToValue(b);
        if (tableVal <= v) best = b;
        else {
            const prevDiff = Math.abs(v - boonToValue(best));
            const nextDiff = Math.abs(tableVal - v);
            return nextDiff < prevDiff ? b : best;
        }
    }
    return best;
}

export function boonToScore(boon) {
    const b = Math.max(0, Math.round(Number(boon) || 0));
    if (b === 0) return 0;
    if (b < CANONICAL_BOON_TABLE.length) return CANONICAL_BOON_TABLE[b].score;
    return Math.round(Math.sqrt(boonToValue(b) * 0.22));
}

export function boonToDraw(boon) {
    const b = Math.max(0, Math.round(Number(boon) || 0));
    if (b === 0) return 0;
    if (b < CANONICAL_BOON_TABLE.length) return CANONICAL_BOON_TABLE[b].draw;
    return Math.max(3, Math.floor(boonToScore(b) / 3));
}

export const MONSTER_TIERS = Object.freeze(['Banal', 'Intrepid', 'Bold', 'Monstrous', 'Twisted']);

export function computeMonsterFacetBoon(baseBoon = 13, monsterFacetCount = 1, tier = 'Intrepid', storedTwists = 0) {
    const b = Math.max(1, Math.round(Number(baseBoon) || 13));
    const count = Math.max(1, Math.round(Number(monsterFacetCount) || 1));
    switch (tier) {
        case 'Banal':
            return b + count;
        case 'Intrepid':
            return valueToBoon(boonToValue(b + count) + boonToValue(b));
        case 'Bold':
            return valueToBoon(boonToValue(b) * (1 + count));
        case 'Monstrous':
            return Math.floor(boonToValue(b + count) / 2);
        case 'Twisted':
            return b * (1 + count + Math.max(0, Math.trunc(Number(storedTwists) || 0)));
        default:
            return b + count;
    }
}

export const MONSTER_FACET_PROFILES = Object.freeze({
    Awe: Object.freeze({
        facet: 'Awe',
        monsterType: 'Spirit',
        poolTrigger: 'enter_domain_or_psychosocial_state',
        poolBonusDomain: 'psychosocial_actions',
        physicalActionCost: 1,
        spendRule: 'Add Monster Pool bonus to Psychosocial actions; must spend 1 card from Monster Pool to take a Physical Action.',
        diegeticThreatArchetype: 'sensor_phantom'
    }),
    Burden: Object.freeze({
        facet: 'Burden',
        monsterType: 'Fabricant',
        poolTrigger: 'acquire_or_consume_matter',
        poolBonusDomain: 'mass_and_soak',
        physicalActionCost: 0,
        spendRule: 'Reinforce armor plating, mass drag, or construct physical barriers using Monster Pool cards.',
        diegeticThreatArchetype: 'siege_construct'
    }),
    Craft: Object.freeze({
        facet: 'Craft',
        monsterType: 'Maker',
        poolTrigger: 'fabricate_or_mod_descendant',
        poolBonusDomain: 'technical_and_assembly',
        physicalActionCost: 0,
        spendRule: 'Burn Monster Pool cards to create/summon Spawn or rapid hull patches.',
        diegeticThreatArchetype: 'rogue_fabricator'
    }),
    Dominion: Object.freeze({
        facet: 'Dominion',
        monsterType: 'Horde',
        poolTrigger: 'swarm_unit_arrives_or_regroups',
        poolBonusDomain: 'group_overwhelm',
        physicalActionCost: 0,
        spendRule: 'Pact Descendant Monster pooling similar Facets and Annexes across the swarm.',
        diegeticThreatArchetype: 'transit_swarm'
    }),
    Enigma: Object.freeze({
        facet: 'Enigma',
        monsterType: 'Cryptid',
        poolTrigger: 'observed_or_tracked_from_shadow',
        poolBonusDomain: 'stealth_and_evasion',
        physicalActionCost: 0,
        spendRule: 'Spend Monster Pool cards to break sensor locks and obscure telemetry.',
        diegeticThreatArchetype: 'uncharted_anomaly'
    }),
    Fury: Object.freeze({
        facet: 'Fury',
        monsterType: 'Temperamental',
        poolTrigger: 'provoked_or_damaged',
        poolBonusDomain: 'kinetic_and_sonic_surge',
        physicalActionCost: 0,
        spendRule: 'Embodiment of an Emotion; surges when provoked or experiencing that Emotion.',
        diegeticThreatArchetype: 'volatile_marauder'
    }),
    Gossamer: Object.freeze({
        facet: 'Gossamer',
        monsterType: 'Goon',
        poolTrigger: 'close_quarters_grapple_or_ambush',
        poolBonusDomain: 'restraint_and_drag',
        physicalActionCost: 0,
        spendRule: 'Spend Pool cards to entangle or tether targets in close-quarters.',
        diegeticThreatArchetype: 'tether_skiff'
    }),
    Heresy: Object.freeze({
        facet: 'Heresy',
        monsterType: 'Masker',
        poolTrigger: 'impersonate_or_spoof_identity',
        poolBonusDomain: 'deception_and_spoofing',
        physicalActionCost: 0,
        spendRule: 'Spend Pool cards to mimic friendly beacons or falsify identity.',
        diegeticThreatArchetype: 'decoy_mimic'
    }),
    Inertia: Object.freeze({
        facet: 'Inertia',
        monsterType: 'Inexorable',
        poolTrigger: 'elapsed_round_without_halt',
        poolBonusDomain: 'momentum_and_temporal_lock',
        physicalActionCost: 0,
        spendRule: 'Draws Monster Pool cards every Round in unstoppable motion; resists Chronoliths.',
        diegeticThreatArchetype: 'juggernaut_wake'
    }),
    Jeer: Object.freeze({
        facet: 'Jeer',
        monsterType: 'Mockery',
        poolTrigger: 'humiliate_or_taunt_rival',
        poolBonusDomain: 'distraction_and_psych',
        physicalActionCost: 0,
        spendRule: 'Spend Pool cards to inflict humiliating distraction penalties and false cues.',
        diegeticThreatArchetype: 'comms_saboteur'
    }),
    Key: Object.freeze({
        facet: 'Key',
        monsterType: 'Hunter',
        poolTrigger: 'lock_scent_or_telemetry_trail',
        poolBonusDomain: 'pursuit_and_precision',
        physicalActionCost: 0,
        spendRule: 'Marks prey and adds Monster Pool bonus to tracking and pursuit.',
        diegeticThreatArchetype: 'pursuit_hound'
    }),
    Liberty: Object.freeze({
        facet: 'Liberty',
        monsterType: 'Nightmare',
        poolTrigger: 'target_enters_dream_or_distortion',
        poolBonusDomain: 'spatial_warping',
        physicalActionCost: 0,
        spendRule: 'Distorts Psychosocial/corridor topology and manifests nightmare hazards.',
        diegeticThreatArchetype: 'mirage_wraith'
    }),
    Miasma: Object.freeze({
        facet: 'Miasma',
        monsterType: 'Mutant',
        poolTrigger: 'absorb_hazard_or_radiation',
        poolBonusDomain: 'fouling_and_corrosion',
        physicalActionCost: 0,
        spendRule: 'Vent corrosive plumes that foul coolant intakes and conduit harmonics.',
        diegeticThreatArchetype: 'corrosive_drifter'
    }),
    Nature: Object.freeze({
        facet: 'Nature',
        monsterType: 'Elemental',
        poolTrigger: 'natural_terrain_exposure',
        poolBonusDomain: 'environmental_force',
        physicalActionCost: 0,
        spendRule: 'Channels ambient elemental, plasma, or gravity tides.',
        diegeticThreatArchetype: 'plasma_elemental'
    }),
    Orthodox: Object.freeze({
        facet: 'Orthodox',
        monsterType: 'Tyrant',
        poolTrigger: 'enforce_edict_or_inspection',
        poolBonusDomain: 'command_and_suppression',
        physicalActionCost: 0,
        spendRule: 'Enforces strict edicts and restricts target options.',
        diegeticThreatArchetype: 'blockade_warden'
    }),
    Phoenix: Object.freeze({
        facet: 'Phoenix',
        monsterType: 'Paragon',
        poolTrigger: 'thermal_ignition_or_rebirth',
        poolBonusDomain: 'thermal_surge',
        physicalActionCost: 0,
        spendRule: 'Converts heavy heat or near-destruction into rejuvenating flares.',
        diegeticThreatArchetype: 'solar_phoenix'
    }),
    Quiet: Object.freeze({
        facet: 'Quiet',
        monsterType: 'Hush',
        poolTrigger: 'silence_audio_or_comms',
        poolBonusDomain: 'comms_dampening',
        physicalActionCost: 0,
        spendRule: 'Dampens sound, harmonics, and speech inside aura.',
        diegeticThreatArchetype: 'acoustic_nullifier'
    }),
    Rook: Object.freeze({
        facet: 'Rook',
        monsterType: 'Guardian',
        poolTrigger: 'defend_threshold_or_gate',
        poolBonusDomain: 'barrier_defence',
        physicalActionCost: 0,
        spendRule: 'Automatically discards lowest incoming attack card and guards threshold.',
        diegeticThreatArchetype: 'gate_sentinel'
    }),
    Sin: Object.freeze({
        facet: 'Sin',
        monsterType: 'Villain',
        poolTrigger: 'exploit_desire_or_debt',
        poolBonusDomain: 'coercion_and_bribery',
        physicalActionCost: 0,
        spendRule: 'Exploits Hitches and coercive leverage at extreme Stakes.',
        diegeticThreatArchetype: 'syndicate_enforcer'
    }),
    Trial: Object.freeze({
        facet: 'Trial',
        monsterType: 'Killer',
        poolTrigger: 'escalate_stakes_to_lethal',
        poolBonusDomain: 'ordnance_and_intercept',
        physicalActionCost: 0,
        spendRule: 'Escalates Stakes toward High/Extreme and locks lethal trajectories.',
        diegeticThreatArchetype: 'hunter_killer_rig'
    }),
    Virtue: Object.freeze({
        facet: 'Virtue',
        monsterType: 'Friendly',
        poolTrigger: 'aid_allied_survivor',
        poolBonusDomain: 'escort_and_stabilization',
        physicalActionCost: 0,
        spendRule: 'Spend Pool cards to shield escorted allies or stabilize crises.',
        diegeticThreatArchetype: 'escort_custodian'
    }),
    Wyrd: Object.freeze({
        facet: 'Wyrd',
        monsterType: 'Doom-weaver',
        poolTrigger: 'anomaly_convergence',
        poolBonusDomain: 'probability_twist',
        physicalActionCost: 0,
        spendRule: 'Weaves Yarn/Twists directly into upcoming obstacles.',
        diegeticThreatArchetype: 'anomaly_weaver'
    }),
    Yonder: Object.freeze({
        facet: 'Yonder',
        monsterType: 'Alien',
        poolTrigger: 'deep_void_transit',
        poolBonusDomain: 'void_scale_projection',
        physicalActionCost: 0,
        spendRule: 'Projects hyper-spatial scale across Locations and corridors.',
        diegeticThreatArchetype: 'void_leviathan'
    }),
    Zeal: Object.freeze({
        facet: 'Zeal',
        monsterType: 'Celestial',
        poolTrigger: 'high_velocity_devotion',
        poolBonusDomain: 'drive_pursuit',
        physicalActionCost: 0,
        spendRule: 'Channels pure conviction and speed.',
        diegeticThreatArchetype: 'celestial_lance'
    })
});

export const MONSTER_FACET_NAMES = Object.freeze(Object.keys(MONSTER_FACET_PROFILES));

export class MonsterPoolManager {
    constructor() {
        this.pools = new Map();
    }

    _ensureState(entity, tier = 'Intrepid') {
        const id = entity?.id || entity?.name || 'anon-monster';
        if (!this.pools.has(id)) {
            this.pools.set(id, {
                entityId: id,
                monsterTier: MONSTER_TIERS.includes(entity?.monsterTier || tier) ? (entity?.monsterTier || tier) : 'Intrepid',
                monsterFacets: new Set(),
                restrictedCap: null,
                cards: []
            });
        }
        return this.pools.get(id);
    }

    attachMonsterFacet(entity, facetName, {
        monsterTier = 'Intrepid',
        baseBoon = 13,
        storedTwists = 0,
        restrictedCap = null,
        ruleSettings = null
    } = {}) {
        if (!isRuleEnabled(ruleSettings, 'monsterFacetsAndPools')) {
            return { ok: false, disabled: true, reason: 'RULE_DISABLED_monsterFacetsAndPools' };
        }
        const profile = MONSTER_FACET_PROFILES[facetName];
        if (!profile) return { ok: false, error: 'UNKNOWN_FACET' };

        const state = this._ensureState(entity, monsterTier);
        if (MONSTER_TIERS.includes(monsterTier)) state.monsterTier = monsterTier;
        state.monsterFacets.add(facetName);
        if (restrictedCap !== null && restrictedCap !== undefined && Number.isFinite(Number(restrictedCap))) {
            state.restrictedCap = Math.max(1, Math.trunc(Number(restrictedCap)));
        }
        entity?.facetweb?.setMonsterFacet?.(facetName, true);
        if (entity) {
            entity.isMonster = true;
            entity.monsterTier = state.monsterTier;
            if (!Array.isArray(entity.monsterFacets)) entity.monsterFacets = [];
            if (!entity.monsterFacets.includes(facetName)) entity.monsterFacets.push(facetName);
        }

        const effectiveBoon = computeMonsterFacetBoon(baseBoon, state.monsterFacets.size, state.monsterTier, storedTwists);
        return {
            ok: true,
            profile,
            monsterTier: state.monsterTier,
            effectiveBoon,
            poolCount: state.cards.length
        };
    }

    triggerPoolDraw(entity, triggerEvent, drawnCards = [], { ruleSettings = null } = {}) {
        if (!isRuleEnabled(ruleSettings, 'monsterFacetsAndPools')) {
            return { ok: false, disabled: true, added: 0, poolSize: 0 };
        }
        const state = this._ensureState(entity);
        if (state.monsterFacets.size === 0 && Array.isArray(entity?.monsterFacets)) {
            for (const f of entity.monsterFacets) state.monsterFacets.add(f);
        }

        const incoming = Array.isArray(drawnCards) && drawnCards.length > 0
            ? drawnCards
            : [{ name: 'Monster Draw', pips: 6, trigger: triggerEvent || 'domain' }];

        // Banal Monster Pool rules limit draw to 1 card from 1 Monster Facet per trigger
        const drawCap = state.monsterTier === 'Banal' ? 1 : incoming.length;
        let added = 0;
        for (const card of incoming.slice(0, drawCap)) {
            if (state.restrictedCap !== null && state.cards.length >= state.restrictedCap) break;
            state.cards.push(card);
            added++;
        }

        return {
            ok: true,
            triggerEvent,
            monsterTier: state.monsterTier,
            added,
            poolSize: state.cards.length
        };
    }

    /**
     * Computes canonical Monster Pool Bonus strictly per monsterRules.json:
     * - Banal: Monster Pool Size Reduced (boonToScore(poolSize)) added to Action; max 1 bonus
     * - Intrepid: Monster Pool Size Reduced (boonToScore(poolSize)) added to Score/Pips
     * - Bold: Full Monster Pool Size (cards.length) added to Score/Pips
     * - Monstrous / Twisted: Full Monster Pool Size (cards.length) added as **Success Levels**!
     */
    getMonsterPoolBonus(entity, domain = null, { ruleSettings = null } = {}) {
        if (!isRuleEnabled(ruleSettings, 'monsterFacetsAndPools')) {
            return { enabled: false, poolSize: 0, bonusType: 'none', bonusScore: 0, bonusSuccessLevels: 0, matchingFacets: [] };
        }
        const state = this._ensureState(entity);
        const matchingFacets = [];
        for (const facetName of state.monsterFacets) {
            const prof = MONSTER_FACET_PROFILES[facetName];
            if (!domain || prof?.poolBonusDomain === domain) {
                matchingFacets.push(facetName);
            }
        }
        const poolSize = state.cards.length;
        const tier = state.monsterTier;
        if (tier === 'Monstrous' || tier === 'Twisted') {
            return {
                enabled: true,
                monsterTier: tier,
                poolSize,
                bonusType: 'success_levels',
                bonusScore: 0,
                bonusSuccessLevels: poolSize,
                matchingFacets
            };
        }
        if (tier === 'Bold') {
            return {
                enabled: true,
                monsterTier: tier,
                poolSize,
                bonusType: 'score_or_pips',
                bonusScore: poolSize,
                bonusSuccessLevels: 0,
                matchingFacets
            };
        }
        // Banal & Intrepid add Pool Size Reduced (Score of Pool Size as Boon)
        return {
            enabled: true,
            monsterTier: tier,
            poolSize,
            bonusType: 'score_or_pips',
            bonusScore: poolSize === 0 ? 0 : boonToScore(poolSize),
            bonusSuccessLevels: 0,
            maxSimultaneousBonuses: tier === 'Banal' ? 1 : null,
            matchingFacets
        };
    }

    spendMonsterPool(entity, count = 1, reason = 'Monster Pool Action', { ruleSettings = null } = {}) {
        if (!isRuleEnabled(ruleSettings, 'monsterFacetsAndPools')) {
            return { ok: true, disabled: true, spent: 0, remaining: 0 };
        }
        const state = this._ensureState(entity);
        const need = Math.max(0, Math.trunc(Number(count) || 0));
        if (state.cards.length < need) {
            return { ok: false, error: 'INSUFFICIENT_MONSTER_POOL', need, remaining: state.cards.length, reason };
        }
        const removed = state.cards.splice(0, need);
        return { ok: true, spent: removed.length, remaining: state.cards.length, reason };
    }

    applyMonstrousEdge(entity, descendant, { isGlow = false, ruleSettings = null } = {}) {
        if (!isRuleEnabled(ruleSettings, 'monsterFacetsAndPools')) {
            return { ok: false, disabled: true };
        }
        const rootFacet = descendant?.tags?.facets?.[0] || descendant?.masterAnnex?.rootFacet || 'Nature';
        const channelFacet = descendant?.tags?.facets?.[1] || descendant?.masterAnnex?.channelFacet || rootFacet;
        const edgeTierCost = Number(descendant?.edgeTierCost || 13);
        const cap = isGlow ? null : Math.max(1, boonToScore(edgeTierCost));

        const res1 = this.attachMonsterFacet(entity, channelFacet, {
            monsterTier: isGlow ? 'Monstrous' : 'Intrepid',
            restrictedCap: cap,
            ruleSettings
        });
        let res2 = null;
        if (isGlow && rootFacet !== channelFacet) {
            res2 = this.attachMonsterFacet(entity, rootFacet, {
                monsterTier: 'Monstrous',
                restrictedCap: null,
                ruleSettings
            });
        }
        return {
            ok: true,
            isGlow,
            restrictedCap: cap,
            grantedFacets: [channelFacet, ...(res2?.ok ? [rootFacet] : [])],
            primaryResult: res1
        };
    }

    getState(entity) {
        const state = this._ensureState(entity);
        return {
            entityId: state.entityId,
            monsterTier: state.monsterTier,
            monsterFacets: Array.from(state.monsterFacets),
            restrictedCap: state.restrictedCap,
            poolSize: state.cards.length
        };
    }
}

export default new MonsterPoolManager();
