import { Ordeal, OrdealRound } from './t13ne-ordeals-core.js';
import T13NECardsAPI from '../../mechanics/t13ne-cards-api.js';
import Logger from '../../../core/Logger.js';
import T13NE from '../../../T13NE.js';
import { isRuleEnabled } from '../../mechanics/T13RuleSettings.js';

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
    const reducedPips = Math.max(1, Math.floor(snapPips / 2));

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
    return {
        ok: true,
        characterId: character?.id || character?.name || 'character',
        reason,
        consequenceType: safeType,
        difficulty: diff,
        dropsOutOfRound: true,
        unsoakableWoundRisk: safeType === 'UnsoakableWound' ? Math.max(1, Math.floor(diff / 3)) : 0,
        narrativeSummary: `${character?.name || 'Participant'} suffered Snap-Failure (${reason}) triggering a Diff ${diff} ${safeType}.`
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
    }

    start() {
        super.start();
        if (T13NECardsAPI.isInitialized) {
            const draw = T13NECardsAPI.deck.draw(1);
            if (draw.length > 0) {
                this.snapfireCard = draw[0];
                Logger.message(`SnapfireRound ${this.number}: Snap-fire Card is ${this.snapfireCard.name}.`);
            }
        }
    }

    placeBid(character, amount, type = 'Pips', poisOptions = {}) {
        const poisCheck = canBidPOIS(character, { ...poisOptions, snapfireCard: this.snapfireCard });
        if (!poisCheck.eligible) {
            const fail = resolveSnapFailure(character, this.snapfireCard, 'Ineligible POIS Bid');
            this.failures.push(fail);
            return { accepted: false, failure: fail };
        }
        const bid = { character, amount, type, blindCost: poisCheck.blindCost };
        this.bids.push(bid);
        Logger.message(`SnapfireRound ${this.number}: ${character.name} bids ${amount} ${type}.`);
        return { accepted: true, bid };
    }

    resolveBidding() {
        if (this.bids.length === 0) return null;
        this.bids.sort((a, b) => b.amount - a.amount);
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
