import PRNG from '../../modules/systems/t13ne-prng.js';
import { LoreData } from '../lore/LoreData.js';
import Logger from '../../core/Logger.js';
import { ComponentDefs } from '../ships/components/ComponentDefs.js';
import TerritoryManager from './TerritoryManager.js';
import { MODE_TONICS } from '../../modules/minigames/adapters/wormhole/wormholeSong.js';
import { drawSocialAge, createT13Pact } from '../../modules/mechanics/T13PactSocialAges.js';
import { createHistoricalPlot, attachSubPlot } from '../../modules/narrative/T13HistoricalPlots.js';
import { EventDrivenGalacticHistoryEngine } from '../culture/ColonialDriftSimulation.js';

const MODE_NAMES = Object.keys(MODE_TONICS);

const FALLBACK_SPECIES = Object.freeze([
    { id: 'SPECIES_HUMANS', name: 'Humans', type: 'template', commonName: 'Humans', desc: 'Adaptable bipedal voyagers.', uplifts: ['Drones'] },
    { id: 'SPECIES_THERIOCEPHALICS', name: 'Theriocephalics', type: 'template', commonName: 'Theriocephalics', desc: 'Beast-headed artisans and duelists.' },
    { id: 'SPECIES_KATHORRI', name: 'Kathorri', type: 'template', commonName: 'Kathorri', desc: 'Cryogenic crystalline ice-and-superconductor hive navigators.' },
    { id: 'SPECIES_DRACO', name: 'Draco', type: 'template', commonName: 'Draco', desc: 'Winged thermal-harmonic draconids.' },
    { id: 'SPECIES_VEMLEK', name: 'Vemlek', type: 'template', commonName: 'Vemlek', desc: 'Symbiotic void-adapted traders.' },
    { id: 'SPECIES_THF_THF', name: 'Thf-Thf', type: 'template', commonName: 'Thf-Thf', desc: 'Symbiotic nano-neural collective in deformable containment suits.' }
]);

const FALLBACK_CORPORATIONS = Object.freeze({
    ARCHETYPES: {
        Megacorp: { techFocus: ['WORMHOLE', 'DARK_ENERGY'] },
        ShippingHauler: { techFocus: ['ACCELERATOR', 'GENERATION'] },
        TechInnovator: { techFocus: ['FREQUENCY_CHANGING', 'SHIELD_SLIDE'] },
        DefenseContractor: { techFocus: ['SHIELD', 'DEFENCE'] },
        MiningSyndicate: { techFocus: ['PLASMA', 'ELECTRICAL'] }
    },
    NAMING: {
        TEMPLATES: ['{PREFIX} {SUFFIX}', '{MODIFIER} {PREFIX} {SUFFIX}'],
        PREFIXES: ['Aetherion', 'Obsidian', 'Veridian', 'Helios', 'Lyra', 'Valkyrie', 'Chronos', 'Kestrel'],
        SUFFIXES: ['Dynamics', 'Syndicate', 'Guild', 'Industrial', 'Harmonics', 'Works', 'Navigators'],
        MODIFIERS: ['Orbital', 'Quantum', 'Deep-Space', 'Void', 'Imperial', 'Free']
    },
    BANNED_WORDS: []
});

const LEAGUE_TIERS = Object.freeze(['Rookie', 'Circuit', 'Hyper', 'Apex']);
const LEAGUE_SUFFIXES = Object.freeze(['Grand Prix', 'Vortex Cup', 'Horizon Circuit', 'Resonance Run', 'Apex Invitational']);
const RELIC_CLASSES = Object.freeze(['Chronolith Array', 'Harmonic Monolith', 'Nullite Vault', 'First Gate Shard']);
const RELIC_INCARNAS = Object.freeze(['Inertia', 'Key', 'Wyrd', 'Awe', 'Yonder']);

/**
 * Procedurally generates a galactic history timeline, active species, corporations,
 * galactic wars, precursor relic discoveries, and sanctioned racing leagues.
 */
export class GalacticTimelineGenerator {
    constructor(seed, pluginManager = null, loreMaster = null) {
        this.seed = String(seed ?? 'default-seed');
        this.pluginManager = pluginManager;
        this.loreMaster = loreMaster;
        this.prng = PRNG.create(this.seed);

        this.swayEvents = null;
        this.cardsApi = this.pluginManager?.getApi?.('T13', 'CardsAPI') ?? null;
    }

