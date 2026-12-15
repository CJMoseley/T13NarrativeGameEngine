import test from 'node:test';
import assert from 'node:assert/strict';

import T13Boons from '../src/t13ne/modules/mechanics/t13ne-boon.js';
import {
    FACET_CATALOG,
    doesCardMatchFacetSpec,
    evaluateFacetAlignment,
    getFacetCriticalFumble,
    hasEndingDoubles,
    resolveActiveFacetForTest,
    resolveCardDrawTest,
    resolveDiceTest,
    resolveFacetRelations,
    resolveValueTest
} from '../src/t13ne/modules/mechanics/T13TestRules.js';
import {
    T13_RULE_KEYS,
    T13_RULE_PRESETS,
    createRuleSettings,
    isRuleEnabled,
    mergeRuleSettings
} from '../src/t13ne/modules/mechanics/T13RuleSettings.js';
import {
    ANNEX_TIE_MASKS,
    calculateAnnexBoon,
    calculateAnnexChiCost,
    calculateAnnexRTandGRT,
    calculateDescendantCost,
    calculateSizeShift,
    evaluateNimbedProgression,
    extractAnnexRoleFacets,
    lookupLocationSizeLabel,
    validatePatternSubAnnexes
} from '../src/t13ne/modules/mechanics/T13AnnexRules.js';
import FacetWeb from '../src/t13ne/modules/systems/t13ne-facet-web.js';
import T13NE_Facets from '../src/t13ne/modules/mechanics/t13ne-facets.js';
import {
    calculateHitchCompensation,
    classifyDescendantHitchTier,
    validateHitchTierGnarls
} from '../src/t13ne/modules/mechanics/HitchRules.js';
import { createExtendedFacetRuleRegistry, resolveFacetGnarlSync } from '../src/t13ne/modules/mechanics/FacetRuleRegistry.js';
import { SizeAnnex } from '../src/t13ne/modules/mechanics/t13ne-knots.js';
import { Descendant } from '../src/t13ne/modules/characters/t13ne-descendants.js';
import { T13Location } from '../src/t13ne/modules/world/t13ne-locations.js';
import { T13Session } from '../src/t13ne/modules/systems/T13Session.js';
import {
    RULEBOOK_CHARACTERS,
    RULEBOOK_DESCENDANTS,
    RULEBOOK_LOCATIONS,
    seedRulebookExamplesIntoSession
} from '../src/t13ne/data/T13RulebookExamples.js';
import { formatSessionLogEntry } from '../ttrpg-companion/src/components/T13CardOrdealHud.js';

function seqRng(values) {
    let idx = 0;
    return () => {
        const val = values[Math.min(idx, values.length - 1)];
        idx++;
        return val;
    };
}

test('Inertia Fumble 6♠ fix and all 24 Facets have parsed Critical/Fumble cards', () => {
    const inertiaSpec = getFacetCriticalFumble('Inertia');
    assert.equal(inertiaSpec.critical.name, 'Shove');
    assert.equal(inertiaSpec.critical.rank, '9');
    assert.equal(inertiaSpec.critical.suit, 'Spades');
    assert.equal(inertiaSpec.fumble.name, 'Slip');
    assert.equal(inertiaSpec.fumble.rank, '6');
    assert.equal(inertiaSpec.fumble.suit, 'Spades');
    assert.notEqual(inertiaSpec.critical.cardLabel, inertiaSpec.fumble.cardLabel);

    for (const facet of FACET_CATALOG) {
        const spec = getFacetCriticalFumble(facet.FacetName);
        assert.ok(spec, `Missing Critical/Fumble spec for ${facet.FacetName}`);
        assert.ok(spec.critical.name, `Missing Critical name on ${facet.FacetName}`);
        assert.ok(spec.critical.suit, `Missing Critical suit on ${facet.FacetName}`);
        assert.ok(spec.fumble.name, `Missing Fumble name on ${facet.FacetName}`);
        assert.ok(spec.fumble.suit, `Missing Fumble suit on ${facet.FacetName}`);
        assert.notEqual(spec.critical.cardLabel, spec.fumble.cardLabel, `${facet.FacetName} Crit & Fumble must differ`);
    }
});

