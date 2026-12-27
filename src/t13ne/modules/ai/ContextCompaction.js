/**
 * ContextCompaction.js
 *
 * Browser + Node ESM port of Phantasm's 4-tier `AdvancedAgentContext`:
 *   Tier 0: Immutable system rules & scope contract
 *   Tier 1: Sliding ephemeral scene dialogue window
 *   Tier 2: Compacted structured `StateMask` (Plots, Sway, Chi, ActionSpace, NPCs)
 *   Tier 3: Episodic archive with deterministic bag-of-trigrams cosine recall
 *           and strict `scopes.json` (`3=ref`) redaction.
 */

const DEFAULT_MAX_TOKENS = 1500;
const CHARS_PER_TOKEN = 4;

function estimateTokens(text = '') {
  return Math.ceil(String(text).length / CHARS_PER_TOKEN);
}

function trigramVector(text = '') {
  const clean = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const vec = new Map();
  if (clean.length < 3) {
    if (clean) vec.set(clean, 1);
    return vec;
  }
  for (let i = 0; i <= clean.length - 3; i += 1) {
    const tri = clean.slice(i, i + 3);
    vec.set(tri, (vec.get(tri) || 0) + 1);
  }
  return vec;
}

function cosineSimilarity(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [, v] of a) normA += v * v;
  for (const [, v] of b) normB += v * v;
  if (normA === 0 || normB === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const [k, v] of small) {
    if (large.has(k)) dot += v * large.get(k);
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export class AdvancedAgentContext {
  constructor({
    systemRules = 'Follow canonical T13 rules. Preserve Mode vs Scale; never use HP or XP.',
    windowSize = 8,
  } = {}) {
    this.systemRules = String(systemRules);
    this.windowSize = Math.max(2, windowSize);
    this.recentTurns = [];
    this.stateMask = {
      activePlots: [],
      sway: null,
      chi: null,
      actionSpace: null,
      npcs: [],
    };
    this.episodicArchive = [];
  }

  /**
   * Adds a turn to the sliding window; evicted turns compact into the episodic archive.
   * @param {{ role: string, text: string, scope?: number, tags?: string[] }} turn
   */
  pushTurn({ role = 'player', text = '', scope = 2, tags = [] }) {
    const entry = {
      role: String(role),
      text: String(text),
      scope: Number.isFinite(scope) ? scope : 2,
      tags: Array.isArray(tags) ? [...tags] : [],
      vector: trigramVector(text),
    };
    this.recentTurns.push(entry);
    while (this.recentTurns.length > this.windowSize) {
      const evicted = this.recentTurns.shift();
      this.episodicArchive.push(evicted);
    }
  }

  /**
   * Updates Tier 2 compacted `StateMask` without bloating dialogue history.
   * @param {object} patch
   */
  updateStateMask(patch = {}) {
    this.stateMask = {
      ...this.stateMask,
      ...patch,
    };
  }

  /**
   * Recalls top-K episodic memories visible at `viewerScope`.
   */
  recallEpisodes(query, { topK = 3, viewerScope = 2 } = {}) {
    const qVec = trigramVector(query);
    return this.episodicArchive
      .filter((item) => item.scope <= viewerScope)
      .map((item) => ({ item, score: cosineSimilarity(qVec, item.vector) }))
      .filter((hit) => hit.score > 0.01)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map((hit) => ({
        role: hit.item.role,
        text: hit.item.text,
        scope: hit.item.scope,
        score: Number(hit.score.toFixed(4)),
      }));
  }

  /**
   * Assembles a token-budgeted, scope-redacted prompt across all 4 tiers.
   */
  assemblePrompt(query = '', { maxTokens = DEFAULT_MAX_TOKENS, viewerScope = 2 } = {}) {
    const sections = [];
    let usedTokens = 0;

    const pushSection = (header, body) => {
      if (!body) return false;
      const block = `[${header}]\n${body}`;
      const cost = estimateTokens(block);
      if (usedTokens + cost > maxTokens && sections.length > 0) return false;
      sections.push(block);
      usedTokens += cost;
      return true;
    };

    // Tier 0: Immutable system rules
    pushSection('SYSTEM RULES', this.systemRules);

    // Tier 2: Compacted StateMask
    const maskLines = [];
    if (this.stateMask.activePlots?.length) maskLines.push(`Plots: ${this.stateMask.activePlots.join('; ')}`);
    if (this.stateMask.sway !== null && this.stateMask.sway !== undefined) maskLines.push(`Sway: ${this.stateMask.sway}`);
    if (this.stateMask.chi !== null && this.stateMask.chi !== undefined) maskLines.push(`Chi: ${this.stateMask.chi}`);
    if (this.stateMask.actionSpace) maskLines.push(`ActionSpace: ${this.stateMask.actionSpace}`);
    if (this.stateMask.npcs?.length) maskLines.push(`NPCs: ${this.stateMask.npcs.join(', ')}`);
    if (maskLines.length > 0) {
      pushSection('STATE MASK', maskLines.join('\n'));
    }

    // Tier 3: Recalled episodic archive (strictly scope-filtered)
    const recalled = this.recallEpisodes(query, { topK: 3, viewerScope });
    if (recalled.length > 0) {
      pushSection(
        'EPISODIC MEMORY',
        recalled.map((r) => `(${r.role}, sim=${r.score}) ${r.text}`).join('\n')
      );
    }

    // Tier 1: Recent sliding window (scope-filtered)
    const visibleRecent = this.recentTurns
      .filter((t) => t.scope <= viewerScope)
      .map((t) => `${t.role}: ${t.text}`);
    if (visibleRecent.length > 0) {
      pushSection('RECENT SCENE', visibleRecent.join('\n'));
    }

    if (query) {
      pushSection('QUERY', query);
    }

    return {
      prompt: sections.join('\n\n'),
      estimatedTokens: usedTokens,
      recalledCount: recalled.length,
      viewerScope,
    };
  }
}

export default AdvancedAgentContext;
