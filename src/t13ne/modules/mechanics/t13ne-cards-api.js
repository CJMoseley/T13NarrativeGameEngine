﻿/**
 * @module Plugins/T13Ne/CardsAPI
 * @description
 * This module provides an API for working with decks of cards, drawing spreads, and interpreting them.
 * It uses the CodexLoader to get card data and PRNG for randomness.
 */

import { Card, Deck } from './t13ne-cards.js';
import PRNG from '../systems/t13ne-prng.js';
import dice from './t13ne-dice.js';
import Logger from '../../core/Logger.js';
import CodexLoader from '../codex/CodexLoader.js'; // Import CodexLoader
import { interpretQuestSpread } from './QuestSpread.js';

// Helper function to gather entropy from runtime sources without assuming browser globals
async function gatherEntropy() {
    let entropy = '';

    // 1. crypto.getRandomValues for strong randomness (works in Node 19+, Workers, and Browsers)
    const cryptoObj = globalThis.crypto;
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
        const randomArray = new Uint32Array(10); // Get 10 random 32-bit integers
        cryptoObj.getRandomValues(randomArray);
        entropy += Array.from(randomArray).join('');
    }

    // 2. High-resolution time stamps
    entropy += performance.now().toString();
    entropy += Date.now().toString();

    // 3. User interaction / runtime context
    entropy += 'userinteraction';

    // 4. Screen/Window properties (browser only)
    if (typeof window !== 'undefined') {
        if (window.screen) {
            entropy += window.screen.width;
            entropy += window.screen.height;
            entropy += window.screen.colorDepth;
        }
        entropy += window.innerHeight;
        entropy += window.innerWidth;
    }

    // 5. Navigator properties
    if (typeof navigator !== 'undefined') {
        entropy += navigator.userAgent || '';
        entropy += navigator.hardwareConcurrency || '';
        entropy += navigator.deviceMemory || '';
    }

    return entropy;
}

/**
 * @class T13NECardsAPI
 * @description
 * Provides an API for working with decks of cards, drawing spreads, and interpreting them.
 */
class T13NECardsAPI {
    /**
     * @constructor
     * @param {string|null} [seed=null] - The seed for the random number generator.
     */
    constructor(seed = null) {
        this.seed = seed;
        this.deck = new Deck(seed); // Initialize the Master Deck immediately
        this.spreadDefinitions = {}; // Store loaded spread definitions
        this.isInitialized = false;
        this.activeGameId = null;

        // Visual State Collections
        this.hands = {}; // ownerId -> Card[]
        this.pools = {}; // poolId -> Card[]
        this.preparedReserves = {}; // ownerId -> Card[]
        this.styleReserves = {}; // ownerId -> { styleName -> Card[] }
        this.activeSpreads = []; // { id, spreadId, cards: {card, position}[] }
    }

    /**
     * Initializes the Cards API.
     * This method sets up the PRNG, loads the base deck of cards, and loads the spread definitions.
     * @async
     */
    async initialize(t13ne) {
        if (this.isInitialized) return;
        this.t13ne = t13ne;

        if (this.seed === null) {
            // Gather entropy from various sources for seeding
            const collectedEntropy = await gatherEntropy();
            this.seed = collectedEntropy;
        }
        PRNG.setSeed(this.seed); // Set global PRNG seed for dice and other uses
        Logger.message("T13NECardsAPI: PRNG initialized with seed:", this.seed);

        await this.loadSpreadDefinitions(); // Load spread definitions

        // Check for active game and sync
        const GameModule = this.t13ne.getModule('Game');
        if (GameModule) {
            const activeGame = GameModule.getActiveGame();
            if (activeGame) {
                await this.syncWithGame(activeGame);
            }
        } else {
            // Fallback for standalone use
            await this.addBaseDeck('base-0', 'blue');
            await this.addBaseDeck('base-1', 'red');
        }

        this.isInitialized = true;
        Logger.message("T13NECardsAPI: Initialized successfully.");
    }

    /**
     * Reseeds the master deck with a new seed.
     * @param {string} seed 
     */
    reseedMasterDeck(seed) {
        this.seed = seed;
        PRNG.setSeed(seed);
        this.deck = new Deck(seed);
        // Re-add active source decks to the new deck instance
        // This assumes sourceDecks are already loaded in memory
        Logger.message("T13NECardsAPI: Master Deck reseeded:", seed);
    }

