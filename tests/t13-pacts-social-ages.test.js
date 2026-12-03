import test from 'node:test';
import assert from 'node:assert/strict';

import {
    YARN_SOCIAL_AGES,
    PACT_TYPES,
    EXTRA_CHARACTER_TIERS,
    TYPICAL_PACT_CEILING,
    getSocialAgeByType,
    getSocialAgeByCard,
    drawSocialAge,
    resolveGroupSizeTier,
    buildPactDemographics,
    createT13Pact,
    advancePactSocialAge
} from '../src/t13ne/modules/mechanics/T13PactSocialAges.js';
import {
    PLOT_RANKS,
    CONFLICT_SIDES,
    deriveLocalSeed,
    regenerateLocalPlotCast,
    regenerateCharacterLife,
    createHistoricalPlot,
    attachSubPlot,
    buildRefereeHistoryBrief
} from '../src/t13ne/modules/narrative/T13HistoricalPlots.js';
import T13NarrativeGenerator from '../src/t13ne/modules/ai/T13NarrativeGenerator.js';
import Referee from '../src/t13ne/modules/systems/t13ne-referee.js';
import { CampaignLoopController } from '../src/t13ne/games/wormhole-racers/CampaignLoopController.js';
import { GalacticHistory } from '../src/t13ne/procgen/galaxy/GalacticHistory.js';
import { SystemGenerator } from '../src/t13ne/procgen/system/SystemGenerator.js';
import { PlanetarySystemGenerator } from '../src/t13ne/procgen/system/PlanetarySystemGenerator.js';
import { generateSystemStations } from '../src/t13ne/games/wormhole-racers/StationEconomyController.js';
import { createBasicWormholeRacer } from '../src/t13ne/procgen/ships/T13ShipBlueprint.js';
import { WormholeEnvironment } from '../src/t13ne/procgen/galaxy/WormholeEnvironment.js';
import { WormholeFlightController } from '../src/t13ne/games/wormhole-racers/WormholeFlightController.js';
import { CrewStationsController } from '../src/t13ne/games/wormhole-racers/CrewStationsController.js';

test('Yarn Card Social Ages load all 54 cards and drive T13 Pact Descendant lifecycle', () => {
    assert.equal(YARN_SOCIAL_AGES.length, 54, 'all 54 Yarn cards include Age definitions');
    assert.ok(PACT_TYPES.length >= 8, 'sway_descendants_pacts.json loaded all Pact tiers');
    assert.deepEqual(EXTRA_CHARACTER_TIERS, ['Vex', 'Chorus', 'Cast']);
    assert.equal(TYPICAL_PACT_CEILING, 'Grunt');

    const reasonAge = getSocialAgeByType('Reason');
    assert.equal(reasonAge?.cardKey, '4♦');
    assert.ok(reasonAge?.rules.length > 20);

    const warAge = getSocialAgeByCard('7♠');
    assert.equal(warAge?.ageType, 'War');

    const smallGroup = resolveGroupSizeTier(5);
    assert.equal(smallGroup.chi, 3);

    const pact = createT13Pact({
        name: 'Vega Miner Guild',
        pactCategory: 'society',
        pactType: 'Society Pact',
        populationCount: 450000,
        seed: 'vega-miners'
    });
    assert.equal(pact.descendantType, 'Pact');
    assert.equal(pact.incarna, 'Dominion');
    assert.equal(pact.masterAnnex.annexType, 'Pact');
    assert.ok(pact.socialAge?.cardKey && pact.socialAge?.title.startsWith('Age of '));
    assert.equal(pact.demographics.mostMembersAreExtras, true);
    assert.equal(pact.demographics.typicalCeiling, 'Grunt');
    assert.equal(pact.demographics.heroOrAboveShare, 0);
    assert.ok(pact.demographics.extrasShare >= 0.92);
    assert.ok(pact.pricing?.chi > 0);

    const nextAge = advancePactSocialAge(pact, { seed: 'vega-miners-shift', reason: 'Guild Schism' });
    assert.equal(pact.socialAgeHistory.length, 2);
    assert.equal(nextAge.reason, 'Guild Schism');
    assert.notEqual(nextAge.cardKey, pact.socialAgeHistory[0].cardKey);
});

