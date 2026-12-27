/**
 * T13AgenticGematriaBridge.js
 *
 * Layered on top of canonical PHP-parity `T13GeometryRuntime.js` to add the four
 * capabilities originated in Phantasm's `AgenticGematria` without duplicating
 * T13NGE's codex math:
 *   1. Greedy left-to-right digraph trace (fixes Phantasm's triple-counting bug)
 *   2. Modal chord voicings & frequencies ready for `T13ProceduralComposer`
 *   3. Scope-redacted `[AGENT PROFILE]` prompt blocks (`3=ref` shadow redaction)
 *   4. N×N cast impression matrices
 */

import {
  computeCanonicalGeometry,
  computeCanonicalHarmonics,
  calculateCanonicalImpression,
  getCanonicalKey,
} from '../mechanics/T13GeometryRuntime.js';

const DIGRAPH_VALUES = Object.freeze({
  bh: 2,
  gh: 3,
  sh: 3,
  ch: 8,
  ph: 8,
  th: 9,
  ts: 9,
  tz: 9,
});

const LETTER_VALUES = Object.freeze({
  a: 1, b: 2, c: 3, d: 4, e: 5, f: 8, g: 3, h: 8, i: 1, j: 1,
  k: 2, l: 3, m: 4, n: 5, o: 7, p: 8, q: 1, r: 2, s: 3, t: 4,
  u: 6, v: 6, w: 6, x: 5, y: 1, z: 7,
});

/**
 * Normalizes names/strings consistently across Node and browser (diacritic folding + lowercase).
 * @param {string} input
 * @returns {string}
 */
export function normalizeGematriaText(input = '') {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/æ/gi, 'ae')
    .replace(/œ/gi, 'oe')
    .replace(/ß/g, 'ss')
    .toLowerCase();
}

/**
 * Reduces a raw positive integer into canonical T13 range `1..13`.
 * Preserves 1..13 directly; sums digits repeatedly otherwise.
 * @param {number} value
 * @returns {number}
 */
export function crunchT13Value(value) {
  let n = Math.abs(Math.trunc(Number(value) || 0));
  if (n === 0) return 0;
  while (n > 13) {
    let sum = 0;
    while (n > 0) {
      sum += n % 10;
      n = Math.floor(n / 10);
    }
    n = sum;
  }
  return n;
}

/**
 * Greedy left-to-right digraph tokenizer & step-by-step Gematria trace.
 * Unlike Phantasm's buggy `getGeometryFromString()` (which triple-counted digraphs),
 * matched 2-letter digraphs consume both characters (`i += 2`).
 *
 * @param {string} text
 * @returns {{ normalized: string, tokens: Array<{ token: string, value: number, isDigraph: boolean }>, rawTotal: number, reduced: number }}
 */
export function traceGematria(text) {
  const normalized = normalizeGematriaText(text);
  const tokens = [];
  let rawTotal = 0;
  let i = 0;

  while (i < normalized.length) {
    if (i + 1 < normalized.length) {
      const pair = normalized.slice(i, i + 2);
      if (Object.prototype.hasOwnProperty.call(DIGRAPH_VALUES, pair)) {
        const value = DIGRAPH_VALUES[pair];
        tokens.push({ token: pair, value, isDigraph: true });
        rawTotal += value;
        i += 2;
        continue;
      }
    }
    const ch = normalized[i];
    if (Object.prototype.hasOwnProperty.call(LETTER_VALUES, ch)) {
      const value = LETTER_VALUES[ch];
      tokens.push({ token: ch, value, isDigraph: false });
      rawTotal += value;
    }
    i += 1;
  }

  return {
    normalized,
    tokens,
    rawTotal,
    reduced: crunchT13Value(rawTotal),
  };
}

/**
 * Builds an audio-ready modal triad/seventh chord voicing from canonical harmonics.
 * Compatible with `T13ProceduralComposer`.
 *
 * @param {object} harmonics
 * @returns {{ rootKey: string, rootHz: number, modeName: string, triadHz: number[], seventhHz: number[], degrees: number[] }}
 */
export function buildChordVoicing(harmonics = {}) {
  const baseKey = harmonics?.harmonicKey || getCanonicalKey(harmonics?.rootNumber || 1) || {};
  const rootHz = Number(baseKey.frequency || baseKey.freq || 261.63);
  const rootKey = String(baseKey.note || baseKey.name || harmonics?.keyName || 'C4');
  const modeName = String(harmonics?.tonalmode || harmonics?.tonename || 'Ionian');

  const rawTones = Array.isArray(harmonics?.modaltones) && harmonics.modaltones.length >= 4
    ? harmonics.modaltones
    : [0, 2, 4, 7, 9, 11];

  const semitoneAt = (idx) => {
    const val = rawTones[idx % rawTones.length];
    return typeof val === 'number' && Number.isFinite(val) ? val : idx * 2;
  };

  const toHz = (semi) => Number((rootHz * Math.pow(2, semi / 12)).toFixed(2));
  const d0 = semitoneAt(0);
  const d2 = semitoneAt(2);
  const d4 = semitoneAt(4);
  const d6 = semitoneAt(6);

  return {
    rootKey,
    rootHz: Number(rootHz.toFixed(2)),
    modeName,
    degrees: [d0, d2, d4, d6],
    triadHz: [toHz(d0), toHz(d2), toHz(d4)],
    seventhHz: [toHz(d0), toHz(d2), toHz(d4), toHz(d6)],
  };
}