    /**
     * Loads the base set of cards (from cards.json) as a source deck.
     * @param {string} deckId - ID for this source deck.
     * @param {string} backColor - Color for the back of cards from this deck.
     * @param {string} path - Path to the cards.json file.
     * @returns {Promise<boolean>} True if successful, false otherwise.
     * @async
     */
    async addBaseDeck(deckId = 'base', backColor = 'blue') {
        const allCardsData = await CodexLoader.getAllCardData();

        if (!allCardsData || allCardsData.length === 0) {
            Logger.error('T13NECardsAPI: Card data not loaded or empty. Cannot add base deck.');
            return false;
        }

        await this.deck.addSourceDeck(deckId, allCardsData, backColor);
        Logger.message(`T13NECardsAPI: Base deck '${deckId}' loaded.`);
        return true;
    }

    /**
     * Calculates required number of decks based on player count.
     * Formula: 1 + max(1, ceil(numPlayers / 4))
     */
    calculateRequiredDecks(numPlayers) {
        const decksNeeded = 1 + Math.max(1, Math.ceil(numPlayers / 4));
        return decksNeeded;
    }

    /**
     * Synchronizes the Cards API with the given Game instance.
     * @param {T13Game} game 
     */
    async syncWithGame(game) {
        if (!game) return;
        this.activeGameId = game.id;

        // 1. Scale Decks
        const numPlayers = game.characters.length || 1; // At least 1 player
        const needed = this.calculateRequiredDecks(numPlayers);

        // Count existing "base" decks
        const currentBaseCount = Array.from(this.deck.sourceDecks.keys())
            .filter(k => k.startsWith('base-')).length;

        if (currentBaseCount === 0 && !this.deck.sourceDecks.has('base')) {
            // First time setup - add required number of decks
            for (let i = 0; i < needed; i++) {
                await this.addBaseDeck(`base-${i}`, i % 2 === 0 ? 'blue' : 'red');
            }
        } else if (currentBaseCount < needed) {
            // Add more decks if needed
            for (let i = currentBaseCount; i < needed; i++) {
                await this.addBaseDeck(`base-${i}`, i % 2 === 0 ? 'blue' : 'red');
            }
        }

        // 2. Load persistent state if it exists
        if (game.cardState && game.cardState.decks && game.cardState.decks.length > 0) {
            // Restore deck and discard
            this.deck.currentDeck = this._restoreCards(game.cardState.decks);
            this.deck.discardPile = this._restoreCards(game.cardState.discard);

            // Restore Hands
            this.hands = {};
            for (const [ownerId, serializedHand] of Object.entries(game.cardState.hands || {})) {
                this.hands[ownerId] = this._restoreCards(serializedHand);
            }

            // Restore Pools
            this.pools = {};
            for (const [poolId, serializedPool] of Object.entries(game.cardState.pools || {})) {
                this.pools[poolId] = this._restoreCards(serializedPool);
            }

            // Restore Reserves
            this.preparedReserves = {};
            for (const [ownerId, serializedReserve] of Object.entries(game.cardState.preparedReserves || {})) {
                this.preparedReserves[ownerId] = this._restoreCards(serializedReserve);
            }
            this.styleReserves = {};
            for (const [ownerId, styleMap] of Object.entries(game.cardState.styleReserves || {})) {
                this.styleReserves[ownerId] = {};
                for (const [styleName, serializedStyleCards] of Object.entries(styleMap || {})) {
                    this.styleReserves[ownerId][styleName] = this._restoreCards(serializedStyleCards);
                }
            }

            // Restore Spreads
            this.activeSpreads = (game.cardState.spreads || []).map(s => ({
                id: s.id,
                spreadId: s.spreadId,
                cards: s.cards.map(sc => ({
                    card: this._restoreCards([sc.card])[0],
                    position: sc.position
                })).filter(sc => !!sc.card)
            }));

            Logger.message(`T13NECardsAPI: Restored full card state from Game "${game.name}"`);
        } else {
            // New game state - initial shuffle
            this.deck.shuffle(['fisherYates', 'riffle']);
            this.persistToGame();
        }
    }

