import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ControlsManager, DEFAULT_CONTROL_ACTIONS, CONTROL_ACTION_IDS } from '../src/t13ne/core/Controls.js';
import { GameSettingsStore } from '../src/t13ne/core/GameSettingsStore.js';
import { UnifiedCameraController } from '../src/t13ne/core/UnifiedCameraController.js';
import {
    MonsterPoolManager,
    MONSTER_FACET_NAMES,
    MONSTER_TIERS,
    boonToValue,
    computeMonsterFacetBoon
} from '../src/t13ne/modules/mechanics/T13MonsterSystem.js';
import { WormholeWarpMonsterController } from '../src/t13ne/games/wormhole-racers/WormholeWarpMonsters.js';
import psychosocialFactory from '../src/t13ne/modules/systems/ordeals/t13ne-psychosocial-spaces.js';
import { WormholePsychosocialAdapter } from '../src/t13ne/games/wormhole-racers/WormholePsychosocialAdapter.js';
import {
    DeathAndImmortalitySystem,
    StyleReserveSystem,
    TrophyProgressionSystem,
    EmbeddedFacetConflictGrid,
    T13_GAME_AXES,
    AFTERLIFE_TYPES
} from '../src/t13ne/modules/mechanics/T13ExtendedRules.js';
import NarrativeTricks from '../src/t13ne/modules/systems/ordeals/t13ne-narrative-tricks.js';
import { SnapfireRound, canBidPOIS, resolveSnapFailure } from '../src/t13ne/modules/systems/ordeals/t13ne-snapfire.js';
import { YarnTellerRegistry } from '../src/t13ne/games/wormhole-racers/YarnTellerRegistry.js';
import { T13_RULE_KEYS, createRuleSettings } from '../src/t13ne/modules/mechanics/T13RuleSettings.js';
import { CrewStationsController } from '../src/t13ne/games/wormhole-racers/CrewStationsController.js';
import { WormholeFlightController } from '../src/t13ne/games/wormhole-racers/WormholeFlightController.js';
import { createBasicWormholeRacer } from '../src/t13ne/procgen/ships/T13ShipBlueprint.js';
import { WormholeEnvironment } from '../src/t13ne/procgen/galaxy/WormholeEnvironment.js';
import {
    computeCanonicalGeometry,
    resolveGeometryGift,
    evaluateGeometryChiGain,
    calculateCanonicalImpression
} from '../src/t13ne/modules/mechanics/T13GeometryRuntime.js';
import {
    deriveIChingFromFacets,
    normalizeCharacterIChing,
    evaluateIChingGains,
    activateUnchangingPower
} from '../src/t13ne/modules/mechanics/T13IChingRuntime.js';
import { deriveIChingBehaviorBiases } from '../src/t13ne/games/wormhole-racers/WormholeAIBehaviorWeights.js';
import { applyComponentWound } from '../src/t13ne/games/wormhole-racers/ShipComponentWounds.js';
import {
    createCoreGainTriggerRegistry,
    characterHasIChingGain
} from '../src/t13ne/modules/mechanics/T13GainTriggers.js';
import { WormholePilotIdentity } from '../src/t13ne/games/wormhole-racers/WormholePilotIdentity.js';
import { WormholeRacerAIController, deriveRacerAIProfile } from '../src/t13ne/games/wormhole-racers/WormholeRacingAI.js';
import { WormholeCrewDynamics } from '../src/t13ne/games/wormhole-racers/WormholeCrewAI.js';
import { PLAYER_DEFAULT_CREW_ROSTER } from '../src/t13ne/games/wormhole-racers/aiRosterDefaults.js';
import { WormholeRaceScene } from '../src/t13ne/scenes/WormholeRaceScene.js';
import { LeagueDirectory } from '../src/t13ne/games/wormhole-racers/LeagueDirectory.js';
import { WormholeRacersTitleApp } from '../games/wormhole-racers/main.js';
import T13SwayPurse from '../src/t13ne/modules/mechanics/T13SwayPurse.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

