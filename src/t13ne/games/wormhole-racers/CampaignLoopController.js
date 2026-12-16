/**
 * @module Games/WormholeRacers/CampaignLoopController
 * @description Stage 9.1 End-to-End Campaign Loop orchestrator connecting:
 *   GalaxyMapScene (GalacticHistory) -> LocalSpaceScene (SystemGenerator + SystemHistoryGenerator)
 *   -> PlanetaryOrbitScene -> Dockable Stations/Ports (StationEconomyController + DialogueScene)
 *   -> ShipyardScene (ShipDesignerController) -> League Race (WormholeRaceScene + RacingOrdealBridge).
 * Works cleanly both headless (Node/Testbench) and with a live browser ViewManager.
 */

import ProcGen from '../../procgen/ProcGen.js';
import { GalacticHistory } from '../../procgen/galaxy/GalacticHistory.js';
import { SystemGenerator } from '../../procgen/system/SystemGenerator.js';
import { PlanetarySystemGenerator } from '../../procgen/system/PlanetarySystemGenerator.js';
import { createBasicWormholeRacer } from '../../procgen/ships/T13ShipBlueprint.js';
import { ShipDesignerController } from './ShipDesignerController.js';
import { StationEconomyController, generateSystemStations, hydrateNpcNarrative } from './StationEconomyController.js';
import { regenerateLocalPlotCast, hookCharacterIntoPlot, deriveLocalSeed } from '../../modules/narrative/T13HistoricalPlots.js';
import { CommsWindowController } from '../../core/CommsWindowController.js';
import { WormholeRaceScene } from '../../scenes/WormholeRaceScene.js';
import { T13Session } from '../../modules/systems/T13Session.js';
import { CargoAndHitchingSystem } from './CargoAndHitchingSystem.js';
import * as DeepEngineeringSystem from './DeepEngineeringSystem.js';
import { GalacticWarDirector } from './GalacticWarDirector.js';
import { HarpoonLaunchController } from './HarpoonLaunchController.js';
import { SpeciesPortraitRenderer } from '../../rendering/SpeciesPortraitRenderer.js';

export const CAMPAIGN_PHASES = Object.freeze([
    'galaxy_map',
    'local_space',
    'planetary_orbit',
    'station_dock',
    'dialogue',
    'shipyard',
    'league_race'
]);

const STAR_CLASSES = Object.freeze(['G', 'K', 'F', 'A', 'M']);

export class CampaignLoopController {
    constructor({ viewManager = null, session = null, pluginManager = null } = {}) {
        this.viewManager = viewManager;
        this.pluginManager = pluginManager;
        this.session = session || new T13Session({ sessionId: 'campaign-session', seed: 'campaign-seed' });

        this.phase = 'galaxy_map';
        this.seed = 'campaign-seed';
        this.galacticHistory = null;
        this.systems = [];
        this.currentSystem = null;
        this.currentPlanets = [];
        this.currentStations = [];
        this.orbitingPlanet = null;
        this.dockedStation = null;
        this.activeDialogue = null;
        this.activeRace = null;

        this.playerShip = null;
        this.shipDesigner = null;
        this.economy = null;

        this.visitedSystems = [];
        this.completedRaces = [];

        this.cargoSystem = new CargoAndHitchingSystem();
        this.deepEngineering = DeepEngineeringSystem;
        this.warDirector = new GalacticWarDirector();
        this.harpoonController = new HarpoonLaunchController();
        this.portraitRenderer = new SpeciesPortraitRenderer();
    }

    async initializeCampaign({ seed = 'wormhole-campaign-1', startingWealth = 60, systemCount = 4, session = null } = {}) {
        this.seed = String(seed);
        if (session) this.session = session;

        this.galacticHistory = await GalacticHistory.generateHeadless(this.seed, {
            pluginManager: this.pluginManager,
            force: true
        });

        this.economy = new StationEconomyController({ startingWealth });
        this.playerShip = createBasicWormholeRacer({ id: 'player-sparrow', name: 'Sparrow Mk-I' });
        this.shipDesigner = new ShipDesignerController(this.playerShip, this.economy.walletPurse);

        const sysGen = new SystemGenerator(this.pluginManager, {});
        const planetGen = new PlanetarySystemGenerator(this.pluginManager, null, null);
        const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(this.seed, 'sector-stars'));

