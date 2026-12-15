/**
 * @module Games/WormholeRacers/WormholeCombatAndMotionEngine
 * @description Silent, auto-maximizing T13 Ordeal engine for Wormhole Racers movement
 * cadence and hybrid ship-to-ship combat (Shield Passive Soak -> Hull Soak ->
 * Called-Shot / Regional / Attack-Affinity Subsystem Wounds).
 *
 * Cards are drawn and played internally for maximum effect without surfacing card,
 * deck, or tabletop UI to the player.
 */

import {
    buildStandardSessionDeck,
    summonWoundForStakes,
    WOUND_LEVELS
} from '../../modules/systems/T13SessionRules.js';
import {
    resolveSuitDefenseEffect,
    normalizeCardMeta
} from '../../modules/mechanics/T13CardPlayRules.js';
import {
    calculateSizeShift,
    evaluateAnnexUnderWounds
} from '../../modules/mechanics/T13AnnexRules.js';
import T13Boons from '../../modules/mechanics/t13ne-boon.js';
import { getFacetAttack } from '../../modules/codex/CodexData.js';

const PENETRATING_ATTACKS = new Set(['Jab', 'Slash', 'Erode', 'Curse']);

const WOUND_HP_DAMAGE = Object.freeze({
    0: 0,
    1: 6,   // Distract
    2: 14,  // Flesh
    3: 26,  // Maiming
    4: 42,  // Crippling
    5: 62,  // Mortal
    6: 85,  // Carnage
    7: 100  // Carnage+
});

const SYSTEM_ALIASES = Object.freeze({
    engine: ['vortex-drive', 'engine', 'thrusters'],
    'vortex-drive': ['vortex-drive', 'engine', 'thrusters'],
    drive: ['vortex-drive', 'engine', 'thrusters'],
    thrusters: ['thrusters', 'vortex-drive', 'engine'],
    shield: ['shield'],
    shields: ['shield'],
    weapon: ['weapon'],
    weapons: ['weapon'],
    turret: ['weapon'],
    power: ['power-plant'],
    'power-plant': ['power-plant'],
    reactor: ['power-plant'],
    wiring: ['wiring'],
    conduit: ['wiring'],
    sensors: ['sensors'],
    sensor: ['sensors'],
    cockpit: ['cockpit'],
    helm: ['cockpit'],
    hull: ['fuselage'],
    fuselage: ['fuselage']
});

const EXPOSED_SYSTEM_USAGES = new Set(['vortex-drive', 'engine', 'thrusters', 'weapon', 'sensors', 'shield']);

const REGION_USAGE_MAP = Object.freeze({
    aft: ['vortex-drive', 'engine', 'thrusters'],
    fore: ['cockpit', 'sensors'],
    dorsal: ['weapon', 'shield'],
    core: ['power-plant', 'wiring', 'fuselage']
});

