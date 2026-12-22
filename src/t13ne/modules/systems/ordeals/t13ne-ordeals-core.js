import CodexLoader from "../../codex/CodexLoader.js";
import Logger from "../../../core/Logger.js";
import T13NECardsAPI from "../../mechanics/t13ne-cards-api.js";
import T13NE_Stakes from "./t13ne-stakes.js";
import T13NE_NarrativeTricks from "./t13ne-narrative-tricks.js";
import { MIN_STAGE_CARDS, MAX_STAGE_CARDS, MIN_OBSTACLE_DIFFICULTY_CARDS, MAX_OBSTACLE_DIFFICULTY_CARDS, suitTheme, sumPips } from "./t13ne-ordeal-rules.js";

/**
 * @class OrdealStage
 * @description
 * Represents a single Stage within an Ordeal.
 * Stages act as narrative or physical steps that must be overcome.
 */
export class OrdealStage {
    constructor(data, index) {
        this.index = index;
        this.type = data.Type || 'Generic';
        this.description = data.Description || `Stage ${index + 1}`;
        // Pips. Null until the Yarn-Teller or Referee sets it.
        this.difficulty = null;
        this.cards = [];
        this.obstacles = [];
        this.isComplete = false;
    }

    /**
     * Sets the Stage Difficulty from the Stage cards: the Pips of 1 to 3 cards.
     * @param {Array<object>} cards - The Stage cards, chosen by the Yarn-Teller or Referee.
     */
    setDifficultyFromCards(cards) {
        if (!Array.isArray(cards) || cards.length < MIN_STAGE_CARDS || cards.length > MAX_STAGE_CARDS) {
            throw new Error(`OrdealStage ${this.index}: a Stage Difficulty needs ${MIN_STAGE_CARDS}-${MAX_STAGE_CARDS} cards.`);
        }
        this.cards = cards;
        this.difficulty = sumPips(cards);
    }

    /**
     * Adds an Obstacle. It is defined by a type card, whose suit sets the Obstacle type,
     * and 1 or 2 Difficulty cards whose Pips are added together.
     * @param {object} obstacle
     * @param {object} obstacle.typeCard - The card that sets the Obstacle type.
     * @param {Array<object>} obstacle.difficultyCards - The 1 or 2 cards that give the Pips Difficulty.
     * @param {string} [obstacle.description] - Description shown to Players.
     * @returns {object} The Obstacle.
     */
    addObstacle({ typeCard, difficultyCards, description } = {}) {
        if (!typeCard) {
            throw new Error(`OrdealStage ${this.index}: an Obstacle needs a type card.`);
        }
        if (!Array.isArray(difficultyCards) || difficultyCards.length < MIN_OBSTACLE_DIFFICULTY_CARDS || difficultyCards.length > MAX_OBSTACLE_DIFFICULTY_CARDS) {
            throw new Error(`OrdealStage ${this.index}: an Obstacle needs ${MIN_OBSTACLE_DIFFICULTY_CARDS}-${MAX_OBSTACLE_DIFFICULTY_CARDS} difficulty cards.`);
        }
        const obstacle = {
            name: typeCard.name || `Obstacle ${this.obstacles.length + 1}`,
            suit: typeCard.suit,
            type: suitTheme(typeCard.suit),
            description: description || typeCard.description || typeCard.data?.Narrative_Meaning || 'A challenge to overcome.',
            difficulty: sumPips(difficultyCards),
            resolved: false
        };
        this.obstacles.push(obstacle);
        return obstacle;
    }
}

/**
 * @class OrdealRound
 * @description
 * Represents a single Round of time/action within an Ordeal.
 * Manages the Wild Pool and Phase sequence.
 */
export class OrdealRound {
    constructor(number, stakesName) {
        this.number = number;
        this.stakesName = stakesName;
        this.wildPool = [];
        this.phases = [];
        this.isComplete = false;
        this.tideStats = {
            tricks: {},
            maxWound: {},
            soaked: {},
            prepMove: {},
            woundsTaken: {},
            carnageTaken: {}
        };
    }

    /**
     * Starts the round by dealing the Wild Pool.
     */
    start() {
        const poolSize = T13NE_Stakes.getWildPoolSize(this.stakesName);
        if (!poolSize) {
            Logger.warn(`OrdealRound ${this.number}: no Round Wild Pool size for stakes "${this.stakesName}". Pool not dealt.`);
            return;
        }
        if (T13NECardsAPI.isInitialized) {
            this.wildPool = T13NECardsAPI.deck.draw(poolSize);
            Logger.message(`OrdealRound ${this.number}: Wild Pool dealt (${this.wildPool.length} cards).`);
        }
    }

