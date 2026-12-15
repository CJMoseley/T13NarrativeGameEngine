/**
 * Non-Linear Ordeal Stage Graphs, Multi-Stage Factoring, and Tide of Battle.
 * Authoritative reference: docs/rules/Ordeal-Stages.md
 */

export const ORDEAL_TOPOLOGIES = Object.freeze({
    RAILROAD: 'Railroad',
    FORKING: 'Forking',
    PYRAMID: 'Pyramid',
    BLOCK: 'Block',
    TREE_OF_LIFE: 'Tree-of-Life',
    GEO_MAP: 'Geo-Map'
});

export const MIN_STAGE_DIFFICULTY = 2;
export const MAX_STAGE_DIFFICULTY = 45;
export const MIN_STAGE_CARDS = 1;
export const MAX_STAGE_CARDS = 3;

/**
 * 1d8 direction offsets for Block spread failure movement.
 * Layout from Ordeal-Stages.md:
 * | 1 | 2 | 3 |
 * | 4 | C | 5 |
 * | 6 | 7 | 8 |
 * where 7 is the Preferred Direction of Travel (0, 1).
 */
export const BLOCK_D8_OFFSETS = Object.freeze({
    1: { dx: -1, dy: -1 },
    2: { dx: 0, dy: -1 },
    3: { dx: 1, dy: -1 },
    4: { dx: -1, dy: 0 },
    5: { dx: 1, dy: 0 },
    6: { dx: -1, dy: 1 },
    7: { dx: 0, dy: 1 }, // Preferred Direction of Travel
    8: { dx: 1, dy: 1 }
});

/**
 * Validates that a stage difficulty is within the rulebook range [2, 45].
 * @param {number} difficulty
 * @returns {number}
 */
export function validateStageDifficulty(difficulty) {
    if (typeof difficulty !== 'number' || Number.isNaN(difficulty) || difficulty < MIN_STAGE_DIFFICULTY || difficulty > MAX_STAGE_DIFFICULTY) {
        throw new RangeError(`Stage difficulty must be between ${MIN_STAGE_DIFFICULTY} and ${MAX_STAGE_DIFFICULTY} (got ${difficulty})`);
    }
    return difficulty;
}

/**
 * Factors a large Ordeal Difficulty (e.g. 242 Chi) into a list of Stages
 * each with Difficulty in [2, 45].
 * @param {number} totalDifficulty
 * @param {{ preferredStages?: number, minDifficulty?: number, maxDifficulty?: number }} [options]
 * @returns {{ totalDifficulty: number, stageCount: number, stageDifficulties: number[], exactFactor: boolean }}
 */
export function factorOrdealDifficulty(totalDifficulty, options = {}) {
    if (typeof totalDifficulty !== 'number' || totalDifficulty < MIN_STAGE_DIFFICULTY) {
        throw new RangeError(`Total difficulty must be at least ${MIN_STAGE_DIFFICULTY}`);
    }
    const minDiff = options.minDifficulty ?? MIN_STAGE_DIFFICULTY;
    const maxDiff = options.maxDifficulty ?? MAX_STAGE_DIFFICULTY;

    // If it fits in a single stage and no preferredStages is forced
    if (totalDifficulty <= maxDiff && !options.preferredStages) {
        return {
            totalDifficulty,
            stageCount: 1,
            stageDifficulties: [totalDifficulty],
            exactFactor: true
        };
    }

    // Search for exact factorizations (stageCount * stageDiff === totalDifficulty)
    const exactCandidates = [];
    for (let diff = maxDiff; diff >= minDiff; diff--) {
        if (totalDifficulty % diff === 0) {
            const count = totalDifficulty / diff;
            exactCandidates.push({ count, diff });
        }
    }

    if (exactCandidates.length > 0) {
        let chosen = exactCandidates[0];
        if (options.preferredStages) {
            chosen = exactCandidates.reduce((best, cand) =>
                Math.abs(cand.count - options.preferredStages) < Math.abs(best.count - options.preferredStages) ? cand : best
            );
        } else {
            // Prefer balanced factorizations (e.g. 242 -> 11 stages of 22)
            chosen = exactCandidates.reduce((best, cand) =>
                Math.abs(cand.count - cand.diff) < Math.abs(best.count - best.diff) ? cand : best
            );
        }
        return {
            totalDifficulty,
            stageCount: chosen.count,
            stageDifficulties: Array(chosen.count).fill(chosen.diff),
            exactFactor: true
        };
    }

    // Fallback: distribute evenly across minimum or preferred number of stages within [minDiff, maxDiff]
    const minStages = Math.ceil(totalDifficulty / maxDiff);
    const count = Math.max(minStages, options.preferredStages ?? minStages);
    const base = Math.floor(totalDifficulty / count);
    const remainder = totalDifficulty % count;
    const stageDifficulties = Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0));

    return {
        totalDifficulty,
        stageCount: count,
        stageDifficulties,
        exactFactor: false
    };
}

