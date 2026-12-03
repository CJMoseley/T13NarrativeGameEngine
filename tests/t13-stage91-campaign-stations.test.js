import test from 'node:test';
import assert from 'node:assert/strict';

import { GalacticHistory } from '../src/t13ne/procgen/galaxy/GalacticHistory.js';
import TerritoryManager from '../src/t13ne/procgen/galaxy/TerritoryManager.js';
import { SystemHistoryGenerator } from '../src/t13ne/procgen/system/SystemHistoryGenerator.js';
import { SystemGenerator } from '../src/t13ne/procgen/system/SystemGenerator.js';
import { PlanetarySystemGenerator } from '../src/t13ne/procgen/system/PlanetarySystemGenerator.js';
import {
    StationEconomyController,
    generateSystemStations
} from '../src/t13ne/games/wormhole-racers/StationEconomyController.js';
import { ShipDesignerController } from '../src/t13ne/games/wormhole-racers/ShipDesignerController.js';
import { createBasicWormholeRacer } from '../src/t13ne/procgen/ships/T13ShipBlueprint.js';
import {
    CampaignLoopController,
    CAMPAIGN_PHASES
} from '../src/t13ne/games/wormhole-racers/CampaignLoopController.js';
import { ShipyardScene } from '../src/t13ne/scenes/ShipyardScene.js';
import { DialogueScene } from '../src/t13ne/scenes/DialogueScene.js';
import { T13Session } from '../src/t13ne/modules/systems/T13Session.js';

test('Stage 9.1 Causal Pipeline: GalacticHistory -> TerritoryManager -> SystemHistoryGenerator -> System/Planets', async () => {
    const galA = await GalacticHistory.generateHeadless('stage91-causal-seed', { force: true });
    assert.ok(galA.timeline.length >= 5, 'timeline should include multiple galactic ages');
    assert.ok(galA.corporations.length >= 3, 'should spawn >=3 corporations');
    assert.ok(galA.wars.length >= 1, 'should record >=1 galactic war');
    assert.ok(galA.relics.length >= 1, 'should record >=1 precursor relic discovery');
    assert.ok(galA.leagues.length >= 2, 'should record >=2 racing leagues');
    assert.equal(GalacticHistory.getTimeline().length, galA.timeline.length);

    const corpModes = galA.corporations.map(c => c.preferredMode);
    assert.ok(corpModes.every(Boolean), 'every corporation carries a preferredMode');

    const star = { id: 'causal-star-1', x: 120, y: -85, z: 0, r: 0.42, starClass: 'G' };
    const influences = TerritoryManager.getAllInfluencesAt(star.x, star.y, star.z);
    assert.ok(influences && typeof influences === 'object');

    const sysGen = new SystemGenerator(null, {});
    const sysA = await sysGen.generateSystemLore(
        star,
        { n1: 0.25, n2: 0.55, n3: 0.72, n4: 0.31 },
        { seed: 'stage91-causal-seed', numPlanets: 4 }
    );
    assert.ok(sysA.systemHistory, 'system should carry causal systemHistory');
    assert.ok(sysA.musicalKey?.mode && Number.isFinite(sysA.musicalKey?.tuningHz), 'system has local musicalKey');
    assert.ok(sysA.culture?.formation && sysA.culture?.potency, 'system has generated CultureProfile');
    assert.equal(sysA.systemHistory.warScars?.count >= 0, true);
    assert.equal(sysA.systemHistory.relicSites?.count >= 0, true);

    const histDirectA = new SystemHistoryGenerator({ id: star.id, ...star }, GalacticHistory, 'stage91-causal-seed:causal-star-1').generate();
    const histDirectB = new SystemHistoryGenerator({ id: star.id, ...star }, GalacticHistory, 'stage91-causal-seed:causal-star-1').generate();
    assert.deepEqual(histDirectA.musicalKey, histDirectB.musicalKey);
    assert.equal(histDirectA.era, histDirectB.era);

    const planetGen = new PlanetarySystemGenerator(null, null, null);
    const planets = await planetGen.generatePlanets(sysA);
    assert.equal(planets.length, 4);
    assert.ok(planets.some(p => p.hasSpacePort), 'at least one planet in system hosts a spaceport');
    assert.ok(planets.every(p => p.culture && p.systemHistorySummary), 'planets inherit system culture & causal history summary');
});

