// d:\GoogleDrive\Games\wormholeracersJS\WormholeRacersJS\plugins\t13ne\modules\t13ne-referee.js

import Logger from "../../core/Logger.js";
import { EventBus } from "../../core/EventBus.js";
import { T13Plot } from "../narrative/t13ne-plots.js";
import T13LoreManager from "../narrative/t13ne-lore.js";
import CodexLoader from "../codex/CodexLoader.js";
import { SceneDirector } from "./t13ne-scene-director.js";
import { WorkerPool } from "../../core/WorkerPool.js";
import { buildRefereeHistoryBrief } from "../narrative/T13HistoricalPlots.js";
import T13NarrativeGenerator from "../ai/T13NarrativeGenerator.js";

/**
 * T13NE Referee Module
 * Acts as the central coordinator for the game engine, handling high-level logic,
 * arc generation, and game flow control.
 */
class T13NE_Referee {
    constructor() {
        this.initialized = false;
        this.t13ne = null; // Will hold the main T13NE instance
        this.characters = []; // Master list of all active characters (PCs and key NPCs)
        this.sceneDirector = new SceneDirector(this);
        this.primingData = null;
        this.workerPool = null;
        this.chronicle = []; // Persistent log of narrative and mechanical events
        this.heartbeatInterval = null;
        this.heartbeatRate = 5000; // Default 5 seconds
        this.isProcessing = false;
        this.vttManager = null;
        this.activeOrdeals = new Set();
        this.houseRules = {};
    }


    async initialize(t13ne, options = {}) {
        if (this.initialized) return;
        this.t13ne = t13ne;
        this.vttManager = t13ne?.getVTTManager ? t13ne.getVTTManager() : null;

        // Initialize Worker Pool
        this.workerPool = new WorkerPool('referee', new URL('./t13neworkers.js', import.meta.url), 1);

        // Load priming data only if explicitly configured
        const primingFile = options.primingFile || t13ne?.config?.primingFile || null;
        if (primingFile) {
            try {
                const CodexLoader = (await import("../codex/CodexLoader.js")).default;
                this.primingData = await CodexLoader.getData('other', primingFile);
                Logger.message('T13NE_Referee: Priming data loaded for ' + this.primingData?.game);
            } catch (e) {
                Logger.warn('T13NE_Referee: Failed to load priming data.', e);
            }
        }

        this.initialized = true;
        Logger.message('T13NE_Referee: Initialized.');

        // Auto-start heartbeat if configured or appropriate
        this.startHeartbeat();
    }

    /**
     * Logs an entry to the Chronicle.
     * @param {object} entry - { type: 'Mechanical'|'Diegetic', source: string, message: string, details: any }
     */
    logChronicle(entry) {
        const logEntry = {
            timestamp: Date.now(),
            type: entry.type || 'General',
            source: entry.source || 'Referee',
            message: entry.message || '',
            details: entry.details || null
        };
        this.chronicle.push(logEntry);
        if (this.chronicle.length > 500) this.chronicle.shift(); // Keep last 500 entries

        // Also log to system logger for dev visibility
        Logger.message(`Chronicle [${logEntry.type}] [${logEntry.source}]: ${logEntry.message}`);

        // Dispatch event for UI updates
        EventBus.emit('chronicle:entry', logEntry);
    }

    /**
     * Starts the Referee heartbeat.
     * @param {number} [rate] - Interval in ms.
     */
    startHeartbeat(rate) {
        if (rate) this.heartbeatRate = rate;
        if (this.heartbeatInterval) this.stopHeartbeat();

        Logger.message(`Referee: Starting heartbeat at ${this.heartbeatRate}ms.`);
        this.heartbeatInterval = setInterval(() => this.processTurn(), this.heartbeatRate);
    }

    /**
     * Stops the Referee heartbeat.
     */
    stopHeartbeat() {
        if (this.heartbeatInterval) {
            clearInterval(this.heartbeatInterval);
            this.heartbeatInterval = null;
            Logger.message("Referee: Heartbeat stopped.");
        }
    }

    /**
     * Adds a character to the master list.
     * @param {Character} character 
     */
    addCharacter(character) {
        if (!this.characters.some(c => c.id === character.id)) {
            this.characters.push(character);
        }
    }

    getCharacters() {
        return this.characters;
    }

