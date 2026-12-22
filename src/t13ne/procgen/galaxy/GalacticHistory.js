import { GalacticTimelineGenerator } from './GalacticTimelineGenerator.js';
import { LoreData } from '../lore/LoreData.js';
import Logger from '../../core/Logger.js';
import TerritoryManager from './TerritoryManager.js';
import CodexLoader from '../../modules/codex/CodexLoader.js';
import { EventDrivenGalacticHistoryEngine } from '../culture/ColonialDriftSimulation.js';

function dist2D(ax, ay, bx, by) {
    return Math.hypot((Number(ax) || 0) - (Number(bx) || 0), (Number(ay) || 0) - (Number(by) || 0));
}

/**
 * Manages the galactic timeline and historical events.
 * Provides spatial causal queries so local systems inherit galactic wars, relics, corporations, and racing leagues.
 */
class GalacticHistoryManager {
    constructor() {
        this._timeline = null;
        this._corporations = [];
        this._activeSpecies = [];
        this._leagues = [];
        this._wars = [];
        this._relics = [];
        this._mythicTraces = [];
        this._mythicCyclePlot = null;
        this._modernCyclePlot = null;
        this._cyclePlot = null;
        this._culturalDriftArchive = null;
        this._isLoaded = false;
        this.seed = 'default-seed';
    }

    async generateHeadless(seed = this.seed, { pluginManager = null, loreMaster = null, force = true } = {}) {
        if (seed !== undefined && seed !== null) {
            this.seed = String(seed);
        }
        if (this._isLoaded && !force) {
            return this.getSummary();
        }
        const generator = new GalacticTimelineGenerator(this.seed, pluginManager, loreMaster);
        const history = await generator.generate();
        this._timeline = history.timeline || [];
        this._corporations = history.corporations || [];
        this._activeSpecies = history.activeSpecies || [];
        this._leagues = history.leagues || [];
        this._wars = history.wars || [];
        this._relics = history.relics || [];
        this._mythicTraces = history.mythicTraces || [];
        this._mythicCyclePlot = history.mythicCyclePlot || null;
        this._modernCyclePlot = history.modernCyclePlot || history.cyclePlot || null;
        this._cyclePlot = this._modernCyclePlot;
        this._culturalDriftArchive = history.culturalDriftArchive || null;
        this._isLoaded = true;
        return this.getSummary();
    }

    async load(pluginManager, loreMaster) {
        const funcName = 'GalacticHistoryManager.load';
        Logger.start(funcName);
        if (this._isLoaded) return this.getSummary();

        if (typeof window !== 'undefined' && typeof fetch === 'function' && !LoreData.isLoaded()) {
            await LoreData.load();
        }

        try {
            let cachedHistory = null;
            if (typeof indexedDB !== 'undefined') {
                try {
                    cachedHistory = await CodexLoader.getCache('systems', 'galactic_history_' + this.seed);
                } catch {
                    cachedHistory = null;
                }
            }

            if (cachedHistory) {
                this._timeline = cachedHistory.timeline || [];
                this._corporations = cachedHistory.corporations || [];
                this._activeSpecies = cachedHistory.activeSpecies || [];
                this._leagues = cachedHistory.leagues || [];
                this._wars = cachedHistory.wars || [];
                this._relics = cachedHistory.relics || [];
                this._mythicTraces = cachedHistory.mythicTraces || [];
                this._mythicCyclePlot = cachedHistory.mythicCyclePlot || null;
                this._modernCyclePlot = cachedHistory.modernCyclePlot || cachedHistory.cyclePlot || null;
                this._cyclePlot = this._modernCyclePlot;
                TerritoryManager.deserialize(cachedHistory.territories);
                this._isLoaded = true;
                Logger.message('Cached galactic history loaded.');
                Logger.end(funcName);
                return this.getSummary();
            }

            await this.generateHeadless(this.seed, { pluginManager, loreMaster, force: true });

            if (typeof indexedDB !== 'undefined') {
                try {
                    await CodexLoader.storeCache('systems', 'galactic_history_' + this.seed, {
                        timeline: this._timeline,
                        corporations: this._corporations,
                        activeSpecies: this._activeSpecies,
                        leagues: this._leagues,
                        wars: this._wars,
                        relics: this._relics,
                        mythicTraces: this._mythicTraces,
                        mythicCyclePlot: this._mythicCyclePlot,
                        modernCyclePlot: this._modernCyclePlot,
                        cyclePlot: this._cyclePlot,
                        territories: TerritoryManager.serialize()
                    });
                } catch {
                    // Ignore cache errors
                }
            }

            Logger.message('Procedural galactic history generated and loaded.');
        } catch (error) {
            Logger.message(`ERROR: Failed to load galactic history: ${error}`);
            throw error;
        }
        Logger.end(funcName);
        return this.getSummary();
    }