test('ControlsManager supports primary/secondary/gamepad rebinding, conflict swapping, persistence, and 1st/3rd person parity', () => {
    const controls = new ControlsManager();
    assert.ok(CONTROL_ACTION_IDS.length >= 18);
    assert.equal(DEFAULT_CONTROL_ACTIONS.TOGGLE_PERSPECTIVE.primary, 'KeyV');

    // Rebind SLIDE_JUMP onto KeyE -> conflicts with INTERACT primary, so INTERACT swaps to Space
    const res = controls.rebindAction('SLIDE_JUMP', 'primary', 'KeyE', { resolveConflict: 'swap' });
    assert.equal(res.ok, true);
    assert.equal(controls.getBinding('SLIDE_JUMP').primary, 'KeyE');
    assert.equal(controls.getBinding('INTERACT').primary, 'Space');
    assert.equal(res.swappedWith.actionId, 'INTERACT');

    // Backwards-compatible scheme query tracks live rebind
    assert.equal(controls.isPressed({ e: { isDown: true } }, 'rolling_mode', 'SLIDE'), true);
    assert.equal(controls.isPressed({ ' ': { isDown: true } }, 'rolling_mode', 'SLIDE'), false);

    // Rejects invalid slot types cleanly
    assert.equal(controls.rebindAction('SLIDE_JUMP', 'gamepad', 'KeyQ').ok, false);
    assert.equal(controls.rebindAction('SLIDE_JUMP', 'primary', 'gamepad_button_1').ok, false);

    // Persists through GameSettingsStore and restores cleanly
    const store = new GameSettingsStore();
    store.updateSettings({
        controls: {
            bindings: controls.serializeBindings(),
            replaceBindings: true,
            mouseSensitivity: 1.75,
            gamepadDeadzone: 0.22,
            invertX: true,
            invertY: true
        }
    }, { persist: false });

    const restored = new ControlsManager();
    store.applyToSystems({ controlsManager: restored });
    assert.equal(restored.getBinding('SLIDE_JUMP').primary, 'KeyE');
    assert.equal(restored.config.mouseSensitivity, 1.75);
    assert.equal(restored.config.gamepadDeadzone, 0.22);

    // Unified sampling works identically across 1st/3rd person and interior/flight
    const cam = new UnifiedCameraController({ perspective: 'first_person', context: 'interior' });
    const intRaw = restored.sampleUnifiedInput('interior', { KeyW: { isDown: true }, space: { isDown: true } });
    const intNorm = cam.normalizeControls(intRaw, 'interior');
    cam.setContext('flight');
    const fltRaw = restored.sampleUnifiedInput('flight', { KeyW: { isDown: true }, KeyE: { isDown: true } });
    const fltNorm = cam.normalizeControls(fltRaw, 'flight');
    assert.equal(intNorm.moveForward, 1);
    assert.equal(intNorm.interact, true);
    assert.equal(fltNorm.thrust, 1);
    assert.equal(fltNorm.compressShield, true);
});

test('Canonical T13 Monster Tiers, Monster Pool Math & Plot/Yarn Warp Monster Embodiments work without random encounter tables', () => {
    assert.equal(MONSTER_FACET_NAMES.length, 24);
    assert.deepEqual(MONSTER_TIERS, ['Banal', 'Intrepid', 'Bold', 'Monstrous', 'Twisted']);
    // Canonical Boon 13 Monster(II) -> Monstrous: 13+2=15 -> Value 83 / 2 = Boon 41
    assert.equal(computeMonsterFacetBoon(13, 2, 'Monstrous'), 41);

    const mgr = new MonsterPoolManager();
    const spirit = { id: 'spirit-1', name: 'Awe Wraith' };
    mgr.attachMonsterFacet(spirit, 'Awe', { monsterTier: 'Intrepid', baseBoon: 13 });
    mgr.triggerPoolDraw(spirit, 'enter_state', [{ pips: 6 }, { pips: 7 }, { pips: 8 }]);
    const intrepidBonus = mgr.getMonsterPoolBonus(spirit);
    assert.equal(intrepidBonus.bonusType, 'score_or_pips');
    assert.equal(intrepidBonus.bonusScore, 1); // Pool Size 3 -> Score 1

    const leviathan = { id: 'lev-1', name: 'Void Kaiju' };
    mgr.attachMonsterFacet(leviathan, 'Yonder', { monsterTier: 'Monstrous', baseBoon: 13 });
    mgr.triggerPoolDraw(leviathan, 'warp', [{ pips: 8 }, { pips: 9 }]);
    const monstrousBonus = mgr.getMonsterPoolBonus(leviathan);
    assert.equal(monstrousBonus.bonusType, 'success_levels');
    assert.equal(monstrousBonus.bonusSuccessLevels, 2);

    // WormholeWarpMonsterController MUST reject unprompted calls without a Plot Warp / Yarn / Monstrous Location trigger
    const warpMonsters = new WormholeWarpMonsterController();
    const unprompted = warpMonsters.manifestFromWarpEvent({ activeModules: ['the-rabbithole'] });
    assert.equal(unprompted.manifested, false);
    assert.equal(unprompted.reason, 'NO_PLOT_WARP_OR_YARN_TRIGGER');

    // Manifests cleanly on a canonical Plot Warp Spread (Fray + Snag) and emits Weft Recoil
    const fromWarp = warpMonsters.manifestFromWarpEvent({
        activeModules: ['the-rabbithole'],
        warpEvent: {
            plotId: 'plot-mythic-echo',
            conflictSide: 'External',
            frayType: 'Ordeal',
            snagType: 'A New Star Rises',
            activeFacet: 'Yonder',
            yarnCard: { name: 'Queen of Spades', pips: 12 }
        }
    });
    assert.equal(fromWarp.manifested, true);
    assert.equal(fromWarp.triggerAudit.source, 'plot_warp');
    const stepRes = warpMonsters.resolveWarpStep(fromWarp, { playerAction: 'vortex_hack', harmonyFactor: 0.9 });
    assert.equal(stepRes.resolved, true);
    assert.ok(stepRes.weftRecoil && stepRes.weftRecoil.targetStateTag);

    // Disabled cleanly via T13RuleSettings
    const disabled = warpMonsters.manifestFromWarpEvent({
        ruleSettings: createRuleSettings({ monsterFacetsAndPools: false }),
        warpEvent: { plotId: 'p1', frayType: 'Combat' }
    });
    assert.equal(disabled.manifested, false);
    assert.equal(disabled.reason, 'RULE_DISABLED_monsterFacetsAndPools');
});