    /**
     * Gets a character by ID or Name.
     * @param {string} identifier 
     * @returns {Character|null}
     */
    getCharacter(identifier) {
        if (!identifier) return null;
        return this.characters.find(c => c.id === identifier || c.name === identifier || c.Name === identifier) || null;
    }

    /**
     * Starts a VTT Ordeal and registers it as active for the rule-change guard.
     * @param {Ordeal} ordeal
     */
    startVTTOrdeal(ordeal) {
        const ordealId = ordeal?.id || ordeal?.name || `ordeal-${Date.now()}`;
        this.beginOrdeal(ordealId);
        if (this.vttManager) {
            this.vttManager.startOrdeal(ordeal);
        }
    }

    beginOrdeal(ordealId) {
        this.activeOrdeals.add(String(ordealId));
    }

    endOrdeal(ordealId) {
        this.activeOrdeals.delete(String(ordealId));
    }

    isOrdealActive() {
        return this.activeOrdeals.size > 0;
    }

    /**
     * Mid-Ordeal rule-change guard: blocks house-rule mutations while an Ordeal is active.
     * @param {string} ruleKey
     * @param {*} newValue
     * @returns {object} { allowed: boolean, reason?: string, ruleKey?: string, value?: * }
     */
    proposeRuleChange(ruleKey, newValue) {
        if (this.isOrdealActive()) {
            const reason = 'Rule changes are blocked during an active Ordeal.';
            this.logChronicle({
                type: 'Mechanical',
                source: 'Referee',
                message: `Blocked rule change '${ruleKey}': ${reason}`
            });
            return { allowed: false, reason };
        }
        this.houseRules[ruleKey] = newValue;
        this.logChronicle({
            type: 'Mechanical',
            source: 'Referee',
            message: `Rule '${ruleKey}' updated.`
        });
        return { allowed: true, ruleKey, value: newValue };
    }

    /**
     * Multi-Plot Adjudicator: orders concurrent plots by urgency/rank/stakes
     * and detects character or location contention.
     * @param {Array<object>} plots
     * @returns {object} { orderedPlots, conflicts, activePlot }
     */
    adjudicatePlots(plots = []) {
        if (!Array.isArray(plots) || plots.length === 0) {
            return { orderedPlots: [], conflicts: [], activePlot: null };
        }

        const rankWeight = { Campaign: 4, Arc: 3, Act: 2, Scene: 1 };
        const orderedPlots = [...plots].sort((a, b) => {
            const urgA = (a.urgency ?? 0) + (rankWeight[a.Rank] || 0);
            const urgB = (b.urgency ?? 0) + (rankWeight[b.Rank] || 0);
            return urgB - urgA;
        });

        const conflicts = [];
        const seenLocations = new Map();
        for (const plot of orderedPlots) {
            const loc = plot.location || plot.Location;
            if (loc) {
                if (seenLocations.has(loc)) {
                    conflicts.push({
                        type: 'LocationContention',
                        location: loc,
                        plots: [seenLocations.get(loc), plot.Name || plot.id]
                    });
                } else {
                    seenLocations.set(loc, plot.Name || plot.id);
                }
            }
        }

        return {
            orderedPlots,
            conflicts,
            activePlot: orderedPlots[0] || null
        };
    }