test('Stage 9.1 Stations, Corporate Shops, Scrapyards, Cargo Market & Puppeted NPCs operate in Wealth Sway', async () => {
    await GalacticHistory.generateHeadless('stage91-economy-seed', { force: true });
    const sysGen = new SystemGenerator(null, {});
    const planetGen = new PlanetarySystemGenerator(null, null, null);

    const sys1 = await sysGen.generateSystemLore(
        { id: 'econ-s1', x: -180, y: 95, z: 0, r: 0.5, starClass: 'K' },
        { n1: 0.3, n2: 0.4, n3: 0.6, n4: 0.2 },
        { seed: 'stage91-economy-seed', numPlanets: 3 }
    );
    const sys2 = await sysGen.generateSystemLore(
        { id: 'econ-s2', x: 240, y: -140, z: 0, r: 0.6, starClass: 'F' },
        { n1: 0.7, n2: 0.5, n3: 0.3, n4: 0.8 },
        { seed: 'stage91-economy-seed', numPlanets: 3 }
    );
    const planets1 = await planetGen.generatePlanets(sys1);
    const stations = generateSystemStations(sys1, planets1, { galaxySystems: [sys1, sys2] });

    assert.ok(stations.length >= 1, 'generates at least one dockable station');
    const st = stations[0];
    assert.equal(st.descendantType, 'Location');
    assert.ok(st.locationCost?.chi > 0 && st.locationCost?.amount > 0, 'station carries T13 Descendant locationCost');
    assert.ok(st.npcs.length >= 4, 'station hosts puppeted resident NPCs');
    assert.ok(st.npcs.every(n => n.voiceProfile && n.speciesDescendant && n.puppetConfig?.enabled), 'NPCs have VoiceFX + speciesDescendant puppetConfig');
    assert.ok(st.shopInventory.length >= 3, 'station carries corporate component shop inventory');
    assert.ok(st.scrapyardInventory.length >= 1, 'station carries scrapyard inventory');
    assert.ok(st.cargoMarket.length >= 4, 'station carries Wealth Sway cargo market');
    assert.ok(st.leagueRaces.length >= 1 && st.leagueRaces[0].songSections?.length >= 1, 'league races include Wormhole song sections');

    const economy = new StationEconomyController({ startingWealth: 120, maxCargoCapacity: 10 });
    const ship = createBasicWormholeRacer({ id: 'econ-racer' });
    const designer = new ShipDesignerController(ship, economy.walletPurse);

    assert.equal(economy.dockAt(st).ok, true);

    const shopItem = st.shopInventory.find(c => Number(c.wealthSway) <= 80) || st.shopInventory[0];
    const hasExistingSlot = ship.components.some(c => c.usage === shopItem.usage);
    const beforeWealth = economy.getWealthBalance();
    const buyPart = economy.purchaseComponent(shopItem.id, designer, {
        replaceUsage: hasExistingSlot ? shopItem.usage : null
    });
    assert.equal(buyPart.ok, true, 'purchases corporate shop part in Wealth Sway');
    assert.ok(economy.getWealthBalance() <= beforeWealth, 'wallet Wealth decreases or credits salvage');
    assert.equal(designer.walletPurse.get('Wealth'), economy.getWealthBalance(), 'ShipDesigner wallet stays synced');

    const scrapItem = st.scrapyardInventory[0];
    if (scrapItem && economy.getWealthBalance() >= scrapItem.wealthSway) {
        const scrapCountBefore = st.scrapyardInventory.length;
        const buyScrap = economy.purchaseComponent(scrapItem.id, designer, {
            fromScrapyard: true,
            replaceUsage: ship.components.some(c => c.usage === scrapItem.usage) ? scrapItem.usage : null
        });
        assert.equal(buyScrap.ok, true);
        assert.equal(st.scrapyardInventory.length, scrapCountBefore - 1, 'scrapyard stock removes unique salvage purchase');
    }

    const commodity = [...st.cargoMarket].sort((a, b) => a.buyPrice - b.buyPrice)[0];
    const buyCargo = economy.buyCargo(commodity.id, 2);
    assert.equal(buyCargo.ok, true);
    assert.equal(economy.getCargoCount(), 2);

    const sellCargo = economy.sellCargo(commodity.id, 2);
    assert.equal(sellCargo.ok, true);
    assert.equal(economy.getCargoCount(), 0);
});

