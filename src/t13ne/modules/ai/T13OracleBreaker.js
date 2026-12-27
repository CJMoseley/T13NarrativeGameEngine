/**
 * T13OracleBreaker.js
 *
 * Pure browser + Node ESM port of Phantasm's `OracleEngine` + stalemate detector.
 * Uses a deterministic seeded PRNG (no `Math.random()`) and a built-in T13
 * I-Ching / Twist / Weft-Warp nudge deck.
 */

const DEFAULT_T13_ORACLE_DECK = Object.freeze([
  { id: 'hex_01', deck: 'iching', name: 'Creative Force', nudge: 'Introduce an assertive Warp beat that shifts momentum.' },
  { id: 'hex_02', deck: 'iching', name: 'Receptive Earth', nudge: 'Invite a quiet Weft scene revealing faction stakes.' },
  { id: 'hex_11', deck: 'iching', name: 'Harmony / Peace', nudge: 'Reward alliance or shared Motif before raising tension.' },
  { id: 'hex_29', deck: 'iching', name: 'The Abysmal', nudge: 'Escalate environmental pressure or trigger an Ordeal check.' },
  { id: 'hex_49', deck: 'iching', name: 'Revolution', nudge: 'Flip an existing assumption or reveal a rival motive.' },
  { id: 'hex_51', deck: 'iching', name: 'The Arousing', nudge: 'Inject a sudden Twist or arrival interrupting the stalemate.' },
  { id: 'twist_01', deck: 'twist', name: 'Unseen Debt', nudge: 'A past Pact or Boon demands repayment now.' },
  { id: 'twist_02', deck: 'twist', name: 'Echoing Motif', nudge: 'Recall an earlier Chronicle detail in a surprising form.' },
]);

function createSeededRng(seed = 13) {
  let state = (seed >>> 0) || 13;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class T13OracleBreaker {
  constructor({ seed = 13, deck = DEFAULT_T13_ORACLE_DECK, maxStaleTurns = 2, minDeltaRatio = 0.05, defectThreshold = 3 } = {}) {
    this.rng = createSeededRng(seed);
    this.deck = Array.isArray(deck) && deck.length > 0 ? [...deck] : [...DEFAULT_T13_ORACLE_DECK];
    this.maxStaleTurns = maxStaleTurns;
    this.minDeltaRatio = minDeltaRatio;
    this.defectThreshold = defectThreshold;
    this.staleStreak = 0;
    this.history = [];
    this.drawCounter = 0;
  }

  /**
   * Records a scene/agent turn and reports whether stalemate intervention is recommended.
   * @param {{ deltaRatio?: number, defects?: number }} stats
   */
  recordTurn({ deltaRatio = 1, defects = 0 } = {}) {
    if (deltaRatio < this.minDeltaRatio) {
      this.staleStreak += 1;
    } else {
      this.staleStreak = 0;
    }
    const stalemate = defects >= this.defectThreshold || this.staleStreak >= this.maxStaleTurns;
    return {
      stalemate,
      staleStreak: this.staleStreak,
      reason: defects >= this.defectThreshold
        ? 'defect_threshold'
        : this.staleStreak >= this.maxStaleTurns
          ? 'low_delta_streak'
          : null,
    };
  }

  /**
   * Draws a deterministic T13 oracle card to break a stalled scene.
   */
  consultOracle(context = '') {
    const idx = Math.floor(this.rng() * this.deck.length);
    const card = this.deck[idx];
    this.drawCounter += 1;
    const draw = {
      drawId: `oracle_${this.drawCounter}`,
      card,
      context: String(context || ''),
      resolved: null,
    };
    this.history.push(draw);
    this.staleStreak = 0;
    return draw;
  }

  recordOutcome(drawId, resolved) {
    const entry = this.history.find((h) => h.drawId === drawId);
    if (!entry) return false;
    entry.resolved = Boolean(resolved);
    return true;
  }
}

export default T13OracleBreaker;