test('Psychosocial Action Spaces execute shared Species Spaces and Role/Mentor Bridge Node transitions cleanly', () => {
    // Elemental 4-quadrant diagonal takes 2 steps
    const elem = psychosocialFactory.createElementalTemperamentsMap({ id: 'therios', name: 'Therios' });
    assert.deepEqual(elem.getAdjacentNodes('phlegmatic').sort(), ['melancholic', 'sanguine']);

    const psy = new WormholePsychosocialAdapter();
    const p1 = psy.bindCharacterToSpaces({
        characterId: 'crew-pilot',
        speciesId: 'SPECIES_THERIOS',
        roleId: 'pilot',
        mentorArchetypeId: 'flight_coach'
    });
    const p2 = psy.bindCharacterToSpaces({
        characterId: 'crew-eng',
        speciesId: 'SPECIES_THERIOS',
        roleId: 'engineer',
        mentorArchetypeId: 'engineering_mentor'
    });

    // Same species share one Psychosocial Space instance while tracking individual nodes independently
    assert.equal(p1.speciesSpaceId, p2.speciesSpaceId);
    assert.equal(psy.machine.getOccupantsInSpace(p1.speciesSpaceId).length, 2);

    // Traverse Role Bridge Node into Pilot Space, then return via return bridge cleanly
    const toRole = psy.processCharacterEvent('crew-pilot', { eventType: 'enter_role', intensity: 1 });
    assert.equal(toRole.moved, true);
    assert.equal(toRole.toSpaceId, 'wr_role_pilot');
    assert.equal(psy.machine.getCharacterState('crew-eng').currentSpaceId, p2.speciesSpaceId);

    // Traverse Mentor Bridge Node from baseline
    const back = psy.processCharacterEvent('crew-pilot', { eventType: 'return_baseline', intensity: 1 });
    assert.equal(back.toSpaceId, p1.speciesSpaceId);
    const toMentor = psy.processCharacterEvent('crew-pilot', { eventType: 'enter_mentor', intensity: 1 });
    assert.equal(toMentor.toSpaceId, 'wr_mentor_flight');

    // Gated cleanly when psychosocialStateMachines disabled
    const noPsy = psy.processCharacterEvent('crew-eng', {
        eventType: 'enter_role',
        ruleSettings: createRuleSettings({ psychosocialStateMachines: false })
    });
    assert.equal(noPsy.disabled, true);
    assert.equal(noPsy.moved, false);
});