    /**
     * Generates a Character Arc for a character (PC or NPC).
     * Uses AI to flesh out narrative beats based on character details.
     * @param {object} character - The character object.
     * @param {string} [type='Solo'] - Composition type (Solo, Duet, Trio, Ensemble).
     * @param {object} [options={}] - Additional options for generation.
     * @returns {Promise<object>} The created Arc.
     */
    async generateCharacterArc(character, type = 'Solo', options = {}) {
        const CharacterArc = this.t13ne.getModule('CharacterArc');
        const AIService = this.t13ne.getModule('AIService');

        if (!CharacterArc) {
            Logger.error("T13NE_Referee: CharacterArc module not loaded.");
            return null;
        }

        const arcName = options.name || `${character.name}'s ${type} Arc`;
        const arc = CharacterArc.createArc(character, type, arcName);

        // Determine Key from Geometry if available
        if (character.geometry && character.geometry.Geo && character.geometry.Geo.Key) {
            arc.key = character.geometry.Geo.Key;
        }

        // Use AI to flesh out the arc if available
        if (AIService) {
            const prompt = `Generate a ${type} Character Arc for ${character.name}.
            Role: ${character.charType || 'Character'}
            Archetype: ${character.personaDetails?.Name || 'Unknown'}
            Motivation: ${character.personaDetails?.Motivation || 'Unknown'}
            Key: ${arc.key}
            
            Create 3 major narrative beats (Beginning, Middle, End) for this arc.
            Respond with ONLY valid JSON: { "beats": [{ "name": "Beat Name", "description": "Description" }] }`;

            try {
                const response = await AIService.generateText(prompt);
                const jsonMatch = response.match(/\{[\s\S]*}/);
                if (jsonMatch) {
                    const data = JSON.parse(jsonMatch[0]);
                    if (data.beats) {
                        data.beats.forEach(beat => {
                            // Add these as Story Notes to the Arc
                            CharacterArc.addNote(character, arc.id, 'Story', `${beat.name}: ${beat.description}`);
                        });
                    }
                }
            } catch (e) {
                Logger.warn("T13NE_Referee: AI Arc generation failed.", e);
            }
        }

        return arc;
    }

    /**
     * Weaves a Character Arc into a Plot.
     * @param {object} plot - The plot object.
     * @param {object} arc - The arc object.
     */
    weaveArcIntoPlot(plot, arc) {
        if (!plot || !arc) return;

        if (typeof plot.addCharacterArc === 'function') {
            plot.addCharacterArc(arc);
        } else {
            if (!plot.characterArcs) plot.characterArcs = [];
            plot.characterArcs.push(arc);
        }

        Logger.message(`T13NE_Referee: Wove arc '${arc.name}' into plot '${plot.Name}'.`);
    }

    /**
     * Issues a command to the engine via the Commands module.
     * @param {string} commandString 
     * @param {object} context 
     */
    async issueCommand(commandString, context = {}) {
        const Commands = this.t13ne.getModule('Commands');
        if (Commands) {
            return await Commands.execute(commandString, context);
        }
        return null;
    }

    /**
     * Runs the main game loop / processing step.
     * Triggers Plot AI cycles and potentially other periodic checks.
     */
    async processTurn() {
        if (this.isProcessing) return;
        this.isProcessing = true;

        const Plots = this.t13ne.getModule('Plots');
        const AIService = this.t13ne.getModule('AIService');

        Logger.message("T13NE_Referee: Processing Turn...");

        // Use worker for heavy plot processing if possible
        if (Plots && this.workerPool) {
            try {
                // Serialize plots for worker (simplified for demo)
                const plotSummary = Plots.plots.map(p => ({ id: p.id, tensionLevel: p.tensionLevel }));
                const workerResult = await this.workerPool.execute('process_plots', { plots: plotSummary });
                Logger.message(`Referee: Worker processed ${workerResult.result.length} plots.`);
            } catch (e) {
                Logger.warn("Referee: Worker turn processing failed, falling back to main thread.", e);
            }
        }

        if (Plots) {
            // Gather all active plots (flattening hierarchy for processing)
            const allPlots = [];
            const gather = (plotList) => {
                plotList.forEach(p => {
                    if (p.isActive && !p.isResolved) {
                        allPlots.push(p);
                    }
                    // Always recurse to find sub-plots, even if parent is inactive/resolved
                    if (p.subPlots && p.subPlots.length > 0) {
                        gather(p.subPlots);
                    }
                });
            };
            gather(Plots.plots);

            // Prioritize Plots
            // Rules: Zenith > Loom > Frame. High Tension > Low Tension.
            const stateScore = { 'Zenith': 3, 'Loom': 2, 'Frame': 1, 'SceneActive': 2, 'NextScene': 1 };

            allPlots.sort((a, b) => {
                const scoreA = (stateScore[a.currentState] || 0) + (a.tensionLevel || 0);
                const scoreB = (stateScore[b.currentState] || 0) + (b.tensionLevel || 0);
                return scoreB - scoreA; // Descending
            });

            Logger.message(`T13NE_Referee: Found ${allPlots.length} active plots. Top priority: ${allPlots[0]?.Name}`);

            // Execute Plots
            // We act on them in priority order.
            // Note: Act() calls updateState(), which may spawn new subplots.
            for (const plot of allPlots) {
                const oldState = plot.currentState;
                const oldTension = plot.tensionLevel;

                await plot.act(AIService);

                // Log state changes to Chronicle
                if (plot.currentState !== oldState) {
                    this.logChronicle({
                        type: 'Mechanical',
                        source: plot.Name,
                        message: `State changed from ${oldState} to ${plot.currentState}.`,
                        details: { plotId: plot.id, rank: plot.Rank }
                    });
                }
                if (plot.tensionLevel !== oldTension) {
                    this.logChronicle({
                        type: 'Mechanical',
                        source: plot.Name,
                        message: `Tension shifted from ${oldTension} to ${plot.tensionLevel}.`,
                        details: { plotId: plot.id }
                    });
                }

                // If a Scene plot is active and at top priority, trigger its display
                if (plot === allPlots[0] && plot.Rank === 'Scene' && plot.isActive && !plot.isResolved) {
                    const ViewManager = this.t13ne.getModule('ViewManager');
                    if (ViewManager && ViewManager.currentScene?.plot !== plot) {
                        await plot.play();
                    }
                }
            }
        }

        // Future expansion: Check active Arcs, trigger Latent Drama, etc.
        this.isProcessing = false;
    }

