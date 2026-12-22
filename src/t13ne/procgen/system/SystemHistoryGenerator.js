import Logger from '../../core/Logger.js';
import ProcGen from '../ProcGen.js';
import { GalacticHistory } from '../galaxy/GalacticHistory.js';
import TerritoryManager from '../galaxy/TerritoryManager.js';
import { resolveSystemMusicalKey } from '../../modules/minigames/adapters/wormhole/wormholeSong.js';
import { drawSocialAge } from '../../modules/mechanics/T13PactSocialAges.js';
import { createCulturalStateVector, stepInternalCulturalDrift } from '../culture/ColonialDriftSimulation.js';
import {
    createHistoricalPlot,
    attachSubPlot,
    deriveLocalSeed,
    resolveSystemPlotRank,
    generateLocationStory
} from '../../modules/narrative/T13HistoricalPlots.js';

/**
 * Generates a deterministic, causally-linked local history for a stellar system
 * seeded from GalacticHistory (eras, wars, relics, corporations, racing leagues)
 * and TerritoryManager volumes, including the system's local musical Key/Mode.
 */
export class SystemHistoryGenerator {
    constructor(system = {}, galacticHistory = GalacticHistory, seed = null, pluginManager = null) {
        this.system = system || {};
        this.galacticHistory = galacticHistory || GalacticHistory;
        this.pluginManager = pluginManager;
        const fallbackSeed = `${this.system.id || this.system.name || 'sys'}:${this.system.x || 0},${this.system.y || 0},${this.system.z || 0}`;
        this.seed = String(seed ?? fallbackSeed);
        this.prng = ProcGen.create32PRNG(ProcGen.deriveSeed(this.seed, 'system-history'));
    }

