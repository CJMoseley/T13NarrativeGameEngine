import Logger from "../../core/Logger.js";

/**
 * T13NE GameState Module
 * Handles the serialization (saving) and deserialization (loading) of the entire game state.
 */
class T13NE_GameState {
    constructor() {
        this.initialized = false;
        this.t13ne = null;
    }

    initialize(t13ne) {
        if (this.initialized) return;
        this.t13ne = t13ne;
        this.initialized = true;
        Logger.message('T13NE_GameState: Initialized.');
    }

    /**
     * Captures the entire game state and saves it into decentralized storage if possible.
     * @returns {Promise<string>} A JSON string representing the game state (for legacy/local use).
     */
    async save() {
        if (!this.initialized) {
            Logger.error("GameState module not initialized.");
            return null;
        }

        Logger.message("GameState: Starting save process...");

        const Plots = this.t13ne.getModule('Plots');
        const CardsAPI = this.t13ne.getModule('CardsAPI');
        const Tension = this.t13ne.getModule('Tension');
        const Drama = this.t13ne.getModule('Drama');
        const Referee = this.t13ne.getModule('Referee');
        const Codex = this.t13ne.getModule('Codex');
        const GameModule = this.t13ne.getModule('Game');

        // 1. If there's an active game, save into the decentralized Store
        const activeGame = GameModule?.getActiveGame();
        if (activeGame && Codex.saveGame) {
            const entityIds = [
                ...(activeGame.plots || []),
                ...(activeGame.characters || []),
                ...(activeGame.descendants || []),
                ...(activeGame.annexes || []),
                ...(activeGame.tapestries || []),
                ...(activeGame.threads || [])
            ];
            const entitiesToSave = entityIds
                .map(id => GameModule.getEntity(id))
                .filter(ent => !!ent);

            await Codex.saveGame(activeGame, entitiesToSave);
        }

        // 2. Prepare the full state object (Legacy Blob/LocalStorage)
        const state = {
            timestamp: Date.now(),
            plots: Plots.plots.map(p => p.serialize()),
            characters: Referee.getCharacters().map(c => this._serializeSuperKnot(c)),
            deckState: {
                currentDeck: CardsAPI.deck.currentDeck.map(c => c.id),
                discardPile: CardsAPI.deck.discardPile.map(c => c.id),
                sourceDeckIds: Array.from(CardsAPI.deck.sourceDecks.keys())
            },
            tensionState: {
                scene: typeof Tension.getSceneSuspense === 'function' ? Tension.getSceneSuspense() : Tension.currentSceneSuspense,
                act: Tension.currentActSuspense,
                plot: Tension.currentPlotSuspense
            },
            dramaState: {
                pool: Drama.dramaPool
            },
            gameState: GameModule?.serialize(),
            codexChanges: Codex.getUnsavedChanges()
        };

        const tapestries = [];
        if (GameModule) {
            GameModule.getAllGames().forEach(game => {
                game.tapestries.forEach(id => {
                    const ent = GameModule.getEntity(id);
                    if (ent && ent.id?.startsWith('tap-')) {
                        tapestries.push(ent);
                    }
                });
            });
        }
        state.tapestries = tapestries;

        Logger.message("GameState: Save process complete.");
        return JSON.stringify(state, null, 2);
    }

    /**
     * A helper to serialize SuperKnot objects (Characters, Plots, Descendants).
     * This is a simplified version. A real implementation would be more robust.
     * @param {SuperKnot} knot - The object to serialize.
     * @returns {object} A plain, serializable object.
     */
    _serializeSuperKnot(knot) {
        // This would recursively serialize annexes, hitches, etc.
        // For now, we'll just grab the data that is already mostly primitive.
        const data = { ...knot };

        // Convert complex objects to IDs or serializable data
        data.knot = knot.knot ? knot.knot.serialize() : null; // Use the Knot's own serializer
        data.sway = knot.sway
            ? (typeof knot.sway.getAllBalances === 'function' ? knot.sway.getAllBalances() : knot.sway)
            : (knot.swayAccount && typeof knot.swayAccount.getAllBalances === 'function' ? knot.swayAccount.getAllBalances() : {});
        data.facetweb = knot.facetweb; // Assumes T13Tapestry is serializable
        data.psychosocialSpace = knot.psychosocialSpace; // Assumes this is serializable

        // Replace object references with IDs
        data.masterAnnex = knot.masterAnnex ? knot.masterAnnex.proficiencyId || knot.masterAnnex.name : null;
        data.subAnnexes = (knot.subAnnexes || []).map(a => a.proficiencyId || a.name);
        data.hitches = (knot.hitches || []).map(h => h.proficiencyId || h.name);
        data.descendants = (knot.descendants || []).map(d => d.proficiencyId || d.name);
        data.arcs = (knot.arcs || knot.characterArcs || []).map(a => a?.id ?? a);

        // Serialize State Machines
        if (knot.stateMachine && typeof knot.stateMachine.serialize === 'function') {
            data.stateMachine = knot.stateMachine.serialize();
        }
        if (knot.actStateMachine && typeof knot.actStateMachine.serialize === 'function') {
            data.actStateMachine = knot.actStateMachine.serialize();
        }

        // Remove non-serializable parts
        delete data.codexLoader;
        delete data.t13ne;
        delete data.yarnTeller;

        return data;
    }