        const stars = this._buildSectorStars(systemCount, prng);
        this.systems = [];
        for (let i = 0; i < stars.length; i++) {
            const star = stars[i];
            const sys = await sysGen.generateSystemLore(star, {
                n1: prng.nextDouble(),
                n2: prng.nextDouble(),
                n3: prng.nextDouble(),
                n4: prng.nextDouble()
            }, { seed: this.seed, numPlanets: 3 + (i % 3) });

            const planets = await planetGen.generatePlanets(sys);
            this.systems.push({ system: sys, planets, stations: [] });
        }

        // Generate stations once all sector systems exist so League Races can target real neighbor systems
        const allSysData = this.systems.map(entry => entry.system);
        for (const entry of this.systems) {
            entry.stations = generateSystemStations(entry.system, entry.planets, { galaxySystems: allSysData });
        }

        this.phase = 'galaxy_map';
        this.currentSystem = this.systems[0]?.system || null;
        this.currentPlanets = this.systems[0]?.planets || [];
        this.currentStations = this.systems[0]?.stations || [];
        this.orbitingPlanet = null;
        this.dockedStation = null;

        return this.getCampaignSnapshot();
    }

    _buildSectorStars(count, prng) {
        const corps = this.galacticHistory?.corporations || [];
        const stars = [];
        for (let i = 0; i < count; i++) {
            const corp = corps[i % Math.max(1, corps.length)];
            const baseX = corp?.position?.x ?? (prng.nextDouble() * 1600 - 800);
            const baseY = corp?.position?.y ?? (prng.nextDouble() * 1600 - 800);
            stars.push({
                id: `star-${i + 1}`,
                x: Number((baseX + (prng.nextDouble() - 0.5) * 180).toFixed(1)),
                y: Number((baseY + (prng.nextDouble() - 0.5) * 180).toFixed(1)),
                z: 0,
                r: Number(Math.min(0.95, Math.max(0.1, prng.nextDouble())).toFixed(3)),
                angle: prng.nextDouble() * Math.PI * 2,
                starClass: STAR_CLASSES[i % STAR_CLASSES.length]
            });
        }
        return stars;
    }

    async openGalaxyMap() {
        this.phase = 'galaxy_map';
        this.dockedStation = null;
        this.economy?.undock();
        if (this.viewManager?.showGalaxyMap) {
            await this.viewManager.showGalaxyMap(this.currentSystem?.star || null);
        }
        return this.getCampaignSnapshot();
    }

    async selectSystem(indexOrId) {
        const entry = typeof indexOrId === 'number'
            ? this.systems[Math.max(0, Math.min(this.systems.length - 1, indexOrId))]
            : this.systems.find(e => e.system.id === indexOrId || e.system.name === indexOrId) || this.systems[0];

        if (!entry) return { ok: false, error: 'SYSTEM_NOT_FOUND' };

        this.currentSystem = entry.system;
        this.currentPlanets = entry.planets;
        this.currentStations = entry.stations;
        this.orbitingPlanet = null;
        this.dockedStation = null;
        this.economy?.undock();
        this.phase = 'local_space';

        if (!this.visitedSystems.includes(entry.system.id)) {
            this.visitedSystems.push(entry.system.id);
        }

        if (this.viewManager?.showSolarSystem) {
            await this.viewManager.showSolarSystem({
                systemDetails: entry.system,
                planets: entry.planets,
                star: entry.system.star
            });
        }

        return { ok: true, phase: this.phase, system: entry.system, planets: entry.planets, stations: entry.stations };
    }

    async orbitPlanet(planetIndexOrName = 0) {
        if (!this.currentPlanets.length) return { ok: false, error: 'NO_PLANETS_IN_SYSTEM' };

        const planet = typeof planetIndexOrName === 'number'
            ? this.currentPlanets[Math.max(0, Math.min(this.currentPlanets.length - 1, planetIndexOrName))]
            : this.currentPlanets.find(p => p.name === planetIndexOrName) || this.currentPlanets[0];

        this.orbitingPlanet = planet;
        this.dockedStation = null;
        this.economy?.undock();
        this.phase = 'planetary_orbit';

        const orbitalStations = this.currentStations.filter(s => s.planetName === planet.name);
        const availableStations = orbitalStations.length > 0 ? orbitalStations : this.currentStations;

        if (this.viewManager?.showPlanetOrbit) {
            await this.viewManager.showPlanetOrbit({
                planet: { ...planet, stations: availableStations },
                systemDetails: { ...this.currentSystem, stations: availableStations }
            });
        }

        return { ok: true, phase: this.phase, planet, stations: availableStations };
    }

    dockAtStation(stationId = null) {
        const station = stationId
            ? this.currentStations.find(s => s.id === stationId || s.name === stationId)
            : (this.currentStations.find(s => s.planetName === this.orbitingPlanet?.name) || this.currentStations[0]);

        if (!station) return { ok: false, error: 'STATION_NOT_FOUND' };

        const dockRes = this.economy.dockAt(station);
        if (!dockRes.ok) return dockRes;

        this.dockedStation = station;
        this.phase = 'station_dock';
        return { ok: true, phase: this.phase, station };
    }

    async openNpcDialogue(npcId = null) {
        if (!this.dockedStation) return { ok: false, error: 'NOT_DOCKED' };
        const npc = npcId
            ? this.dockedStation.npcs.find(n => n.id === npcId || n.role === npcId)
            : this.dockedStation.npcs[0];
        if (!npc) return { ok: false, error: 'NPC_NOT_FOUND' };

        const activeLocalPlot = this.orbitingPlanet?.storyPlot || this.currentSystem?.historyPlot || null;
        const npcNarrative = hydrateNpcNarrative(npc, { localPlot: activeLocalPlot });
        const primaryPersonalPlot = npcNarrative?.personalPlots?.[0] || null;

        this.phase = 'dialogue';
        this.activeDialogue = {
            stationId: this.dockedStation.id,
            stationName: this.dockedStation.name,
            npc,
            npcNarrative,
            topics: [
                { id: 'greeting', label: 'Station Briefing', text: npc.greeting },
                { id: 'market', label: 'Trade Intel', text: `Local cargo demand favors ${this.dockedStation.cargoMarket.find(c => !c.localAbundant)?.name || 'refined parts'}.` },
                { id: 'league', label: 'League Qualifiers', text: `Drive alignment recommended: ${this.dockedStation.preferredMode} Mode at ${this.dockedStation.tuningHz} Hz.` },
                ...(primaryPersonalPlot ? [{
                    id: 'personal_plot',
                    label: `Personal Plot (${primaryPersonalPlot.significator?.yarnName || 'Thread'})`,
                    text: `${primaryPersonalPlot.name}: ${primaryPersonalPlot.significator?.situation || primaryPersonalPlot.description || 'Active ongoing concern.'}`
                }] : [])
            ]
        };

        if (this.viewManager?.showStationDialogue) {
            await this.viewManager.showStationDialogue({
                campaign: this,
                station: this.dockedStation,
                npc,
                system: this.currentSystem
            });
        }

        return { ok: true, phase: this.phase, dialogue: this.activeDialogue };
    }

    /**
     * Opens a diegetic communications window for a docked station NPC/contact using seed-regenerated
     * narrative context plus optional FPS governor/wormhole static throttling.
     */
    openCommsWindow(npcIdOrIndex = 0, { governor = null, wormholeInstability = 0 } = {}) {
        if (!this.dockedStation) return { ok: false, error: 'NOT_DOCKED' };
        const npcs = this.dockedStation.npcs || [];
        const npc = typeof npcIdOrIndex === 'number'
            ? npcs[Math.max(0, Math.min(npcs.length - 1, npcIdOrIndex))]
            : (npcs.find(n => n.id === npcIdOrIndex || n.role === npcIdOrIndex) || npcs[0]);
        if (!npc) return { ok: false, error: 'NPC_NOT_FOUND' };

        const activeLocalPlot = this.orbitingPlanet?.storyPlot || this.currentSystem?.historyPlot || null;
        const npcNarrative = hydrateNpcNarrative(npc, { localPlot: activeLocalPlot });
        const comms = new CommsWindowController();
        comms.openChannel({
            id: `station-comms-${this.dockedStation.id}-${npc.id}`,
            title: `${this.dockedStation.name} — Comms Link`,
            speakerName: npc.name,
            speakerRole: npc.role,
            stationName: this.dockedStation.name,
            species: npc.species || 'human',
            formation: npc.incarna || 'Key',
            voiceProfile: npc.voiceProfile || null,
            text: npc.greeting,
            dialogueOptions: npcNarrative?.personalPlots?.map(p => p.name) || [],
            locationStory: this.dockedStation.locationStory || null
        });
        const budget = governor?.getBudget ? governor.getBudget() : governor;
        const windowState = comms.step(1 / 60, { wormholeInstability, budget });
        return {
            ok: true,
            station: this.dockedStation,
            npc,
            npcNarrative,
            commsController: comms,
            windowState
        };
    }

    async openShipyard() {
        if (!this.dockedStation) return { ok: false, error: 'NOT_DOCKED' };
        this.phase = 'shipyard';

        if (this.viewManager?.showShipyard) {
            await this.viewManager.showShipyard({
                campaign: this,
                station: this.dockedStation,
                shipDesigner: this.shipDesigner,
                economy: this.economy
            });
        }

        return {
            ok: true,
            phase: this.phase,
            station: this.dockedStation,
            shopInventory: this.economy.getShopCatalog(this.dockedStation),
            scrapyardInventory: this.economy.getScrapyardCatalog(this.dockedStation),
            shipSummary: this.shipDesigner.getDesignSummary()
        };
    }

    /**
     * Enters a station League Race. Optionally steps through to completion when `autoRunSteps > 0`,
     * automatically paying out `RacingOrdealBridge` Wealth Sway prizes into the shared wallet.
     */
    async enterLeagueRace(raceId = null, { autoRunSteps = 0, stepDt = 1 / 30, opponentCount = 2 } = {}) {
        if (!this.dockedStation) return { ok: false, error: 'NOT_DOCKED' };

        const reg = this.economy.registerForLeagueRace(raceId, this.shipDesigner, { station: this.dockedStation });
        if (!reg.ok) return reg;

        const raceSpec = reg.race;
        const startSys = raceSpec.routeSystems[0] || this.currentSystem;
        const endSys = raceSpec.routeSystems[1] || startSys;

        this.phase = 'league_race';
        this.activeRace = new WormholeRaceScene({
            raceId: `${raceSpec.id}-${this.completedRaces.length + 1}`,
            raceMode: raceSpec.raceMode || 'wormhole',
            topology: raceSpec.topology || 'helix',
            startSystem: startSys,
            endSystem: endSys,
            transitSystems: raceSpec.routeSystems,
            engineMode: this.playerShip.engineMode || raceSpec.preferredMode || 'Ionian',
            length: raceSpec.length || 900,
            countdownSeconds: autoRunSteps > 0 ? 0.5 : 3.0,
            startSpeed: 320,
            opponentCount,
            playerShip: this.playerShip,
            session: this.session,
            actorId: 'referee',
            stakes: raceSpec.stakes || 'Medium'
        });

        let lastSnapshot = null;
        if (autoRunSteps > 0) {
            for (let i = 0; i < autoRunSteps && this.activeRace.phase !== 'finished'; i++) {
                lastSnapshot = this.activeRace.step(stepDt, { thrust: 1.0, rollInput: 0.5 });
            }
        }

        if (this.viewManager?.showWormholeRace) {
            await this.viewManager.showWormholeRace({
                campaign: this,
                raceScene: this.activeRace,
                raceSpec
            });
        }

        if (this.activeRace.phase === 'finished') {
            return this.completeActiveRace(lastSnapshot);
        }

        return { ok: true, phase: this.phase, raceSpec, raceScene: this.activeRace };
    }

    completeActiveRace(lastSnapshot = null) {
        if (!this.activeRace) return { ok: false, error: 'NO_ACTIVE_RACE' };
        const prizeWealth = Math.max(
            0,
            Number(this.activeRace.ordealBridge?.getRewardsPurse?.().get?.('Wealth')) || 0
        );
        if (prizeWealth > 0) {
            this.economy.walletPurse.add('Wealth', prizeWealth);
            if (this.shipDesigner?.walletPurse && this.shipDesigner.walletPurse !== this.economy.walletPurse) {
                this.shipDesigner.walletPurse.set?.('Wealth', this.economy.getWealthBalance());
            }
        }

        const record = {
            raceId: this.activeRace.raceId,
            raceMode: this.activeRace.raceMode,
            finished: this.activeRace.phase === 'finished',
            finishTime: this.activeRace.playerFinishTime,
            prizeWealth,
            ordealResolved: Boolean(this.activeRace.ordealBridge?.ordealResolved),
            standings: lastSnapshot?.standings || []
        };
        this.completedRaces.push(record);
        this.phase = 'station_dock';

        return {
            ok: true,
            phase: this.phase,
            record,
            remainingWealth: this.economy.getWealthBalance()
        };
    }

    /**
     * Regenerates local Plot Pact groups, hooked background characters (with ephemeral histories +
     * 1–2 ongoing personal Plots), station NPC hooks, and non-coercive Player Hook offers on demand.
     */
    inspectLocalPlotActivity({ includePlayers = true } = {}) {
        const activePlot = this.orbitingPlanet?.storyPlot || this.currentSystem?.historyPlot || null;
        if (!activePlot) {
            return { ok: false, error: 'NO_ACTIVE_LOCAL_PLOT' };
        }
        const players = includePlayers
            ? [{
                id: 'player-1',
                name: 'Pilot',
                lifeSeed: deriveLocalSeed(this.seed, { scope: 'player', id: 'player-1' }),
                crewPact: this.playerShip?.crewPact || null
            }]
            : [];
        const castSnapshot = regenerateLocalPlotCast(activePlot, {
            players,
            existingCharacters: this.dockedStation?.npcs || []
        });
        return {
            ok: true,
            plot: activePlot,
            ...castSnapshot
        };
    }

    /**
     * Records a lightweight player Hook reference into the target local Plot without storing
     * regenerated character histories or cast graphs on the Plot.
     */
    acceptLocalPlotHook(plotId = null, hookOffer = null) {
        const plotsPool = [
            this.orbitingPlanet?.storyPlot,
            this.currentSystem?.historyPlot,
            ...(this.currentPlanets || []).map(p => p.storyPlot)
        ].filter(Boolean);
        const targetPlot = plotId ? plotsPool.find(p => p.id === plotId) : plotsPool[0];
        if (!targetPlot) return { ok: false, error: 'PLOT_NOT_FOUND' };

        const ref = hookCharacterIntoPlot(
            targetPlot,
            {
                id: hookOffer?.targetId || 'player-1',
                name: hookOffer?.targetName || 'Pilot',
                lifeSeed: deriveLocalSeed(this.seed, { scope: 'player', id: hookOffer?.targetId || 'player-1' })
            },
            {
                side: hookOffer?.targetSide || 'Pressed',
                hook: hookOffer?.hook || null,
                isPlayer: true
            }
        );
        return { ok: true, plotId: targetPlot.id, hookedRef: ref };
    }

    getCampaignSnapshot() {
        return {
            seed: this.seed,
            phase: this.phase,
            systemCount: this.systems.length,
            visitedSystems: [...this.visitedSystems],
            currentSystemName: this.currentSystem?.name || null,
            musicalKey: this.currentSystem?.musicalKey || null,
            orbitingPlanetName: this.orbitingPlanet?.name || null,
            dockedStationId: this.dockedStation?.id || null,
            dockedStationName: this.dockedStation?.name || null,
            walletWealth: this.economy ? this.economy.getWealthBalance() : 0,
            cargoUsed: this.economy ? this.economy.getCargoCount() : 0,
            shipSummary: this.shipDesigner ? this.shipDesigner.getDesignSummary() : null,
            completedRaces: this.completedRaces.length
        };
    }

    /**
     * Produces a compact, seed-first save payload (omitting ephemeral NPC/local-plot graphs
     * so everything regenerates deterministically from local seeds on load).
     */
    exportSaveData() {
        const cargoEntries = this.economy?.cargoHold
            ? Array.from(this.economy.cargoHold.entries()).map(([commodityId, entry]) => ({
                commodityId,
                item: entry.item ? { id: entry.item.id, name: entry.item.name, baseWealth: entry.item.baseWealth } : null,
                quantity: Number(entry.quantity) || 0,
                averageCost: Number(entry.averageCost) || 0
            }))
            : [];
        const shipComponents = Array.isArray(this.playerShip?.components)
            ? this.playerShip.components.map(c => ({
                instanceID: c.instanceID,
                id: c.id,
                wounds: Array.isArray(c.wounds) ? c.wounds : [],
                stressState: c.stressState || null
            }))
            : [];

        return {
            seed: this.seed,
            systemCount: this.systems.length || 4,
            phase: this.phase,
            currentSystemId: this.currentSystem?.id || null,
            orbitingPlanetName: this.orbitingPlanet?.name || null,
            dockedStationId: this.dockedStation?.id || null,
            visitedSystems: [...this.visitedSystems],
            completedRaces: [...this.completedRaces],
            walletWealth: this.economy ? this.economy.getWealthBalance() : 60,
            chiBalance: this.economy ? this.economy.getChiBalance() : 5,
            cargoHold: cargoEntries,
            shipState: {
                id: this.playerShip?.id || 'player-sparrow',
                name: this.playerShip?.name || 'Sparrow Mk-I',
                engineMode: this.playerShip?.engineMode || 'Ionian',
                currentTuning: this.playerShip?.currentTuning ? { ...this.playerShip.currentTuning } : null,
                crewPactSocialAge: this.playerShip?.crewPact?.socialAge?.cardKey || null,
                components: shipComponents
            }
        };
    }

    /**
     * Restores campaign state from a saved snapshot, deterministically regenerating sector lore
     * while reapplying Wealth, cargo, active station/planet location, and ship state.
     */
    async restoreFromSave(saveData = {}) {
        if (!saveData || !saveData.seed) {
            return { ok: false, error: 'INVALID_CAMPAIGN_SAVE' };
        }
        await this.initializeCampaign({
            seed: saveData.seed,
            startingWealth: Number.isFinite(Number(saveData.walletWealth)) ? Number(saveData.walletWealth) : 60,
            systemCount: Math.max(1, Number(saveData.systemCount) || 4),
            session: this.session
        });
        if (Number.isFinite(Number(saveData.chiBalance)) && this.economy?.walletPurse) {
            const curChi = this.economy.getChiBalance();
            this.economy.walletPurse.add('Chi', Number(saveData.chiBalance) - curChi);
        }

        this.visitedSystems = Array.isArray(saveData.visitedSystems) ? [...saveData.visitedSystems] : [];
        this.completedRaces = Array.isArray(saveData.completedRaces) ? [...saveData.completedRaces] : [];

        if (saveData.currentSystemId) {
            const sysEntry = this.systems.find(e => e.system?.id === saveData.currentSystemId);
            if (sysEntry) {
                this.currentSystem = sysEntry.system;
                this.currentPlanets = sysEntry.planets;
                this.currentStations = sysEntry.stations;
            }
        }
        if (saveData.orbitingPlanetName) {
            this.orbitingPlanet = this.currentPlanets.find(p => p.name === saveData.orbitingPlanetName) || null;
        }
        if (saveData.dockedStationId) {
            const station = this.currentStations.find(s => s.id === saveData.dockedStationId) || null;
            if (station) {
                this.economy.dockedStation = station;
                this.dockedStation = station;
            }
        }

        if (this.economy?.cargoHold && Array.isArray(saveData.cargoHold)) {
            this.economy.cargoHold.clear();
            for (const entry of saveData.cargoHold) {
                if (!entry?.commodityId || !(entry.quantity > 0)) continue;
                this.economy.cargoHold.set(entry.commodityId, {
                    item: entry.item || { id: entry.commodityId, name: entry.commodityId },
                    quantity: entry.quantity,
                    averageCost: entry.averageCost || 0
                });
            }
        }

        if (saveData.shipState && this.playerShip) {
            if (saveData.shipState.name) this.playerShip.name = saveData.shipState.name;
            if (saveData.shipState.engineMode) this.playerShip.engineMode = saveData.shipState.engineMode;
            if (saveData.shipState.currentTuning) this.playerShip.currentTuning = { ...saveData.shipState.currentTuning };
            if (Array.isArray(saveData.shipState.components)) {
                for (const savedComp of saveData.shipState.components) {
                    const targetComp = this.playerShip.components?.find(c => c.instanceID === savedComp.instanceID || c.id === savedComp.id);
                    if (targetComp && Array.isArray(savedComp.wounds)) {
                        targetComp.wounds = savedComp.wounds;
                        if (savedComp.stressState) targetComp.stressState = savedComp.stressState;
                    }
                }
            }
        }

        this.phase = saveData.phase || (this.dockedStation ? 'station_dock' : 'galaxy_map');
        return { ok: true, snapshot: this.getCampaignSnapshot() };
    }
}