    _restoreCards(serializedCards) {
        if (!serializedCards) return [];
        // Map back to Card instances. We need full card data.
        // This is tricky because we usually draw from sourceDecks.
        // For persistence, we might just store { suit, card, sourceDeckId }
        const allDecks = Array.from(this.deck.sourceDecks.values()).flatMap(d => d.cards);
        return serializedCards.map(s => {
            return allDecks.find(c => String(c.suit) === String(s.suit) && c.name === s.name && c.sourceDeckId === s.sourceDeckId) || null;
        }).filter(c => !!c);
    }

    /**
     * Persists the current card state to the active Game.
     */
    persistToGame() {
        const GameModule = this.t13ne?.getModule('Game');
        const game = GameModule?.getActiveGame();
        if (!game || game.id !== this.activeGameId) return;

        const serialize = (c) => ({ suit: c.suit, name: c.name, sourceDeckId: c.sourceDeckId });

        game.cardState.decks = this.deck.currentDeck.map(serialize);
        game.cardState.discard = this.deck.discardPile.map(serialize);

        // Sync Hands
        game.cardState.hands = {};
        for (const [ownerId, hand] of Object.entries(this.hands || {})) {
            game.cardState.hands[ownerId] = hand.map(serialize);
        }

        // Sync Pools
        game.cardState.pools = {};
        for (const [poolId, pool] of Object.entries(this.pools || {})) {
            game.cardState.pools[poolId] = pool.map(serialize);
        }

        // Sync Reserves
        game.cardState.preparedReserves = {};
        for (const [ownerId, reserve] of Object.entries(this.preparedReserves || {})) {
            game.cardState.preparedReserves[ownerId] = reserve.map(serialize);
        }
        game.cardState.styleReserves = {};
        for (const [ownerId, styleMap] of Object.entries(this.styleReserves || {})) {
            game.cardState.styleReserves[ownerId] = {};
            for (const [styleName, styleCards] of Object.entries(styleMap || {})) {
                game.cardState.styleReserves[ownerId][styleName] = styleCards.map(serialize);
            }
        }

        // Sync Spreads
        game.cardState.spreads = (this.activeSpreads || []).map(s => ({
            id: s.id,
            spreadId: s.spreadId,
            cards: s.cards.map(sc => ({
                card: serialize(sc.card),
                position: sc.position
            }))
        }));

        game.lastModified = Date.now();
    }

    /**
     * Draws a card to a specific hand.
     */
    drawToHand(ownerId) {
        if (!this.hands[ownerId]) this.hands[ownerId] = [];

        const cards = this.deck.draw(1);
        if (cards.length > 0) {
            this.hands[ownerId].push(cards[0]);
            this.persistToGame();
            return cards[0];
        }
        return null;
    }

    /**
     * Moves a card to a spread position.
     */
    moveToSpread(card, spreadId, positionRole) {
        let spread = this.activeSpreads.find(s => s.id === spreadId);
        if (!spread) {
            const def = this.spreadDefinitions[spreadId];
            if (!def) {
                // If spreadId is actually a spread definition ID, create it
                spread = { id: spreadId, spreadId: spreadId, cards: [] };
                this.activeSpreads.push(spread);
            } else {
                spread = { id: `spread-${Date.now()}`, spreadId: spreadId, cards: [] };
                this.activeSpreads.push(spread);
            }
        }

        // Find position definition if possible
        const def = this.spreadDefinitions[spread.spreadId];
        const posDef = def?.cardPositions?.find(p => p.role === positionRole);

        this.removeFromCurrentLocation(card);

        spread.cards.push({ card, position: posDef || { role: positionRole } });
        this.persistToGame();
        return true;
    }

    /**
     * Moves a card to a communal pool.
     */
    moveToPool(card, poolId = 'general') {
        if (!this.pools[poolId]) this.pools[poolId] = [];
        this.removeFromCurrentLocation(card);
        this.pools[poolId].push(card);
        this.persistToGame();
        return true;
    }

    /**
     * Moves a card to discard.
     */
    moveToDiscard(card) {
        this.removeFromCurrentLocation(card);
        this.deck.discard(card);
        this.persistToGame();
        return true;
    }

