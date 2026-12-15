import { Ordeal, OrdealRound } from './t13ne-ordeals.js';
import T13NECardsAPI from "../../mechanics/t13ne-cards-api.js";
import Logger from "../../../core/Logger.js";
import T13NE from '../../../T13NE.js';

/**
 * Represents a Yarn-Tangling Ordeal Round.
 */
class YarnTanglingRound extends OrdealRound {
    constructor(number, stakesName) {
        super(number, stakesName);
        this.pools = new Map(); // Character ID -> Array of Cards
        this.knockedOut = new Set(); // Set of Character IDs
        this.eliminatedFromOrdeal = new Set(); // Set of Character IDs eliminated by Bust
        this.blindBets = new Map(); // Character ID -> Yarn blind bet amount
        this.discardPile = []; // Local fallback discard pile
    }

    /**
     * Initializes a character's Yarn-Tangle Pool.
     * @param {object} character 
     */
    initPool(character) {
        if (T13NECardsAPI.isInitialized) {
            const cards = T13NECardsAPI.deck.draw(3);
            this.pools.set(character.id, cards);
            Logger.message(`YarnTanglingRound: Dealt 3 cards to ${character.name}.`);
        }
    }

    /**
     * Character places a 1-Yarn blind bet to enter or stay in the round.
     * @param {object} character
     * @param {number} [yarnAmount=1]
     * @returns {object}
     */
    placeBlindBet(character, yarnAmount = 1) {
        if (!character || yarnAmount < 1) {
            return { accepted: false, reason: 'Minimum 1-Yarn blind bet required.' };
        }
        const current = this.blindBets.get(character.id) || 0;
        this.blindBets.set(character.id, current + yarnAmount);
        Logger.message(`YarnTanglingRound: ${character.name} placed ${yarnAmount}-Yarn blind bet.`);
        return { accepted: true, totalBlindBet: current + yarnAmount };
    }

    /**
     * Character draws a card into their pool (from deck or discard pile).
     * @param {object} character 
     * @param {boolean} [fromDiscard=false]
     */
    drawCard(character, fromDiscard = false) {
        let card = null;
        if (fromDiscard) {
            if (T13NECardsAPI.isInitialized && Array.isArray(T13NECardsAPI.deck?.discardPile) && T13NECardsAPI.deck.discardPile.length > 0) {
                card = T13NECardsAPI.deck.discardPile.pop();
            } else if (this.discardPile.length > 0) {
                card = this.discardPile.pop();
            }
        } else if (T13NECardsAPI.isInitialized) {
            card = T13NECardsAPI.deck.draw(1)[0];
        }
        if (card) {
            const pool = this.pools.get(character.id) || [];
            pool.push(card);
            this.pools.set(character.id, pool);
        }
        return card;
    }

    /**
     * Character discards a card from their pool.
     * @param {object} character 
     * @param {object} card 
     */
    discardCard(character, card) {
        const pool = this.pools.get(character.id);
        if (pool) {
            const index = pool.indexOf(card);
            if (index > -1) {
                pool.splice(index, 1);
                this.discardPile.push(card);
                if (T13NECardsAPI.isInitialized) {
                    T13NECardsAPI.discard([card]);
                }
            }
        }
    }

    /**
     * Checks if a character has won the round (Blitz).
     * @param {object} character 
     * @returns {boolean}
     */
    checkBlitz(character) {
        const pool = this.pools.get(character.id);
        if (!pool) return false;

        const Tests = T13NE.getModule('Tests');
        if (Tests && Tests.yarnTangleCheck) {
            return Tests.yarnTangleCheck(pool);
        }
        return false;
    }

    /**
     * Attempts to Knock-Out another character.
     * @param {object} challenger 
     * @param {object} defender 
     * @returns {object} Result of the knock-out attempt.
     */
    attemptKnockOut(challenger, defender) {
        const poolC = this.pools.get(challenger.id);
        const poolD = this.pools.get(defender.id);

        if (!poolC || !poolD) return { success: false, message: "Invalid participants." };
        if (this.knockedOut.has(challenger.id) || this.knockedOut.has(defender.id)) {
            return { success: false, message: "Participant already knocked out." };
        }

        // Helper to calculate pips
        const getPips = (pool) => pool.reduce((sum, c) => sum + (parseInt(c.pips) || 0), 0);
        const pipsC = getPips(poolC);
        const pipsD = getPips(poolD);

        // Check Bust (32+ pips) -> full-Ordeal elimination
        if (pipsC >= 32) {
            this.knockedOut.add(challenger.id);
            this.eliminatedFromOrdeal.add(challenger.id);
            return { success: false, bust: true, eliminatedFromOrdeal: true, message: `${challenger.name} is Bust (${pipsC} pips) and eliminated from the Ordeal!`, winner: defender };
        }
        if (pipsD >= 32) {
            this.knockedOut.add(defender.id);
            this.eliminatedFromOrdeal.add(defender.id);
            return { success: true, bust: true, eliminatedFromOrdeal: true, message: `${defender.name} is Bust (${pipsD} pips) and eliminated from the Ordeal!`, winner: challenger };
        }

        // Compare Suits count
        const getMaxSuited = (pool) => {
            const counts = {};
            pool.forEach(c => { counts[c.suit] = (counts[c.suit] || 0) + 1; });
            return Math.max(...Object.values(counts));
        };

        const suitedC = getMaxSuited(poolC);
        const suitedD = getMaxSuited(poolD);

        let winner = defender;
        let loser = challenger;

        if (suitedC > suitedD) {
            winner = challenger;
            loser = defender;
        } else if (suitedC === suitedD && pipsC > pipsD) {
            winner = challenger;
            loser = defender;
        }

        this.knockedOut.add(loser.id);
        const backlash = loser.id === challenger.id;
        return {
            success: winner.id === challenger.id,
            backlash,
            backlashPenalty: backlash ? 1 : 0,
            message: backlash
                ? `${challenger.name} suffers Knock-Out backlash against ${defender.name}!`
                : `${winner.name} knocks out ${loser.name}!`,
            winner,
            loser
        };
    }
}

/**
 * Module for handling Yarn-Tangling Ordeals.
 */
class T13NE_YarnTangling extends Ordeal {
    constructor(config) {
        super({ ...config, type: 'YarnTangling', stakes: 'Paradoxical' });
        this.suitWins = new Map(); // Character ID -> Set of Suits won
    }

    nextRound() {
        if (this.rounds.length > 0) {
            this.rounds[this.rounds.length - 1].end();
        }

        this.currentRoundIndex++;
        const round = new YarnTanglingRound(this.currentRoundIndex, this.stakes);
        this.rounds.push(round);

        Logger.message(`YarnTanglingOrdeal ${this.id}: Started Round ${this.currentRoundIndex}.`);
        return round;
    }

    /**
     * Records a win for a character in a specific suit.
     * @param {object} character 
     * @param {string} suit 
     */
    recordWin(character, suit) {
        if (!this.suitWins.has(character.id)) {
            this.suitWins.set(character.id, new Set());
        }
        this.suitWins.get(character.id).add(suit);

        if (this.suitWins.get(character.id).size >= 4) {
            this.completeOrdeal();
            Logger.message(`YarnTanglingOrdeal ${this.id}: ${character.name} wins the Ordeal!`);
        }
    }
}

export { YarnTanglingRound };
export default T13NE_YarnTangling;