    async generate() {
        const funcName = 'GalacticTimelineGenerator.generate';
        Logger.start(funcName);

        TerritoryManager.reset();
        const params = await this._loadParams();

        const T13NE = this.pluginManager?.getApi?.('T13', 'T13NE');
        const Codex = T13NE?.getModule?.('Codex');
        if (Codex) {
            try {
                this.swayEvents = await Codex.getData('sway', 'sway_events.json');
            } catch {
                this.swayEvents = null;
            }
        }

        const timeline = [];
        let currentTime = -params.galaxyAge;
        const activeSpecies = [];
        const corporations = [];
        const leagues = [];
        const wars = [];
        const relics = [];
        let ageCounter = 1;

        const mythicCyclePlot = createHistoricalPlot({
            id: `plot-mythic-cycle-${this.seed.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}`,
            name: `Mythic Cycle (${this.seed})`,
            rank: 'Cycle',
            scope: 'Galaxy',
            seed: `${this.seed}:mythic-cycle`,
            prng: this.prng,
            cardsApi: this.cardsApi,
            tags: ['HISTORICAL', 'MYTHIC_CYCLE'],
            isActive: false
        });

        const modernCyclePlot = createHistoricalPlot({
            id: `plot-modern-cycle-${this.seed.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}`,
            name: `Modern Cycle (${this.seed})`,
            rank: 'Cycle',
            scope: 'Galaxy',
            seed: `${this.seed}:modern-cycle`,
            prng: this.prng,
            cardsApi: this.cardsApi,
            tags: ['CURRENT_ACTIVE', 'MODERN_CYCLE', 'GALACTIC_CYCLE']
        });
        modernCyclePlot.mythicCyclePlotId = mythicCyclePlot.id;

        const mythicEraCap = 2;

        while (currentTime < params.gameStartTime) {
            const ageDuration = Math.floor(this.prng.nextDouble() * (params.ageDurationRange[1] - params.ageDurationRange[0] + 1)) + params.ageDurationRange[0];
            const ageStart = currentTime;
            const ageEnd = Math.min(ageStart + ageDuration, params.gameStartTime);

            const drawnSocialAge = drawSocialAge({ prng: this.prng, cardsApi: this.cardsApi });
            let ageType = drawnSocialAge.ageType;
            let ageDesc = drawnSocialAge.description;
            if (this.swayEvents && this.swayEvents.length > 0 && !drawnSocialAge.description) {
                const chiRoll = Math.floor(this.prng.nextDouble() * 100) + 1;
                const eventType = this.swayEvents.reduce((prev, curr) =>
                    Math.abs(curr.Chi - chiRoll) < Math.abs(prev.Chi - chiRoll) ? curr : prev
                );
                ageType = eventType.Type;
                ageDesc = eventType.Sway_Type_Description;
            }

            const ageIndex = ageCounter++;
            const isMythicEra = ageIndex <= mythicEraCap;
            const cycleTier = isMythicEra ? 'mythic' : 'modern';
            const parentCycle = isMythicEra ? mythicCyclePlot : modernCyclePlot;
            const ageName = `The ${ageIndex} ${isMythicEra ? 'Mythic ' : ''}Age (${drawnSocialAge.title})`;
            const eraPlot = createHistoricalPlot({
                id: `plot-era-${ageIndex}`,
                name: ageName,
                description: ageDesc,
                rank: 'Epic',
                scope: 'Galaxy',
                socialAge: drawnSocialAge,
                seed: `${this.seed}:era-${ageIndex}`,
                prng: this.prng,
                cardsApi: this.cardsApi,
                tags: isMythicEra ? ['HISTORICAL', 'MYTHIC_ERA'] : ['HISTORICAL', 'MODERN_ERA'],
                isActive: false
            });
            attachSubPlot(parentCycle, eraPlot);

            const age = {
                index: ageIndex,
                age: ageName,
                cycleTier,
                ageType,
                yarnCard: drawnSocialAge.cardKey,
                socialAge: drawnSocialAge,
                socialAgeRules: drawnSocialAge.rules,
                start: ageStart,
                end: ageEnd,
                description: ageDesc,
                plot: eraPlot,
                events: []
            };

            await this._generateEventsForPeriod(age, activeSpecies, corporations, leagues, wars, relics, params);
            eraPlot.memory.events = age.events.map(e => e.description || e.type);
            timeline.push(age);
            currentTime = ageEnd;
        }

        // Ensure minimum galactic anchors so every campaign seed has rich causal history
        const latestAge = timeline[timeline.length - 1];
        if (latestAge) {
            while (activeSpecies.length < 2) {
                const added = await this._createEmergenceEvent(latestAge, activeSpecies, params);
                if (!added) break;
            }
            while (corporations.filter(c => c.status === 'Active').length < 3) {
                this._createCorporationFoundingEvent(latestAge, activeSpecies, corporations, params);
            }
            if (wars.length === 0) {
                this._createWarEvent(latestAge, activeSpecies, corporations, wars);
            }
            if (relics.length === 0) {
                this._createRelicDiscoveryEvent(latestAge, activeSpecies, relics);
            }
            while (leagues.length < 2) {
                this._createLeagueFoundingEvent(latestAge, corporations, activeSpecies, leagues);
            }
            if (latestAge.plot) {
                latestAge.plot.isActive = true;
                if (!latestAge.plot.tags.includes('CURRENT_ACTIVE')) {
                    latestAge.plot.tags.push('CURRENT_ACTIVE');
                }
                latestAge.plot.memory.events = latestAge.events.map(e => e.description || e.type);
                modernCyclePlot.socialAge = latestAge.socialAge;
            }
        }

        if (timeline[0]?.socialAge) {
            mythicCyclePlot.socialAge = timeline[0].socialAge;
        }

        const mythicTraces = [
            ...relics.slice(0, 3).map(r => ({
                id: `trace-${r.id}`,
                kind: 'MythicRelic',
                title: `${r.name} (${r.incarna} Trace)`,
                facet: r.incarna,
                position: r.position,
                radius: r.radius,
                sourcePlotId: r.plot?.id || mythicCyclePlot.id
            })),
            ...wars.slice(0, 2).map(w => ({
                id: `trace-${w.id}`,
                kind: 'MythicScar',
                title: `Echo of ${w.name}`,
                facet: 'Trial',
                position: w.position,
                radius: w.radius,
                sourcePlotId: w.plot?.id || mythicCyclePlot.id
            })),
            ...timeline.filter(a => a.cycleTier === 'mythic').map(a => ({
                id: `trace-era-${a.index}`,
                kind: 'MythicEpoch',
                title: `Legacy of ${a.age}`,
                facet: a.plot?.significator?.facet || 'Wyrd',
                position: null,
                radius: Infinity,
                sourcePlotId: a.plot?.id || mythicCyclePlot.id
            }))
        ];

        const allPacts = [
            ...activeSpecies.map(s => s.pact).filter(Boolean),
            ...corporations.map(c => c.pact).filter(Boolean),
            ...leagues.map(l => l.pact).filter(Boolean)
        ];
        modernCyclePlot.plotDescendants = allPacts.map(p => ({
            id: p.id,
            name: p.name,
            descendantType: p.descendantType,
            pactCategory: p.pactCategory,
            pactType: p.pactType
        }));
        mythicCyclePlot.plotDescendants = activeSpecies.map(s => s.pact).filter(Boolean).map(p => ({
            id: p.id,
            name: p.name,
            descendantType: p.descendantType,
            pactCategory: p.pactCategory,
            pactType: p.pactType
        }));
        modernCyclePlot.mythicTraces = mythicTraces;
        if (corporations[0]?.pact) modernCyclePlot.embodiments.Dominant.push({ id: corporations[0].pact.id, name: corporations[0].pact.name, type: 'Pact', pactType: corporations[0].pact.pactType });
        if (activeSpecies[0]?.pact) modernCyclePlot.embodiments.Pressed.push({ id: activeSpecies[0].pact.id, name: activeSpecies[0].pact.name, type: 'Pact', pactType: activeSpecies[0].pact.pactType });
        if (leagues[0]?.pact) modernCyclePlot.embodiments.Above.push({ id: leagues[0].pact.id, name: leagues[0].pact.name, type: 'Pact', pactType: leagues[0].pact.pactType });
        if (wars[0]) modernCyclePlot.embodiments.Shadows.push({ id: wars[0].id, name: wars[0].name, type: 'WarConflict' });
        for (const trace of mythicTraces.slice(0, 4)) {
            modernCyclePlot.embodiments.DeeperShadows.push({ id: trace.id, name: trace.title, type: trace.kind });
        }

        const driftEngine = new EventDrivenGalacticHistoryEngine({ rootSeed: `${this.seed}:cultural-drift` });
        for (const sp of activeSpecies) {
            driftEngine.registerPolity({
                id: sp.speciesKey || sp.commonName,
                name: sp.commonName,
                species: sp.commonName,
                seed: `${this.seed}:${sp.commonName}`
            });
        }
        const culturalDriftArchive = driftEngine.serializeSeedAndDeltas();

        Logger.end(funcName);
        return {
            timeline,
            corporations,
            activeSpecies,
            leagues,
            wars,
            relics,
            mythicTraces,
            mythicCyclePlot,
            modernCyclePlot,
            cyclePlot: modernCyclePlot,
            culturalDriftArchive
        };
    }