    /**
     * Removes a card from all managed collections.
     */
    removeFromCurrentLocation(card) {
        // Search hands
        for (const hand of Object.values(this.hands)) {
            const idx = hand.indexOf(card);
            if (idx !== -1) { hand.splice(idx, 1); return; }
        }
        // Search pools
        for (const pool of Object.values(this.pools)) {
            const idx = pool.indexOf(card);
            if (idx !== -1) { pool.splice(idx, 1); return; }
        }
        // Search spreads
        for (const spread of this.activeSpreads) {
            const idx = spread.cards.findIndex(sc => sc.card === card);
            if (idx !== -1) { spread.cards.splice(idx, 1); return; }
        }
        // Search reserves
        for (const reserve of Object.values(this.preparedReserves || {})) {
            const idx = reserve.indexOf(card);
            if (idx !== -1) { reserve.splice(idx, 1); return; }
        }
        for (const styleMap of Object.values(this.styleReserves || {})) {
            for (const styleCards of Object.values(styleMap || {})) {
                const idx = styleCards.indexOf(card);
                if (idx !== -1) { styleCards.splice(idx, 1); return; }
            }
        }
        // Search deck
        const dIdx = this.deck.currentDeck.indexOf(card);
        if (dIdx !== -1) { this.deck.currentDeck.splice(dIdx, 1); return; }

        // Search discard
        const discIdx = this.deck.discardPile.indexOf(card);
        if (discIdx !== -1) { this.deck.discardPile.splice(discIdx, 1); return; }
    }

    /**
     * Discards all cards in a specific spread and removes the spread from active tracking.
     * @param {string} spreadId - The ID of the spread to discard.
     */
    discardSpread(spreadId) {
        const idx = this.activeSpreads.findIndex(s => s.id === spreadId);
        if (idx !== -1) {
            const spread = this.activeSpreads[idx];
            const cardsToDiscard = spread.cards.map(sc => sc.card);
            this.discard(cardsToDiscard);
            this.activeSpreads.splice(idx, 1);
            this.persistToGame();
        }
    }

    /**
     * Adds a custom deck of cards to the master deck.
     * @param {string} deckId - Unique identifier for this source deck.
     * @param {Array<Object>} cardIdentifiers - Array of card identifiers, e.g., [{ suit: '1', card: 'Ace' }].
     * @param {string} backColor - Color for the back of cards from this deck.
     * @async
     */
    async addCustomDeck(deckId, cardIdentifiers, backColor = 'green') {
        await this.deck.addSourceDeck(deckId, cardIdentifiers, backColor);
        Logger.message(`T13NECardsAPI: Custom deck '${deckId}' added.`);
    }

    /**
     * Removes a source deck from the master deck.
     * @param {string} deckId - The ID of the source deck to remove.
     */
    removeDeck(deckId) {
        this.deck.removeSourceDeck(deckId);
        Logger.message(`T13NECardsAPI: Deck '${deckId}' removed.`);
    }

    /**
     * Loads card spread definitions from a JSON file.
     * @param {string} [path='/plugins/t13ne/data/cardspreads.json'] - The path to the spread definitions file.
     * @returns {Promise<boolean>} True if successful, false otherwise.
     * @async
     */
    async loadSpreadDefinitions(path = './plugins/t13ne/data/cardspreads.json') {
        const candidates = [...new Set([
            path,
            './plugins/t13ne/data/cardspreads.json',
            './data/cardspreads.json',
            '../plugins/t13ne/data/cardspreads.json',
            '/plugins/t13ne/data/cardspreads.json'
        ])];
        let lastError = null;
        for (const candidate of candidates) {
            try {
                const response = await fetch(candidate);
                if (!response.ok) {
                    lastError = new Error(`HTTP error! status: ${response.status}`);
                    continue;
                }
                const data = await response.json();
                if (data && Array.isArray(data.spreads)) {
                    data.spreads.forEach(spread => {
                        this.spreadDefinitions[spread.id] = spread;
                    });
                    Logger.message(`T13NECardsAPI: Loaded ${data.spreads.length} spread definitions.`);
                } else {
                    Logger.warn('T13NECardsAPI: No "spreads" array found in cardspreads.json.');
                }
                return true;
            } catch (error) {
                lastError = error;
            }
        }
        Logger.error(`T13NECardsAPI: Error loading cardspreads.json: ${lastError}`);
        return false;
    }