/**
 * Tracks the Tide of Battle during combat-based Ordeals.
 */
export class TideOfBattleTracker {
    /**
     * @param {string} [initialFlowingSide='players']
     * @param {string} [initialEbbingSide='opposition']
     */
    constructor(initialFlowingSide = 'players', initialEbbingSide = 'opposition') {
        this.round = 1;
        this.flowingSide = initialFlowingSide;
        this.ebbingSide = initialEbbingSide;
        this.activeCards = [];
        this.history = [];
    }

    /**
     * Advances to the next round, optionally setting which side claims the Tide.
     * @param {string} [flowingSide]
     */
    advanceRound(flowingSide) {
        this.round += 1;
        if (flowingSide && flowingSide !== this.flowingSide) {
            this.flipTide(flowingSide);
        }
        this.history.push({
            round: this.round,
            flowingSide: this.flowingSide,
            ebbingSide: this.ebbingSide
        });
    }

    /**
     * Reverses the Tide of Battle so the Ebbing Side Flows and vice-versa.
     * @param {string} [newFlowingSide]
     */
    flipTide(newFlowingSide) {
        const prevFlowing = this.flowingSide;
        const prevEbbing = this.ebbingSide;
        this.flowingSide = newFlowingSide ?? prevEbbing;
        this.ebbingSide = prevFlowing === this.flowingSide ? prevEbbing : prevFlowing;
    }

    /**
     * Applies a Tide of Battle Ordeal card to the current stage.
     * @param {{ name: string, effect?: string, boostPips?: number, reversesTide?: boolean }} card
     */
    applyTideCard(card) {
        this.activeCards.push({ ...card, round: this.round, appliedFor: this.flowingSide });
        if (card.reversesTide) {
            this.flipTide();
        }
    }
}

/**
 * Directed graph representing an Ordeal's Stages across any of the 6 topologies.
 */
export class T13OrdealStageGraph {
    /**
     * @param {string} topology One of ORDEAL_TOPOLOGIES
     * @param {{ id?: string, name?: string }} [meta]
     */
    constructor(topology, meta = {}) {
        if (!Object.values(ORDEAL_TOPOLOGIES).includes(topology)) {
            throw new Error(`Unknown Ordeal topology: ${topology}`);
        }
        this.topology = topology;
        this.id = meta.id ?? `ordeal-${Date.now()}`;
        this.name = meta.name ?? `${topology} Ordeal`;
        this.stages = new Map();
        this.edges = new Map(); // stageId -> Array<{ to, condition, obstacle, difficulty }>
        this.currentStageId = null;
        this.completedStageIds = new Set();
        this.tideOfBattle = new TideOfBattleTracker();
    }