    /**
     * Loads a game state from a JSON string or a URL.
     * @param {string} source - The JSON string or a URL to a JSON file.
     * @returns {Promise<boolean>} True if successful.
     */
    async load(source) {
        if (!this.initialized) {
            Logger.error("GameState module not initialized.");
            return false;
        }

        let state;
        try {
            if (source.trim().startsWith('{') || source.trim().startsWith('[')) {
                state = JSON.parse(source);
            } else {
                Logger.message(`GameState: Fetching state from ${source}...`);
                const response = await fetch(source);
                if (!response.ok) throw new Error(`Fetch failed: ${response.status}`);
                state = await response.json();
            }
        } catch (e) {
            Logger.error(`GameState: Failed to parse/fetch state: ${e.message}`);
            return false;
        }

        Logger.message("GameState: Starting reconstruction...");

        const Plots = this.t13ne.getModule('Plots');
        const Referee = this.t13ne.getModule('Referee');
        const Tension = this.t13ne.getModule('Tension');
        const Drama = this.t13ne.getModule('Drama');
        const StateMachine = this.t13ne.getModule('StateMachine');
        const GameModule = this.t13ne.getModule('Game');

        // 1. Reset current game state
        if (Plots) Plots.plots = [];
        if (Referee) Referee.characters = [];

        // 2. Restore module states
        if (state.gameState) {
            this.t13ne.getModule('Game')?.deserialize(state.gameState);
        }

        if (state.tensionState && Tension) {
            Tension.setSceneSuspense(state.tensionState.scene);
            Tension.setActSuspense(state.tensionState.act);
            Tension.setPlotSuspense(state.tensionState.plot);
        }
        if (state.dramaState && Drama) {
            Drama.dramaPool = state.dramaState.pool;
        }

        // 3. Reconstruct Plots (Recursive)
        if (state.plots && Plots) {
            const reconstructPlot = (pData, parent = null) => {
                const T13Plot = Plots.T13Plot;
                const plot = new T13Plot(pData, this.t13ne);
                plot.parentPlot = parent;

                // Reconstruct State Machines
                if (pData.stateMachine && StateMachine) {
                    plot.stateMachine = StateMachine.reconstruct(pData.stateMachine, plot);
                }
                if (pData.actStateMachine && StateMachine) {
                    plot.actStateMachine = StateMachine.reconstruct(pData.actStateMachine, plot);
                }

                // Subplots (Recursive)
                if (pData.subPlots && Array.isArray(pData.subPlots)) {
                    plot.subPlots = pData.subPlots.map(spData => reconstructPlot(spData, plot));
                }

                GameModule?.registerEntity(plot);
                return plot;
            };

            for (const pData of state.plots) {
                try {
                    const plot = reconstructPlot(pData);
                    Plots.plots.push(plot);
                } catch (e) {
                    Logger.error(`GameState: Failed to reconstruct plot hierarchy: ${e.message}`);
                }
            }
        }

        // 4. Reconstruct Characters
        if (state.characters && Referee) {
            const { Character } = await import("../characters/t13ne-chars.js");
            const { Descendant } = await import("../characters/t13ne-descendants.js");
            const { Annex, Hitch } = await import("../mechanics/t13ne-knots.js");
            const Codex = this.t13ne.getModule('Codex');

            const hydrateProficiency = (entry, Ctor) => {
                if (!entry) return null;
                if (entry instanceof Ctor) return entry;
                if (typeof entry === 'string') {
                    const existing = GameModule?.getEntity?.(entry);
                    if (existing) return existing;
                    return new Ctor({ name: entry, proficiencyId: entry }, this.t13ne);
                }
                return new Ctor(entry, this.t13ne);
            };

            for (const cData of state.characters) {
                try {
                    const rawSway = cData.sway || cData.swayAccount;
                    const hydratedData = {
                        ...cData,
                        knotData: cData.knotData || cData.knot || [],
                        sway: rawSway && !Array.isArray(rawSway) && typeof rawSway === 'object' ? Object.entries(rawSway) : rawSway,
                        arcs: cData.arcs || cData.characterArcs || []
                    };
                    const char = new Character(Codex, hydratedData);
                    if (cData.masterAnnex) {
                        char.masterAnnex = hydrateProficiency(cData.masterAnnex, Annex);
                    }
                    if (Array.isArray(cData.subAnnexes)) {
                        char.subAnnexes = cData.subAnnexes.map(a => hydrateProficiency(a, Annex)).filter(Boolean);
                    }
                    if (Array.isArray(cData.hitches)) {
                        char.hitches = cData.hitches.map(h => hydrateProficiency(h, Hitch)).filter(Boolean);
                    }
                    if (Array.isArray(cData.descendants)) {
                        char.descendants = cData.descendants.map(d => hydrateProficiency(d, Descendant)).filter(Boolean);
                    }
                    Referee.addCharacter(char);
                    GameModule?.registerEntity(char);
                } catch (e) {
                    Logger.error(`GameState: Failed to reconstruct character '${cData.name}': ${e.message}`);
                }
            }
        }

        // 5. Reconstruct Tapestries
        if (state.tapestries && GameModule) {
            const T13Tapestry = (await import("../world/T13Tapestry.js")).default;
            for (const tData of state.tapestries) {
                try {
                    const tap = new T13Tapestry(tData);
                    GameModule.registerEntity(tap);
                } catch (e) {
                    Logger.error(`GameState: Failed to reconstruct tapestry '${tData.id}': ${e.message}`);
                }
            }
        }

        Logger.message(`GameState: Load complete. Reconstructed ${(Plots ? Plots.plots.length : 0)} plots, ${(Referee ? Referee.getCharacters().length : 0)} characters, and ${(state.tapestries ? state.tapestries.length : 0)} tapestries.`);
        return true;
    }

    /**
     * Exports the current state as a 'Narrative Glob' JSON string.
     */
    async exportGlob() {
        return await this.save();
    }
}

export default new T13NE_GameState();





