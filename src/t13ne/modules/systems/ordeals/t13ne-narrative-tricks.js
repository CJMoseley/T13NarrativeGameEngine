import CodexLoader from "../../codex/CodexLoader.js";
import Logger from "../../../core/Logger.js";
import { isRuleEnabled } from "../../mechanics/T13RuleSettings.js";

const FACE_RANKS = Object.freeze(['2', '3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King', 'Ace']);

export const CANONICAL_TRICK_UNLOCKS = Object.freeze([
    { minCards: 9, trickType: 'Schism', description: 'Creates a 9-card Internalised Conflict Plot inside the Target (10th adds Plot Significator).' },
    { minCards: 6, trickType: 'Geas', description: 'Forces a 6-card Quest, Lore, and optional Doomed Hitch upon the Target.' },
    { minCards: 4, trickType: 'Discord', description: 'Spawns a 4-card Simple Conflict Plot (Target as Pressed Side; 5th adds Significator).' },
    { minCards: 3, trickType: 'Plight', description: 'Imposes a 3-card History-Situation-Solution Yarn Spread upon the Target.' },
    { minCards: 2, trickType: 'Promise / Karmic Shift', description: 'Plays 1 card as a Wyrd Tarot Promise on Target (or 2 cards as a Karmic Shift on both Target and Player).' },
    { minCards: 1, trickType: 'Advantage / Bury', description: 'Generic Narrative Success Level (shifts Tone or Stakes) or Buries cards into Discard.' }
]);

function resolveCanonicalTrickUnlock(cardCount) {
    for (const rule of CANONICAL_TRICK_UNLOCKS) {
        if (cardCount >= rule.minCards) return rule;
    }
    return CANONICAL_TRICK_UNLOCKS[CANONICAL_TRICK_UNLOCKS.length - 1];
}

class T13NE_NarrativeTricks {
    constructor() {
        this.tricksData = [];
        this.trickTypesData = [];
        this.initialized = false;

        this.narrativeMeanings = {
            '2': 'Conflict, opposition and choices.',
            '3': 'Creativity and communication.',
            '4': 'Stability and foundations.',
            '5': 'Change and challenges.',
            '6': 'Harmony and adaptation.',
            '7': 'Surprises and secrets.',
            '8': 'Karma and retribution.',
            '9': 'Fortune and rewards.',
            '10': 'Completion and endings.',
            'Jack': 'Youth, high spirits, quarrels.',
            'Queen': 'Matriarchy, scandals, curiosity.',
            'King': 'Patriarchy, business, wisdom.',
            'Ace': 'Beginnings, meetings, unions.'
        };
    }

    async initialize() {
        if (this.initialized) return;
        try {
            this.tricksData = await CodexLoader.getData('narrativeTricks') || [];
            this.trickTypesData = await CodexLoader.getData('narrativeTrickTypes') || [];
            this.initialized = true;
            Logger.message('T13NE_NarrativeTricks: Initialized successfully.');
        } catch (error) {
            Logger.error(`T13NE_NarrativeTricks: Initialization failed: ${error}`);
        }
    }

    /**
     * Checks for canonical T13 Ordeal Sets / Wildsets / Nth-of-a-kind Narrative Tricks
     * (with Trump +2 Pip rank shift capped at Ace, and canonical Trick Type unlocks:
     * Advantage, Promise, Karmic Shift, Plight, Discord, Geas, Schism).
     * @param {Array} playedCards
     * @param {Array} wildPool
     * @param {object|null} [ruleSettings=null]
     * @param {object} [options={}] - { trumpSuit }
     * @returns {Array} List of identified canonical T13 Narrative Tricks.
     */
    checkAvailableTricks(playedCards, wildPool, ruleSettings = null, { trumpSuit = null } = {}) {
        const combined = [...(playedCards || []), ...(wildPool || [])];
        if (combined.length < 2) return [];

        const tricks = [];
        const rankCounts = {};
        const fullTricksEnabled = isRuleEnabled(ruleSettings, 'narrativeTricksFull');

        combined.forEach(card => {
            let rank = card.name;
            if (!rank && card.pips) rank = String(card.pips);
            let trumpMatched = false;

            if (fullTricksEnabled && trumpSuit && card.suit === trumpSuit && rank) {
                const idx = FACE_RANKS.indexOf(rank);
                if (idx >= 0) {
                    const shiftedIdx = Math.min(FACE_RANKS.length - 1, idx + 2);
                    rank = FACE_RANKS[shiftedIdx];
                    trumpMatched = shiftedIdx !== idx;
                }
            }

            if (rank) {
                if (!rankCounts[rank]) rankCounts[rank] = { cards: [], trumpMatched: false };
                rankCounts[rank].cards.push(card);
                if (trumpMatched) rankCounts[rank].trumpMatched = true;
            }
        });

        for (const [rank, group] of Object.entries(rankCounts)) {
            const { cards, trumpMatched } = group;
            if (cards.length < 2) continue;

            const meaning = this.narrativeMeanings[rank] || 'Unknown significance.';
            const unlock = resolveCanonicalTrickUnlock(cards.length);
            const type = cards.length === 2 ? 'Pair' : cards.length === 3 ? 'Set' : cards.length === 4 ? 'Quad' : `${cards.length}-of-a-Kind`;
            const primaryNarrativeEffect = cards.length === 2
                ? 'Promise'
                : unlock.trickType;

            tricks.push({
                type,
                rank,
                cards,
                trumpMatched,
                narrativeMeaning: meaning,
                narrativeTrickType: primaryNarrativeEffect,
                alternateNarrativeTrickType: cards.length === 2 ? 'Karmic Shift' : null,
                narrativeEffectDescription: unlock.description,
                description: `A ${type} of ${rank}s (${primaryNarrativeEffect}). ${meaning}`
            });
        }

        // Two Pair -> Karmic Shift
        const pairTricks = tricks.filter(t => t.type === 'Pair');
        if (pairTricks.length >= 2) {
            tricks.push({
                type: 'Two Pair',
                rank: `${pairTricks[0].rank}+${pairTricks[1].rank}`,
                cards: [...pairTricks[0].cards, ...pairTricks[1].cards],
                trumpMatched: pairTricks.some(t => t.trumpMatched),
                narrativeMeaning: 'Dual-rank resonance triggers Karmic Shift.',
                narrativeTrickType: 'Karmic Shift',
                alternateNarrativeTrickType: null,
                narrativeEffectDescription: 'Karmic Shift on both Target and Player.',
                description: `Two Pair (${pairTricks[0].rank}s & ${pairTricks[1].rank}s) -> Karmic Shift.`
            });
        }

        // Canonical 9+ Schism / 6+ Geas / 4+ Discord composite Tricks when full Narrative Tricks enabled
        if (fullTricksEnabled && combined.length >= 4 && tricks.every(t => t.cards.length < combined.length)) {
            const unlock = resolveCanonicalTrickUnlock(combined.length);
            if (['Discord', 'Geas', 'Schism'].includes(unlock.trickType)) {
                tricks.push({
                    type: 'Narrative Spread',
                    rank: combined[0]?.name || String(combined[0]?.pips || 'Mixed'),
                    cards: combined,
                    trumpMatched: false,
                    narrativeMeaning: unlock.description,
                    narrativeTrickType: unlock.trickType,
                    alternateNarrativeTrickType: null,
                    narrativeEffectDescription: unlock.description,
                    description: `${combined.length}-Card ${unlock.trickType} Trick: ${unlock.description}`,
                    modifier: combined.length
                });
            }
        }

        return tricks;
    }
}

export default new T13NE_NarrativeTricks();
