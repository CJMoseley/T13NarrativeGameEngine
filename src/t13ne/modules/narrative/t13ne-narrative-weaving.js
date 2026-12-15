import CodexLoader from "../codex/CodexLoader.js";
import Logger from "../../core/Logger.js";
import T13NECardsAPI from "../mechanics/t13ne-cards-api.js";
import { T13Plot } from "./t13ne-plots.js";

const SUITS = ['Spades', 'Hearts', 'Diamonds', 'Clubs'];
const RANKS = ['Ace', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King'];

export const LOOM_RULES = [
    { number: 1, name: 'Warp Demands Weft', description: 'Every Warp of conflict must be answered by a Weft of recovery or consequence.' },
    { number: 2, name: 'No Thread Cut Without Echo', description: 'A dropped subplot or character thread leaves an echo that resurfaces later.' },
    { number: 3, name: 'Alternating Tension', description: 'Tension (Fray/Snag) must alternate with release (Sweeping) to sustain pacing.' },
    { number: 4, name: 'Frame Binds Zenith', description: 'The promise established in the Frame must be paid off in the Zenith.' },
    { number: 5, name: 'Crossings Per Act', description: 'Braided sides must cross paths at least once per Act.' },
    { number: 6, name: 'Unanswered Hook', description: 'A Hook left unanswered within two scenes hardens into a Snag.' },
    { number: 7, name: 'Shadow of Revelation', description: 'Every Revelation casts a new mystery or complication.' },
    { number: 8, name: 'Weft Recoil', description: 'A Weft may recoil to mend or re-contextualize a broken Warp.' },
    { number: 9, name: 'Weft Picking', description: 'Picking a Weft shifts the active focal thread of the Loom.' },
    { number: 10, name: 'Shared Loom', description: 'Parallel plots share the same Loom and compete for scene beats.' },
    { number: 11, name: 'Bleeding Fray', description: 'Unresolved Fray bleeds stakes into the immediately following Scene.' },
    { number: 12, name: 'Zenith Harvest', description: 'The Zenith harvests only what the Loom has spun.' },
    { number: 13, name: 'Memory of the Knot', description: 'The Loom remembers every knot; retcons and bends leave a visible seam.' }
];

const HOOK_THEMES = {
    Spades: 'Threat or Conflict',
    Hearts: 'Bond or Betrayal',
    Diamonds: 'Prize or Discovery',
    Clubs: 'Mystery or Omen'
};

const REVELATION_THEMES = {
    Spades: 'Hidden Enemy or Motive',
    Hearts: 'Secret Allegiance or Truth',
    Diamonds: 'True Cost or Mechanism',
    Clubs: 'Ancient Lore or Prophecy'
};

export const HOOK_POOL = SUITS.flatMap((suit) =>
    RANKS.map((rank, rIdx) => ({
        index: SUITS.indexOf(suit) * 13 + rIdx,
        card: `${rank} of ${suit}`,
        suit,
        rank,
        theme: HOOK_THEMES[suit],
        prompt: `${rank} of ${suit} (${HOOK_THEMES[suit]}): An inciting ${HOOK_THEMES[suit].toLowerCase()} pulls the protagonists into motion.`
    }))
);

export const REVELATION_POOL = SUITS.flatMap((suit) =>
    RANKS.map((rank, rIdx) => ({
        index: SUITS.indexOf(suit) * 13 + rIdx,
        card: `${rank} of ${suit}`,
        suit,
        rank,
        theme: REVELATION_THEMES[suit],
        prompt: `${rank} of ${suit} (${REVELATION_THEMES[suit]}): Uncovers a ${REVELATION_THEMES[suit].toLowerCase()} reshaping the conflict.`
    }))
);

/**
 * Module for handling T13NE Narrative Weaving.
 * Manages Acts, Scenes, and the weaving of Warps and Wefts.
 */
class T13NE_NarrativeWeaving {
    constructor() {
        this.actTypes = [];
        this.t13ne = null;
        this.sceneBeatTypes = [];
        this.sceneComponents = [];
        this.narrativeStructures = [];
        this.initialized = false;
        this.loomRules = LOOM_RULES;
        this.hookPool = HOOK_POOL;
        this.revelationPool = REVELATION_POOL;
    }

    /**
     * Initializes the Narrative Weaving module by loading data from the codex.
     */
    async initialize(t13ne) {
        if (this.initialized) return;
        this.t13ne = t13ne;
        try {
            this.actTypes = await CodexLoader.getData('actTypes') || [];
            this.sceneBeatTypes = await CodexLoader.getData('sceneBeatTypes') || [];
            this.sceneComponents = await CodexLoader.getData('sceneComponents') || [];
            this.narrativeStructures = await CodexLoader.getData('NarrativeStructures') || [];
            this.initialized = true;
            Logger.message('T13NE_NarrativeWeaving: Initialized successfully.');
        } catch (error) {
            Logger.error(`T13NE_NarrativeWeaving: Initialization failed: ${error}`);
        }
    }

    /**
     * Generates a standard 3-Act structure (Frame, Loom, Zenith) for a plot.
     * @param {object} plot - The plot object.
     * @returns {object} The narrative structure.
     */
    generateStandardStructure(plot) {
        return {
            Frame: this.generateFrame(plot),
            Loom: this.generateLoom(plot),
            Zenith: this.generateZenith(plot)
        };
    }

    /**
     * Generates the Frame Act (Act I).
     * @param {object} plot 
     * @returns {object}
     */
    generateFrame(plot) {
        const frame = {
            Type: 'Frame',
            Description: 'The Frame establishes the premise and Conflict.',
            Scenes: [],
            Spread: null
        };
        
        if (T13NECardsAPI.isInitialized) {
            frame.Spread = T13NECardsAPI.getCardSpread('frame');
        }
        
        // Add Hook scenes
        frame.Scenes.push({ 
            Type: 'Hook', 
            Description: 'Inciting Incident: The Plot Hooks the Characters.',
            Spread: T13NECardsAPI.isInitialized ? T13NECardsAPI.getCardSpread('hook') : null
        });
        
        // Add Revelation scene
        frame.Scenes.push({ 
            Type: 'Revelation', 
            Description: 'Initial Revelation: Information about the Conflict is revealed.',
            Spread: T13NECardsAPI.isInitialized ? T13NECardsAPI.getCardSpread('revelation') : null
        });
        
        return frame;
    }

    /**
     * Generates the Loom Act (Act II).
     * @param {object} plot 
     * @returns {object}
     */
    generateLoom(plot) {
        const loom = {
            Type: 'Loom',
            Description: 'The Loom works the Conflict through Warps and Wefts.',
            Scenes: [],
            Spread: null
        };

        if (T13NECardsAPI.isInitialized) {
            loom.Spread = T13NECardsAPI.getCardSpread('Loom');
        }

        // A simple Loom might have 3 Warp/Weft pairs
        // In a real implementation, this might be dynamic based on plot size/rank
        const numPairs = 3; 
        for (let i = 0; i < numPairs; i++) {
            loom.Scenes.push(this.createWarpScene(plot, i + 1));
            loom.Scenes.push(this.createWeftScene(plot, i + 1));
        }

        return loom;
    }

    /**
     * Generates the Zenith Act (Act III).
     * @param {object} plot 
     * @returns {object}
     */
    generateZenith(plot) {
        const zenith = {
            Type: 'Zenith',
            Description: 'The Zenith is the culmination of the Plot.',
            Scenes: [],
            Spread: null
        };

        if (T13NECardsAPI.isInitialized) {
            zenith.Spread = T13NECardsAPI.getCardSpread('zenith');
        }

        zenith.Scenes.push({ 
            Type: 'Finale', 
            Description: 'The Final Ordeal or Confrontation.',
            Spread: T13NECardsAPI.isInitialized ? T13NECardsAPI.getCardSpread('ordeal') : null
        });
        
        zenith.Scenes.push({ 
            Type: 'Completion', 
            Description: 'Resolution of the Conflict.',
            Spread: T13NECardsAPI.isInitialized ? T13NECardsAPI.getCardSpread('gain') : null
        });

        return zenith;
    }

    /**
     * Weaves Character Arcs into the narrative structure.
     * @param {object} structure - The existing structure (Frame, Loom, Zenith).
     * @param {Array} arcs - List of Character Arcs.
     * @returns {object} The modified structure.
     */
    weaveCharacterArcs(structure, arcs) {
        if (!structure || !arcs || arcs.length === 0) return structure;

        // Distribute arc beats into the Loom primarily
        if (structure.Loom && structure.Loom.Scenes) {
            arcs.forEach((arc, index) => {
                // Interleave arc beats
                structure.Loom.Scenes.push({
                    Type: 'Character Beat',
                    Description: `Character Arc Beat: ${arc.name}`,
                    ArcId: arc.id,
                    Spread: T13NECardsAPI.isInitialized ? T13NECardsAPI.getCardSpread('scene') : null
                });
            });
        }
        return structure;
    }

    /**
     * Creates a Warp Scene structure.
     * @param {object} plot 
     * @param {number} index 
     * @returns {object}
     */
    createWarpScene(plot, index) {
        const frayComponent = this.sceneComponents.find(c => c.Type === 'The Fray');
        const snagComponent = this.sceneComponents.find(c => c.Type === 'The Snag');

        // Create sub-plots for Fray and Snag
        const frayPlot = new T13Plot({
            Name: `${plot.Name}: Fray ${index}`,
            Rank: 'Scene',
            parentPlot: plot,
            goal: frayComponent?.Description || 'Engage in conflict.',
            genre: plot.genre,
            era: plot.era
        }, this.t13ne);

        const snagPlot = new T13Plot({
            Name: `${plot.Name}: Snag ${index}`,
            Rank: 'Scene',
            parentPlot: plot,
            goal: snagComponent?.Description || 'Introduce a complication.',
            genre: plot.genre,
            era: plot.era
        }, this.t13ne);

        plot.subPlots.push(frayPlot, snagPlot);

        return {
            Type: 'Warp',
            Index: index,
            Description: `Warp ${index}: Working the Conflict.`,
            Spread: T13NECardsAPI.isInitialized ? T13NECardsAPI.getCardSpread('warp') : null,
            Components: [frayPlot, snagPlot] // Store the actual plot objects
        };
    }

    /**
     * Creates a Weft Scene structure.
     * @param {object} plot 
     * @param {number} index 
     * @returns {object}
     */
    createWeftScene(plot, index) {
        const sweepingComponent = this.sceneComponents.find(c => c.Type === 'Sweeping');

        // Create a sub-plot for Sweeping (recovery/gains)
        const sweepingPlot = new T13Plot({
            Name: `${plot.Name}: Sweeping ${index}`,
            Rank: 'Scene',
            parentPlot: plot,
            goal: sweepingComponent?.Description || 'Recover and prepare.',
            genre: plot.genre,
            era: plot.era
        }, this.t13ne);

        plot.subPlots.push(sweepingPlot);

        return {
            Type: 'Weft',
            Index: index,
            Description: `Weft ${index}: Recovering and Planning.`,
            Spread: T13NECardsAPI.isInitialized ? T13NECardsAPI.getCardSpread('weft') : null,
            Components: [sweepingPlot] // Store the plot object
        };
    }
    
    /**
     * Returns a random narrative structure from loaded data.
     * @returns {object|null}
     */
    getRandomNarrativeStructure() {
        if (!this.narrativeStructures || this.narrativeStructures.length === 0) return null;
        return this.narrativeStructures[Math.floor(Math.random() * this.narrativeStructures.length)];
    }

    /**
     * Returns the list of Scene Beat Types.
     * @returns {Array}
     */
    getSceneBeatTypes() {
        return this.sceneBeatTypes;
    }

    /**
     * Returns all 13 Rules of the Loom.
     * @returns {Array<object>}
     */
    getLoomRules() {
        return this.loomRules;
    }

    /**
     * Returns a specific Rule of the Loom (1-13).
     * @param {number} ruleNumber
     * @returns {object|null}
     */
    getLoomRule(ruleNumber) {
        return this.loomRules.find(r => r.number === ruleNumber) || null;
    }

    /**
     * Draws an entry from the 52-card Hook pool.
     * @param {number|object} [selector] - Card index (0-51) or { suit, rank }.
     * @returns {object}
     */
    drawHookFromPool(selector = null) {
        return this._drawFromPool(this.hookPool, selector);
    }

    /**
     * Draws an entry from the 52-card Revelation pool.
     * @param {number|object} [selector] - Card index (0-51) or { suit, rank }.
     * @returns {object}
     */
    drawRevelationFromPool(selector = null) {
        return this._drawFromPool(this.revelationPool, selector);
    }

    _drawFromPool(pool, selector) {
        if (typeof selector === 'number' && selector >= 0 && selector < pool.length) {
            return pool[selector];
        }
        if (selector && typeof selector === 'object') {
            const match = pool.find(
                item => (!selector.suit || item.suit === selector.suit) &&
                        (!selector.rank || item.rank === selector.rank)
            );
            if (match) return match;
        }
        return pool[Math.floor(Math.random() * pool.length)];
    }

    /**
     * Braids multiple narrative sides/factions/perspectives into a unified Loom sequence.
     * Interleaves scenes round-robin across sides and marks crossover beats.
     * @param {Array<object>} sides - Array of { id, name, scenes: Array<object> }.
     * @param {object} [options={}]
     * @returns {object} { braidedScenes, sides, crossovers }
     */
    braidSides(sides = [], options = {}) {
        if (!Array.isArray(sides) || sides.length === 0) {
            return { braidedScenes: [], sides: [], crossovers: [] };
        }

        const braidedScenes = [];
        const crossovers = [];
        const maxLen = Math.max(...sides.map(s => (s.scenes ? s.scenes.length : 0)), 0);
        const crossoverInterval = Math.max(1, options.crossoverInterval || sides.length);

        for (let round = 0; round < maxLen; round++) {
            for (let sIdx = 0; sIdx < sides.length; sIdx++) {
                const side = sides[sIdx];
                const scene = side.scenes?.[round];
                if (!scene) continue;

                const beatIndex = braidedScenes.length;
                const isCrossover = sides.length > 1 && (beatIndex + 1) % crossoverInterval === 0;
                const braidedBeat = {
                    ...scene,
                    sideId: side.id || `side-${sIdx}`,
                    sideName: side.name || `Side ${sIdx + 1}`,
                    braidRound: round + 1,
                    braidIndex: beatIndex,
                    isCrossover
                };

                if (isCrossover) {
                    const otherSide = sides[(sIdx + 1) % sides.length];
                    braidedBeat.crossoverWith = otherSide.id || otherSide.name || `side-${(sIdx + 1) % sides.length}`;
                    crossovers.push({
                        beatIndex,
                        sides: [braidedBeat.sideId, braidedBeat.crossoverWith],
                        round: round + 1
                    });
                }

                braidedScenes.push(braidedBeat);
            }
        }

        return {
            braidedScenes,
            sides: sides.map((s, i) => s.id || s.name || `side-${i}`),
            crossovers
        };
    }

    /**
     * Recoils a Weft scene in a Loom so a broken or incomplete Warp can be re-addressed.
     * @param {object} loom - Loom act object containing Scenes.
     * @param {number} weftIndex - 1-based Weft index or 0-based scene index.
     * @param {string} [reason=''] - Reason for recoiling.
     * @returns {object|null} The recoiled Weft scene, or null if not found.
     */
    recoilWeft(loom, weftIndex, reason = '') {
        if (!loom || !Array.isArray(loom.Scenes)) return null;
        const weft = loom.Scenes.find(
            (s, idx) => s.Type === 'Weft' && (s.Index === weftIndex || idx === weftIndex)
        );
        if (!weft) return null;

        weft.recoiled = true;
        weft.recoilCount = (weft.recoilCount || 0) + 1;
        weft.recoilReason = reason || 'Mending preceding Warp';
        weft.picked = false;
        return weft;
    }

    /**
     * Picks a Weft scene in a Loom as the active focal thread.
     * @param {object} loom - Loom act object containing Scenes.
     * @param {number} weftIndex - 1-based Weft index or 0-based scene index.
     * @returns {object|null} The picked Weft scene, or null if not found.
     */
    pickWeft(loom, weftIndex) {
        if (!loom || !Array.isArray(loom.Scenes)) return null;
        const weft = loom.Scenes.find(
            (s, idx) => s.Type === 'Weft' && (s.Index === weftIndex || idx === weftIndex)
        );
        if (!weft) return null;

        for (const scene of loom.Scenes) {
            if (scene.Type === 'Weft') scene.picked = false;
        }
        weft.picked = true;
        weft.recoiled = false;
        return weft;
    }
}

export default new T13NE_NarrativeWeaving();