    /**
     * Adds a stage node to the graph.
     * @param {string} id
     * @param {{ difficulty?: number, label?: string, level?: number, column?: number, x?: number, y?: number, stakes?: any, obstacles?: string[] }} [data]
     */
    addStage(id, data = {}) {
        const difficulty = data.difficulty !== undefined ? validateStageDifficulty(data.difficulty) : MIN_STAGE_DIFFICULTY;
        const stage = {
            id,
            label: data.label ?? id,
            difficulty,
            level: data.level ?? 0,
            column: data.column ?? 0,
            x: data.x ?? 0,
            y: data.y ?? 0,
            stakes: data.stakes ?? null,
            obstacles: data.obstacles ?? []
        };
        this.stages.set(id, stage);
        if (!this.edges.has(id)) {
            this.edges.set(id, []);
        }
        if (this.currentStageId === null) {
            this.currentStageId = id;
        }
        return stage;
    }

    /**
     * Connects two stages with a directed transition.
     * @param {string} fromId
     * @param {string} toId
     * @param {{ condition?: 'success'|'failure'|'any'|'switch', obstacle?: string, difficulty?: number }} [meta]
     */
    connect(fromId, toId, meta = {}) {
        if (!this.stages.has(fromId) || !this.stages.has(toId)) {
            throw new Error(`Cannot connect missing stage(s): ${fromId} -> ${toId}`);
        }
        this.edges.get(fromId).push({
            to: toId,
            condition: meta.condition ?? 'any',
            obstacle: meta.obstacle ?? null,
            difficulty: meta.difficulty ?? null
        });
    }

    /**
     * Returns available next stage IDs from the current stage given an outcome.
     * @param {'success'|'failure'} [outcome='success']
     * @returns {string[]}
     */
    getAvailableNextStages(outcome = 'success') {
        if (!this.currentStageId) return [];
        const outgoing = this.edges.get(this.currentStageId) ?? [];

        if (this.topology === ORDEAL_TOPOLOGIES.RAILROAD) {
            // Railroad: only advance on success; failure halts progress
            if (outcome === 'failure') return [];
            return outgoing.map(e => e.to);
        }

        return outgoing
            .filter(e => e.condition === 'any' || e.condition === outcome || e.condition === 'switch')
            .map(e => e.to);
    }

    /**
     * Advances the current stage based on outcome and optional target stage ID (or d8 roll for Block).
     * @param {'success'|'failure'} outcome
     * @param {{ targetStageId?: string, d8Roll?: number }} [options]
     * @returns {{ moved: boolean, currentStageId: string, halted?: boolean }}
     */
    advance(outcome, options = {}) {
        if (!this.currentStageId) {
            throw new Error('No current stage set');
        }

        if (this.topology === ORDEAL_TOPOLOGIES.RAILROAD && outcome === 'failure') {
            return { moved: false, currentStageId: this.currentStageId, halted: true };
        }

        if (this.topology === ORDEAL_TOPOLOGIES.BLOCK && outcome === 'failure' && options.d8Roll !== undefined) {
            const offset = BLOCK_D8_OFFSETS[options.d8Roll];
            if (!offset) {
                throw new RangeError(`Block d8Roll must be 1..8 (got ${options.d8Roll})`);
            }
            const cur = this.stages.get(this.currentStageId);
            const targetX = cur.x + offset.dx;
            const targetY = cur.y + offset.dy;
            for (const [id, st] of this.stages.entries()) {
                if (st.x === targetX && st.y === targetY) {
                    this.completedStageIds.add(this.currentStageId);
                    this.currentStageId = id;
                    return { moved: true, currentStageId: id };
                }
            }
            return { moved: false, currentStageId: this.currentStageId };
        }

        const available = this.getAvailableNextStages(outcome);
        if (available.length === 0) {
            return { moved: false, currentStageId: this.currentStageId };
        }

        const nextId = options.targetStageId && available.includes(options.targetStageId)
            ? options.targetStageId
            : available[0];

        if (outcome === 'success') {
            this.completedStageIds.add(this.currentStageId);
        }
        this.currentStageId = nextId;
        return { moved: true, currentStageId: nextId };
    }