test('Historical Plot hierarchy connects Galactic Cycle -> Era Epics -> Event Arcs -> System Volume -> Planet Chronicles', async () => {
    assert.ok(PLOT_RANKS.Cycle && PLOT_RANKS.Epic && PLOT_RANKS.Volume && PLOT_RANKS.Arc && PLOT_RANKS.Story);
    assert.equal(CONFLICT_SIDES.includes('Dominant') && CONFLICT_SIDES.includes('Pressed'), true);

    const gal = await GalacticHistory.generateHeadless('pacts-plots-seed-1', { force: true });
    assert.ok(gal.mythicCyclePlot, 'GalacticHistory creates Mythic Cycle plot');
    assert.equal(gal.mythicCyclePlot.Rank, 'Cycle');
    assert.ok(gal.modernCyclePlot, 'GalacticHistory creates Modern Cycle plot');
    assert.equal(gal.modernCyclePlot.Rank, 'Cycle');
    assert.equal(gal.modernCyclePlot.mythicCyclePlotId, gal.mythicCyclePlot.id);
    assert.equal(gal.cyclePlot.id, gal.modernCyclePlot.id, 'gal.cyclePlot aliases Modern Cycle');
    assert.ok(Array.isArray(gal.mythicTraces) && gal.mythicTraces.length >= 1, 'Mythic Cycle leaves traces into Modern Cycle');
    assert.ok(gal.cyclePlot.significator?.cardKey, 'Cycle plot draws Yarn Card Plot Significator');
    assert.ok(
        gal.cyclePlot.conflict.sides.Dominant.boon > gal.cyclePlot.conflict.sides.Pressed.boon,
        'Dominant Conflict side strictly exceeds Pressed side Boon'
    );

    const eraPlots = GalacticHistory.getEraPlots();
    assert.equal(eraPlots.length, gal.timeline.length);
    for (const age of gal.timeline) {
        assert.ok(age.socialAge?.cardKey && age.yarnCard === age.socialAge.cardKey, 'timeline age has Yarn card Social Age');
        assert.equal(age.plot?.Rank, 'Epic');
        assert.ok([gal.mythicCyclePlot.id, gal.modernCyclePlot.id].includes(age.plot?.parentPlotId));
        assert.equal(age.plot?.cyclePlotId, age.plot?.parentPlotId);
    }

    assert.ok(gal.activeSpecies.every(s => s.pact?.descendantType === 'Pact' && s.pact?.incarna === 'Dominion'), 'active species have Nation Pacts');
    assert.ok(gal.corporations.every(c => c.pact?.descendantType === 'Pact' && c.socialAge?.cardKey), 'corporations have Guild Pacts + Social Ages');
    assert.ok(gal.leagues.every(l => l.pact?.descendantType === 'Pact' && l.plot?.Rank === 'Arc'), 'leagues have League Pacts + Arc Sub-Plots');
    assert.ok(gal.wars.every(w => w.plot?.Rank === 'Arc'), 'wars create Arc Sub-Plots');
    assert.ok(gal.relics.every(r => r.plot?.Rank === 'Arc'), 'relics create Arc Sub-Plots');

    const sysGen = new SystemGenerator(null, {});
    const sys = await sysGen.generateSystemLore(
        { id: 'sys-pact-1', x: 110, y: -60, z: 0, r: 0.45, starClass: 'G' },
        { n1: 0.34, n2: 0.62, n3: 0.48, n4: 0.82 },
        { seed: 'pacts-plots-seed-1', numPlanets: 4 }
    );

    assert.ok(sys.historyPlot, 'System carries causal Epic or Volume historical plot');
    assert.ok(['Epic', 'Volume'].includes(sys.historyPlot.Rank), 'System Plot uses Epic or Volume rank');
    assert.equal(sys.historyPlot.cyclePlotId, gal.cyclePlot.id);
    assert.ok(sys.historyPlot.parentPlotId, 'System Plot links up to active Era/Cycle plot');
    assert.ok(Array.isArray(sys.mythicTraces) && sys.mythicTraces.length >= 1, 'System exposes lingering Mythic traces');
    assert.ok(sys.locationStory?.origin?.summary && sys.locationStory?.historicalEvents?.length >= 2, 'System carries universal origin & historical events');
    assert.ok(sys.socialAge?.cardKey && sys.socialAge?.rules, 'System has Yarn Card Social Age');
    assert.equal(sys.societyPact?.descendantType, 'Pact');
    assert.equal(sys.societyPact?.demographics.mostMembersAreExtras, true);
    assert.equal(sys.societyPact?.demographics.typicalCeiling, 'Grunt');
    assert.ok(sys.inhabitantsPacts.length >= 1, 'System inhabitants organized as Pacts');

    const planetGen = new PlanetarySystemGenerator(null, null, null);
    const planets = await planetGen.generatePlanets(sys);
    const inhabited = planets.filter(p => p.societyPact);
    const uninhabited = planets.filter(p => !p.societyPact);
    assert.ok(inhabited.length >= 1, 'at least one inhabited/homeworld planet has a societyPact');

    for (const planet of planets) {
        assert.ok(planet.locationStory?.origin?.summary, 'every planet (even barren) has an origin story');
        assert.ok(planet.locationStory?.historicalEvents?.length >= 2, 'every planet has historical events');
        assert.ok(planet.storyPlot && ['Volume', 'Arc', 'Story'].includes(planet.storyPlot.Rank), 'planet Plot uses Volume, Arc, or Story rank');
        assert.equal(planet.storyPlot.parentPlotId, sys.historyPlot.id, 'planet Plot nests inside System Plot');
        assert.ok(sys.historyPlot.subPlots.some(sp => sp.id === planet.storyPlot.id));
    }

    for (const barren of uninhabited) {
        assert.equal(barren.societyPact, null, 'uninhabited planets keep societyPact null');
    }

    for (const planet of inhabited) {
        assert.equal(planet.societyPact.descendantType, 'Pact');
        assert.equal(planet.societyPact.incarna, 'Dominion');
        assert.equal(planet.populationDemographics.mostMembersAreExtras, true, 'planetary Pact notes most members are Extras');
        assert.equal(planet.populationDemographics.typicalCeiling, 'Grunt', 'planetary Pact caps normal populace at Grunt');
        assert.equal(planet.populationDemographics.heroOrAboveShare, 0);
        assert.ok(planet.socialAge?.cardKey, 'planet tracks Yarn Card Social Age');
    }
});