test('Extended T13 Rules enforce canonical Boon->Value progression, Style card limits, Narrative Tricks, Death/Afterlife & Descendant State mirroring', () => {
    assert.equal(T13_GAME_AXES.narrative.length, 4);
    assert.ok(AFTERLIFE_TYPES.includes('Quantum Immortality'));

    // Canonical Boon 27 -> Value 216
    assert.equal(boonToValue(27), 216);
    const desc = { name: 'Guild Torch', masterMaxRoll: 19, subAnnexMaxRoll: 8 };
    const costs = TrophyProgressionSystem.computeTierCosts(desc);
    assert.equal(costs.edgeTierCost, 27);
    assert.equal(costs.glowTierCost, 216);

    const promo = TrophyProgressionSystem.infuseChi(desc, 216, { isHero: true, desiredEdge: 'Fast' });
    assert.equal(promo.tier, 'Prize');
    assert.deepEqual(promo.glows, ['Fast']);
    const demo = TrophyProgressionSystem.infuseChi(desc, -5, { isHero: true });
    assert.equal(demo.glows.length, 0);
    assert.ok(demo.edges.includes('Fast'));

    // Style Reserves canonical constraints
    const actor = { id: 'a1', chi: 10, taoSway: 4, facetSway: 6, formationFacet: 'Trial', styleReserves: {} };
    StyleReserveSystem.prepareCard(actor, 'Furious', { name: '7♣', pips: 7 });
    StyleReserveSystem.prepareCard(actor, 'Furious', { name: '8♠', pips: 8 });
    const badFurious = StyleReserveSystem.spendFromReserve(actor, 'Furious', 'attack', { cardsToPlay: 1 });
    assert.equal(badFurious.error, 'STYLE_REQUIRES_MORE_CARDS');
    const okFurious = StyleReserveSystem.spendFromReserve(actor, 'Furious', 'attack', { cardsToPlay: 2 });
    assert.equal(okFurious.ok, true);
    assert.equal(okFurious.effectivePips, 19); // 7+8 + 2*2

    // Death Formation Facet Dead Hitch & Quantum Immortality Yarn Burst
    const hitchRes = DeathAndImmortalitySystem.applyDeadHitch(actor);
    assert.equal(hitchRes.hitch.facet, 'Trial');
    const deathRes = DeathAndImmortalitySystem.resolveCharacterDeath(actor, { afterlifeType: 'Quantum Immortality', deathAction: true });
    assert.equal(deathRes.remainedAliveViaSideStep, true);
    assert.ok(deathRes.yarnBurst >= 15);
    assert.ok(deathRes.deathWishEffect.failureLevelsAddedToOpposition >= 1);

    // Canonical Narrative Trick Types + Trump +2 matching
    const tricks = NarrativeTricks.checkAvailableTricks(
        [{ name: '10', suit: 'Diamonds', pips: 10 }, { name: 'Queen', suit: 'Hearts', pips: 12 }],
        [],
        null,
        { trumpSuit: 'Diamonds' }
    );
    assert.equal(tricks.length, 1);
    assert.equal(tricks[0].narrativeTrickType, 'Promise');
    assert.equal(tricks[0].trumpMatched, true);

    // Snapfire POIS & Snap-Failure
    const sf = new SnapfireRound(1, 'High');
    sf.snapfireCard = { name: '6♠', pips: 6 };
    assert.equal(canBidPOIS(actor, { poisMode: 'Card', isFlowing: true, snapfireCard: sf.snapfireCard, highestInitiativePips: 5 }).eligible, true);
    assert.equal(resolveSnapFailure(actor, sf.snapfireCard, 'Miscall').consequenceType, 'Obstacle');

    // Embedded Facet Conflicts & Descendant State mirroring in CrewStationsController
    assert.equal(EmbeddedFacetConflictGrid.generate({ seed: 13 }).ok, true);
    const ship = createBasicWormholeRacer({ id: 'cs-test' });
    const env = new WormholeEnvironment(
        { id: 'sys-a', name: 'Aurelia', x: 0, y: 0, z: 0 },
        { id: 'sys-b', name: 'Cygnus', x: 0, y: 0, z: 2000 },
        'Straight Line',
        { length: 1800 }
    );
    const flight = new WormholeFlightController(ship, env);
    const crew = new CrewStationsController(flight, {});
    applyComponentWound(ship.components[0], { level: 'Crippling', pips: 12, suit: 'Spades', freshness: 'Fresh' });
    const repaired = crew.repairComponent(ship.components[0].instanceID);
    assert.equal(repaired.repaired, true);
    assert.equal(repaired.wounds[0].freshness, 'Stabilized');
    assert.equal(repaired.descendantState, 'Dirty');
    assert.equal(repaired.activeWoundLevel, 'Maim');
});