    /**
     * Factory: builds a linear Railroad graph.
     * @param {number[]} difficulties
     * @returns {T13StageGraph}
     */
    static createRailroad(difficulties) {
        const graph = new T13OrdealStageGraph(ORDEAL_TOPOLOGIES.RAILROAD);
        difficulties.forEach((diff, i) => {
            const id = `stage-${i + 1}`;
            graph.addStage(id, { difficulty: diff, level: i });
            if (i > 0) {
                graph.connect(`stage-${i}`, id, { condition: 'success' });
            }
        });
        return graph;
    }

    /**
     * Factory: builds a Pyramid graph with `levels` rows (row 0 has 1 stage, row k has k+1 stages).
     * Success leads to the right-most child (col + 1); failure leads to the left child (col).
     * @param {number} levels
     * @param {number} [baseDifficulty=10]
     * @returns {T13StageGraph}
     */
    static createPyramid(levels, baseDifficulty = 10) {
        const graph = new T13OrdealStageGraph(ORDEAL_TOPOLOGIES.PYRAMID);
        for (let r = 0; r < levels; r++) {
            for (let c = 0; c <= r; c++) {
                graph.addStage(`p-${r}-${c}`, {
                    difficulty: Math.min(MAX_STAGE_DIFFICULTY, baseDifficulty + r * 2),
                    level: r,
                    column: c
                });
            }
        }
        for (let r = 0; r < levels - 1; r++) {
            for (let c = 0; c <= r; c++) {
                const from = `p-${r}-${c}`;
                graph.connect(from, `p-${r + 1}-${c + 1}`, { condition: 'success' });
                graph.connect(from, `p-${r + 1}-${c}`, { condition: 'failure' });
            }
        }
        return graph;
    }

    /**
     * Factory: builds a 2D Cartesian Block grid (cols x rows).
     * @param {number} cols
     * @param {number} rows
     * @param {number} [baseDifficulty=10]
     * @returns {T13StageGraph}
     */
    static createBlockGrid(cols, rows, baseDifficulty = 10) {
        const graph = new T13OrdealStageGraph(ORDEAL_TOPOLOGIES.BLOCK);
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                graph.addStage(`b-${x}-${y}`, { difficulty: baseDifficulty, x, y });
            }
        }
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                const from = `b-${x}-${y}`;
                for (const offset of Object.values(BLOCK_D8_OFFSETS)) {
                    const nx = x + offset.dx;
                    const ny = y + offset.dy;
                    if (nx >= 0 && nx < cols && ny >= 0 && ny < rows) {
                        graph.connect(from, `b-${nx}-${ny}`, { condition: 'any' });
                    }
                }
            }
        }
        return graph;
    }

    /**
     * Factory: builds a Tree-of-Life (3 parallel columns: good=0, indifferent=1, bad=2) of given depth.
     * Characters can advance along their track or switch tracks at any depth.
     * @param {number} depth
     * @param {number} [baseDifficulty=10]
     * @returns {T13StageGraph}
     */
    static createTreeOfLife(depth, baseDifficulty = 10) {
        const graph = new T13OrdealStageGraph(ORDEAL_TOPOLOGIES.TREE_OF_LIFE);
        const trackNames = ['good', 'indifferent', 'bad'];
        for (let d = 0; d < depth; d++) {
            for (let col = 0; col < 3; col++) {
                graph.addStage(`tol-${d}-${trackNames[col]}`, {
                    difficulty: baseDifficulty,
                    level: d,
                    column: col
                });
            }
        }
        for (let d = 0; d < depth; d++) {
            for (let col = 0; col < 3; col++) {
                const from = `tol-${d}-${trackNames[col]}`;
                if (d < depth - 1) {
                    graph.connect(from, `tol-${d + 1}-${trackNames[col]}`, { condition: 'any' });
                }
                for (let other = 0; other < 3; other++) {
                    if (other !== col) {
                        graph.connect(from, `tol-${d}-${trackNames[other]}`, { condition: 'switch' });
                    }
                }
            }
        }
        return graph;
    }
}