test('Station Pacts and Ship Crew Pacts model groups as T13 Pacts with Extra/Grunt tiers and Social Ages', async () => {
    await GalacticHistory.generateHeadless('pacts-crew-station-seed', { force: true });
    const sysGen = new SystemGenerator(null, {});
    const planetGen = new PlanetarySystemGenerator(null, null, null);

    const sys = await sysGen.generateSystemLore(
        { id: 'station-sys-1', x: 50, y: 75, z: 0, r: 0.4, starClass: 'K' },
        { n1: 0.4, n2: 0.5, n3: 0.6, n4: 0.2 },
        { seed: 'pacts-crew-station-seed', numPlanets: 3 }
    );
    const planets = await planetGen.generatePlanets(sys);
    const stations = generateSystemStations(sys, planets, { galaxySystems: [sys] });

    assert.ok(stations.length >= 1);
    const st = stations[0];
    assert.equal(st.stationPact?.descendantType, 'Pact');
    assert.equal(st.stationPact?.demographics.mostMembersAreExtras, true);
    assert.equal(st.stationPact?.demographics.typicalCeiling, 'Grunt');
    assert.ok(st.socialAge?.cardKey);
    assert.ok(st.npcs.every(n => ['Vex', 'Chorus', 'Cast', 'Grunt'].includes(n.characterTier)), 'station NPCs stay within Extra..Grunt tiers');

    const racer = createBasicWormholeRacer({ id: 'pact-sparrow' });
    assert.equal(racer.crewPact?.descendantType, 'Pact');
    assert.equal(racer.crewPact?.pactCategory, 'crew');
    assert.equal(racer.crewPact?.pactType, 'Group Pact');
    assert.ok(racer.crewPact?.socialAge?.cardKey);
    assert.equal(racer.crewPact?.demographics.typicalCeiling, 'Grunt');
    assert.equal(racer.crewPact?.demographics.mostMembersAreExtras, true);

    const env = new WormholeEnvironment({ id: 'a', x: 0, y: 0, z: 0 }, { id: 'b', x: 0, y: 0, z: 1200 }, 'Straight Line');
    const flight = new WormholeFlightController(racer, env);
    const crewCtrl = new CrewStationsController(flight);

    crewCtrl.assignCrewRole('engineer', 'player-eng', false, { characterTier: 'Grunt' });
    assert.equal(crewCtrl.getCrewPact().members.find(m => m.id === 'player-eng')?.characterTier, 'Grunt');
    assert.equal(crewCtrl.getCrewPact().demographics.tierCounts.Grunt, 2);

    const prevKey = crewCtrl.getCrewPact().socialAge.cardKey;
    const shifted = crewCtrl.advanceCrewSocialAge({ seed: 'crew-crisis-shift', reason: 'Circuit Promotion' });
    assert.notEqual(shifted.cardKey, prevKey);
    assert.equal(crewCtrl.getCrewPact().socialAgeHistory.length, 2);

    // Sanity check manual attachSubPlot utility
    const customParent = createHistoricalPlot({ id: 'custom-vol', name: 'Test Volume', rank: 'Volume', scope: 'System' });
    const customChild = createHistoricalPlot({ id: 'custom-story', name: 'Test Story', rank: 'Story', scope: 'World' });
    attachSubPlot(customParent, customChild);
    assert.equal(customChild.parentPlotId, 'custom-vol');
    assert.equal(customParent.subPlots.length, 1);

    const customDemo = buildPactDemographics({ populationCount: 1000, pactCategory: 'society' });
    assert.equal(customDemo.mostMembersAreExtras, true);
    assert.equal(customDemo.typicalCeiling, 'Grunt');
    assert.ok(drawSocialAge({ seed: 'sanity' }).cardKey);
});