    /**
     * Draws cards for a specific spread defined in cardspreads.json.
     * @param {string} spreadId - The ID of the spread to use (e.g., "three-card-past-present-future").
     * @param {object} [options={}] - Optional overrides or context (e.g. seed).
     * @returns {{cards: {card: Card, position: object}[], diceRoll: number|null, topDiscard: Card|null, spreadDefinition: object|null}|null} An object containing drawn cards, dice roll, top discard, and the spread definition.
     */
    getCardSpread(spreadId, options = {}) {
        if (!this.isInitialized || !this.deck) {
            Logger.error('T13NECardsAPI: Not initialized or deck not loaded. Call initialize() first.');
            return null;
        }

        const spreadDef = this.spreadDefinitions[spreadId];
        if (!spreadDef) {
            Logger.error(`T13NECardsAPI: Spread definition for ID "${spreadId}" not found.`);
            return null;
        }

        const { numCards, shufflePatterns, includeDiceRoll, cardPositions } = spreadDef;
        let drawingDeck = this.deck;
        const seed = options.seed || null;

        if (seed) {
            // Create a temporary seeded deck for this specific draw
            drawingDeck = new Deck(seed);
            // Copy source decks from master deck
            for (const [id, data] of this.deck.sourceDecks.entries()) {
                drawingDeck.sourceDecks.set(id, data);
            }
            drawingDeck.reset(shufflePatterns || ['fisherYates']);
        }

        // Removed explicit reset here. The Deck.draw() method handles reshuffling the discard pile
        // into the deck if it runs out of cards. Resetting here was clearing the discard pile.
        const drawnCards = drawingDeck.draw(numCards);
        Logger.message(`T13NECardsAPI: Drawn ${drawnCards.length} cards for spread "${spreadId}"${seed ? ` (Seeded: ${seed})` : ''}.`);

        let diceResult = null;
        if (includeDiceRoll) {
            // If using a seed, use the drawingDeck's PRNG for dice
            diceResult = seed ? drawingDeck.prng.nextInt(1, 6) : dice.RNG(1, 6);
            Logger.message(`T13NECardsAPI: Dice Roll: ${diceResult}`);
        }

        // Combine drawn cards with their position definitions
        const spreadResultCards = drawnCards.map((card, index) => ({
            card: card,
            position: cardPositions[index] || null // Attach the position definition
        }));

        return {
            cards: spreadResultCards,
            diceRoll: diceResult,
            topDiscard: this.deck.getTopDiscard(), // Include the top card of the discard pile
            spreadDefinition: spreadDef
        };
    }

    interpretQuestSpread(spread) {
        const iching = this.t13ne?.getModule('IChing');
        if (!iching?.initialized) throw new Error('I-Ching must be initialized to interpret a Quest spread.');
        return interpretQuestSpread(spread, iching.iching);
    }

    /**
     * Prepares a card into a character's Prepared Reserve or named Style Reserve,
     * preserving cardContext and executing any `onPrepare` commands.
     * @param {Card} card
     * @param {string} ownerId
     * @param {object} [options]
     * @returns {Promise<object>}
     */
    async prepareCard(card, ownerId, options = {}) {
        if (!card || !ownerId) return { ok: false, error: 'Card and ownerId are required.' };

        const reserveType = options.reserveType === 'style' ? 'style' : 'prepared';
        const styleName = options.styleName || 'Default';
        const cardContext = options.cardContext || 'Ordeal';

        this.removeFromCurrentLocation(card);

        if (reserveType === 'style') {
            if (!this.styleReserves[ownerId]) this.styleReserves[ownerId] = {};
            if (!this.styleReserves[ownerId][styleName]) this.styleReserves[ownerId][styleName] = [];
            this.styleReserves[ownerId][styleName].push(card);
        } else {
            if (!this.preparedReserves[ownerId]) this.preparedReserves[ownerId] = [];
            this.preparedReserves[ownerId].push(card);
        }

        let commandResult = null;
        if (card.commands?.onPrepare) {
            const Commands = this.t13ne?.getModule('Commands');
            if (Commands) {
                commandResult = await Commands.execute(card.commands.onPrepare, {
                    ...(options.context || {}),
                    card,
                    ownerId,
                    reserveType,
                    styleName,
                    cardContext
                });
            }
        }

        this.persistToGame();
        return { ok: true, ownerId, reserveType, styleName, cardContext, card, commandResult };
    }