test('T13RuleSettings defaults to full ON, provides lite presets, and persists in T13Session snapshots', () => {
    const full = createRuleSettings('full');
    assert.equal(full.preset, 'full');
    for (const key of T13_RULE_KEYS) {
        assert.equal(full[key], true, `Full preset must enable '${key}'`);
        assert.equal(isRuleEnabled(full, key), true);
    }

    const liteDice = createRuleSettings('lite-dice');
    assert.equal(liteDice.preset, 'lite-dice');
    assert.equal(liteDice.diceTests, true);
    assert.equal(liteDice.cardTests, false);
    assert.equal(liteDice.numerologyCriticals, false);

    const liteCard = createRuleSettings('lite-card');
    assert.equal(liteCard.preset, 'lite-card');
    assert.equal(liteCard.cardTests, true);
    assert.equal(liteCard.cardCriticals, true);
    assert.equal(liteCard.diceTests, false);

    const custom = mergeRuleSettings(full, { numerologyCriticals: false });
    assert.equal(custom.preset, 'custom');
    assert.equal(custom.numerologyCriticals, false);

    const session = new T13Session({ sessionId: 'rules-cfg', seed: 'cfg-seed' });
    assert.equal(session.getProjection().ruleSettings.preset, 'full');

    const cfgRes = session.dispatch({
        id: 'cfg-1',
        sessionId: 'rules-cfg',
        actorId: 'referee',
        type: 'Session:ConfigureRules',
        payload: { preset: 'lite-dice' }
    });
    assert.equal(cfgRes.ok, true);
    assert.equal(session.getProjection().ruleSettings.preset, 'lite-dice');

    // Dice-only rule enforcement
    const cardBlocked = session.dispatch({
        id: 't-card-off',
        sessionId: 'rules-cfg',
        actorId: 'referee',
        type: 'Test:Perform',
        payload: { testType: 'card', options: { card: { suit: 'Spades', pips: 8 } } }
    });
    assert.equal(cardBlocked.ok, false);
    assert.equal(cardBlocked.error, 'RULE_DISABLED');

    const restored = T13Session.fromSnapshot(JSON.stringify(session.snapshot()));
    assert.equal(restored.getProjection().ruleSettings.preset, 'lite-dice');
    assert.equal(restored.getProjection().ruleSettings.cardTests, false);
});

test('Dice Tests handle 3-digit doubles, Geometry vs Perfect/Nemesis Criticals/Fumbles, Pool parity, and Annex hooks', () => {
    assert.equal(hasEndingDoubles(11), true);
    assert.equal(hasEndingDoubles(133), true);
    assert.equal(hasEndingDoubles(132), false);

    // Character Geometry matches (sum=7) without Perfect/Nemesis -> +1 SL, NO Critical
    const geoOnly = resolveDiceTest({
        facet: 'Inertia',
        mainDieStr: '1d10',
        proficiencies: 1,
        difficulty: 4,
        potency: 'Bold',
        geometry: { Geo: { Number: 7 }, GeoHarmonics: { Perfect: 6, Nemesis: 2 } },
        rngInt: seqRng([7])
    });
    assert.equal(geoOnly.numerology.geometryMatch, true);
    assert.equal(geoOnly.numerology.perfectMatch, false);
    assert.equal(geoOnly.critical, null);
    assert.equal(geoOnly.successLevels, 2); // 1 Moderate + 1 geometry

    // Perfect Harmony matches -> triggers active/Channelling Facet Critical!
    const annexLockpick = {
        name: 'Lock-picking',
        proficiencies: [
            { name: 'Locksmith', facet: 'Craft', role: 'root', knot: 16 },
            { name: 'Insight', facet: 'Inertia', role: 'channel', knot: 32 }
        ]
    };
    const perfectCrit = resolveDiceTest({
        facet: 'Craft',
        annex: annexLockpick,
        mainDieStr: '1d10',
        proficiencies: 1,
        difficulty: 3,
        potency: 'Bold',
        geometry: { Geo: { Number: 7 }, GeoHarmonics: { Perfect: 6, Nemesis: 2 } },
        rngInt: seqRng([6])
    });
    assert.equal(perfectCrit.activeFacet, 'Inertia');
    assert.equal(perfectCrit.critical.triggered, true);
    assert.equal(perfectCrit.critical.source, 'numerology-perfect');
    assert.equal(perfectCrit.critical.facet, 'Inertia');
    assert.equal(perfectCrit.critical.name, 'Shove');

    // Nemesis Dissonant matches -> triggers Fumble + 1 FL
    const nemesisFumble = resolveDiceTest({
        facet: 'Inertia',
        mainDieStr: '1d10',
        proficiencies: 1,
        difficulty: 5,
        potency: 'Bold',
        geometry: { Geo: { Number: 7 }, GeoHarmonics: { Perfect: 6, Nemesis: 2 } },
        rngInt: seqRng([2])
    });
    assert.equal(nemesisFumble.fumble.triggered, true);
    assert.equal(nemesisFumble.fumble.source, 'numerology-nemesis');
    assert.equal(nemesisFumble.fumble.name, 'Slip');
    assert.equal(nemesisFumble.fumble.rank, '6');
    assert.ok(nemesisFumble.failureLevels >= 2);

    // Pool Mode executes Crisis, Doubles, and Numerology Crits (was previously bypassed)
    const poolCritCrisis = resolveDiceTest({
        facet: 'Awe',
        pool: true,
        mainDieStr: '1d10',
        proficiencies: 3, // 2d6
        difficulty: 5,
        geometry: { Geo: { Number: 7 }, GeoHarmonics: { Perfect: 6, Nemesis: 2 } },
        rngInt: seqRng([6, 1, 1]) // Main 6 passes (max pool score = 6 -> Perfect 6 Critical!), 2d6 rolls [1,1] Snake Eyes!
    });
    assert.equal(poolCritCrisis.isPool, true);
    assert.equal(poolCritCrisis.crisis, 'Snake Eyes');
    assert.equal(poolCritCrisis.resultType, 'Borderline/Stalemate');
    assert.equal(poolCritCrisis.critical.triggered, true);

    // Key Nimbed (Sharp) max-roll Critical & Gossamer Tangle natural-1 Fumble
    const sharpKey = resolveDiceTest({
        facet: 'Trial',
        annex: { nimbedFacets: ['Key'], tangleFacet: 'Gossamer' },
        mainDieStr: '1d6',
        proficiencies: 1,
        difficulty: 3,
        potency: 'Bold',
        rngInt: seqRng([6])
    });
    assert.equal(sharpKey.critical.triggered, true);
    assert.equal(sharpKey.critical.source, 'annex-key-nimbed');

    const gossamerFumble = resolveDiceTest({
        facet: 'Trial',
        annex: { tangleFacet: 'Gossamer' },
        mainDieStr: '1d6',
        proficiencies: 1,
        difficulty: 3,
        potency: 'Bold',
        rngInt: seqRng([1])
    });
    assert.equal(gossamerFumble.fumble.triggered, true);
    assert.equal(gossamerFumble.fumble.source, 'annex-gossamer-tangle');
});