    getSummary() {
        return {
            seed: this.seed,
            timeline: this._timeline || [],
            corporations: this._corporations,
            activeSpecies: this._activeSpecies,
            leagues: this._leagues,
            wars: this._wars,
            relics: this._relics,
            mythicTraces: this._mythicTraces,
            mythicCyclePlot: this._mythicCyclePlot,
            modernCyclePlot: this._modernCyclePlot,
            cyclePlot: this._cyclePlot
        };
    }

    getCyclePlot() {
        return this._modernCyclePlot || this._cyclePlot;
    }

    getModernCyclePlot() {
        return this._modernCyclePlot || this._cyclePlot;
    }

    getMythicCyclePlot() {
        return this._mythicCyclePlot;
    }

    getMythicTraces() {
        return this._mythicTraces || [];
    }

    getCulturalDriftArchive() {
        return this._culturalDriftArchive;
    }

    reconstructCulturalHistory() {
        if (!this._culturalDriftArchive) return null;
        return EventDrivenGalacticHistoryEngine.reconstructFromSeedAndDeltas(this._culturalDriftArchive);
    }

    getEraPlots() {
        return (this._timeline || []).map(a => a.plot).filter(Boolean);
    }

    getTimeline() {
        return this._timeline;
    }

    getCorporations() {
        return this._corporations;
    }

    getActiveSpecies() {
        return this._activeSpecies;
    }

    getLeagues() {
        return this._leagues;
    }

    getWars() {
        return this._wars;
    }

    getRelics() {
        return this._relics;
    }

    getEventsNear(x, y, radius = 650) {
        if (!Array.isArray(this._timeline)) return [];
        const nearby = [];
        for (const age of this._timeline) {
            for (const event of age.events || []) {
                if (!event.position) continue;
                const d = dist2D(x, y, event.position.x, event.position.y);
                const effectiveRadius = Math.max(radius, event.radius || 0);
                if (d <= effectiveRadius) {
                    nearby.push({ ...event, ageName: age.age, distance: Number(d.toFixed(2)) });
                }
            }
        }
        nearby.sort((a, b) => a.distance - b.distance);
        return nearby;
    }

    getWarsNear(x, y, radius = 650) {
        return (this._wars || [])
            .map(w => ({ ...w, distance: dist2D(x, y, w.position?.x, w.position?.y) }))
            .filter(w => w.distance <= Math.max(radius, w.radius || 0))
            .sort((a, b) => a.distance - b.distance);
    }

    getRelicsNear(x, y, radius = 650) {
        return (this._relics || [])
            .map(r => ({ ...r, distance: dist2D(x, y, r.position?.x, r.position?.y) }))
            .filter(r => r.distance <= Math.max(radius, r.radius || 0))
            .sort((a, b) => a.distance - b.distance);
    }

    getLeaguesNear(x, y, radius = 900) {
        return (this._leagues || [])
            .map(l => ({ ...l, distance: dist2D(x, y, l.position?.x, l.position?.y) }))
            .filter(l => l.distance <= Math.max(radius, l.radius || 0))
            .sort((a, b) => a.distance - b.distance);
    }

    getCorporationsNear(x, y, radius = 850) {
        return (this._corporations || [])
            .filter(c => c.status === 'Active')
            .map(c => ({ ...c, distance: dist2D(x, y, c.position?.x, c.position?.y) }))
            .filter(c => c.distance <= radius)
            .sort((a, b) => a.distance - b.distance);
    }

    getDominantSpeciesAt(x, y, radius = 400) {
        if (!this._timeline) return null;
        const appearances = [];
        this._timeline.forEach(age => {
            (age.events || []).forEach(event => {
                if (event.type === 'SPECIES_EMERGENCE' && event.position) {
                    const dist = dist2D(x, y, event.position.x, event.position.y);
                    if (dist <= radius) appearances.push({ species: event.species, dist });
                }
            });
        });
        if (appearances.length === 0) return null;
        appearances.sort((a, b) => a.dist - b.dist);
        return appearances[0].species.id || appearances[0].species.speciesKey || appearances[0].species.commonName;
    }

    setSeed(seed) {
        this.seed = String(seed ?? 'default-seed');
        this._isLoaded = false;
    }
}

export const GalacticHistory = new GalacticHistoryManager();
export { GalacticHistoryManager };