    /**
     * Plays a card, preserving its narrative/rule context ('Ordeal', 'QuestSpread', 'WyrdTarot', 'Wound', 'Yarn'),
     * removing it from its current location, triggering `onPlay` commands, and moving it to discard (unless retained).
     * @param {Card} card - The card to play.
     * @param {object} [context={}] - Execution context including `cardContext`, `character`, `retainInPlay`.
     * @returns {Promise<object|null>}
     */
    async playCard(card, context = {}) {
        if (!card) return null;

        const cardContext = context.cardContext || 'Ordeal';
        const execContext = { ...context, card, cardContext };
        Logger.message(`T13NECardsAPI: Playing card '${card.name}' [${cardContext}]`);

        this.removeFromCurrentLocation(card);

        let commandResult = null;
        if (card.commands && card.commands.onPlay) {
            const Commands = this.t13ne?.getModule('Commands');
            if (Commands) {
                Logger.message(`T13NECardsAPI: Executing onPlay command for ${card.name}: ${card.commands.onPlay}`);
                commandResult = await Commands.execute(card.commands.onPlay, execContext);
            }
        }

        if (!context.retainInPlay && this.deck) {
            this.deck.discard(card);
        }
        this.persistToGame();
        return { ok: true, card, cardContext, commandResult };
    }

    /**
     * Removes cards from active locations, triggers `onDiscard` commands with context, and places them in discard.
     * @param {Card|Card[]} cards - A single card or an array of cards to discard.
     * @param {object} [context={}]
     */
    async discard(cards, context = {}) {
        if (!this.isInitialized || !this.deck) {
            Logger.error('T13NECardsAPI: Not initialized or deck not loaded. Call initialize() first.');
            return null;
        }
        const cardsArray = Array.isArray(cards) ? cards : [cards];
        const cardContext = context.cardContext || 'Ordeal';

        for (const card of cardsArray) {
            if (!card) continue;
            this.removeFromCurrentLocation(card);
            if (card.commands && card.commands.onDiscard) {
                const Commands = this.t13ne?.getModule('Commands');
                if (Commands) {
                    Logger.message(`T13NECardsAPI: Executing onDiscard command for ${card.name}: ${card.commands.onDiscard}`);
                    await Commands.execute(card.commands.onDiscard, { ...context, card, cardContext });
                }
            }
        }
        this.deck.discard(cardsArray.filter(Boolean));
        this.persistToGame();
        return { ok: true, discarded: cardsArray.length, cardContext };
    }

    /**
     * Delegates to the master deck's getTopDiscard method.
     * @returns {Card|null} The top card of the discard pile, or null if empty.
     */
    getTopDiscard() {
        if (!this.isInitialized || !this.deck) {
            Logger.error('T13NECardsAPI: Not initialized or deck not loaded. Call initialize() first.');
            return null;
        }
        return this.deck.getTopDiscard();
    }