    /**
     * Generates a full Narrative Cycle.
     * @param {string} name - Name of the cycle.
     * @param {object} options - Options for generation.
     */
    async generateCycle(name, options = {}) {
        const Plots = this.t13ne.getModule('Plots');
        if (!Plots) return null;

        Logger.message(`Referee: Generating Cycle '${name}'...`);

        const cyclePlot = new T13Plot({
            Name: name,
            Rank: 'Cycle',
            Description: options.description || 'A procedurally generated narrative cycle.',
            ...options
        }, this.t13ne);

        // 1. Cascade the plot to generate structure down to Scenes
        await cyclePlot.cascadePlot({ startRank: 'Cycle', singleLine: true });

        // 2. Register the plot
        Plots.plots.push(cyclePlot);

        Logger.message(`Referee: Cycle '${name}' generated.`);
        return cyclePlot;
    }

    /**
     * Generates a Backstory for a character.
     * This creates a 'Story' rank plot, populates it with historical context,
     * resolves it, and grants Lore/Boons to the character.
     * @param {object} character - The character to generate backstory for.
     */
    async generateBackstory(character) {
        if (!character) return;

        Logger.message(`Referee: Generating Backstory for ${character.name}...`);

        // 1. Create a Story Plot representing their past
        const storyName = `The Origin of ${character.name}`;
        const backstoryPlot = new T13Plot({
            Name: storyName,
            Rank: 'Story',
            Description: `The backstory of ${character.name}.`,
            isBackstory: true,
            Hooked_Characters: [] // Initially empty, will add historical protagonist or self
        }, this.t13ne);

        // 2. Ensure it has a parent hierarchy (up to Volume/Epic/Cycle)
        await backstoryPlot.ensureParentage();

        // 3. Cascade it (Generate Acts, Hooks, etc.) - Single Line for focus
        await backstoryPlot.cascadePlot({ startRank: 'Story', singleLine: true });

        // 3. Hook the character (conceptually, likely as a younger version or purely narrative)
        // For backstory, we might just assume they were the protagonist.
        // We simulate the plot "running" instantly.

        // 4. Trigger a Revelation to generate Lore (Narrative Rewarding)
        // This grants Lore to the character via the plot's internal logic if they were hooked,
        // but for backstory we might need to force it if they aren't 'in' the plot yet.
        const lore = await backstoryPlot.reveal(storyName, {
            content: `Narrative details of ${character.name}'s past.`,
            relatedTo: character.name,
            source: 'Backstory Generation'
        });

        // Ensure character gets it even if not hooked
        T13LoreManager.gainLore(character, lore);

        // 5. Mark as fully resolved (Mechanical Cleanup)
        backstoryPlot.isActive = false;
        backstoryPlot.isResolved = true; // Mark as done

        // Add to character's history log if exists
        if (!character.history) character.history = [];
        character.history.push({
            event: 'Backstory Generated',
            plot: backstoryPlot.Name,
            lore: lore.topic
        });

        Logger.message(`Referee: Backstory generated for ${character.name}. Gained Lore: ${lore.topic}`);
        return backstoryPlot;
    }