    async _generateEventsForPeriod(age, activeSpecies, corporations, leagues, wars, relics, params) {
        if (activeSpecies.length === 0 || this.prng.nextDouble() < 0.35) {
            await this._createEmergenceEvent(age, activeSpecies, params);
        }
        if (activeSpecies.length > 0 && this.prng.nextDouble() < params.eventProbabilities.UPLIFT_EVENT) {
            await this._createUpliftEvent(age, activeSpecies, params);
        }
        if (this.prng.nextDouble() < params.eventProbabilities.EXTINCTION_EVENT && activeSpecies.length > 2) {
            this._createExtinctionEvent(age, activeSpecies, params);
        }
        if (activeSpecies.length > 0 && this.prng.nextDouble() < params.eventProbabilities.CORPORATION_FOUNDING) {
            this._createCorporationFoundingEvent(age, activeSpecies, corporations, params);
        }
        if (activeSpecies.length >= 2 && this.prng.nextDouble() < (params.eventProbabilities.GALACTIC_WAR ?? 0.16)) {
            this._createWarEvent(age, activeSpecies, corporations, wars);
        }
        if (this.prng.nextDouble() < (params.eventProbabilities.RELIC_DISCOVERY ?? 0.18)) {
            this._createRelicDiscoveryEvent(age, activeSpecies, relics);
        }
        if (corporations.filter(c => c.status === 'Active').length > 0 && this.prng.nextDouble() < (params.eventProbabilities.RACING_LEAGUE_FOUNDING ?? 0.22)) {
            this._createLeagueFoundingEvent(age, corporations, activeSpecies, leagues);
        }
        if (corporations.filter(c => c.status === 'Active').length > 2 && this.prng.nextDouble() < params.eventProbabilities.CORPORATION_MERGER) {
            this._createCorporationMergerEvent(age, corporations, params);
        }
        if (corporations.filter(c => c.status === 'Active').length > 2 && this.prng.nextDouble() < params.eventProbabilities.CORPORATION_COLLAPSE) {
            this._createCorporationCollapseEvent(age, corporations, params);
        }
    }