    /**
     * Generates a composite spread made of multiple smaller spreads.
     * @param {string} spreadId - The ID of the composite spread (e.g., 'frame-act').
     * @returns {object|null} An object containing the named sub-spreads.
     */
    /**
     * Generates a composite spread made of multiple smaller spreads.
     * @param {string} spreadId - The ID of the composite spread (e.g., 'frame-act').
     * @param {object} [options={}] - Options including 'recursive', 'epics', 'volumes', etc.
     * @returns {object|null} An object containing the named sub-spreads/components.
     */
    getCompositeSpread(spreadId, options = {}) {
        // This logic handles hierarchical spreads
        const isRecursive = options.recursive || false;

        // 1. SCENE LEVEL COMPOSITES (Acts)
        // These are "leaf" composites that draw actual cards.
        if (spreadId === 'frame-act') {
            const numSides = options.sides || 2;
            const hooks = [];
            for (let i = 0; i < numSides; i++) {
                hooks.push({ name: `Hook for Side ${i + 1}`, spread: this.getCardSpread('hook') });
            }
            const revelation = this.getCardSpread('revelation');

            return {
                name: 'Frame Act Spread',
                type: 'Act',
                variety: 'Frame',
                components: {
                    hooks: hooks,
                    revelation: revelation
                },
                description: "The Frame Act introduces the conflict by Hooking the participants and providing an initial Revelation."
            };
        }

        if (spreadId === 'loom-act') {
            const numPairs = options.pairs || 3;
            const pairs = [];
            for (let i = 0; i < numPairs; i++) {
                pairs.push({
                    name: `Warp/Weft Pair ${i + 1}`,
                    warp: this.getCardSpread('warp'),
                    weft: this.getCardSpread('weft')
                });
            }
            return {
                name: 'Loom Act Spread',
                type: 'Act',
                variety: 'Loom',
                components: { pairs },
                description: "The Loom Act develops the conflict through a series of actions (Warps) and reactions (Wefts)."
            };
        }

        if (spreadId === 'zenith-act') {
            return {
                name: 'Zenith Act Spread',
                type: 'Act',
                variety: 'Zenith',
                components: {
                    ordeal: this.getCardSpread('ordeal'),
                    gain: this.getCardSpread('gain')
                },
                description: "The Zenith Act is the climax, featuring a final Ordeal and a resulting Gain or loss."
            };
        }

        if (spreadId === 'logue-act') {
            const components = {
                revelation: this.getCardSpread('revelation')
            };
            if (options.includeWarp) components.warp = this.getCardSpread('warp');
            if (options.includeWeft) components.weft = this.getCardSpread('weft');
            return {
                name: 'Logue Act Spread',
                type: 'Act',
                variety: 'Logue',
                components,
                description: "A Logue (Prologue/Epilogue) provides exposition or resolution, centered around a Revelation."
            };
        }

        // 2. STORY LEVEL (Composed of Acts)
        if (spreadId === 'story-3-act') {
            const components = {};
            if (isRecursive) {
                const seed = options.seed;
                components.frame = this.getCompositeSpread('frame-act', { ...options, seed: seed ? `${seed}_frame` : null });
                components.loom = this.getCompositeSpread('loom-act', { ...options, seed: seed ? `${seed}_loom` : null });
                components.zenith = this.getCompositeSpread('zenith-act', { ...options, seed: seed ? `${seed}_zenith` : null });
            } else {
                components.frame = { name: 'Frame Act', variety: 'Frame', childSpreadId: 'frame-act' };
                components.loom = { name: 'Loom Act', variety: 'Loom', childSpreadId: 'loom-act' };
                components.zenith = { name: 'Zenith Act', variety: 'Zenith', childSpreadId: 'zenith-act' };
            }

            return {
                name: '3 Act Story Spread',
                type: 'Story',
                components: components,
                description: "A standard 3-Act story structure, comprising a Frame (setup), Loom (confrontation), and Zenith (resolution)."
            };
        }

        // 3. HIGHER LEVELS (Structural)
        // Helper to generate children definitions
        const generateChildren = (childSpreadId, count, namePrefix) => {
            const children = [];
            const effectiveCount = options.singleLine ? 1 : count;

            for (let i = 0; i < effectiveCount; i++) {
                const child = {
                    name: (options.singleLine && options.focus) ? `${options.focus}` : `${namePrefix} ${i + 1}`,
                    childSpreadId: childSpreadId
                };
                if (isRecursive) {
                    child.spread = this.getCompositeSpread(childSpreadId, options);
                }
                children.push(child);
            }
            return children;
        };

        if (spreadId === 'arc') {
            const numChapters = options.chapters || 3;
            return {
                name: 'Story Arc',
                type: 'Arc',
                components: { chapters: generateChildren('chapter', numChapters, 'Chapter') },
                description: `An Arc, composed of ${numChapters} Chapters.`
            };
        }

        if (spreadId === 'chapter') {
            const numStories = options.stories || 3;
            return {
                name: 'Chapter',
                type: 'Chapter',
                components: { stories: generateChildren('story-3-act', numStories, 'Story line') },
                description: `A Chapter, composed of ${numStories} interwoven story lines.`
            };
        }

        if (spreadId === 'volume') {
            const numArcs = options.arcs || 3;
            return {
                name: 'Volume',
                type: 'Volume',
                components: { arcs: generateChildren('arc', numArcs, 'Arc') },
                description: `A Volume, composed of ${numArcs} Arcs.`
            };
        }

        if (spreadId === 'epic') {
            const numVolumes = options.volumes || 3;
            return {
                name: 'Epic',
                type: 'Epic',
                components: { volumes: generateChildren('volume', numVolumes, 'Volume') },
                description: `An Epic, composed of ${numVolumes} Volumes.`
            };
        }

        if (spreadId === 'cycle') {
            const components = {};
            if (isRecursive) {
                components.history = this.getCompositeSpread('epic', { ...options, variety: 'Frame' });
                components.current = this.getCompositeSpread('epic', { ...options, variety: 'Loom' });
            } else {
                // Specialized Epics: Historical Frame governs all history; Current Loom governs current events.
                components.history = { name: 'Historical Frame', variety: 'Frame', childSpreadId: 'epic' };
                components.current = { name: 'Current Loom', variety: 'Loom', childSpreadId: 'epic' };
                // zenith-epic is omitted as the Galactic Plot does not conclude within game scope.
            }
            return {
                name: 'Cycle',
                type: 'Cycle',
                components: components,
                description: `The Galactic Cycle, providing the framework for all history and current events.`
            };
        }

        Logger.error(`Composite spread '${spreadId}' is not implemented.`);
        return null;
    }