    /**
     * Pick a random model from the media catalogue.
     * @param {string} category
     * @param {Array<string>} tags
     * @returns {object|null}
     */
    pickModel(category, tags = []) {
        if (!CodexLoader.media) return null;
        const models = CodexLoader.media.findModels(category, tags);
        if (models.length === 0) return null;
        const prng = this.t13ne.getModule('PRNG');
        const index = prng ? Math.floor(prng.nextDouble() * models.length) : 0;
        return models[index];
    }

    /**
     * Pick a random image from the media catalogue.
     * @param {string} category
     * @returns {object|null}
     */
    pickImage(category) {
        if (!CodexLoader.media) return null;
        const images = CodexLoader.media.findImages(category);
        if (images.length === 0) return null;
        const prng = this.t13ne.getModule('PRNG');
        const index = prng ? Math.floor(prng.nextDouble() * images.length) : 0;
        return images[index];
    }

    /**
     * Decorates a scene with random props based on its type.
     * @param {T13Scene} scene
     */
    async decorateScene(scene) {
        if (!scene || !CodexLoader.media) return;

        const prng = this.t13ne.getModule('PRNG');
        const random = (max) => prng ? Math.floor(prng.nextDouble() * max) : 0;

        const sceneType = scene.constructor.name;
        let categories = [];
        let count = 0;

        if (sceneType === 'PlanetSurfaceScene') {
            categories = ['plant', 'furniture'];
            count = 5;
        } else if (sceneType === 'LocalSpaceScene') {
            categories = ['asteroid'];
            count = 10;
        }

        for (let i = 0; i < count; i++) {
            const cat = categories[random(categories.length)];
            const model = this.pickModel(cat);
            if (model) {
                // Logic to add prop to scene (assuming scene has an addProp method or similar)
                if (typeof scene.addProp === 'function') {
                    await scene.addProp(model.path);
                }
            }
        }
    }

    /**
     * Builds a structured summary brief across Mythic Cycle, Modern Cycle, System/Planet Plots,
     * Location origin stories, Pact demographics, and local Plot Hooks for Referee narration.
     */
    summarizeHistoricalContext(context = {}) {
        return buildRefereeHistoryBrief(context);
    }

    /**
     * Converts historical/location context into diegetic flavor text and logs it to the Chronicle.
     */
    async narrateLocationFlavor(context = {}, options = {}) {
        const brief = this.summarizeHistoricalContext(context);
        const flavorText = await T13NarrativeGenerator.generateHistoricalFlavorText(brief, options);
        this.logChronicle({
            type: 'Diegetic',
            source: 'RefereeHistory',
            message: flavorText,
            details: {
                location: brief.location?.name,
                system: brief.system?.name,
                socialAge: brief.location?.socialAge
            }
        });
        return { brief, flavorText };
    }

    /**
     * Saves the current game state to an injected storage adapter or localStorage.
     * @param {string} slotName - The name of the save slot.
     * @param {object} [storage] - Optional storage interface with setItem(k, v).
     * @returns {Promise<boolean>} Success status.
     */
    async saveGame(slotName = 'default', storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
        const GameState = this.t13ne?.getModule('GameState');
        if (!GameState || !storage) return false;

        const jsonState = await GameState.save();
        if (jsonState) {
            storage.setItem(`T13NE_SAVE_${slotName}`, jsonState);
            Logger.message(`Referee: Game saved to slot '${slotName}'.`);
            return true;
        }
        return false;
    }

    /**
     * Loads a game state from an injected storage adapter or localStorage.
     * @param {string} slotName - The name of the save slot.
     * @param {object} [storage] - Optional storage interface with getItem(k).
     * @returns {Promise<boolean>} Success status.
     */
    async loadGame(slotName = 'default', storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
        const GameState = this.t13ne?.getModule('GameState');
        if (!GameState || !storage) return false;

        const jsonState = storage.getItem(`T13NE_SAVE_${slotName}`);
        if (jsonState) {
            Logger.message(`Referee: Loading game from slot '${slotName}'.`);
            return await GameState.load(jsonState);
        }
        Logger.warn(`Referee: No save game found in slot '${slotName}'.`);
        return false;
    }
}

export default new T13NE_Referee();