test('Card Draw Tests never Borderline and trigger Facet Critical/Fumble cards; Value Percentage tests support Crit/Fumble', () => {
    // Exact tie total === difficulty on Card Draw Test is clean Pass (no Borderline)
    const cardExact = resolveCardDrawTest({
        facet: 'Awe',
        boon: 13, // draw 1
        card: { name: 'King of Diamonds', suit: 'Diamonds', pips: 13 }, // 13 + 1(draw) + 2(trump) = 16
        difficulty: 16
    });
    assert.equal(cardExact.success, true);
    assert.equal(cardExact.failureLevels, 0);
    assert.equal(cardExact.resultType, 'Moderate Success');
    assert.equal(cardExact.critical.triggered, true);
    assert.equal(cardExact.critical.name, 'Flashy');

    // Inertia 6♠ Fumble card match
    const slipCard = resolveCardDrawTest({
        facet: 'Inertia',
        boon: 13,
        card: { name: '6 of Spades', suit: 'Spades', pips: 6 },
        difficulty: 10
    });
    assert.equal(slipCard.fumble.triggered, true);
    assert.equal(slipCard.fumble.name, 'Slip');
    assert.equal(doesCardMatchFacetSpec({ suit: 'Spades', pips: 9 }, getFacetCriticalFumble('Inertia').fumble), false);

    // Value Test (percentage) checks Perfect & Nemesis Harmonics
    const valCrit = resolveValueTest({
        facet: 'Zeal',
        actorValue: 66,
        opponentValue: 66, // 50%
        method: 'percentage',
        geometry: { Geo: { Number: 7 }, GeoHarmonics: { Perfect: 6, Nemesis: 2 } },
        rngInt: seqRng([15]) // crunch(15) = 6 -> Perfect!
    });
    assert.equal(valCrit.critical.triggered, true);
    assert.equal(valCrit.critical.facet, 'Zeal');
});

test('Ordeal enforces 0-Proficiency Phase-1 rule, detects Crit/Fumble cards, tracks Tide of Battle & draws next round', () => {
    const session = new T13Session({ sessionId: 'ord-align', seed: 'ord-seed' });
    session.dispatch({ id: 'j1', sessionId: 'ord-align', actorId: 'p1', type: 'Session:Join', payload: { name: 'P1' } });
    session.dispatch({
        id: 'c1',
        sessionId: 'ord-align',
        actorId: 'p1',
        type: 'Character:Register',
        payload: { character: { id: 'c_p1', name: 'Rookie', size: 1, boons: { Trial: 12 }, sway: { Chi: 5 } } }
    });
    session.dispatch({
        id: 'l1',
        sessionId: 'ord-align',
        actorId: 'referee',
        type: 'Location:Register',
        payload: { location: { id: 'loc_test', name: 'Huge Vault', size: 6, terrainType: 'Confined' } }
    });

    const startRes = session.dispatch({
        id: 'o-start',
        sessionId: 'ord-align',
        actorId: 'referee',
        type: 'Ordeal:Start',
        payload: { stakes: 'High', participants: ['p1'], proficiencies: { p1: 0 } }
    });
    assert.equal(startRes.ok, true);
    const p1 = session.getProjection().table.activeOrdeal.participants.p1;
    assert.equal(p1.hasHalfCard, true);
    assert.equal(p1.phaseRestriction, 1);

    // Phase 1 -> 0-Proficiency participant blocked!
    const firstCard = p1.ordealPool[0];
    const playPhase1 = session.dispatch({
        id: 'o-play-1',
        sessionId: 'ord-align',
        actorId: 'p1',
        type: 'Ordeal:PlayCards',
        payload: {
            characterId: 'c_p1',
            targetLocationId: 'loc_test',
            playCardIds: [firstCard.id]
        }
    });
    assert.equal(playPhase1.ok, false);
    assert.equal(playPhase1.error, 'ZERO_PROFICIENCY_PHASE_RESTRICTED');

    // Advance to Phase 2 -> 0-Proficiency participant allowed with Size Shift against Size 6 Location (diff = -5 -> pipShift = -2)
    session.dispatch({ id: 'o-adv-p', sessionId: 'ord-align', actorId: 'referee', type: 'Ordeal:AdvancePhase' });
    const playPhase2 = session.dispatch({
        id: 'o-play-2',
        sessionId: 'ord-align',
        actorId: 'p1',
        type: 'Ordeal:PlayCards',
        payload: {
            characterId: 'c_p1',
            targetLocationId: 'loc_test',
            playCardIds: [firstCard.id]
        }
    });
    assert.equal(playPhase2.ok, true);
    assert.equal(playPhase2.result.sizeShift.diff, -5);
    assert.equal(playPhase2.result.sizeShift.pipShift, -T13Boons.getBoonReduced(5));

    // Advance Round updates Tide of Battle and draws next round cards
    const advRound = session.dispatch({ id: 'o-adv-r', sessionId: 'ord-align', actorId: 'referee', type: 'Ordeal:AdvanceRound' });
    assert.equal(advRound.ok, true);
    assert.equal(advRound.result.roundNumber, 2);
    assert.ok(advRound.result.roundDraws.p1 >= 1);
    assert.equal(advRound.result.tideOfBattle.roundWinners.length, 1);
});