    /**
     * Extracts relevant text from a card for AI prompt generation, based on specified options.
     * @param {Card} card - The card object.
     * @param {object} [options] - Options to control which fields are included and how the text is formatted.
     * @param {string[]} [options.fieldsToInclude=['name', 'suit', 'pips', 'type', 'description', 'ability']] - Array of card properties to include.
     * @param {string[]} [options.suitFieldsToInclude=['Ordeal_Text', 'Tarot_Text']] - Array of suit properties to include.
     * @param {string} [options.prefix=''] - String to prepend to the extracted text.
     * @param {string} [options.suffix=''] - String to append to the extracted text.
     * @returns {string} A formatted string containing key information about the card.
     */
    extractCardTextForAI(card, options = {}) {
        if (!(card instanceof Card)) {
            Logger.warn('T13NECardsAPI: Provided object is not a Card instance for AI text extraction.');
            return '';
        }

        const position = options.position || { role: 'Card' };
        return this.getCartomancyInterpretation(card, position);
    }

    /**
     * Generates a narrative interpretation of a card in a specific spread position for AI consumption.
     * @param {Card} card The card object.
     * @param {object} position The position definition from the spread.
     * @returns {string} A descriptive string for an AI prompt.
     */
    getCartomancyInterpretation(card, position) {
        if (!card || !position) return '';

        const role = position.role || 'This card';
        const description = position.description || '';
        const cardName = card.name;
        const tarot = card.data.Tarot_Text || '';
        const narrative = card.data.Narrative_Meaning || '';

        // Build a sentence.
        let interpretation = `${role} is represented by '${cardName}'.`;
        if (description) {
            interpretation += ` This position signifies: ${description}`;
        }
        if (tarot) {
            interpretation += ` In cartomancy, this suggests themes of '${tarot}'.`;
        }
        if (narrative) {
            interpretation += ` Narratively, it points towards '${narrative}'.`;
        }

        return interpretation;
    }

    /**
     * Finds a value within a card's data structure, including nested objects.
     * @private
     */
    _findValueInCard(card, key) {
        if (!(card instanceof Card)) {
            Logger.warn('T13NECardsAPI: Provided object is not a Card instance.');
            return '';
        }

        const defaultFields = ['name', 'suit', 'pips', 'type', 'description', 'ability', 'sourceDeckId'];

        let cardDetails = [];

        // Helper to find value in data structure
        const findValue = (obj, key) => {
            if (!obj) return undefined;
            if (obj.hasOwnProperty(key)) return obj[key];

            // Search specific sub-objects known in the system
            const subObjects = ['Yarn', 'Ordeal', 'Obstacle', 'Tarot', 'Revelation', 'Lea', 'Stress', 'Trauma', 'Age'];
            for (const sub of subObjects) {
                if (obj[sub] && typeof obj[sub] === 'object' && obj[sub].hasOwnProperty(key)) {
                    return obj[sub][key];
                }
            }
            return undefined;
        };

        let value = undefined;
        if (card.hasOwnProperty(key)) {
            value = card[key];
        } else if (card.data) {
            value = findValue(card.data, key);
        }
        if (value === undefined && card.suitData) {
            value = findValue(card.suitData, key);
        }
        return value;
    }

    /**
     * Extracts relevant text from a spread result for AI prompt generation, applying specific options per card position.
     * @param {{card: Card, position: object}[]} spreadResultCards - Array of objects, each containing a Card and its position definition.
     * @returns {string[]} An array of formatted strings, one for each card.
     */
    extractCardsTextForAI(spreadResultCards) {
        if (!Array.isArray(spreadResultCards)) {
            Logger.warn('T13NECardsAPI: Provided object is not an array of spread result cards.');
            return [];
        }
        return spreadResultCards.map(item => {
            const card = item.card;
            const position = item.position || { role: 'Card' };
            return this.getCartomancyInterpretation(card, position);
        }).filter(text => text !== '');
    }
}

export default new T13NECardsAPI();