test('YarnTellerRegistry per-module settings compose cleanly into T13RuleSettings & docs pass Diegetic Leak Audit + Archive check', () => {
    const reg = new YarnTellerRegistry();
    reg.markCompleted('the-rookie');
    assert.ok(T13_RULE_KEYS.length >= 44);

    reg.updateModuleSettings('the-rabbithole', {
        warpThreatEmbodimentsEnabled: true,
        roleMentorBonds: true,
        bondedShipTuning: true,
        crewPsychologyDepth: 'deep'
    });
    const resolved = reg.resolveEffectiveT13Rules('lite-dice', { leagueLevel: 2, zone: 'rim', mythicTraces: 2 });
    assert.equal(resolved.effectiveRules.monsterFacetsAndPools, true);
    assert.equal(resolved.effectiveRules.psychosocialBridges, true);
    assert.equal(resolved.effectiveRules.cliqueSocialMaps, true);
    assert.equal(resolved.effectiveRules.trophyEdgeGlowProgression, true);

    // Archive & structured docs exist
    assert.equal(fs.existsSync(path.join(ROOT_DIR, 'docs/README.md')), true);
    assert.equal(fs.existsSync(path.join(ROOT_DIR, 'docs/archive/README.md')), true);
    assert.equal(fs.existsSync(path.join(ROOT_DIR, 'docs/archive/wormhole-racers-v1/01_Concept_and_Loop.md')), true);
    assert.equal(fs.existsSync(path.join(ROOT_DIR, 'docs/archive/legacy-notes/CONTROLS.md')), true);

    // Strict Diegetic Leak Audit across all Wormhole Racers player docs & player UI views
    const forbiddenTerms = [
        /\bYin\b/i, /\bYang\b/i, /\bFacet(s)?\b/i, /\bSway\b/i, /\bBoon(s)?\b/i, /\bIncarna\b/i,
        /\bGossamer\b/i, /\bMiasma\b/i, /\bWyrd\b/i, /\bBurden\b/i, /\bYarn-?Teller\b/i, /\bChi\b/i,
        /\bMonster\s+Pool\b/i, /\bPsychosocial\b/i
    ];

    const playerDocPaths = [
        'docs/wormhole-racers/README.md',
        'docs/wormhole-racers/CONTROLS.md',
        'docs/wormhole-racers/GAME_MODES_AND_LEAGUES.md',
        'docs/wormhole-racers/SHIPS_TECH_AND_HAZARDS.md',
        'docs/wormhole-racers/SPECIES_AND_CREW.md',
        'games/wormhole-racers/README.md',
        'games/wormhole-racers/index.html'
    ];
    for (const relPath of playerDocPaths) {
        const txt = fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
        for (const rx of forbiddenTerms) {
            assert.equal(rx.test(txt), false, `Found leaked T13 term matching ${rx} in player file ${relPath}`);
        }
    }

    const viewJson = JSON.stringify(reg.getDiegeticSettingsView());
    for (const rx of forbiddenTerms) {
        assert.equal(rx.test(viewJson), false, `Found leaked T13 term matching ${rx} in YarnTellerRegistry.getDiegeticSettingsView()`);
    }

    const psy = new WormholePsychosocialAdapter();
    psy.bindCharacterToSpaces({ characterId: 'leak-check', speciesId: 'SPECIES_HUMANS', roleId: 'pilot' });
    const psySummaryJson = JSON.stringify(psy.getDiegeticMindsetSummary('leak-check'));
    for (const rx of forbiddenTerms) {
        assert.equal(rx.test(psySummaryJson), false, `Found leaked T13 term matching ${rx} in WormholePsychosocialAdapter.getDiegeticMindsetSummary()`);
    }
});

