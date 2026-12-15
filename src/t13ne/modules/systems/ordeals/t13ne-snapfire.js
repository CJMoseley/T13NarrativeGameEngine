import { Ordeal, OrdealRound } from './t13ne-ordeals-core.js';
import T13NECardsAPI from '../../mechanics/t13ne-cards-api.js';
import Logger from '../../../core/Logger.js';
import T13NE from '../../../T13NE.js';
import { isRuleEnabled } from '../../mechanics/T13RuleSettings.js';
import T13Boons from '../../mechanics/t13ne-boon.js';

export const BID_CURRENCIES = Object.freeze(['Sway', 'Chi', 'Yarn', 'Twists']);

const SUIT_RANK = {
    '4': 4, Spades: 4, '♠': 4,
    '3': 3, Clubs: 3, '♣': 3,
    '2': 2, Hearts: 2, '♥': 2,
    '1': 1, Diamonds: 1, '♦': 1
};

function getSuitRank(suit) {
    return SUIT_RANK[String(suit)] || 0;
}

/**
 * Evaluates canonical Phase Order Initiative System (POIS) bid eligibility
 * from docs/rules/Alternate-Ordeals.md.
 */
export function canBidPOIS(character, {
    poisMode = 'Card',
    isFlowing = true,
    snapfireCard = null,
    ordealPool = [],
    highestInitiativePips = 0,
    score = 0,
    availableSway = 0,
    ruleSettings = null
} = {}) {
    if (!isRuleEnabled(ruleSettings, 'alternateOrdeals')) {
        return { eligible: true, blindCost: 0, disabled: true };
    }
    const snapPips = Math.max(1, Number(snapfireCard?.pips || 6));
    const reducedPips = Math.max(1, Number(T13Boons.getBoonReduced(snapPips)) || Math.floor(snapPips / 2));

    switch (poisMode) {
        case 'Ordeal Pool':
            return { eligible: ordealPool.length > (isFlowing ? snapPips / 2 : snapPips), blindCost: 0 };
        case 'Card':
            return { eligible: highestInitiativePips > (isFlowing ? reducedPips : snapPips), blindCost: 0 };
        case 'Scored':
            return { eligible: score >= (isFlowing ? reducedPips * 2 : snapPips), blindCost: 0 };
        case 'Pay Sway': {
            const blind = isFlowing ? reducedPips : snapPips;
            return { eligible: availableSway >= blind, blindCost: blind };
        }
        case 'Yarn-Teller Directed':
        case 'Sweeping spotlight':
        default:
            return { eligible: true, blindCost: 0 };
    }
}

/**
 * Resolves a canonical Snap-Failure complication (Obstacle, Unsoakable Wound, Yarn Snag, Facet Test, Twist).
 */
export function resolveSnapFailure(character, snapfireCard = {}, reason = 'Failed Bid', {
    consequenceType = 'Obstacle',
    usedTwist = false,
    ruleSettings = null
} = {}) {
    if (!isRuleEnabled(ruleSettings, 'alternateOrdeals')) {
        return { ok: false, disabled: true };
    }
    const diff = Math.max(1, Number(snapfireCard?.pips || 6));
    const safeType = (!usedTwist && consequenceType === 'Twisted') ? 'Obstacle' : consequenceType;
    const woundRisk = safeType === 'UnsoakableWound' ? Math.max(1, Math.floor(diff / 3)) : 0;
    return {
        ok: true,
        characterId: character?.id || character?.name || 'character',
        reason,
        consequenceType: safeType,
        difficulty: diff,
        dropsOutOfRound: true,
        unsoakableWoundRisk: woundRisk,
        narrativeSummary: `${character?.name || 'Participant'} suffered Snap-Failure (${reason}) triggering a Diff ${diff} ${safeType}.`,
        execute: (round = null) => {
            if (round && round.droppedOut && character) {
                round.droppedOut.add(character.id || character.name);
            }
            return {
                applied: true,
                characterId: character?.id || character?.name || 'character',
                consequenceType: safeType,
                difficulty: diff,
                unsoakableWoundRisk: woundRisk
            };
        }
    };
}

/**
 * Represents a Snap-fire Ordeal Round.
 * Extends OrdealRound to include the Snap-fire card, POIS eligibility, and bidding logic.
 */