test('Annex rules calculate Boon, Super-Annex, Chi Cost, Nimbed progression, Pattern hierarchy, Descendant cost, and Size Shift', () => {
    // Lock-picking Skill (Craft 13 [66] + Key 15 [83] = 149 -> Boon 22, Chi Cost 26; Craft 13 [66] + Key 16 [92] = 158 -> Boon 23)
    const lockpick = {
        name: 'Lock-picking',
        type: 'Skill',
        proficiencies: [
            { name: 'Locksmith', facet: 'Craft', role: 'root', knot: 16 },
            { name: 'Locks', facet: 'Key', role: 'channel', knot: 32 }
        ]
    };
    const lpBoon15 = calculateAnnexBoon(lockpick, { Craft: 13, Key: 15 });
    assert.equal(lpBoon15.value, 149);
    assert.equal(lpBoon15.boon, 22);
    assert.equal(calculateAnnexChiCost(lockpick, { charBoons: { Craft: 13, Key: 15 } }).totalChiCost, 26);

    const lpBoon16 = calculateAnnexBoon(lockpick, { Craft: 13, Key: 16 });
    assert.equal(lpBoon16.value, T13Boons.getBoonValue(13) + T13Boons.getBoonValue(16));
    assert.equal(lpBoon16.boon, T13Boons.addBoons(13, 16)); // 23

    // Super-Annex adds Boons directly: 13 + 16 = 29 (Value 244), then adds Umbral Value (Quiet 13 -> 66) => 310 (Boon 34/35)
    const superLockpick = {
        ...lockpick,
        type: 'Super-Annex',
        proficiencies: [
            ...lockpick.proficiencies,
            { name: 'Silent', facet: 'Quiet', role: 'umbral', knot: 2048 }
        ]
    };
    const superBoon = calculateAnnexBoon(superLockpick, { Craft: 13, Key: 16, Quiet: 13 });
    assert.equal(superBoon.value, T13Boons.getBoonValue(29) + T13Boons.getBoonValue(13));
    assert.ok(superBoon.boon >= 33);

    // Chi Cost for Craft 13 + Key 16 (Boon 23): Base(2) + Boon(23) + 2 = 27 Chi
    const cost = calculateAnnexChiCost(lockpick, { charBoons: { Craft: 13, Key: 16 } });
    assert.equal(cost.totalChiCost, 27);

    // Nimbed progression: 1st Nimbed -> trick, 2nd -> Edge, 3rd -> Glow, 4th -> +1 Auto SL
    const nimbedProg = evaluateNimbedProgression(['Key', 'Key', 'Key', 'Key', 'Trial'], 2, 'Bold');
    const keyGrant = nimbedProg.grants.find(g => g.facet === 'Key');
    assert.equal(keyGrant.hasEdge, true);
    assert.equal(keyGrant.hasGlow, true);
    assert.equal(keyGrant.autoSuccessLevels, 1);

    const timing = calculateAnnexRTandGRT(lockpick, { boon: 22, size: 2, sizeCategory: 'Two-handed' });
    assert.equal(timing.reach, 3);
    assert.ok(timing.rt >= timing.minRT);

    assert.equal(validatePatternSubAnnexes({ type: 'Talent' }, [{ type: 'Skill' }]).valid, true);
    assert.equal(validatePatternSubAnnexes({ type: 'Talent' }, [{ type: 'Power' }]).valid, false);

    // Size Shift (Sports Car Size 3 vs Jim Size 1 -> diff +2 -> +1 Pip & Collateral)
    const carVsJim = calculateSizeShift(3, 1);
    assert.equal(carVsJim.diff, 2);
    assert.equal(carVsJim.pipShift, 1);

    const locCost = calculateDescendantCost(RULEBOOK_LOCATIONS[0]);
    assert.equal(locCost.basePatternChi, 12);
    assert.equal(lookupLocationSizeLabel(12), 'A building (Townhouse) / Vehicle (Airliner)');
});