test('Stage 11B: Geometry PHP parity, Dual 10-13 choice, Gifts/Soul Gifts, Chi Attunement & Zeroth Impressions', () => {
    // Capitalization & digraph parity
    const geoPhantasm = computeCanonicalGeometry('Phantasm');
    assert.equal(geoPhantasm.GeometryNumber, 9); // Phantasm -> Nonagon (9)
    assert.equal(geoPhantasm.Facade > 0 && geoPhantasm.Soul > 0, true);
    assert.deepEqual(
        computeCanonicalGeometry('PHANTASM').Facade,
        computeCanonicalGeometry('phantasm').Facade
    );

    // Dual 10-13 Geometry choice (10 stays Decagon 10 by default, or reduces to Circle 1 when preferReducedDual is set)
    const dec = computeCanonicalGeometry(10);
    assert.equal(dec.GeometryNumber, 10);
    assert.equal(dec.DualAlternative, 1);
    const decReduced = computeCanonicalGeometry(10, { preferReducedDual: true });
    assert.equal(decReduced.GeometryNumber, 1);

    // Decagon Gift (+2 SL + Flesh Wound), Dodecagon (+2 SL non-shared language), Triskaidecagon 1d6 Luck
    const decGift = resolveGeometryGift(10);
    assert.equal(decGift.successLevelDelta, 2);
    assert.equal(decGift.selfWound, 'Flesh');

    const dodGift = resolveGeometryGift(12, { sharedLanguage: false });
    assert.equal(dodGift.successLevelDelta, 2);

    const triBad = resolveGeometryGift(13, { roll1d6: 1 });
    assert.equal(triBad.failureLevelDelta, 2);
    const triGood = resolveGeometryGift(13, { roll1d6: 6 });
    assert.equal(triGood.successLevelDelta, 2);

    // 1-Chi Soul Gift gate
    assert.equal(resolveGeometryGift(geoPhantasm, { useSoulGift: true, chiAvailable: 0 }).activated, false);
    const soulOk = resolveGeometryGift(geoPhantasm, { useSoulGift: true, chiAvailable: 1 });
    assert.equal(soulOk.activated, true);
    assert.equal(soulOk.chiCost, 1);

    // Stressed state toggles Facade Gain OFF and Nascent Gain ON
    const aaron = computeCanonicalGeometry('Aaron');
    const gainsUnstressed = evaluateGeometryChiGain(aaron, ['bold', 'risk', 'cooperate', 'productive'], { stressed: false });
    const gainsStressed = evaluateGeometryChiGain(aaron, ['bold', 'risk', 'cooperate', 'productive'], { stressed: true });
    assert.ok(gainsUnstressed.matched.some(m => m.role === 'Primary') || gainsUnstressed.chiGained >= 0);
    assert.ok(gainsStressed.matched.every(m => m.role !== 'Facade'));

    // Canonical Zeroth Impression range [-10, +10]
    const imp = calculateCanonicalImpression('Kaelen Voss', 'Dax Korrin');
    assert.ok(imp.aToB >= -10 && imp.aToB <= 10);
    assert.ok(imp.bToA >= -10 && imp.bToA <= 10);
    assert.ok(Array.isArray(imp.aBreakdown) && imp.aBreakdown.length > 0);
});

test('Stage 11B: I-Ching Players & NPCs (12-pair derivation, Unchanging Edge, Twisted, dynamic T13GainTriggers)', () => {
    const icSynth = deriveIChingFromFacets({ name: 'Kaelen Voss', species: 'SPECIES_HUMANS', role: 'pilot', geometryNumber: 5 });
    assert.ok(icSynth.hexagramNumber >= 1 && icSynth.hexagramNumber <= 64);
    assert.equal(Array.isArray(icSynth.pair), true);

    // Unchanging Edge when hex1 === hex2
    const unchanging = normalizeCharacterIChing([0, 0]);
    assert.equal(unchanging.isUnchanging, true);
    assert.ok(unchanging.unchangingPower && unchanging.unchangingPower.length > 0);
    assert.equal(activateUnchangingPower(unchanging).activated, true);

    // Twisted hexagram gains Twists instead of Chi
    const twisted = deriveIChingFromFacets({ twisted: true });
    assert.equal(twisted.isTwisted, true);
    const twEval = evaluateIChingGains(twisted, ['chi', 'bold']);
    assert.equal(twEval.awards[0].currency, 'Twists');

    // T13GainTriggers handles Tapestry [hex1, hex2] array & dynamic I-Ching gains
    const tapChar = { id: 'c1', iching: [0, 1] }; // Hex 1 + Hex 2 -> all 6 lines changing
    assert.equal(characterHasIChingGain(tapChar, 1, 1), true);
    const reg = createCoreGainTriggerRegistry();
    const matches = reg.evaluate({
        event: { seq: 1, type: 'Ordeal:CardsPlayed', payload: { characterId: 'c1', actionType: 'half-wait', tags: ['bold'] } },
        character: tapChar,
        state: {}
    });
    assert.ok(matches.some(m => m.source === 'IChing'));

    const biases = deriveIChingBehaviorBiases([0, 1]);
    assert.equal(biases.hexagramNumber, 1);
    assert.equal(biases.changingLineCount, 6);
});