    generate() {
        const funcName = 'SystemHistoryGenerator.generate';
        Logger.start(funcName);

        const star = this.system.star || this.system;
        const sx = Number(star?.x) || 0;
        const sy = Number(star?.y) || 0;
        const sz = Number(star?.z) || 0;

        const timeline = this.galacticHistory?.getTimeline?.() || [];
        const latestAge = timeline[timeline.length - 1] || {
            age: 'The Current Age',
            ageType: 'Expansion',
            description: 'An age of wormhole racing and frontier trade.'
        };

        const nearbyEvents = this.galacticHistory?.getEventsNear?.(sx, sy, 750) || [];
        const nearbyWars = this.galacticHistory?.getWarsNear?.(sx, sy, 700) || [];
        const nearbyRelics = this.galacticHistory?.getRelicsNear?.(sx, sy, 700) || [];
        const nearbyLeagues = this.galacticHistory?.getLeaguesNear?.(sx, sy, 950) || [];
        const nearbyCorps = this.galacticHistory?.getCorporationsNear?.(sx, sy, 900) || [];
        const territoryHits = TerritoryManager.getAllInfluencesAt(sx, sy, sz);

        // Local causal event log inherited from galactic history
        const events = nearbyEvents.slice(0, 6).map(ev => ({
            type: ev.type,
            age: ev.ageName || latestAge.age,
            distance: ev.distance,
            description: ev.description
        }));

        // Corporate presence: combine TerritoryManager hits + nearby active corporations
        const corpPool = [];
        for (const hit of territoryHits.CORPORATE || []) {
            if (hit.faction && !corpPool.some(c => c.id === hit.faction.id)) {
                corpPool.push({ ...hit.faction, pressure: Number(hit.pressure.toFixed(3)) });
            }
        }
        for (const corp of nearbyCorps) {
            if (!corpPool.some(c => c.id === corp.id)) {
                corpPool.push({ ...corp, pressure: Number((1 / (1 + corp.distance / 500)).toFixed(3)) });
            }
        }
        if (corpPool.length === 0) {
            const fallbackCorps = (this.galacticHistory?.getCorporations?.() || []).filter(c => c.status === 'Active');
            if (fallbackCorps.length > 0) {
                const chosen = fallbackCorps[Math.floor(this.prng.nextDouble() * fallbackCorps.length)];
                corpPool.push({ ...chosen, pressure: 0.15 });
            }
        }

        // Racing leagues active in this sector (guarantee at least one local circuit)
        const leagues = [];
        for (const hit of territoryHits.RACING || []) {
            if (hit.faction && !leagues.some(l => l.id === hit.faction.id)) {
                leagues.push({ ...hit.faction, local: true });
            }
        }
        for (const lg of nearbyLeagues) {
            if (!leagues.some(l => l.id === lg.id)) {
                leagues.push({ ...lg, local: true });
            }
        }
        if (leagues.length === 0) {
            const sponsor = corpPool[0] || null;
            leagues.push({
                id: `local-league-${(this.system.name || this.seed).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
                name: `${this.system.name || 'Frontier'} Circuit`,
                tier: 'Rookie',
                sponsorCorporation: sponsor?.name || 'Independent Racing Guild',
                sponsorCorporationId: sponsor?.id || null,
                preferredMode: sponsor?.preferredMode || 'Ionian',
                tuningHz: sponsor?.tuningHz || 440,
                entryWealthSway: 4,
                prizeWealthSway: 16,
                stakes: 'Medium',
                local: true
            });
        }

        // War scars & security posture
        const maxWarIntensity = nearbyWars.reduce((m, w) => Math.max(m, Number(w.intensity) || 0), 0);
        const salvageBonusMultiplier = Number(
            nearbyWars.reduce((m, w) => Math.max(m, Number(w.salvageYield) || 1), 1).toFixed(2)
        );
        const securityLevel = nearbyWars.length > 0 && maxWarIntensity >= 0.65
            ? 'Contested'
            : corpPool.length > 0 && corpPool[0].pressure >= 0.45
                ? 'High'
                : 'Frontier';
        const warScars = {
            count: nearbyWars.length,
            intensity: maxWarIntensity,
            salvageBonusMultiplier,
            securityLevel,
            debrisDensity: Number(Math.min(1, 0.15 + nearbyWars.length * 0.28 + maxWarIntensity * 0.35).toFixed(2)),
            events: nearbyWars.map(w => ({ id: w.id, name: w.name, belligerents: w.belligerents, intensity: w.intensity }))
        };

        // Relic sites & tech elevation
        const techBoostChi = nearbyRelics.reduce((sum, r) => sum + (Number(r.techBoostChi) || 0), 0);
        const relicSites = {
            count: nearbyRelics.length,
            techBoostChi,
            artifacts: nearbyRelics.map(r => ({
                id: r.id,
                name: r.name,
                relicClass: r.relicClass,
                incarna: r.incarna,
                techBoostChi: r.techBoostChi
            }))
        };

        // Weighted multi-species demographics summing to 100%
        const primarySpecies = this.system.primarySpecies || this.system.species || 'Humans';
        const population = {};
        const secondaryCandidates = [];
        for (const hit of territoryHits.POLITICAL || []) {
            const name = hit.faction?.commonName || hit.faction?.name;
            if (name && name !== primarySpecies && !secondaryCandidates.includes(name)) {
                secondaryCandidates.push(name);
            }
        }
        if (this.system.secondarySpecies && this.system.secondarySpecies !== primarySpecies && !secondaryCandidates.includes(this.system.secondarySpecies)) {
            secondaryCandidates.unshift(this.system.secondarySpecies);
        }

        const primaryPct = secondaryCandidates.length === 0 ? 100 : Math.round(58 + this.prng.nextDouble() * 24);
        population[primarySpecies] = {
            percentage: primaryPct,
            description: 'The dominant native or governing species of the system.'
        };
        let remaining = 100 - primaryPct;
        const minorList = secondaryCandidates.slice(0, 2);
        minorList.forEach((spName, idx) => {
            const pct = idx === minorList.length - 1 ? remaining : Math.max(5, Math.floor(remaining * 0.6));
            remaining -= pct;
            if (pct > 0) {
                population[spName] = {
                    percentage: pct,
                    description: 'Settler, trade, or allied community shaped by regional galactic history.'
                };
            }
        });

        // System musical Key/Mode biased by controlling corporation or active league
        const dominantModeSource = corpPool[0]?.preferredMode || leagues[0]?.preferredMode || null;
        const dominantTuningHz = corpPool[0]?.tuningHz || leagues[0]?.tuningHz || null;
        const musicalKey = resolveSystemMusicalKey({
            id: this.system.id || this.system.name || this.seed,
            name: this.system.name || this.seed,
            x: sx,
            y: sy,
            z: sz,
            speciesCore: this.system.speciesCore,
            musicalKey: dominantModeSource
                ? { mode: dominantModeSource, tuningHz: dominantTuningHz }
                : undefined
        });

        const cardsApi = this.pluginManager?.getApi?.('T13', 'CardsAPI') ?? null;
        const socialAge = drawSocialAge({
            seed: `${this.seed}:system-social-age`,
            prng: this.prng,
            cardsApi
        });

        const cyclePlot = this.galacticHistory?.getModernCyclePlot?.() || this.galacticHistory?.getCyclePlot?.() || null;
        const mythicTraces = this.galacticHistory?.getMythicTraces?.() || [];
        const galaxySeed = this.galacticHistory?.seed || cyclePlot?.seed || this.seed;
        const localSeed = deriveLocalSeed(galaxySeed, {
            scope: 'system',
            id: this.system.id || this.system.name || this.seed,
            coords: `${sx},${sy},${sz}`,
            mode: musicalKey.mode,
            wars: warScars.count,
            relics: relicSites.count,
            socialAge: socialAge.cardKey
        });
        const systemPlotRank = resolveSystemPlotRank({
            warCount: warScars.count,
            relicCount: relicSites.count,
            corpCount: corpPool.length,
            leagueCount: leagues.length
        });
        const locationStory = generateLocationStory({
            id: this.system.id || this.system.name || this.seed,
            name: this.system.name || 'Frontier System',
            kind: 'system',
            localSeed
        }, {
            seed: localSeed,
            mythicTraces,
            parentPlot: cyclePlot
        });
        const systemPlot = createHistoricalPlot({
            id: `plot-system-${String(this.system.id || this.system.name || this.seed).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}`,
            name: `${this.system.name || 'System'} Historical ${systemPlotRank}`,
            description: `Local causal ${systemPlotRank} under ${latestAge.age} (${socialAge.title}, ${musicalKey.mode} Mode).`,
            rank: systemPlotRank,
            scope: 'System',
            parentPlotId: latestAge.plot?.id || cyclePlot?.id || null,
            cyclePlotId: cyclePlot?.id || null,
            socialAge,
            seed: localSeed,
            parentSeed: galaxySeed,
            prng: this.prng,
            cardsApi,
            tags: ['CURRENT_ACTIVE', 'SYSTEM_HISTORY'],
            events: [
                ...events.map(e => e.description || e.type),
                ...locationStory.historicalEvents.map(e => e.title)
            ],
            pacts: [
                ...corpPool.map(c => c.pact).filter(Boolean),
                ...leagues.map(l => l.pact).filter(Boolean)
            ],
            embodiments: {
                Dominant: corpPool[0]?.pact || corpPool[0]?.name || null,
                Pressed: primarySpecies,
                Above: leagues[0]?.pact || latestAge.plot?.name || cyclePlot?.name || null,
                Shadows: [...warScars.events.map(w => w.name), ...relicSites.artifacts.map(r => r.name)],
                DeeperShadows: mythicTraces.slice(0, 3).map(t => t.title)
            }
        });
        systemPlot.mythicTraces = mythicTraces.slice(0, 3);
        for (const warEv of warScars.events) {
            attachSubPlot(systemPlot, createHistoricalPlot({
                id: `plot-syswar-${systemPlot.id}-${warEv.id}`,
                name: `${warEv.name} Scar`,
                description: `Local fallout in ${this.system.name || this.seed} from ${warEv.name}.`,
                rank: 'Arc',
                scope: 'System',
                socialAge,
                seed: `${this.seed}:${warEv.id}`,
                prng: this.prng,
                dominantFacet: 'Trial',
                pressedFacet: 'Rook',
                tags: ['HISTORICAL', 'SYSTEM_WAR_SCAR']
            }));
        }
        for (const relicEv of relicSites.artifacts) {
            attachSubPlot(systemPlot, createHistoricalPlot({
                id: `plot-sysrelic-${systemPlot.id}-${relicEv.id}`,
                name: `${relicEv.name} Resonance`,
                description: `${relicEv.relicClass} (${relicEv.incarna}) shapes local technology.`,
                rank: 'Arc',
                scope: 'System',
                socialAge,
                seed: `${this.seed}:${relicEv.id}`,
                prng: this.prng,
                dominantFacet: 'Key',
                pressedFacet: 'Wyrd',
                tags: ['HISTORICAL', 'SYSTEM_RELIC']
            }));
        }

        const culturalState = createCulturalStateVector({
            id: this.system.id || this.system.name || this.seed,
            name: this.system.name || this.seed,
            species: primarySpecies,
            seed: localSeed,
            transitLagTau: Number((Math.hypot(sx, sy, sz) * 0.002).toFixed(3)),
            activeAgeTitle: socialAge.title
        });
        stepInternalCulturalDrift(culturalState, { deltaTime: 1, eventType: 'AGE_TRANSITION', newSocialAge: socialAge, seed: localSeed });

        const systemHistory = {
            seed: this.seed,
            localSeed,
            era: latestAge.age,
            eraType: latestAge.ageType || 'Expansion',
            galacticSocialAge: latestAge.socialAge || null,
            socialAge,
            mythicTraces: mythicTraces.slice(0, 3),
            locationStory,
            systemPlot,
            events,
            population,
            warScars,
            relicSites,
            corporations: corpPool,
            leagues,
            musicalKey,
            culturalDrift: {
                transitLagTau: culturalState.transitLagTau,
                tradeLingua: culturalState.tradeLingua,
                culturalState
            },
            territorySummary: {
                political: (territoryHits.POLITICAL || []).map(h => h.faction?.commonName || h.faction?.name).filter(Boolean),
                corporate: corpPool.map(c => c.name),
                racing: leagues.map(l => l.name)
            }
        };

        Logger.message(`Generated causal history for system ${this.system.name || this.seed} (${musicalKey.mode} ${musicalKey.tonic}, wars=${warScars.count}, relics=${relicSites.count}).`);
        Logger.end(funcName);
        return systemHistory;
    }
}