test('All 24 Facet Gnarls resolve, Hitches/Wounds target Characters, Descendants & Locations, and Hitch Revolve/Resolve work', async () => {
    const extRegistry = createExtendedFacetRuleRegistry();
    for (const facet of FACET_CATALOG) {
        const syncEff = resolveFacetGnarlSync(facet, { bane: 8, marks: 3, ruins: 1 });
        assert.notEqual(syncEff.kind, 'adjudication', `${facet.FacetName} should have executable Gnarl handler`);
        const asyncEff = await extRegistry.resolve({ facet, system: 'Gnarl', context: { bane: 8, marks: 3, ruins: 1 } });
        assert.equal(asyncEff.kind, syncEff.kind);
    }

    assert.equal(classifyDescendantHitchTier(8, 12), 'Quirk');
    assert.equal(classifyDescendantHitchTier(12, 12), 'Flaw');
    assert.equal(classifyDescendantHitchTier(15, 12), 'Woe');
    assert.equal(validateHitchTierGnarls('Quirk', ['Craft', 'Zeal']).valid, false);
    assert.equal(calculateHitchCompensation({ charType: 'Hero', tier: 'Flaw', marks: 3, ruins: 1 }).chi, 3);
    assert.equal(calculateHitchCompensation({ charType: 'Hero', tier: 'Woe', marks: 3, ruins: 2 }).twists, 2);

    // Session integration: Character + Descendant + Location targeting, Hitch Evaluate/Revolve/Resolve, Wound Apply
    const session = new T13Session({ sessionId: 'entities-1', seed: 'ent-seed' });
    const seeded = seedRulebookExamplesIntoSession(session, { actorId: 'referee' });
    assert.equal(seeded.characters.length, RULEBOOK_CHARACTERS.length);
    assert.equal(seeded.descendants.length, RULEBOOK_DESCENDANTS.length);
    assert.equal(seeded.locations.length, RULEBOOK_LOCATIONS.length);
    assert.equal(session.getProjection().table.activeLocationId, 'loc_bayou_nest');
    assert.equal(session.getProjection().table.board.terrainType, 'Closed');
    assert.ok(session.getProjection().table.zones.zone_ant_nest);

    // Evaluate Hitch on Location Descendant -> awards compensation Chi to owner (Skunkape) and enforces Quirk 1-Gnarl cap
    const locHitchTooMany = session.dispatch({
        id: 'lh-fail',
        sessionId: 'entities-1',
        actorId: 'referee',
        type: 'Hitch:Evaluate',
        payload: {
            targetType: 'location',
            targetId: 'loc_bayou_nest',
            hitchId: 'hitch_ant_nest',
            facet: 'Nature',
            bane: 8, // < owner Nature Boon 17 -> Quirk (max 1 gnarl)
            triggered: true,
            gnarlFacets: ['Sin', 'Inertia']
        }
    });
    assert.equal(locHitchTooMany.ok, false);
    assert.equal(locHitchTooMany.error, 'HITCH_GNARL_LIMIT_EXCEEDED');

    const skunkapeChiBefore = session.getProjection().characters.char_skunkape.sway.Chi;
    const locHitch = session.dispatch({
        id: 'lh-ok',
        sessionId: 'entities-1',
        actorId: 'referee',
        type: 'Hitch:Evaluate',
        payload: {
            targetType: 'location',
            targetId: 'loc_bayou_nest',
            hitchId: 'hitch_ant_nest',
            facet: 'Nature',
            bane: 8,
            triggered: true,
            gnarlFacets: ['Sin']
        }
    });
    assert.equal(locHitch.ok, true);
    assert.equal(locHitch.result.effects[0].kind, 'harm-attack');
    assert.ok(session.getProjection().characters.char_skunkape.sway.Chi > skunkapeChiBefore);

    // Revolve Hitch -> Bane + 2, then Resolve a Woe Hitch -> leaves lingering Quirk
    const revRes = session.dispatch({
        id: 'hr-1',
        sessionId: 'entities-1',
        actorId: 'referee',
        type: 'Hitch:Revolve',
        payload: { targetType: 'location', targetId: 'loc_bayou_nest', hitchId: 'hitch_ant_nest', baneDelta: 12 } // Bane 20 > 17 -> Woe
    });
    assert.equal(revRes.ok, true);
    assert.equal(revRes.result.tier, 'Woe');

    const resRes = session.dispatch({
        id: 'hr-2',
        sessionId: 'entities-1',
        actorId: 'referee',
        type: 'Hitch:Resolve',
        payload: { targetType: 'location', targetId: 'loc_bayou_nest', hitchId: 'hitch_ant_nest', resolvedAs: 'Edge' }
    });
    assert.equal(resRes.ok, true);
    assert.equal(resRes.result.hitch.tier, 'Resolved');
    assert.ok(resRes.result.lingeringQuirk);

    // Apply Wound directly to Descendant (Sports Car) with Size Shift (Jim Size 1 attacking Car Size 3)
    const carWound = session.dispatch({
        id: 'dw-1',
        sessionId: 'entities-1',
        actorId: 'referee',
        type: 'Wound:Apply',
        payload: {
            targetType: 'descendant',
            targetId: 'desc_sports_car',
            attackerId: 'char_jim',
            stakes: 'High',
            cards: [{ suit: 'Spades', pips: 12 }]
        }
    });
    assert.equal(carWound.ok, true);
    assert.equal(carWound.result.sizeShift.diff, -2);
    assert.equal(session.getProjection().descendants.desc_sports_car.wounds.length, 1);

    // Switch Active Location to Orichalcum Bridge (Open) and check formatting
    const switchLoc = session.dispatch({
        id: 'loc-sw',
        sessionId: 'entities-1',
        actorId: 'referee',
        type: 'Location:SetActive',
        payload: { locationId: 'loc_orichalcum_bridge' }
    });
    assert.equal(switchLoc.ok, true);
    assert.equal(session.getProjection().table.board.terrainType, 'Open');
    assert.match(formatSessionLogEntry(switchLoc.events[0]), /Orichalcum Bridge/);
});