    _getSpeciesTemplates() {
        const loaded = LoreData?.speciesFoundations;
        if (Array.isArray(loaded) && loaded.length > 0) {
            return loaded.filter(s => s.type === 'template');
        }
        return [...FALLBACK_SPECIES];
    }

    async _createEmergenceEvent(age, activeSpecies, params) {
        const allSpecies = this._getSpeciesTemplates();
        const available = allSpecies.filter(s => !activeSpecies.some(as => (as.speciesKey || as.commonName) === (s.id || s.name) || as.commonName === s.name));
        if (available.length === 0) return false;

        const chosen = available[Math.floor(this.prng.nextDouble() * available.length)];
        const pos = {
            x: this.prng.nextDouble() * 3600 - 1800,
            y: this.prng.nextDouble() * 3600 - 1800,
            z: 0
        };

        let speciesLore = null;
        if (this.loreMaster && typeof this.loreMaster.generateSystemLore === 'function') {
            try {
                const noiseValues = {
                    n1: this.prng.nextDouble(),
                    n2: this.prng.nextDouble(),
                    n3: this.prng.nextDouble(),
                    n4: this.prng.nextDouble()
                };
                speciesLore = await this.loreMaster.generateSystemLore({ r: this.prng.nextDouble(), z: 0 }, noiseValues, {});
            } catch {
                speciesLore = null;
            }
        }
        if (!speciesLore) {
            speciesLore = {
                speciesKey: chosen.id || chosen.name,
                commonName: chosen.commonName || chosen.name,
                descTemplate: chosen.desc || 'Spacefaring civilization.',
                derivedTraits: { keyNote: ['C', 'D', 'E', 'F', 'G', 'A'][Math.floor(this.prng.nextDouble() * 6)] }
            };
        } else if (!speciesLore.speciesKey) {
            speciesLore.speciesKey = chosen.id || chosen.name;
        }
        if (!speciesLore.pact) {
            speciesLore.pact = createT13Pact({
                id: `pact-species-${String(speciesLore.speciesKey || speciesLore.commonName).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
                name: `${speciesLore.commonName} People`,
                pactCategory: 'species',
                pactType: 'Nation Pact',
                populationCount: 1500000000,
                socialAge: age.socialAge || drawSocialAge({ prng: this.prng, cardsApi: this.cardsApi }),
                prng: this.prng
            });
        }

        activeSpecies.push(speciesLore);
        age.events.push({
            type: 'SPECIES_EMERGENCE',
            species: speciesLore,
            time: age.start,
            position: pos,
            description: `The ${speciesLore.commonName} emerged as a significant power in the galaxy.`
        });

        TerritoryManager.addTerritory('POLITICAL', speciesLore, pos, 550 + this.prng.nextDouble() * 550);
        return true;
    }

    async _createUpliftEvent(age, activeSpecies, params) {
        if (!activeSpecies.length) return;
        const creator = activeSpecies[Math.floor(this.prng.nextDouble() * activeSpecies.length)];
        const creatorLore = this._getSpeciesTemplates().find(s => s.name === creator.commonName || s.id === creator.speciesKey);

        if (creatorLore?.uplifts?.length > 0) {
            const createdName = creatorLore.uplifts[Math.floor(this.prng.nextDouble() * creatorLore.uplifts.length)];
            if (!activeSpecies.some(s => s.commonName === createdName)) {
                const speciesLore = {
                    speciesKey: `SPECIES_${createdName.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`,
                    commonName: createdName,
                    descTemplate: `Uplifted by the ${creator.commonName}.`
                };
                const pos = { x: this.prng.nextDouble() * 3600 - 1800, y: this.prng.nextDouble() * 3600 - 1800, z: 0 };
                activeSpecies.push(speciesLore);
                age.events.push({
                    type: 'UPLIFT_EVENT',
                    creator: creator.commonName,
                    created: speciesLore,
                    time: age.start + 10000,
                    position: pos,
                    description: `The ${creator.commonName} uplifted the ${createdName}, welcoming them into the galactic community.`
                });
                TerritoryManager.addTerritory('POLITICAL', speciesLore, pos, 400 + this.prng.nextDouble() * 350);
            }
        }
    }

    _createExtinctionEvent(age, activeSpecies, params) {
        const extinctIndex = Math.floor(this.prng.nextDouble() * activeSpecies.length);
        const extinctSpecies = activeSpecies.splice(extinctIndex, 1)[0];
        age.events.push({
            type: 'EXTINCTION_EVENT',
            species: extinctSpecies,
            time: age.end - 10000,
            cause: 'Unknown',
            position: { x: this.prng.nextDouble() * 3600 - 1800, y: this.prng.nextDouble() * 3600 - 1800, z: 0 },
            description: `The ${extinctSpecies.commonName} have faded from the galaxy, their era coming to an end.`
        });
    }

    _createCorporationFoundingEvent(age, activeSpecies, corporations, params) {
        const foundingSpecies = activeSpecies[Math.floor(this.prng.nextDouble() * activeSpecies.length)] || { speciesKey: 'SPECIES_HUMANS', commonName: 'Humans' };
        const corpData = (LoreData?.corporations?.ARCHETYPES && LoreData?.corporations?.NAMING)
            ? LoreData.corporations
            : FALLBACK_CORPORATIONS;
        const archetypes = Object.keys(corpData.ARCHETYPES);
        const archetype = archetypes[Math.floor(this.prng.nextDouble() * archetypes.length)];

        let corpName = '';
        let guard = 0;
        do {
            const templates = corpData.NAMING.TEMPLATES;
            const prefixes = corpData.NAMING.PREFIXES;
            const suffixes = corpData.NAMING.SUFFIXES;
            const modifiers = corpData.NAMING.MODIFIERS;
            const template = templates[Math.floor(this.prng.nextDouble() * templates.length)];
            const prefix = prefixes[Math.floor(this.prng.nextDouble() * prefixes.length)];
            const suffix = suffixes[Math.floor(this.prng.nextDouble() * suffixes.length)];
            const modifier = modifiers[Math.floor(this.prng.nextDouble() * modifiers.length)];
            corpName = template.replace('{PREFIX}', prefix).replace('{SUFFIX}', suffix).replace('{MODIFIER}', modifier);
            guard++;
        } while ((corpData.BANNED_WORDS || []).includes(corpName.toLowerCase()) && guard < 8);

        if (corporations.some(c => c.name === corpName)) {
            corpName = `${corpName} ${corporations.length + 1}`;
        }

        const archetypeData = corpData.ARCHETYPES[archetype] || { techFocus: [] };
        const focusableTech = [...(archetypeData.techFocus || []), ...Object.keys(ComponentDefs.TASKS), ...Object.keys(ComponentDefs.MATERIALS)];
        const specialization = focusableTech[Math.floor(this.prng.nextDouble() * focusableTech.length)];

        const preferredMode = MODE_NAMES[Math.floor(this.prng.nextDouble() * MODE_NAMES.length)];
        const tuningHz = Number((432 + Math.floor(this.prng.nextDouble() * 21)).toFixed(2));
        const r = this.prng.nextDouble();
        const theta = this.prng.nextDouble() * Math.PI * 2;
        const posX = r * 1800 * Math.cos(theta);
        const posY = r * 1800 * Math.sin(theta);

        const corpSocialAge = drawSocialAge({ prng: this.prng, cardsApi: this.cardsApi });
        const corporation = {
            id: `corp-${corporations.length + 1}`,
            numericId: corporations.length,
            name: corpName,
            archetype,
            founder: foundingSpecies.speciesKey || foundingSpecies.commonName,
            founded: age.start + Math.floor(this.prng.nextDouble() * Math.max(1, age.end - age.start)),
            status: 'Active',
            specialization,
            preferredMode,
            tuningHz,
            socialAge: corpSocialAge,
            pact: createT13Pact({
                id: `pact-corp-${corporations.length + 1}`,
                name: corpName,
                pactCategory: 'corporation',
                pactType: 'Guild Pact',
                populationCount: 15000,
                socialAge: corpSocialAge,
                prng: this.prng
            }),
            position: { x: posX, y: posY, z: 0 },
            homeRegion: { r, theta }
        };

        corporations.push(corporation);

        age.events.push({
            type: 'CORPORATION_FOUNDING',
            corporation,
            time: corporation.founded,
            position: { x: posX, y: posY, z: 0 },
            description: `The ${corporation.name} (${corporation.archetype}, ${preferredMode} Mode) were founded by the ${foundingSpecies.commonName}.`
        });

        TerritoryManager.addTerritory('CORPORATE', corporation, { x: posX, y: posY, z: 0 }, 520 + this.prng.nextDouble() * 480);
        TerritoryManager.addTerritory('ECONOMIC', corporation, { x: posX, y: posY, z: 0 }, 650 + this.prng.nextDouble() * 450);
    }

    _createWarEvent(age, activeSpecies, corporations, wars) {
        const belligerents = [];
        if (activeSpecies.length >= 2) {
            const a = activeSpecies[Math.floor(this.prng.nextDouble() * activeSpecies.length)];
            const b = activeSpecies.find(s => s !== a) || activeSpecies[0];
            belligerents.push(a.commonName, b.commonName);
        } else if (corporations.length >= 2) {
            belligerents.push(corporations[0].name, corporations[1].name);
        } else {
            belligerents.push('Frontier Syndicate', 'Void Corsairs');
        }

        const pos = {
            x: this.prng.nextDouble() * 2800 - 1400,
            y: this.prng.nextDouble() * 2800 - 1400,
            z: 0
        };
        const radius = 500 + this.prng.nextDouble() * 450;
        const intensity = Number((0.35 + this.prng.nextDouble() * 0.65).toFixed(2));
        const war = {
            id: `war-${wars.length + 1}`,
            name: `The ${age.ageType || 'Sector'} Conflict`,
            age: age.age,
            belligerents,
            position: pos,
            radius,
            intensity,
            salvageYield: Number((1 + intensity * 0.85).toFixed(2)),
            time: age.start + Math.floor(this.prng.nextDouble() * Math.max(1, age.end - age.start))
        };
        const warPlot = createHistoricalPlot({
            id: `plot-${war.id}`,
            name: war.name,
            description: `${belligerents[0]} vs ${belligerents[1]}`,
            rank: 'Arc',
            scope: 'Galaxy',
            socialAge: age.socialAge,
            seed: `${this.seed}:${war.id}`,
            prng: this.prng,
            cardsApi: this.cardsApi,
            dominantFacet: 'Trial',
            pressedFacet: 'Rook',
            tags: ['HISTORICAL', 'GALACTIC_WAR'],
            embodiments: {
                Dominant: belligerents[0],
                Pressed: belligerents[1]
            }
        });
        attachSubPlot(age.plot, warPlot);
        war.plot = warPlot;
        wars.push(war);
        age.events.push({
            type: 'GALACTIC_WAR',
            war,
            time: war.time,
            position: pos,
            radius,
            description: `${belligerents[0]} and ${belligerents[1]} fought ${war.name}, scarring trade lanes across the sector.`
        });
    }

    _createRelicDiscoveryEvent(age, activeSpecies, relics) {
        const pos = {
            x: this.prng.nextDouble() * 2800 - 1400,
            y: this.prng.nextDouble() * 2800 - 1400,
            z: 0
        };
        const radius = 450 + this.prng.nextDouble() * 400;
        const relicClass = RELIC_CLASSES[Math.floor(this.prng.nextDouble() * RELIC_CLASSES.length)];
        const incarna = RELIC_INCARNAS[Math.floor(this.prng.nextDouble() * RELIC_INCARNAS.length)];
        const discoverer = activeSpecies[Math.floor(this.prng.nextDouble() * activeSpecies.length)]?.commonName || 'Explorers';
        const relic = {
            id: `relic-${relics.length + 1}`,
            name: `${relicClass} #${relics.length + 1}`,
            relicClass,
            incarna,
            discoverer,
            techBoostChi: 8 + Math.floor(this.prng.nextDouble() * 14),
            position: pos,
            radius,
            time: age.start + Math.floor(this.prng.nextDouble() * Math.max(1, age.end - age.start))
        };
        const relicPlot = createHistoricalPlot({
            id: `plot-${relic.id}`,
            name: `${relic.name} Excavation`,
            description: `${discoverer} uncovered a ${relicClass} (${incarna} Incarna).`,
            rank: 'Arc',
            scope: 'Galaxy',
            socialAge: age.socialAge,
            seed: `${this.seed}:${relic.id}`,
            prng: this.prng,
            cardsApi: this.cardsApi,
            dominantFacet: 'Wyrd',
            pressedFacet: 'Key',
            tags: ['HISTORICAL', 'RELIC_DISCOVERY'],
            embodiments: {
                Pressed: discoverer,
                Shadows: relic.name
            }
        });
        attachSubPlot(age.plot, relicPlot);
        relic.plot = relicPlot;
        relics.push(relic);
        age.events.push({
            type: 'RELIC_DISCOVERY',
            relic,
            time: relic.time,
            position: pos,
            radius,
            description: `${discoverer} uncovered a ${relicClass} (${incarna} Incarna), elevating local harmonic research.`
        });
    }

    _createLeagueFoundingEvent(age, corporations, activeSpecies, leagues) {
        const activeCorps = corporations.filter(c => c.status === 'Active');
        const sponsor = activeCorps.length > 0
            ? activeCorps[Math.floor(this.prng.nextDouble() * activeCorps.length)]
            : null;
        const tier = LEAGUE_TIERS[Math.min(LEAGUE_TIERS.length - 1, leagues.length % LEAGUE_TIERS.length)];
        const suffix = LEAGUE_SUFFIXES[Math.floor(this.prng.nextDouble() * LEAGUE_SUFFIXES.length)];
        const preferredMode = sponsor?.preferredMode || MODE_NAMES[Math.floor(this.prng.nextDouble() * MODE_NAMES.length)];
        const pos = sponsor?.position
            ? { ...sponsor.position }
            : { x: this.prng.nextDouble() * 2400 - 1200, y: this.prng.nextDouble() * 2400 - 1200, z: 0 };
        const radius = 750 + this.prng.nextDouble() * 550;
        const tierIndex = LEAGUE_TIERS.indexOf(tier) + 1;

        const leagueSocialAge = drawSocialAge({ prng: this.prng, cardsApi: this.cardsApi });
        const league = {
            id: `league-${leagues.length + 1}`,
            name: `${sponsor ? sponsor.name.split(' ')[0] : 'Galactic'} ${suffix}`,
            tier,
            sponsorCorporation: sponsor?.name || 'Independent Racing Guild',
            sponsorCorporationId: sponsor?.id || null,
            preferredMode,
            tuningHz: sponsor?.tuningHz || 440,
            entryWealthSway: 4 * tierIndex,
            prizeWealthSway: 16 * tierIndex,
            stakes: tierIndex >= 3 ? 'High' : 'Medium',
            socialAge: leagueSocialAge,
            pact: createT13Pact({
                id: `pact-league-${leagues.length + 1}`,
                name: `${sponsor ? sponsor.name.split(' ')[0] : 'Galactic'} ${suffix}`,
                pactCategory: 'league',
                pactType: 'League Pact',
                populationCount: 2500,
                socialAge: leagueSocialAge,
                prng: this.prng
            }),
            position: pos,
            radius
        };
        const leaguePlot = createHistoricalPlot({
            id: `plot-${league.id}`,
            name: `${league.name} Circuit`,
            description: `${league.name} (${tier} tier, ${preferredMode} Mode) under ${league.sponsorCorporation}.`,
            rank: 'Arc',
            scope: 'Galaxy',
            socialAge: leagueSocialAge,
            seed: `${this.seed}:${league.id}`,
            prng: this.prng,
            cardsApi: this.cardsApi,
            dominantFacet: 'Zeal',
            pressedFacet: 'Liberty',
            tags: ['CURRENT_ACTIVE', 'RACING_LEAGUE'],
            pacts: [league.pact, sponsor?.pact].filter(Boolean),
            embodiments: {
                Above: league.pact,
                Dominant: sponsor?.pact || league.sponsorCorporation
            }
        });
        attachSubPlot(age.plot, leaguePlot);
        league.plot = leaguePlot;
        leagues.push(league);
        age.events.push({
            type: 'RACING_LEAGUE_FOUNDING',
            league,
            time: age.start + Math.floor(this.prng.nextDouble() * Math.max(1, age.end - age.start)),
            position: pos,
            radius,
            description: `The ${league.name} (${tier} tier, ${preferredMode} Mode) opened under ${league.sponsorCorporation}.`
        });
        TerritoryManager.addTerritory('RACING', league, pos, radius);
    }

    _createCorporationMergerEvent(age, corporations, params) {
        const activeCorps = corporations.filter(c => c.status === 'Active');
        if (activeCorps.length < 2) return;
        const acquiringIndex = Math.floor(this.prng.nextDouble() * activeCorps.length);
        const acquiringCorp = activeCorps[acquiringIndex];
        let targetIndex = (acquiringIndex + 1 + Math.floor(this.prng.nextDouble() * (activeCorps.length - 1))) % activeCorps.length;
        const targetCorp = activeCorps[targetIndex];
        targetCorp.status = 'Merged';
        targetCorp.mergedInto = acquiringCorp.id;

        age.events.push({
            type: 'CORPORATION_MERGER',
            acquiringCorp,
            targetCorp,
            time: age.start + Math.floor(this.prng.nextDouble() * Math.max(1, age.end - age.start)),
            position: { ...acquiringCorp.position },
            description: `The ${acquiringCorp.name} acquired the ${targetCorp.name} in a major corporate merger.`
        });
    }

    _createCorporationCollapseEvent(age, corporations, params) {
        const activeCorps = corporations.filter(c => c.status === 'Active');
        if (activeCorps.length === 0) return;
        const collapsingCorp = activeCorps[Math.floor(this.prng.nextDouble() * activeCorps.length)];
        collapsingCorp.status = 'Defunct';

        age.events.push({
            type: 'CORPORATION_COLLAPSE',
            corporation: collapsingCorp,
            time: age.start + Math.floor(this.prng.nextDouble() * Math.max(1, age.end - age.start)),
            position: { ...collapsingCorp.position },
            description: `The once-mighty ${collapsingCorp.name} collapsed due to internal strife and market pressures.`
        });
    }

    async _loadParams() {
        const defaults = {
            galaxyAge: 13000000000,
            gameStartTime: -50000,
            ageDurationRange: [1500000000, 2600000000],
            eventProbabilities: {
                UPLIFT_EVENT: 0.25,
                EXTINCTION_EVENT: 0.08,
                CORPORATION_FOUNDING: 0.55,
                CORPORATION_MERGER: 0.12,
                CORPORATION_COLLAPSE: 0.06,
                GALACTIC_WAR: 0.3,
                RELIC_DISCOVERY: 0.35,
                RACING_LEAGUE_FOUNDING: 0.35
            }
        };
        if (typeof window === 'undefined' || typeof fetch !== 'function') {
            return defaults;
        }
        try {
            const response = await fetch('/data/historyParams.json');
            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
            const loaded = await response.json();
            return {
                ...defaults,
                ...loaded,
                eventProbabilities: { ...defaults.eventProbabilities, ...(loaded?.eventProbabilities || {}) }
            };
        } catch {
            return defaults;
        }
    }
}