/**
 * Builds a scope-redacted `[AGENT PROFILE]` prompt block for AI/NPC conditioning.
 * Strictly strips shadow/Referee-private fields when `viewerScope < 3`.
 *
 * @param {{ name: string, aliases?: string[], goals?: object, gifts?: object, traits?: string[], shadowTraits?: string[] }} entity
 * @param {{ viewerScope?: number }} options
 */
export function buildAgenticProfile(entity, { viewerScope = 2 } = {}) {
  const name = String(entity?.name || 'Unnamed');
  const aliases = Array.isArray(entity?.aliases) ? entity.aliases : [];
  const geo = computeCanonicalGeometry(name, aliases) || {};
  const primaryNum = geo.GeometryNumber || traceGematria(name).reduced || 1;
  const harmonics = computeCanonicalHarmonics(geo) || {};
  const chord = buildChordVoicing({ ...harmonics, rootNumber: primaryNum });

  const lines = [
    '[AGENT PROFILE]',
    `Name: ${name}`,
    `Primary Geometry: ${primaryNum}${geo.geometryName ? ` (${geo.geometryName})` : ''}`,
    `Layers: Facade=${geo.Facade ?? '?'} Soul=${geo.Soul ?? '?'} Nascent=${geo.Nascent ?? '?'} Ghost=${geo.Ghost ?? '?'}`,
    `Musical Mode: ${chord.modeName} | Key: ${chord.rootKey} (${chord.rootHz} Hz) | Triad Hz: ${chord.triadHz.join(', ')}`,
  ];

  if (entity?.goals?.primary) {
    lines.push(`Primary Goal: ${entity.goals.primary}`);
  }
  if (geo.primaryGift || entity?.gifts?.primary) {
    lines.push(`Gift: ${geo.primaryGift || entity.gifts.primary}`);
  }
  if (Array.isArray(entity?.traits) && entity.traits.length > 0) {
    lines.push(`Traits: ${entity.traits.join(', ')}`);
  }

  // Strictly redact Referee-only shadow attributes below scope 3=ref.
  if (viewerScope >= 3) {
    if (entity?.goals?.shadow) {
      lines.push(`[REF 3=ref] Shadow Goal: ${entity.goals.shadow}`);
    }
    if (Array.isArray(entity?.shadowTraits) && entity.shadowTraits.length > 0) {
      lines.push(`[REF 3=ref] Shadow Traits: ${entity.shadowTraits.join(', ')}`);
    }
  }

  return {
    name,
    geometry: geo,
    harmonics,
    chord,
    viewerScope,
    promptBlock: lines.join('\n'),
  };
}

/**
 * Computes an N×N cast impression matrix using canonical `calculateCanonicalImpression`.
 *
 * @param {Array<{ id?: string, name: string, aliases?: string[] }>} entities
 * @returns {{ entities: Array<{ id: string, name: string, primary: number }>, matrix: Array<Array<object>> }}
 */
export function computeImpressionMatrix(entities = []) {
  const prepared = entities.map((e, idx) => {
    const geo = computeCanonicalGeometry(e.name, e.aliases || []) || {};
    return {
      id: String(e.id || `entity_${idx}`),
      name: String(e.name || `Entity ${idx + 1}`),
      primary: geo.GeometryNumber || traceGematria(e.name).reduced || 1,
      geo,
    };
  });

  const matrix = prepared.map((row) =>
    prepared.map((col) => {
      if (row.id === col.id) {
        return { score: 0, tier: 'Self', self: true };
      }
      const imp = calculateCanonicalImpression(row.geo, col.geo) || {};
      const score = Number.isFinite(imp.aToB) ? imp.aToB : (Number.isFinite(imp.score) ? imp.score : 0);
      return {
        score,
        tier: imp.aToBTier || imp.tier || (score >= 4 ? 'Favorable' : score <= -4 ? 'Hostile' : 'Neutral'),
        self: false,
        breakdown: imp,
      };
    })
  );

  return {
    entities: prepared.map(({ id, name, primary }) => ({ id, name, primary })),
    matrix,
  };
}

export default {
  normalizeGematriaText,
  crunchT13Value,
  traceGematria,
  buildChordVoicing,
  buildAgenticProfile,
  computeImpressionMatrix,
};