test('T13Location inherits Descendant, SizeAnnex sets boon = size, and SuperKnot.getSizeModifiers checks masterAnnex first', async () => {
    const mockCodex = { async getData() { return null; } };
    const sizeAnnex = new SizeAnnex(mockCodex, { name: 'Castle Size', size: 15 });
    assert.equal(sizeAnnex.size, 15);
    assert.equal(sizeAnnex.boon, 15);

    const castle = new T13Location(mockCodex, {
        name: "Vampire Lord's Castle",
        size: 15,
        locationFacet: 'Historical',
        formationIncarna: 'Burden',
        locationTier: 'Province',
        terrainType: 'Confined'
    });
    assert.ok(castle instanceof Descendant);
    assert.equal(castle.descendantType, 'Location');
    assert.equal(castle.incarna, 'Yonder');
    assert.equal(castle.isLocation(), true);
    assert.equal(castle.masterAnnex.boon, 15);
    const mods = await castle.getSizeModifiers();
    assert.equal(mods.reach, 15);
    assert.equal(mods.reactionTime, 7);
});

test('Canonical TIE bitmasks, PHP ProfInAnnex, unscaled Umbral Chi discount, and Super-Annex Nimbeds', () => {
    // profInAnnex.json combined TIE bitmasks: Annex_Root=81 (1|16|64), Annex_Channel=97 (1|32|64),
    // Tangle=1025 (1|1024), Umbral=2113 (1|64|2048), Nimbed=4097 (1|4096).
    const tieAnnex = {
        name: 'Canonical TIE Test',
        type: 'Talent',
        proficiencies: [
            { name: 'Root Prof', facet: 'Craft', knot: 81 },
            { name: 'Channel Prof', facet: 'Key', knot: 97 },
            { name: 'Tangle Prof', facet: 'Gossamer', knot: 1025 },
            { name: 'Umbral Prof', facet: 'Quiet', knot: 2113 },
            { name: 'Nimbed Prof', facet: 'Key', knot: 4097 }
        ]
    };
    const extracted = extractAnnexRoleFacets(tieAnnex);
    assert.equal(extracted.rootFacet, 'Craft');
    assert.equal(extracted.channelFacet, 'Key');
    assert.equal(extracted.tangleFacet, 'Gossamer');
    assert.deepEqual(extracted.umbralFacets, ['Quiet']);
    assert.deepEqual(extracted.nimbedFacets, ['Key']);
    assert.equal(ANNEX_TIE_MASKS.TANGLE, 1024);
    assert.equal(ANNEX_TIE_MASKS.UMBRAL, 2048);
    assert.equal(ANNEX_TIE_MASKS.NIMBED, 4096);

    // Dice Test hooks recognize canonical TIE.NIMBED (4096) & TIE.TANGLE (1024) without role strings
    const hookTest = resolveDiceTest({
        facet: 'Craft',
        boon: 10, // 1d6
        proficiencies: 1,
        difficulty: 2,
        annex: {
            proficiencies: [
                { name: 'Tangle Prof', facet: 'Gossamer', knot: 1024 },
                { name: 'Nimbed Prof', facet: 'Key', knot: 4096 }
            ]
        },
        rngInt: seqRng([6])
    });
    assert.equal(hookTest.critical?.source, 'annex-key-nimbed');

    // Canonical PHP Nerves of Steel (class-t13-ne-annexes.php:28-35):
    // ProfInAnnex 2 (Nature, Tangle fills missing Root), 1 (Awe Channel), 3 (Awe Umbral x2), 4 (Rook Nimbed)
    const nervesOfSteel = {
        name: 'Nerves of Steel',
        type: 'Talent',
        Profs: [
            { Facet: 'Nature', Prof: 'Nerves', ProfInAnnex: 2, Tangle: 1 },
            { Facet: 'Awe', Prof: 'Cool', ProfInAnnex: 1, Tangle: 0 },
            { Facet: 'Awe', Prof: 'Willpower', ProfInAnnex: 3, Tangle: 0 },
            { Facet: 'Awe', Prof: 'Bravery', ProfInAnnex: 3, Tangle: 0 },
            { Facet: 'Rook', Prof: 'Resistance', ProfInAnnex: 4, Tangle: 0 }
        ]
    };
    const nervesRoles = extractAnnexRoleFacets(nervesOfSteel);
    assert.equal(nervesRoles.rootFacet, 'Nature');
    assert.equal(nervesRoles.channelFacet, 'Awe');
    assert.equal(nervesRoles.tangleFacet, 'Nature');
    assert.deepEqual(nervesRoles.umbralFacets, ['Awe', 'Awe']);
    assert.deepEqual(nervesRoles.nimbedFacets, ['Rook']);

    // Umbral Boon cost ignores Scale while Nimbed Boon cost includes Scale
    const scaledCost = calculateAnnexChiCost({
        type: 'Talent',
        proficiencies: [
            { name: 'Root', facet: 'Craft', role: 'root', knot: 16 },
            { name: 'Channel', facet: 'Key', role: 'channel', knot: 32 },
            { name: 'Umbral', facet: 'Quiet', role: 'umbral', knot: 2048 },
            { name: 'Nimbed', facet: 'Trial', role: 'nimbed', knot: 4096 }
        ]
    }, { charBoons: { Craft: 13, Key: 13, Quiet: 13, Trial: 13 }, scale: 5 });
    assert.equal(scaledCost.umbralDiscount, 13);
    assert.equal(scaledCost.nimbedCost, 18);

    // Super-Annex grants 3 automatic Nimbeds (Nimbed + Edge + Glow) for Root, Channel, and Umbrals
    const superProg = evaluateNimbedProgression([], 1, 'Bold', {
        isSuperAnnex: true,
        rootFacet: 'Craft',
        channelFacet: 'Key',
        umbralFacets: ['Quiet']
    });
    assert.equal(superProg.superAnnex, true);
    for (const fName of ['Craft', 'Key', 'Quiet']) {
        const g = superProg.grants.find(item => item.facet === fName);
        assert.equal(g.count, 3);
        assert.equal(g.hasNimbed, true);
        assert.equal(g.hasEdge, true);
        assert.equal(g.hasGlow, true);
    }
});