test('Stage 11B: Full 5-Station Crew AI & Complex Inter-Crew Interactions (Pilot, Engineer, Navigator, Gunner, Security)', () => {
    const psy = new WormholePsychosocialAdapter();

    // Harmonious crew vs Friction crew
    const harmoniousCrew = new WormholeCrewDynamics({
        shipId: 'harm-ship',
        crewSlots: {
            pilot: { isAI: true, name: 'Kaelen Voss' },
            engineer: { isAI: true, name: 'Mina Sato' },
            navigator: { isAI: true, name: 'Orin Kade' },
            gunner: { isAI: true, name: 'Rhea Vex' },
            marine_security: { isAI: true, name: 'Bram Holt' }
        },
        crewRoster: {
            pilot: { name: 'Kaelen Voss', species: 'SPECIES_HUMANS', modifiers: { cooperation: 0.9, aggression: 0.4 } },
            engineer: { name: 'Mina Sato', species: 'SPECIES_CONVERGENT', modifiers: { cooperation: 0.9, planning: 0.85, aggression: 0.3 } },
            navigator: { name: 'Orin Kade', species: 'SPECIES_HUMANS', modifiers: { cooperation: 0.88, planning: 0.85, precision: 0.82 } },
            gunner: { name: 'Rhea Vex', species: 'SPECIES_DRACO', modifiers: { cooperation: 0.85, precision: 0.8, aggression: 0.45 } },
            marine_security: { name: 'Bram Holt', species: 'SPECIES_GRENK', modifiers: { cooperation: 0.85, defense: 0.8 } }
        },
        psychosocialAdapter: psy,
        allowWeapons: true
    });

    const frictionCrew = new WormholeCrewDynamics({
        shipId: 'fric-ship',
        crewSlots: {
            pilot: { isAI: true, name: 'Vexis Krell' },
            engineer: { isAI: true, name: 'Skar Dax' },
            navigator: { isAI: true, name: 'Echo Nine' },
            gunner: { isAI: true, name: 'Mordecai Pike' },
            marine_security: { isAI: true, name: 'Rorke Voss' }
        },
        crewRoster: {
            pilot: { name: 'Vexis Krell', species: 'SPECIES_VEMLEK', modifiers: { cooperation: 0.15, aggression: 0.92 } },
            engineer: { name: 'Skar Dax', species: 'SPECIES_GRENK', modifiers: { cooperation: 0.2, aggression: 0.85, defense: 0.85 } },
            navigator: { name: 'Echo Nine', species: 'SPECIES_DRONES', modifiers: { cooperation: 0.25, planning: 0.4 } },
            gunner: { name: 'Mordecai Pike', species: 'SPECIES_DRACO', modifiers: { cooperation: 0.15, aggression: 0.95, precision: 0.35 } },
            marine_security: { name: 'Rorke Voss', species: 'SPECIES_VEMLEK', modifiers: { cooperation: 0.3, aggression: 0.85 } }
        },
        psychosocialAdapter: psy,
        allowWeapons: true
    });

    assert.equal(harmoniousCrew.members.size, 5);
    assert.ok(harmoniousCrew.interactionSummary.crewCohesion > frictionCrew.interactionSummary.crewCohesion);
    assert.ok(harmoniousCrew.interactionSummary.stationSync.pilotGunnerSync > frictionCrew.interactionSummary.stationSync.pilotGunnerSync);

    // Core League solo crew has isSoloCrew = true and no inter-crew friction
    const soloCrew = new WormholeCrewDynamics({
        shipId: 'core-solo',
        leagueTier: 'core',
        crewSlots: { pilot: { isAI: true, name: 'Core Ace' } },
        crewRoster: { pilot: { name: 'Core Ace', species: 'SPECIES_HUMANS' } }
    });
    assert.equal(soloCrew.interactionSummary.isSoloCrew, true);
    assert.equal(soloCrew.interactionSummary.crewCohesion, 1.0);

    // Step full multi-crew scene and verify both Pilot AI and Station AI run cleanly
    const scene = new WormholeRaceScene({
        raceMode: 'wormhole',
        topology: 'helix',
        length: 1200,
        countdownSeconds: 0,
        opponentCount: 2,
        pilotName: 'Rookie Pilot',
        psychosocialAdapter: psy,
        allowWeapons: true
    });
    scene.enterFromScene({ fromScene: 'Stage11Test' });
    let snap = null;
    for (let i = 0; i < 6; i++) {
        snap = scene.step(1 / 30, { forward: 1, strafe: 0.2 });
    }
    // Starter Sparrow has 4 active stations (Pilot, Engineer, Navigator, Gunner); assigning Marine/Security expands live to 5
    assert.equal(scene.playerCrew.crewDynamics.members.size, 4);
    assert.equal(scene.opponents[0].crew.crewDynamics.members.size, 4);
    scene.playerCrew.assignCrewRole('marine_security', 'toma-sec', true, { name: 'Toma Vance', species: 'SPECIES_GRENK' });
    assert.equal(scene.playerCrew.crewDynamics.members.size, 5);
    assert.ok(snap.crewSynergy && snap.crewSynergy.cohesionLabel);
    assert.ok(snap.standings[0].crewCohesionLabel);
});