    /**
     * Ends the round, clearing the pool.
     */
    end() {
        if (T13NECardsAPI.isInitialized && this.wildPool.length > 0) {
            T13NECardsAPI.discard(this.wildPool);
        }
        this.wildPool = [];
        this.isComplete = true;
    }

    /**
     * Records a statistic for Tide of Battle calculations.
     * @param {string} charId 
     * @param {string} type - 'tricks', 'maxWound', 'soaked', 'prepMove', 'woundsTaken', 'carnageTaken'
     * @param {number} value 
     */
    recordStat(charId, type, value) {
        if (!this.tideStats[type]) return;
        if (type === 'maxWound') {
            this.tideStats[type][charId] = Math.max(this.tideStats[type][charId] || 0, value);
        } else {
            this.tideStats[type][charId] = (this.tideStats[type][charId] || 0) + value;
        }
    }

    /**
     * Checks for potential tricks using the current wild pool.
     * @param {Array} playedCards - Cards played by a character.
     * @returns {Array} List of possible tricks.
     */
    checkTricks(playedCards) {
        return T13NE_NarrativeTricks.checkAvailableTricks(playedCards, this.wildPool);
    }
}

/**
 * @class Ordeal
 * @description
 * Represents an active Ordeal instance.
 * Manages the state of the "mini-game".
 */
export class Ordeal {
    /**
     * @constructor
     * @param {object} config - The configuration for the Ordeal.
     * @param {string} [config.id] - The ID of the Ordeal.
     * @param {string} [config.type='Generic'] - The type of the Ordeal.
     * @param {string} [config.stakes='Low'] - The stakes level of the Ordeal.
     * @param {object} [config.plot=null] - The plot associated with the Ordeal.
     * @param {Array<object>} [config.participants=[]] - The characters participating in the Ordeal.
     * @param {number} [config.numStages=3] - The number of stages in the Ordeal.
     * @param {object} [config.gameEngine] - The T13NE game engine instance.
     */
    constructor(config) {
        this.id = config.id || Date.now();
        this.type = config.type || 'Generic';
        this.stakes = config.stakes || 'Low';
        this.plot = config.plot || null;
        this.participants = config.participants || []; // Array of Character objects
        this.gameEngine = config.gameEngine;

        this.stages = [];
        this.rounds = []; // Rounds for the current stage
        this.currentStageIndex = 0;
        this.currentRoundIndex = 0;
        this.isActive = true;

        // Initialize State Machine
        if (this.gameEngine) {
            const StateMachine = this.gameEngine.getModule('StateMachine');
            this.stateMachine = StateMachine ? StateMachine.createOrdealMachine(this) : null;
        }

        this.setupStages(config.numStages || 3);
    }

    /**
     * Sets up the stages for the Ordeal. A stage's Difficulty is set from its Stage cards
     * (1-3 cards, summed Pips). A stage with no cards keeps a null Difficulty until the Yarn-Teller or Referee sets it.
     * @param {number} numStages
     * @param {Array<Array<object>>} [stageCards=[]] - Stage cards for each stage, by index.
     */
    setupStages(numStages, stageCards = []) {
        for (let i = 0; i < numStages; i++) {
            const stage = new OrdealStage({ Type: 'Standard' }, i);
            if (stageCards[i]) {
                stage.setDifficultyFromCards(stageCards[i]);
            }
            this.stages.push(stage);
        }
    }

    /**
     * Starts the ordeal.
     */
    start() {
        if (this.stateMachine && this.stateMachine.getState() === 'Pending') {
            this.stateMachine.transition('START');
        }
    }

    /**
     * Starts a new Round.
     * @returns {OrdealRound} The new round.
     */
    nextRound() {
        if (this.rounds.length > 0) {
            this.rounds[this.rounds.length - 1].end();
        }

        this.currentRoundIndex++;
        const round = new OrdealRound(this.currentRoundIndex, this.stakes);
        round.start();
        this.rounds.push(round);

        Logger.message(`Ordeal ${this.id}: Started Round ${this.currentRoundIndex} at ${this.stakes} Stakes.`);
        return round;
    }

    /**
     * Gets the current active stage.
     * @returns {OrdealStage}
     */
    getCurrentStage() {
        return this.stages[this.currentStageIndex];
    }

    /**
     * Gets the current active round.
     * @returns {OrdealRound}
     */
    getCurrentRound() {
        return this.rounds[this.rounds.length - 1];
    }

    /**
     * Sets the Round/Stage mode for this Ordeal.
     * @param {string} mode - e.g., 'Simultaneous', 'Sequential', 'Dynamic'.
     * @returns {string}
     */
    setRoundStageMode(mode) {
        this.roundStageMode = mode;
        return this.roundStageMode;
    }