test('Configurable Anti-Facet pairings and Yin/Yang polarities work across FacetWeb, Tests, Facets, and Session', async () => {
    // docs/rules/Facet-Folio.md example: Gossamer opposed to Orthodox, Heresy opposed to Burden; Wyrd Yang vs Jeer Yin
    const customPairs = [
        { Yang: 'Gossamer', Yin: 'Orthodox' },
        { Yang: 'Heresy', Yin: 'Burden' },
        { Yang: 'Wyrd', Yin: 'Jeer' },
        { Yang: 'Liberty', Yin: 'Awe' }
    ];
    const resolvedPairs = FacetWeb.getPairs(customPairs);
    assert.equal(resolvedPairs.length, 4);
    const customStats = FacetWeb.buildStats([16, 14, 15, 13], [0], customPairs);
    const web = new FacetWeb({ Stats: customStats });
    assert.equal(web.getFacetTao('Wyrd'), 'Yang');
    assert.equal(web.getFacetTao('Awe'), 'Yin');
    assert.equal(web.getFacetBoon('Orthodox').Boon, 10);

    const facetConfig = { pairs: customPairs };
    const wyrdRel = resolveFacetRelations('Wyrd', facetConfig);
    assert.equal(wyrdRel.Yang, true);
    assert.equal(wyrdRel.AntiFacet, 9); // Jeer

    const alignAnti = evaluateFacetAlignment('Wyrd', 'Jeer', { facetConfig });
    assert.equal(alignAnti.isAntiFacet, true);
    assert.equal(alignAnti.failureLevels, 3);

    const diceCustom = resolveDiceTest({
        facet: 'Gossamer',
        trumpFacet: 'Orthodox',
        boon: 13,
        difficulty: 2,
        facetConfig,
        rngInt: seqRng([5])
    });
    assert.equal(diceCustom.alignment.isAntiFacet, true);
    assert.equal(diceCustom.alignment.failureLevels, 3);

    const cardCustom = resolveCardDrawTest({
        facet: 'Heresy',
        trumpFacet: 'Heresy',
        boon: 13,
        card: { name: '5 of Clubs', suit: 'Clubs', pips: 5 }, // Burden is Clubs, now Anti-Facet of Heresy
        difficulty: 10,
        facetConfig
    });
    assert.ok(cardCustom.details.some(d => d.includes('Burden')));

    const valCustom = resolveValueTest({
        facet: 'Wyrd',
        opposedFacet: 'Jeer',
        actorValue: 66,
        opponentValue: 50,
        facetConfig
    });
    assert.equal(valCustom.failureLevels, 0); // Now opposed Anti-Facets -> no misfit penalty

    const antiOfGossamer = await T13NE_Facets.getAntiFacet('Gossamer', facetConfig);
    assert.equal(antiOfGossamer.FacetName, 'Orthodox');
    assert.equal(await T13NE_Facets.getTao('Wyrd', null, facetConfig), 'Yang');

    const session = new T13Session({ sessionId: 'custom-facets-1', seed: 'cf-seed' });
    const cfgRes = session.dispatch({
        id: 'cfg-1',
        sessionId: 'custom-facets-1',
        actorId: 'referee',
        type: 'Session:ConfigureRules',
        payload: { preset: 'full', facetConfig }
    });
    assert.equal(cfgRes.ok, true);
    const testRes = session.dispatch({
        id: 'tp-1',
        sessionId: 'custom-facets-1',
        actorId: 'referee',
        type: 'Test:Perform',
        payload: {
            testType: 'Dice',
            facet: 'Gossamer',
            trumpFacet: 'Orthodox',
            boon: 13,
            difficulty: 2
        }
    });
    assert.equal(testRes.ok, true);
    assert.equal(testRes.result.alignment.isAntiFacet, true);
    assert.equal(testRes.result.alignment.failureLevels, 3);
});