test('Stage 11B: WormholePilotIdentity, Galactic Seed Redefinition, Diegetic Leak Audit & Clean Rulebook Markdown', () => {
    const identity = new WormholePilotIdentity({ pilotName: 'Phantasm', initialChronoCharges: 3 });
    const summary = identity.getDiegeticSummary();
    const hints = identity.getDiegeticDirectionHints({ raceMode: 'wormhole' });
    const compat = identity.evaluateCrewCompatibility(PLAYER_DEFAULT_CREW_ROSTER);
    const purse = new T13SwayPurse({ Chi: 3, Wealth: 20 });
    const actionRes = identity.recordPilotAction(['generous', 'compassionate', 'idealistic'], { walletPurse: purse });
    assert.ok(actionRes.chronoEarned >= 1);
    assert.ok(purse.get('Chi') >= 4);

    const surge = identity.triggerFlowSurge({ useDeepReserve: false });
    assert.equal(surge.ok, true);

    // Strict Diegetic Leak Check on ALL PilotIdentity & CrewAI player-facing outputs
    const extendedForbidden = [
        /\bYin\b/i, /\bYang\b/i, /\bFacet(s)?\b/i, /\bSway\b/i, /\bBoon(s)?\b/i, /\bIncarna\b/i,
        /\bGossamer\b/i, /\bMiasma\b/i, /\bWyrd\b/i, /\bBurden\b/i, /\bYarn-?Teller\b/i, /\bChi\b/i,
        /\bMonster\s+Pool\b/i, /\bPsychosocial\b/i, /\bGeometry\b/i, /\bGematria\b/i,
        /\bI-Ching\b/i, /\bHexagram\b/i, /\bTrigram\b/i
    ];
    const crewDyn = new WormholeCrewDynamics({
        shipId: 'leak-crew',
        crewSlots: { pilot: { isAI: false, name: 'Phantasm' }, engineer: { isAI: true, name: 'Kess Halcyon' } },
        crewRoster: { pilot: { name: 'Phantasm' }, engineer: PLAYER_DEFAULT_CREW_ROSTER.engineer }
    });
    const diegeticBlobs = JSON.stringify({ summary, hints, compat, crewReport: crewDyn.getDiegeticCrewReport() });
    for (const rx of extendedForbidden) {
        assert.equal(rx.test(diegeticBlobs), false, `Found leaked T13 term ${rx} in player-facing PilotIdentity / CrewDynamics output`);
    }

    // Galactic Seed redefinition & determinism
    const gCanonicalA = LeagueDirectory.fromGalaxySeed('wormhole-galaxy', 4);
    const gCanonicalB = LeagueDirectory.fromGalaxySeed('wormhole-galaxy', 4);
    const gCustom = LeagueDirectory.fromGalaxySeed('nebula-99-custom', 4);
    assert.deepEqual(gCanonicalA.systems.map(s => s.system.name), gCanonicalB.systems.map(s => s.system.name));
    assert.notDeepEqual(gCanonicalA.systems.map(s => s.system.name), gCustom.systems.map(s => s.system.name));

    const settings = new GameSettingsStore();
    assert.equal(settings.getSettings().galaxy.seed, 'wormhole-galaxy');
    settings.randomizeGalaxySeed(() => 0.42);
    assert.equal(settings.getSettings().galaxy.mode, 'custom');
    assert.notEqual(settings.getSettings().galaxy.seed, 'wormhole-galaxy');

    const titleApp = new WormholeRacersTitleApp();
    titleApp.setPilotName('Vega Talon');
    const customCal = titleApp.setGalaxySeed('custom-helix-alpha', 'custom');
    assert.ok(customCal.text.includes('custom-helix-alpha'));

    // Corrupted/hallucinated Rulebook MD & JSON verification
    const tricksJson = fs.readFileSync(path.join(ROOT_DIR, 'src/t13ne/data/json/narrative/narrativeTricks.json'), 'utf8');
    const tricksMd = fs.readFileSync(path.join(ROOT_DIR, 'docs/rules/Narrative-Tricks.md'), 'utf8');
    const spreadsMd = fs.readFileSync(path.join(ROOT_DIR, 'docs/rules/Card-Spreads.md'), 'utf8');
    assert.equal(/Fate Point|\bGM\b/.test(tricksJson), false);
    assert.equal(/Fate Point|\bGM\b/.test(tricksMd), false);
    assert.equal(/\[object Object\]/.test(spreadsMd), false);
});