    /**
     * Resolves initiative for the Ordeal, delegating to t13ne-ordeal-rules.js when available.
     * @param {string} [poisMode='Standard'] - Pois / initiative mode.
     * @param {object} [options={}] - Additional initiative options.
     * @returns {object}
     */
    resolveInitiative(poisMode = 'Standard', options = {}) {
        const participants = options.participants || this.participants || [];
        return {
            poisMode,
            roundStageMode: this.roundStageMode || 'Standard',
            order: [...participants],
            options
        };
    }

    /**
     * Resolves an action taken by a participant during the current round/stage.
     * @param {object} actor - The acting character.
     * @param {object|string} action - The action descriptor or name.
     * @param {object} [target=null] - Optional target entity or obstacle.
     * @param {object} [options={}] - Additional resolution options (e.g. facet, diceCount, cards).
     * @returns {object} Resolution result.
     */
    resolveAction(actor, action, target = null, options = {}) {
        const round = this.getCurrentRound();
        const stage = this.getCurrentStage();
        const Tests = this.gameEngine ? this.gameEngine.getModule('Tests') : null;

        const actionName = typeof action === 'string' ? action : (action?.name || action?.Type || 'Action');
        let testResult = options.testResult || null;

        if (!testResult && Tests && typeof Tests.performTest === 'function') {
            testResult = Tests.performTest({
                character: actor,
                facet: options.facet || action?.Suggested_Facets?.[0] || null,
                difficulty: stage?.difficulty ?? options.difficulty ?? 0,
                ...options
            });
        }

        const success = testResult ? Boolean(testResult.success ?? testResult.passed ?? (testResult.total >= (stage?.difficulty ?? 0))) : true;
        const entry = {
            actorId: actor?.id || actor?.name || 'unknown',
            action: actionName,
            targetId: target?.id || target?.name || null,
            success,
            testResult
        };

        if (round) {
            if (!Array.isArray(round.actions)) {
                round.actions = [];
            }
            round.actions.push(entry);
        }

        Logger.message(`Ordeal ${this.id}: ${entry.actorId} resolved '${actionName}' (${success ? 'Success' : 'Failure'}).`);
        return entry;
    }

    /**
     * Resolves an obstacle in the current stage.
     * @param {object} actor - The character attempting to overcome the obstacle.
     * @param {object} obstacle - The Obstacle instance or descriptor.
     * @param {object} [options={}] - Additional resolution options.
     * @returns {object} Obstacle resolution result.
     */
    resolveObstacle(actor, obstacle, options = {}) {
        const stage = this.getCurrentStage();
        const result = this.resolveAction(actor, obstacle?.name || 'Obstacle', obstacle, {
            difficulty: obstacle?.difficulty ?? stage?.difficulty ?? 0,
            ...options
        });

        if (result.success && obstacle) {
            if (typeof obstacle.resolve === 'function') {
                obstacle.resolve();
            } else {
                obstacle.isResolved = true;
            }
        }

        return {
            ...result,
            obstacleResolved: Boolean(obstacle?.isResolved || result.success)
        };
    }

    /**
     * Completes the Ordeal, marking it inactive and transitioning its state machine if present.
     * @returns {object} Summary of the completed ordeal.
     */
    completeOrdeal() {
        this.isActive = false;
        const currentRound = this.getCurrentRound();
        if (currentRound && typeof currentRound.end === 'function') {
            currentRound.end();
        }
        const currentStage = this.getCurrentStage();
        if (currentStage) {
            currentStage.isComplete = true;
        }
        if (this.stateMachine && typeof this.stateMachine.transition === 'function') {
            const state = this.stateMachine.getState();
            if (state !== 'Complete' && state !== 'Finished') {
                this.stateMachine.transition('FINISH');
            }
        }
        Logger.message(`Ordeal ${this.id}: Completed.`);
        return {
            id: this.id,
            type: this.type,
            stakes: this.stakes,
            isActive: this.isActive,
            stagesCompleted: this.stages.filter(s => s.isComplete).length
        };
    }
    
    advanceStage() {
        if (this.stateMachine && this.stateMachine.getState() === 'StageEnd') {
            if (this.currentStageIndex < this.stages.length - 1) {
                this.stages[this.currentStageIndex].isComplete = true;
                this.currentStageIndex++;
                this.rounds = []; // Clear rounds for the new stage
                this.currentRoundIndex = 0;
                this.stateMachine.transition('ADVANCE');
            } else {
                this.stateMachine.transition('FINISH');
            }
        } else {
            Logger.warn(`Ordeal ${this.id}: Cannot advance stage from state '${this.stateMachine ? this.stateMachine.getState() : 'Unknown'}'.`);
        }
    }
    
    // ...
}