test('Hierarchical local seed adjustments & on-demand Plot group/character/history/personal-Plot regeneration', async () => {
    const campaign = new CampaignLoopController();
    await campaign.initializeCampaign({
        seed: 'local-seed-campaign',
        startingWealth: 80,
        systemCount: 2
    });

    const sysA = campaign.systems[0].system;
    const sysB = campaign.systems[1].system;
    assert.ok(sysA.localSeed && sysB.localSeed, 'each system computes a locally-adjusted seed');
    assert.notEqual(sysA.localSeed, sysB.localSeed, 'distinct systems adjust galactic seed differently');

    const planetsA = campaign.systems[0].planets;
    assert.ok(planetsA.length >= 2);
    assert.ok(planetsA[0].localSeed && planetsA[1].localSeed, 'each planet adjusts its parent system seed locally');
    assert.notEqual(planetsA[0].localSeed, planetsA[1].localSeed);
    assert.notEqual(planetsA[0].localSeed, sysA.localSeed);

    const directDerived = deriveLocalSeed(sysA.localSeed, { scope: 'planet', index: 0, name: planetsA[0].name, type: planetsA[0].type, biosphere: planetsA[0].biosphere, socialAge: planetsA[0].socialAge.cardKey });
    assert.equal(planetsA[0].localSeed, directDerived);

    await campaign.selectSystem(0);
    await campaign.orbitPlanet(0);
    const dockRes = campaign.dockAtStation();
    assert.equal(dockRes.ok, true);
    assert.ok(dockRes.station.localSeed, 'station adjusts local seed from anchor/system');
    assert.ok(dockRes.station.npcs.every(n => Boolean(n.lifeSeed) && !n.history && !n.personalPlots), 'stored station NPCs keep only compact lifeSeed');

    const dlgRes = await campaign.openNpcDialogue('station_master');
    assert.equal(dlgRes.ok, true);
    assert.ok(dlgRes.dialogue.npcNarrative, 'Dialogue hydrates NPC narrative ephemerally');
    assert.equal(dlgRes.dialogue.npcNarrative.stored, false);
    assert.ok(dlgRes.dialogue.npcNarrative.history.length >= 2, 'Station Master has regenerated multi-event history');
    assert.equal(dlgRes.dialogue.npcNarrative.personalPlots.length, 2, 'Grunt NPC holds 2 ongoing personal Plots');

    const activityA = campaign.inspectLocalPlotActivity({ includePlayers: true });
    const activityB = campaign.inspectLocalPlotActivity({ includePlayers: true });
    assert.equal(activityA.ok, true);
    assert.equal(activityA.regeneratedOnDemand, true);
    assert.deepEqual(activityA.localGroups, activityB.localGroups, 'local Plot groups regenerate deterministically');
    assert.deepEqual(activityA.backgroundCharacters, activityB.backgroundCharacters, 'background characters, histories & personal Plots regenerate deterministically');

    assert.ok(activityA.localGroups.length >= 2);
    assert.ok(activityA.localGroups.every(g => g.descendantType === 'Pact' && g.incarna === 'Dominion'));
    assert.ok(activityA.backgroundCharacters.length >= 2);
    for (const bg of activityA.backgroundCharacters) {
        assert.equal(bg.stored, false);
        assert.ok(['Vex', 'Chorus', 'Cast', 'Grunt'].includes(bg.characterTier), 'background characters stay Extra..Grunt');
        assert.ok(bg.hook?.cardKey && bg.hook?.hook, 'background character receives Yarn Card Hook');
        assert.ok(bg.life.history.length >= 1, 'background character has regenerated History');
        assert.ok(bg.life.personalPlots.length >= 1, 'background character has >=1 ongoing personal Plot');
    }

    // Verify at least some Grunt character holds multiple simultaneous personal Plots
    const multiPlotChar = regenerateCharacterLife(
        { id: 'bg-grunt-1', name: 'Test Grunt', characterTier: 'Grunt' },
        { seed: 'test-grunt-seed', localPlot: activityA.plot, localGroups: activityA.localGroups }
    );
    assert.equal(multiPlotChar.personalPlots.length, 2);
    assert.equal(multiPlotChar.personalPlots.every(p => p.status === 'Ongoing'), true);

    assert.ok(activityA.playerHooks.length >= 1, 'local Plot generates Player Hook offer');
    const pHook = activityA.playerHooks[0];
    assert.equal(pHook.kind, 'PlotHook');
    assert.equal(pHook.isQuest, false, 'Plot Hooks remain distinct from Quests');
    assert.ok(pHook.tensionTrigger, 'Plot Hook carries a conflict tensionTrigger');
    assert.equal(pHook.canHookPartyPact, true);
    assert.equal(pHook.offered, true);
    assert.equal(pHook.forced, false);

    // Stored Plot itself keeps only compact hookedRefs, never storing backgroundCharacters
    assert.equal(activityA.plot.backgroundCharacters, undefined);
    const acceptOut = campaign.acceptLocalPlotHook(activityA.plot.id, pHook);
    assert.equal(acceptOut.ok, true);
    assert.ok(activityA.plot.hookedRefs.some(r => r.id === 'player-1' && r.isPlayer === true));

    // Sanity check direct regenerateLocalPlotCast determinism
    const directCast = regenerateLocalPlotCast(activityA.plot, { players: [{ id: 'p-extra', name: 'Co-Pilot' }] });
    assert.equal(directCast.playerHooks.length, 1);
});