test('Stage 9.1 Full Campaign Loop + Headless ShipyardScene & DialogueScene Integration', async () => {
    const viewCalls = [];
    const mockViewManager = {
        gameEngine: null,
        renderer: null,
        async showGalaxyMap(arg) { viewCalls.push({ kind: 'galaxy_map', arg }); },
        async showSolarSystem(arg) { viewCalls.push({ kind: 'local_space', arg }); },
        async showPlanetOrbit(arg) { viewCalls.push({ kind: 'planetary_orbit', arg }); },
        async showStationDialogue(arg) { viewCalls.push({ kind: 'dialogue', arg }); },
        async showShipyard(arg) { viewCalls.push({ kind: 'shipyard', arg }); },
        async showWormholeRace(arg) { viewCalls.push({ kind: 'league_race', arg }); }
    };

    const session = new T13Session({ sessionId: 'stage91-campaign-sess', seed: 'stage91-loop' });
    const campaign = new CampaignLoopController({ viewManager: mockViewManager, session });
    assert.ok(CAMPAIGN_PHASES.includes('shipyard') && CAMPAIGN_PHASES.includes('league_race'));

    const initSnap = await campaign.initializeCampaign({
        seed: 'stage91-loop-seed',
        startingWealth: 100,
        systemCount: 3,
        session
    });
    assert.equal(initSnap.phase, 'galaxy_map');
    assert.equal(initSnap.systemCount, 3);

    const sysRes = await campaign.selectSystem(0);
    assert.equal(sysRes.ok, true);
    assert.equal(sysRes.phase, 'local_space');

    const orbitRes = await campaign.orbitPlanet(0);
    assert.equal(orbitRes.ok, true);
    assert.equal(orbitRes.phase, 'planetary_orbit');
    assert.ok(orbitRes.stations.length >= 1);

    const dockRes = campaign.dockAtStation();
    assert.equal(dockRes.ok, true);
    assert.equal(dockRes.phase, 'station_dock');

    const dlgRes = await campaign.openNpcDialogue('league_steward');
    assert.equal(dlgRes.ok, true);
    assert.equal(dlgRes.phase, 'dialogue');

    // Instantiate headless DialogueScene and verify VoiceFX / puppet avatar preparation
    const dialogueScene = new DialogueScene(mockViewManager, {
        campaign,
        station: dockRes.station,
        npc: dlgRes.dialogue.npc
    });
    assert.ok(dialogueScene.puppetedNpcProfile?.voiceProfile, 'DialogueScene prepares VoiceFX avatar profile');
    assert.equal(dialogueScene.puppetedNpcProfile.puppetConfig.enabled, true);

    const yardRes = await campaign.openShipyard();
    assert.equal(yardRes.ok, true);
    assert.equal(yardRes.phase, 'shipyard');

    // Instantiate headless ShipyardScene and purchase/install a corporate upgrade
    const shipyardScene = new ShipyardScene(mockViewManager, {
        campaign,
        station: dockRes.station,
        shipDesigner: campaign.shipDesigner,
        economy: campaign.economy
    });
    await shipyardScene.onLoad();
    const catalog = shipyardScene.getAvailableCatalog();
    assert.ok(catalog.length >= 1, 'ShipyardScene lists available station components');
    const targetUpgrade = catalog.find(c => Number(c.wealthSway || 0) <= 40) || catalog[0];
    const installOut = shipyardScene.purchaseAndInstall(targetUpgrade.id, {
        replaceUsage: campaign.playerShip.components.some(c => c.usage === targetUpgrade.usage) ? targetUpgrade.usage : null
    });
    assert.equal(installOut.ok, true, 'ShipyardScene installs component and remounts preview');
    assert.ok(shipyardScene.shipPreviewGroup, 'ShipyardScene mounts 3D ship preview group');

    const raceOut = await campaign.enterLeagueRace(null, {
        autoRunSteps: 360,
        stepDt: 1 / 30,
        opponentCount: 2
    });
    assert.equal(raceOut.ok, true);
    assert.equal(raceOut.record.finished, true, 'League race completes within campaign step budget');
    assert.equal(raceOut.record.ordealResolved, true, 'RacingOrdealBridge resolves race ordeal');
    assert.equal(campaign.phase, 'station_dock', 'Completing race returns campaign cleanly to docked station');

    // Verify ViewManager lifecycle calls across all stages of the loop
    const calledKinds = viewCalls.map(v => v.kind);
    for (const expected of ['local_space', 'planetary_orbit', 'dialogue', 'shipyard', 'league_race']) {
        assert.ok(calledKinds.includes(expected), `ViewManager received ${expected} transition`);
    }
    const orbitCall = viewCalls.find(v => v.kind === 'planetary_orbit');
    assert.ok(orbitCall.arg.planet.stations.length >= 1, 'PlanetaryOrbitScene payload carries dockable stations');

    dialogueScene.dispose();
    shipyardScene.dispose();
});