function hashSeed(seed) {
    if (typeof seed === 'number' && Number.isFinite(seed)) return Math.trunc(seed) >>> 0;
    const str = String(seed ?? 'wormhole-ordeal');
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function createMulberry32(seed) {
    let a = hashSeed(seed) || 1;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function toDiegeticCondition(comp) {
    if (!comp) return 'Offline';
    const max = Math.max(1, Number(comp.maxHp) || 100);
    const ratio = Math.max(0, Number(comp.hp ?? max)) / max;
    if (ratio >= 0.99) return 'Nominal';
    if (ratio >= 0.75) return 'Scratched';
    if (ratio >= 0.45) return 'Damaged';
    if (ratio > 0) return 'Critical';
    return 'Offline';
}

function updateComponentHealthState(comp) {
    const max = Math.max(1, Number(comp.maxHp) || 100);
    const ratio = Math.max(0, Number(comp.hp ?? max)) / max;
    if (ratio >= 0.99) {
        comp.descendantState = 'Pristine';
        comp.activeWoundLevel = 'None';
    } else if (ratio >= 0.75) {
        comp.descendantState = 'Like New';
        comp.activeWoundLevel = 'Flesh';
    } else if (ratio >= 0.5) {
        comp.descendantState = 'Dirty';
        comp.activeWoundLevel = 'Maim';
    } else if (ratio >= 0.2) {
        comp.descendantState = 'Battered';
        comp.activeWoundLevel = 'Crippling';
    } else {
        comp.descendantState = 'Junk';
        comp.activeWoundLevel = 'Mortal';
    }
}

/**
 * Deterministic, silent T13 Ordeal Pool that auto-maximizes draws and plays
 * without rendering cards anywhere.
 */
export class SilentOrdealPool {
    constructor({ seed = 'wormhole-ordeal', maxPool = 7 } = {}) {
        this._rng = createMulberry32(seed);
        this.maxPool = Math.max(3, Math.trunc(Number(maxPool) || 7));
        this.drawPile = [];
        this.discardPile = [];
        this.hand = [];
        this.totalDraws = 0;
        this.totalPlays = 0;
        this._refillDeck();
    }

    _refillDeck() {
        const cards = this.discardPile.length > 0
            ? this.discardPile.splice(0, this.discardPile.length)
            : buildStandardSessionDeck(1);
        for (let i = cards.length - 1; i > 0; i--) {
            const j = Math.floor(this._rng() * (i + 1));
            [cards[i], cards[j]] = [cards[j], cards[i]];
        }
        this.drawPile.push(...cards);
    }

    /** Draws `count` cards into `hand`, shedding lowest-pip cards above `maxPool`. */
    draw(count = 1) {
        const n = Math.max(0, Math.trunc(Number(count) || 0));
        const drawn = [];
        for (let i = 0; i < n; i++) {
            if (this.drawPile.length === 0) this._refillDeck();
            if (this.drawPile.length === 0) break;
            const card = this.drawPile.shift();
            this.hand.push(card);
            drawn.push(card);
            this.totalDraws++;
        }
        while (this.hand.length > this.maxPool) {
            let lowIdx = 0;
            for (let i = 1; i < this.hand.length; i++) {
                if (this.hand[i].pips < this.hand[lowIdx].pips) lowIdx = i;
            }
            const [shed] = this.hand.splice(lowIdx, 1);
            this.discardPile.push(shed);
        }
        return drawn;
    }

    /** Convenience method to draw a single card (or `null` if empty). */
    drawCard() {
        return this.draw(1)[0] || null;
    }

    /**
     * Automatically selects and plays the highest-scoring `playCount` cards from `hand`.
     */
    playBestCards({ playCount = 1, trumpSuit = null, extraPipsFn = null } = {}) {
        const count = Math.min(this.hand.length, Math.max(0, Math.trunc(Number(playCount) || 1)));
        if (count === 0) return { playedCards: [], totalPips: 0, limitPips: 0 };

        const scored = this.hand.map((card, index) => {
            const meta = normalizeCardMeta(card);
            const trumpBonus = trumpSuit && (meta.suit === trumpSuit || meta.suit === 'Wildcard') ? 2 : 0;
            const extra = typeof extraPipsFn === 'function' ? (Number(extraPipsFn(card)) || 0) : 0;
            return { card, index, effectivePips: meta.pips + trumpBonus + extra, basePips: meta.pips };
        });
        scored.sort((a, b) => b.effectivePips - a.effectivePips);

        const chosen = scored.slice(0, count);
        const chosenIndices = new Set(chosen.map(c => c.index));
        const nextHand = [];
        for (let i = 0; i < this.hand.length; i++) {
            if (chosenIndices.has(i)) this.discardPile.push(this.hand[i]);
            else nextHand.push(this.hand[i]);
        }
        this.hand = nextHand;
        this.totalPlays += chosen.length;

        const playedCards = chosen.map(c => ({ ...c.card, effectivePips: c.effectivePips }));
        const totalPips = chosen.reduce((s, c) => s + c.effectivePips, 0);
        const limitPips = chosen.reduce((m, c) => Math.max(m, c.effectivePips), 0);
        return { playedCards, totalPips, limitPips };
    }

    /**
     * Automatically chooses up to `passivePlay` Soak cards from `hand` to minimize damage:
     * exact Pip+Suit match first, then lowest Stalling card above attack, else lowest Soak card.
     */
    selectBestSoakCards({ attackCards = [], passivePlay = 2, minSoak = 4, maxSoak = 14 } = {}) {
        const soakable = attackCards.filter(c => {
            const p = c.effectivePips ?? c.pips ?? 0;
            return p >= minSoak && p <= maxSoak;
        });
        if (!soakable.length || !this.hand.length || passivePlay <= 0) return [];

        const chosen = [];
        const usedIds = new Set();

        const defPips = (c) => (c.pips || 0) + (c.suit === 'Clubs' || c.suit === 'Wildcard' ? 2 : 0);

        // 1. Exact Pip+Suit matches (or Wildcard)
        for (const atk of soakable) {
            if (chosen.length >= passivePlay) break;
            const atkPips = atk.effectivePips ?? atk.pips ?? 0;
            const match = this.hand.find(c => !usedIds.has(c.id) && (
                c.suit === 'Wildcard' || (c.suit === atk.suit && c.pips === atkPips)
            ));
            if (match) {
                usedIds.add(match.id);
                chosen.push(match);
            }
        }

        // 2. Highest soak card able to Stall remaining soakable attacks
        if (chosen.length < passivePlay) {
            const highestAtk = Math.max(...soakable.map(a => a.effectivePips ?? a.pips ?? 0));
            const stallCandidates = this.hand
                .filter(c => !usedIds.has(c.id) && defPips(c) > highestAtk)
                .sort((a, b) => defPips(a) - defPips(b));
            for (const cand of stallCandidates) {
                if (chosen.length >= passivePlay) break;
                usedIds.add(cand.id);
                chosen.push(cand);
            }
        }

        // 3. Lowest remaining cards so reduced pass-through copies carry minimal Pips
        if (chosen.length < passivePlay) {
            const lowCandidates = this.hand
                .filter(c => !usedIds.has(c.id))
                .sort((a, b) => a.pips - b.pips);
            for (const cand of lowCandidates) {
                if (chosen.length >= passivePlay) break;
                usedIds.add(cand.id);
                chosen.push(cand);
            }
        }

        this.hand = this.hand.filter(c => !usedIds.has(c.id));
        this.discardPile.push(...chosen);
        this.totalPlays += chosen.length;
        return chosen;
    }
}

const DEFAULT_DRIVE_ANNEX = Object.freeze({
    type: 'Talent',
    rootFacet: 'Zeal',
    channelFacet: 'Yonder',
    tangleFacet: 'Zeal',
    umbralFacets: ['Phoenix'],
    nimbedFacets: ['Zeal']
});

/**
 * Draws and auto-maximizes Diamonds-trump Movement cards using the Drive Annex's
 * canonical Wound state (`evaluateAnnexUnderWounds` — Maims cut Proficiencies/Draw,
 * Flesh Wounds discard cards, Distracts cost Pips, Crippling+ disables the Annex
 * so only minimal backup maneuvering remains).
 */
export function resolveSilentMovementDraw(pool, { driveComponent = null } = {}) {
    const activePool = pool instanceof SilentOrdealPool ? pool : new SilentOrdealPool();
    const driveAnnex = driveComponent?.masterAnnex || DEFAULT_DRIVE_ANNEX;
    const annexState = evaluateAnnexUnderWounds(driveAnnex, driveComponent?.wounds || []);

    let drawnCount = 0;
    let play;
    if (annexState.disabled) {
        // Crippled/Mortal Drive Annex cannot draw or play Ordeal cards (fallback thrusters yield minimal Score Pips)
        play = { playedCards: [], totalPips: 3, limitPips: 3 };
    } else {
        drawnCount = Math.min(5, Math.max(1, annexState.draw));
        activePool.draw(drawnCount);

        // Flesh / Festering Wounds discard 1 lowest/random card per Wound from the Ordeal Pool
        for (let i = 0; i < annexState.fleshCardDrain && activePool.hand.length > 0; i++) {
            const dropped = activePool.hand.shift();
            if (dropped) activePool.discardPile.push(dropped);
        }

        const effectivePlay = Math.min(Math.max(1, annexState.play), activePool.hand.length);
        play = activePool.playBestCards({
            playCount: effectivePlay,
            trumpSuit: 'Diamonds'
        });
    }

    const effectiveTotalPips = Math.max(0, play.totalPips - annexState.distractPipDrain);
    // Center around 10.5 Pips (typical 1-card maximized Talent drive):
    // - Healthy Talent (~8-17 Pips) -> ~[0.96, 1.11]
    // - Higher-Draw Power Drive (~18-30 Pips) -> up to 1.24
    // - Disabled/Wounded Drive (0-6 Pips) -> ~[0.83, 0.93]
    const normalized = Math.max(-1.2, Math.min(1.1, (effectiveTotalPips - 10.5) / 14));
    const driveCadenceFactor = Number(Math.max(0.75, Math.min(1.24, 1.0 + normalized * 0.22)).toFixed(4));

    return {
        driveCadenceFactor,
        annexDisabled: annexState.disabled,
        effectiveBoon: annexState.boon,
        effectiveDraw: annexState.draw,
        _internal: {
            drawnCount,
            playedCards: play.playedCards,
            totalPips: effectiveTotalPips,
            annexState
        }
    };
}

/**
 * Hybrid subsystem target resolver: Called Shot (`targetSystem`) > 3D region (`hitRegion`/`hitPosition`)
 * > Attack affinity (`Quash` -> shield, `Overload`/`Crash` -> power/wiring/drive).
 */
export function selectTargetComponent(targetShip, {
    targetSystem = null,
    hitRegion = null,
    hitPosition = null,
    attackName = null
} = {}) {
    const comps = Array.isArray(targetShip?.components) ? targetShip.components : [];
    if (!comps.length) return null;

    const findHealthyOrAny = (usages) => {
        for (const u of usages) {
            const healthy = comps.find(c => c.usage === u && (c.hp ?? c.maxHp ?? 100) > 0);
            if (healthy) return healthy;
        }
        for (const u of usages) {
            const any = comps.find(c => c.usage === u);
            if (any) return any;
        }
        return null;
    };

    if (targetSystem) {
        const key = String(targetSystem).trim().toLowerCase();
        const usages = SYSTEM_ALIASES[key] || [key];
        const byUsage = findHealthyOrAny(usages);
        if (byUsage) return byUsage;
        const byId = comps.find(c => c.id === targetSystem || c.instanceID === targetSystem);
        if (byId) return byId;
    }

    if (hitPosition && Number.isFinite(hitPosition.x) && Number.isFinite(hitPosition.z)) {
        let best = null;
        let bestDistSq = Infinity;
        for (const c of comps) {
            const pos = c.position || { x: 0, y: 0, z: 0 };
            const dx = (pos.x || 0) - hitPosition.x;
            const dy = (pos.y || 0) - (hitPosition.y || 0);
            const dz = (pos.z || 0) - hitPosition.z;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < bestDistSq) {
                bestDistSq = d2;
                best = c;
            }
        }
        if (best) return best;
    }

    if (hitRegion) {
        const usages = REGION_USAGE_MAP[String(hitRegion).trim().toLowerCase()];
        if (usages) {
            const regional = findHealthyOrAny(usages);
            if (regional) return regional;
        }
    }

    if (attackName === 'Quash') {
        return findHealthyOrAny(['shield', 'weapon']) || comps[0];
    }
    if (attackName === 'Overload' || attackName === 'Crash') {
        return findHealthyOrAny(['power-plant', 'wiring', 'vortex-drive', 'sensors']) || comps[0];
    }
    return findHealthyOrAny(['fuselage', 'vortex-drive', 'power-plant']) || comps[0];
}

function applyWoundToComponent(comp, { stakes, cards, totalPips, damageType, woundLevelBoost = 0, idPrefix = 'wound' }) {
    if (!comp || (!cards.length && totalPips <= 0)) {
        return { wound: null, hpLoss: 0 };
    }
    const maxPips = cards.length ? Math.max(...cards.map(c => c.effectivePips ?? c.pips ?? 0)) : totalPips;
    const summary = summonWoundForStakes({
        stakes,
        cards: cards.map(c => ({ ...c, pips: c.effectivePips ?? c.pips ?? 0 })),
        totalPips,
        limitPips: maxPips
    });
    const finalLevel = Math.min(7, Math.max(1, summary.level + woundLevelBoost));
    const woundSpec = WOUND_LEVELS[finalLevel] || WOUND_LEVELS[summary.level];
    const hpLoss = WOUND_HP_DAMAGE[finalLevel] ?? 10;

    const maxHp = Math.max(1, Number(comp.maxHp) || 100);
    comp.maxHp = maxHp;
    comp.hp = Math.max(0, Math.round((Number(comp.hp ?? maxHp) - hpLoss) * 100) / 100);
    updateComponentHealthState(comp);

    const wound = {
        id: `${idPrefix}-${comp.id}-${(comp.wounds?.length || 0) + 1}`,
        targetType: 'descendant',
        targetId: comp.instanceID || comp.id,
        level: finalLevel,
        name: woundSpec?.name || summary.name,
        pips: totalPips,
        stakes,
        freshness: 'Fresh',
        damageType: damageType || 'Physical'
    };
    if (!Array.isArray(comp.wounds)) comp.wounds = [];
    comp.wounds.push(wound);
    return { wound, hpLoss };
}

/**
 * Resolves a complete silent T13 weapon attack against another ship:
 * Attack cards (auto-maximized) -> Shield Passive Soak -> Hull Soak -> Target Component Wound.
 */
export function resolveShipWeaponAttack({
    attackerShip = {},
    attackerPool = null,
    weaponComponent = null,
    targetShip = {},
    targetPool = null,
    targetFlight = null,
    targetInterior = null,
    wormholeEnv = null,
    targetSystem = null,
    hitRegion = null,
    hitPosition = null,
    rangeMeters = 60,
    stakes = 'High',
    ordealBridge = null
} = {}) {
    const atkPool = attackerPool instanceof SilentOrdealPool
        ? attackerPool
        : new SilentOrdealPool({ seed: `${attackerShip?.id || 'atk'}-combat` });
    const defPool = targetPool instanceof SilentOrdealPool
        ? targetPool
        : new SilentOrdealPool({ seed: `${targetShip?.id || 'def'}-combat` });

    const annex = weaponComponent?.annex || {};
    const weaponState = evaluateAnnexUnderWounds(weaponComponent?.masterAnnex || {
        type: annex.type || 'Talent',
        rootFacet: annex.root || 'Trial',
        channelFacet: annex.channel || 'Key',
        tangleFacet: annex.tangle || annex.root || 'Trial',
        umbralFacets: annex.umbrals || [],
        nimbedFacets: annex.nimbeds || []
    }, weaponComponent?.wounds || []);

    const attackName = annex.attack || getFacetAttack('Key')?.attack || 'Jab';
    const isPenetrating = PENETRATING_ATTACKS.has(attackName);
    const activeNimbeds = weaponState.effectiveAnnex?.nimbedFacets || [];
    const yonderNimbeds = activeNimbeds.filter(f => f === 'Yonder').length;
    const phoenixNimbeds = activeNimbeds.filter(f => f === 'Phoenix').length;

    if (weaponState.disabled) {
        return {
            ok: true,
            hit: false,
            weaponDisabled: true,
            weaponId: weaponComponent?.weaponCatalogId || weaponComponent?.id || null,
            attackType: attackName,
            targetSystem,
            targetComponentId: null,
            targetComponentUsage: null,
            shieldAbsorbedRatio: 0,
            shieldCondition: toDiegeticCondition(targetShip?.components?.find(c => c.usage === 'shield')),
            penetrated: false,
            subsystemDamaged: false,
            componentCondition: null,
            componentHp: null,
            componentMaxHp: null,
            displacementImpulse: 0,
            harmonyImpact: 0,
            _internalOrdealTrace: { weaponState }
        };
    }

    const weaponDraw = Math.max(1, Math.min(5, weaponState.draw));
    const playCount = Math.max(1, weaponState.play);
    atkPool.draw(weaponDraw);
    for (let i = 0; i < weaponState.fleshCardDrain && atkPool.hand.length > 0; i++) {
        const dropped = atkPool.hand.shift();
        if (dropped) atkPool.discardPile.push(dropped);
    }

    const play = atkPool.playBestCards({
        playCount,
        trumpSuit: 'Spades',
        extraPipsFn: (card) => (phoenixNimbeds >= 2 && card.suit === 'Hearts' ? 4 : 0)
    });

    // Range & Precision Difficulty + Size Shift + active Distract Wound Pip drain
    const rangeDivisor = yonderNimbeds >= 2 ? 13 : (yonderNimbeds >= 1 ? 4 : 1);
    const rangeCost = Math.floor(Math.max(0, Number(rangeMeters) || 0) / (30 * rangeDivisor));
    const precisionCost = targetSystem ? 2 : 0;
    const sizeShift = calculateSizeShift(attackerShip?.size ?? 3, targetShip?.size ?? 3);
    const netAttackPips = play.totalPips - rangeCost - precisionCost - weaponState.distractPipDrain + sizeShift.pipShift;

    if (netAttackPips <= 0 || !play.playedCards.length) {
        return {
            ok: true,
            hit: false,
            weaponId: weaponComponent?.weaponCatalogId || weaponComponent?.id || null,
            attackType: attackName,
            targetSystem,
            targetComponentId: null,
            targetComponentUsage: null,
            shieldAbsorbedRatio: 0,
            shieldCondition: toDiegeticCondition(targetShip?.components?.find(c => c.usage === 'shield')),
            penetrated: false,
            subsystemDamaged: false,
            componentCondition: null,
            componentHp: null,
            componentMaxHp: null,
            displacementImpulse: 0,
            harmonyImpact: 0,
            _internalOrdealTrace: {
                attackCards: play.playedCards,
                netAttackPips,
                rangeCost,
                precisionCost
            }
        };
    }

    // Deduct Range/Precision cost cleanly from lowest-effective attack cards before shield soak
    let remainingCost = Math.max(0, rangeCost + precisionCost - sizeShift.pipShift);
    const activeAttackCards = play.playedCards.map(c => ({ ...c, currentPips: c.effectivePips }));
    for (let i = activeAttackCards.length - 1; i >= 0 && remainingCost > 0; i--) {
        const deduct = Math.min(remainingCost, activeAttackCards[i].currentPips - 1);
        if (deduct > 0) {
            activeAttackCards[i].currentPips -= deduct;
            remainingCost -= deduct;
        }
    }

    const penetrationPool = isPenetrating
        ? activeAttackCards.reduce((s, c) => s + (Number(T13Boons.getBoonReduced(c.currentPips)) || 0), 0)
        : 0;
    let remainingPen = penetrationPool;

    // Layer 1: Shield Passive Soak (Rook Incarna grants Passive Rook Nimbed; Wounds degrade via Annex)
    const shieldComp = (targetShip?.components || []).find(c => c.usage === 'shield');
    const shieldState = shieldComp
        ? evaluateAnnexUnderWounds(shieldComp.masterAnnex || {
            type: 'Talent',
            rootFacet: 'Rook',
            channelFacet: 'Rook',
            tangleFacet: 'Rook',
            umbralFacets: ['Phoenix'],
            nimbedFacets: ['Rook']
        }, shieldComp.wounds || [])
        : { disabled: true, draw: 0, play: 0, fleshCardDrain: 0 };
    const shieldActive = Boolean(shieldComp && !shieldState.disabled && (shieldComp.hp ?? shieldComp.maxHp ?? 100) > 0);
    let shieldAbsorbedCards = [];
    let leakThroughCards = [];
    let stalledCount = 0;

    if (shieldActive) {
        const minSoak = 4;
        const maxSoak = 14;
        const passivePlay = shieldComp.passiveDefence !== false
            ? Math.max(1, shieldState.play)
            : 1;

        defPool.draw(Math.max(1, shieldState.draw));
        for (let i = 0; i < shieldState.fleshCardDrain && defPool.hand.length > 0; i++) {
            const dropped = defPool.hand.shift();
            if (dropped) defPool.discardPile.push(dropped);
        }
        const soakCards = defPool.selectBestSoakCards({
            attackCards: activeAttackCards.map(c => ({ ...c, effectivePips: c.currentPips })),
            passivePlay,
            minSoak,
            maxSoak
        });

        // Pair each attack card with Shield Soak cards cleanly
        let soakIdx = 0;
        for (const atk of activeAttackCards) {
            const p = atk.currentPips;
            if (p < minSoak || p > maxSoak) {
                leakThroughCards.push({ ...atk, effectivePips: p });
                continue;
            }
            const soakCard = soakCards[soakIdx] || null;
            if (!soakCard) {
                leakThroughCards.push({ ...atk, effectivePips: p });
                continue;
            }

            if (soakCard.suit === 'Wildcard' || (soakCard.suit === atk.suit && soakCard.pips === atk.pips)) {
                resolveSuitDefenseEffect(soakCard.suit, 'Soak', { attackCards: [atk], defenseCards: [soakCard] });
                shieldAbsorbedCards.push({ ...atk, effectivePips: Math.ceil(p * 0.5) });
                soakIdx++;
                continue;
            }

            const defPips = soakCard.pips + (soakCard.suit === 'Clubs' ? 2 : 0);
            if (defPips > p) {
                stalledCount++;
                shieldAbsorbedCards.push({ ...atk, effectivePips: Math.max(2, Math.floor(p * 0.65)) });
                soakIdx++;
            } else {
                // Shield absorbs the original high card; a reduced copy (+ partial Penetration Pips) passes through
                shieldAbsorbedCards.push({ ...atk, effectivePips: p });
                const penBoost = remainingPen > 0 ? Math.min(remainingPen, Math.max(1, p - soakCard.pips)) : 0;
                remainingPen -= penBoost;
                const passedPips = Math.min(p, soakCard.pips + penBoost);
                leakThroughCards.push({ ...soakCard, effectivePips: passedPips });
                soakIdx++;
            }
        }
    } else {
        leakThroughCards = activeAttackCards.map(c => ({ ...c, effectivePips: c.currentPips }));
    }

    const shieldAbsorbedPips = shieldAbsorbedCards.reduce((s, c) => s + (c.effectivePips || 0), 0);
    const shieldWoundRes = shieldActive && shieldAbsorbedPips > 0
        ? applyWoundToComponent(shieldComp, {
            stakes,
            cards: shieldAbsorbedCards,
            totalPips: shieldAbsorbedPips,
            damageType: attackName,
            woundLevelBoost: attackName === 'Quash' ? 1 : 0,
            idPrefix: 'shield-wound'
        })
        : { wound: null, hpLoss: 0 };

    // Layer 2: Target Subsystem Selection & Optional Inner Hull Soak
    const targetComp = selectTargetComponent(targetShip, {
        targetSystem,
        hitRegion,
        hitPosition,
        attackName
    });

    const hullComp = (targetShip?.components || []).find(c => c.usage === 'fuselage');
    const bypassHullSoak = Boolean(
        !hullComp || (hullComp.hp ?? hullComp.maxHp ?? 100) <= 0
        || targetComp?.id === hullComp.id
        || attackName === 'Quash'
        || attackName === 'Overload'
        || (targetSystem && EXPOSED_SYSTEM_USAGES.has(targetComp?.usage))
    );

    let hullWoundRes = { wound: null, hpLoss: 0 };
    if (leakThroughCards.length > 0 && !bypassHullSoak) {
        defPool.draw(1);
        const hullSoak = defPool.selectBestSoakCards({
            attackCards: leakThroughCards,
            passivePlay: 1,
            minSoak: 3,
            maxSoak: 10
        });
        if (hullSoak.length > 0) {
            const soakedCard = leakThroughCards[0];
            const hullCard = hullSoak[0];
            const hDefPips = hullCard.pips + (hullCard.suit === 'Clubs' ? 2 : 0);
            const hAbsorbed = [{ ...soakedCard, effectivePips: Math.min(soakedCard.effectivePips, hullCard.pips) }];
            hullWoundRes = applyWoundToComponent(hullComp, {
                stakes,
                cards: hAbsorbed,
                totalPips: hAbsorbed[0].effectivePips,
                damageType: attackName,
                idPrefix: 'hull-wound'
            });
            if (hDefPips > soakedCard.effectivePips) {
                leakThroughCards = leakThroughCards.slice(1);
            } else {
                leakThroughCards[0] = { ...hullCard, effectivePips: Math.min(soakedCard.effectivePips, hullCard.pips) };
            }
        }
    }

    const penetratingPips = leakThroughCards.reduce((s, c) => s + (c.effectivePips || 0), 0);
    let subsystemWoundRes = { wound: null, hpLoss: 0 };
    if (targetComp && leakThroughCards.length > 0 && penetratingPips > 0) {
        subsystemWoundRes = applyWoundToComponent(targetComp, {
            stakes,
            cards: leakThroughCards,
            totalPips: penetratingPips,
            damageType: attackName,
            idPrefix: 'sys-wound'
        });

        if (targetInterior && typeof targetInterior.damageConsoleOrComponent === 'function' && subsystemWoundRes.hpLoss > 0) {
            const nodeId = targetComp.instanceID || targetComp.id;
            const normDmg = subsystemWoundRes.hpLoss / Math.max(1, targetComp.maxHp || 100);
            targetInterior.damageConsoleOrComponent(nodeId, normDmg, attackName);
        }

        if (ordealBridge && typeof ordealBridge.recordObservation === 'function') {
            ordealBridge.recordObservation({
                type: 'weapon-hit',
                eventKey: `weapon-hit:${weaponComponent?.id || 'wpn'}:${targetComp.instanceID || targetComp.id}:${(targetComp.wounds?.length || 0)}`,
                targetId: targetShip?.id || null,
                componentId: targetComp.instanceID || targetComp.id,
                totalPips: penetratingPips,
                damageType: attackName
            });
        }
    }

    // Layer 3: Kinematic & Tunnel Effects for Stage/Disruption Attacks
    let displacementImpulse = 0;
    let harmonyImpact = 0;
    if (targetFlight) {
        if (attackName === 'Kick' || attackName === 'Yank') {
            const sign = attackName === 'Kick' ? 1 : -1;
            displacementImpulse = sign * Math.max(4, Math.round(netAttackPips * 0.45));
            targetFlight.radialVelocity = (targetFlight.radialVelocity || 0) + sign * 8;
            targetFlight.forwardSpeed = Math.max(30, (targetFlight.forwardSpeed || 120) - (attackName === 'Yank' ? 12 : 18));
        }
        if (attackName === 'Overload' || attackName === 'Quash') {
            harmonyImpact = -0.18;
            targetFlight.harmonyScore = Math.max(0, Number(((targetFlight.harmonyScore ?? 1) + harmonyImpact).toFixed(3)));
        }
    }
    if (wormholeEnv && attackName === 'Snare' && typeof wormholeEnv.applyVortexHack === 'function') {
        wormholeEnv.applyVortexHack({
            kind: 'pinch',
            u: targetFlight?.u ?? 0.5,
            theta: targetFlight?.theta ?? 0,
            strength: 8,
            duration: 4.0
        });
    }

    const totalBeforeShield = activeAttackCards.reduce((s, c) => s + c.currentPips, 0);
    const shieldAbsorbedRatio = totalBeforeShield > 0
        ? Number(Math.min(1, shieldAbsorbedPips / totalBeforeShield).toFixed(3))
        : 0;

    return {
        ok: true,
        hit: true,
        weaponId: weaponComponent?.weaponCatalogId || weaponComponent?.id || null,
        attackType: attackName,
        targetSystem,
        targetComponentId: targetComp?.instanceID || targetComp?.id || null,
        targetComponentUsage: targetComp?.usage || null,
        shieldAbsorbedRatio,
        shieldCondition: toDiegeticCondition(shieldComp),
        penetrated: penetratingPips > 0,
        subsystemDamaged: subsystemWoundRes.hpLoss > 0,
        componentCondition: toDiegeticCondition(targetComp),
        componentHp: targetComp?.hp ?? null,
        componentMaxHp: targetComp?.maxHp ?? null,
        displacementImpulse,
        harmonyImpact,
        _internalOrdealTrace: {
            attackCards: activeAttackCards,
            netAttackPips,
            penetrationPool,
            shieldAbsorbedCards,
            shieldAbsorbedPips,
            shieldWound: shieldWoundRes.wound,
            hullWound: hullWoundRes.wound,
            stalledCount,
            leakThroughCards,
            penetratingPips,
            subsystemWound: subsystemWoundRes.wound
        }
    };
}

export default {
    SilentOrdealPool,
    resolveSilentMovementDraw,
    selectTargetComponent,
    resolveShipWeaponAttack
};