test('Aligned extended Gnarl handlers and Hitch:Resolve entity grants', () => {
    const inertia1 = resolveFacetGnarlSync(FACET_CATALOG.find(f => f.FacetName === 'Inertia'), { bane: 10, marks: 3, ruins: 1, gnarlCount: 1 });
    assert.deepEqual(inertia1, { kind: 'rt-grt-delay', proficiencyId: null, rtDelta: 3, grtDelta: 0, blackoutDurationSway: 0 });
    const inertia3 = resolveFacetGnarlSync(FACET_CATALOG.find(f => f.FacetName === 'Inertia'), { bane: 10, marks: 3, ruins: 1, gnarlCount: 3 });
    assert.deepEqual(inertia3, { kind: 'rt-grt-delay', proficiencyId: null, rtDelta: 3, grtDelta: 1, blackoutDurationSway: 10 });

    const aweEff = resolveFacetGnarlSync(FACET_CATALOG.find(f => f.FacetName === 'Awe'), { bane: 10, marks: 3, ruins: 1, gnarlCount: 2 });
    assert.equal(aweEff.cards, 2);
    assert.equal(aweEff.pips, 5);

    const quietEff = resolveFacetGnarlSync(FACET_CATALOG.find(f => f.FacetName === 'Quiet'), { bane: 10, marks: 3, ruins: 1 });
    assert.equal(quietEff.negatedSuccessLevels, 3);
    assert.equal(quietEff.everySecondSL, true);
    assert.equal(quietEff.leftoverConvertedTo, 'Unheard');

    const rookEff = resolveFacetGnarlSync(FACET_CATALOG.find(f => f.FacetName === 'Rook'), { bane: 10, marks: 3, ruins: 1 });
    assert.equal(rookEff.blockedProficiencies, 3);

    const domEff = resolveFacetGnarlSync(FACET_CATALOG.find(f => f.FacetName === 'Dominion'), { bane: 10, marks: 3, ruins: 1 });
    assert.equal(domEff.maxRangeScore, 42);
    assert.equal(domEff.maxCardPips, 13);
    assert.equal(domEff.maxCards, 3);

    const heresyEff = resolveFacetGnarlSync(FACET_CATALOG.find(f => f.FacetName === 'Heresy'), { bane: 10, marks: 3, ruins: 1 });
    assert.equal(heresyEff.removeLetters, 10);
    assert.equal(heresyEff.alterWords, 3);
    assert.equal(heresyEff.addWords, 1);

    const zealEff = resolveFacetGnarlSync(FACET_CATALOG.find(f => f.FacetName === 'Zeal'), { bane: 10, marks: 3, ruins: 1 });
    assert.equal(zealEff.opposingAnnexCount, 3);
    assert.equal(zealEff.nimbedsPerAnnex, 1);
    assert.equal(zealEff.nimbedBoon, 10);

    // Session Hitch:Evaluate groups duplicate Gnarl facets and Hitch:Resolve persists Edge/Persona/Core/Monster grants
    const session = new T13Session({ sessionId: 'hitch-resolve-1', seed: 'hr-seed' });
    seedRulebookExamplesIntoSession(session, { actorId: 'referee' });

    const evalInertia = session.dispatch({
        id: 'he-1',
        sessionId: 'hitch-resolve-1',
        actorId: 'referee',
        type: 'Hitch:Evaluate',
        payload: {
            characterId: 'char_desi',
            hitchId: 'hitch_inertia_test',
            facet: 'Inertia',
            bane: 14,
            triggered: true,
            gnarlFacets: ['Inertia', 'Inertia']
        }
    });
    assert.equal(evalInertia.ok, true);
    assert.equal(evalInertia.result.effects.length, 1);
    assert.equal(evalInertia.result.effects[0].grtDelta, 1);

    const resEdge = session.dispatch({
        id: 'hres-edge',
        sessionId: 'hitch-resolve-1',
        actorId: 'referee',
        type: 'Hitch:Resolve',
        payload: { characterId: 'char_desi', hitchId: 'hitch_inertia_test', resolvedAs: 'Edge' }
    });
    assert.equal(resEdge.ok, true);
    assert.equal(resEdge.result.granted.kind, 'Edge');
    const desiAfter = session.getProjection().characters.char_desi;
    assert.ok(desiAfter.edges.some(e => e.sourceHitchId === 'hitch_inertia_test'));
    assert.ok(desiAfter.resolvedHitches.some(r => r.sourceHitchId === 'hitch_inertia_test'));
});