export class SnapfireRound extends OrdealRound {
    constructor(number, stakesName) {
        super(number, stakesName);
        this.snapfireCard = null;
        this.bids = [];
        this.winner = null;
        this.failures = [];
        this.droppedOut = new Set();
        this.phaseIndex = 0;
        this.phaseHistory = [];
    }

    start() {
        super.start();
        this.flipPhaseCard();
    }

    /**
     * Flips a new Snap-fire card for the current Phase.
     * @param {object|null} [overrideCard=null] Optional card for deterministic testing.
     * @returns {object|null}
     */
    flipPhaseCard(overrideCard = null) {
        this.phaseIndex++;
        let card = overrideCard;
        if (!card && T13NECardsAPI.isInitialized) {
            const draw = T13NECardsAPI.deck.draw(1);
            if (draw.length > 0) {
                card = draw[0];
            }
        }
        if (card) {
            this.snapfireCard = card;
            this.phaseHistory.push({ phase: this.phaseIndex, card });
            Logger.message(`SnapfireRound ${this.number} Phase ${this.phaseIndex}: Snap-fire Card is ${this.snapfireCard.name || this.snapfireCard.pips}.`);
        }
        return this.snapfireCard;
    }

    placeBid(character, amount, type = 'Sway', poisOptions = {}, suit = null) {
        const currency = BID_CURRENCIES.includes(type) ? type : (type === 'Pips' ? 'Sway' : type);
        if (!BID_CURRENCIES.includes(currency)) {
            const fail = resolveSnapFailure(character, this.snapfireCard, `Invalid Bid Currency: ${type}`);
            fail.execute(this);
            this.failures.push(fail);
            return { accepted: false, failure: fail };
        }
        const poisCheck = canBidPOIS(character, { ...poisOptions, snapfireCard: this.snapfireCard });
        if (!poisCheck.eligible) {
            const fail = resolveSnapFailure(character, this.snapfireCard, 'Ineligible POIS Bid');
            fail.execute(this);
            this.failures.push(fail);
            return { accepted: false, failure: fail };
        }
        const bid = { character, amount, type: currency, suit: suit || character?.suit || null, blindCost: poisCheck.blindCost };
        this.bids.push(bid);
        Logger.message(`SnapfireRound ${this.number}: ${character.name} bids ${amount} ${currency}.`);
        return { accepted: true, bid };
    }

    resolveBidding() {
        if (this.bids.length === 0) return null;
        this.bids.sort((a, b) => {
            if (b.amount !== a.amount) return b.amount - a.amount;
            return getSuitRank(b.suit) - getSuitRank(a.suit);
        });
        this.winner = this.bids[0];
        Logger.message(`SnapfireRound ${this.number}: ${this.winner.character.name} wins the Snap-fire with ${this.winner.amount} ${this.winner.type}.`);
        return this.winner;
    }

    interrupt(character, matchingCard) {
        if (!this.snapfireCard) return false;
        const snapPips = parseInt(this.snapfireCard.pips, 10) || 0;
        const matchPips = parseInt(matchingCard?.pips, 10) || 0;

        if (snapPips === matchPips) {
            this.winner = { character, amount: 0, type: 'Interrupt' };
            Logger.message(`SnapfireRound ${this.number}: ${character.name} interrupts with ${matchingCard.name}!`);
            return true;
        }
        // Canonical miscall triggers immediate Snap-Failure
        const fail = resolveSnapFailure(character, this.snapfireCard, 'Miscalled Snap-fire Match', { consequenceType: 'UnsoakableWound' });
        this.failures.push(fail);
        return false;
    }
}

class T13NE_Snapfire extends Ordeal {
    constructor(config) {
        super({ ...config, type: 'Snapfire' });
    }

    nextRound() {
        if (this.rounds.length > 0) {
            this.rounds[this.rounds.length - 1].end();
        }
        this.currentRoundIndex++;
        const round = new SnapfireRound(this.currentRoundIndex, this.stakes);
        round.start();
        this.rounds.push(round);
        Logger.message(`SnapfireOrdeal ${this.id}: Started Round ${this.currentRoundIndex}.`);
        return round;
    }
}

export default T13NE_Snapfire;