test('Stations carry locationStory and Referee summarizes Mythic-to-Local history into flavor text', async () => {
    const gal = await GalacticHistory.generateHeadless('referee-flavor-seed-1', { force: true });
    const sysGen = new SystemGenerator(null, {});
    const sys = await sysGen.generateSystemLore(
        { id: 'sys-ref-1', x: 12, y: 18, z: 0, r: 0.35, starClass: 'K' },
        { n1: 0.41, n2: 0.55, n3: 0.28, n4: 0.67 },
        { seed: 'referee-flavor-sys-1', numPlanets: 3 }
    );
    const planetGen = new PlanetarySystemGenerator(null, null, null);
    const planets = await planetGen.generatePlanets(sys);
    const stations = generateSystemStations(sys, planets);
    assert.ok(stations.length >= 1);
    assert.ok(stations.every(st => st.locationStory?.origin?.summary && st.locationStory?.historicalEvents?.length >= 2));

    const targetStation = stations[0];
    const targetPlanet = planets[0];
    const brief = buildRefereeHistoryBrief({
        galacticHistory: gal,
        system: sys,
        planet: targetPlanet,
        station: targetStation
    });
    assert.ok(brief.mythicCycle?.id);
    assert.ok(brief.modernCycle?.id);
    assert.equal(brief.location.kind, 'station');
    assert.ok(brief.fallbackFlavorText.includes(targetStation.name));

    const fallbackText = await T13NarrativeGenerator.generateHistoricalFlavorText(brief, {
        aiService: { isInitialized: false }
    });
    assert.equal(fallbackText, brief.fallbackFlavorText);

    const mockAIService = {
        isInitialized: true,
        async generateText(prompt) {
            assert.ok(prompt.includes('Mythic Cycle'));
            return `Custom Referee Narration for ${targetStation.name}.`;
        }
    };
    const aiText = await T13NarrativeGenerator.generateHistoricalFlavorText(brief, { aiService: mockAIService });
    assert.equal(aiText, `Custom Referee Narration for ${targetStation.name}.`);

    const summary = Referee.summarizeHistoricalContext({
        galacticHistory: gal,
        system: sys,
        planet: targetPlanet,
        station: targetStation
    });
    assert.equal(summary.system?.id, sys.id);

    const narrated = await Referee.narrateLocationFlavor(
        { galacticHistory: gal, system: sys, planet: targetPlanet, station: targetStation },
        { aiService: mockAIService }
    );
    assert.equal(narrated.flavorText, `Custom Referee Narration for ${targetStation.name}.`);
    assert.ok(Referee.chronicle.some(entry => entry.source === 'RefereeHistory' && entry.message === narrated.flavorText));
});
