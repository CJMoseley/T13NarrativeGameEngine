/**
 * SkillTreeManager.js
 *
 * Pure browser + Node ESM port of Phantasm's hierarchical Markdown + YAML
 * frontmatter skill/archetype compiler. Zero Node `fs` dependency.
 */

function parseSimpleYaml(block = '') {
  const meta = {};
  for (const rawLine of String(block).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const rawVal = line.slice(colon + 1).trim();
    if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      meta[key] = rawVal
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
    } else if (rawVal === 'true' || rawVal === 'false') {
      meta[key] = rawVal === 'true';
    } else if (/^-?\d+(\.\d+)?$/.test(rawVal)) {
      meta[key] = Number(rawVal);
    } else {
      meta[key] = rawVal.replace(/^["']|["']$/g, '');
    }
  }
  return meta;
}

export function parseSkillMarkdown(id, raw = '') {
  const text = String(raw || '');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return {
      id,
      meta: {},
      inherits: [],
      body: text.trim(),
    };
  }
  const meta = parseSimpleYaml(match[1]);
  const inherits = Array.isArray(meta.inherits)
    ? meta.inherits
    : meta.inherits
      ? [String(meta.inherits)]
      : [];
  return {
    id,
    meta,
    inherits,
    body: match[2].trim(),
  };
}

export class SkillTreeManager {
  constructor() {
    this.skills = new Map();
  }

  registerSkill(id, rawMarkdown) {
    const parsed = parseSkillMarkdown(id, rawMarkdown);
    this.skills.set(id, parsed);
    return parsed;
  }

  getSkill(id) {
    return this.skills.get(id) || null;
  }

  /**
   * Resolves inheritance chains in base-first order with cycle detection.
   */
  resolveInheritance(id) {
    const ordered = [];
    const visited = new Set();
    const active = new Set();

    const visit = (skillId) => {
      if (visited.has(skillId)) return;
      if (active.has(skillId)) {
        throw new Error(`Circular skill inheritance detected at '${skillId}'`);
      }
      const node = this.skills.get(skillId);
      if (!node) return;
      active.add(skillId);
      for (const parentId of node.inherits) {
        visit(parentId);
      }
      active.delete(skillId);
      visited.add(skillId);
      ordered.push(node);
    };

    visit(id);
    return ordered;
  }

  /**
   * Composes multiple skill/archetype IDs under a strict token budget.
   */
  composeArchetype(skillIds = [], maxTokens = 800) {
    const seen = new Set();
    const mergedMeta = {};
    const blocks = [];
    let usedTokens = 0;

    for (const id of skillIds) {
      for (const node of this.resolveInheritance(id)) {
        if (seen.has(node.id)) continue;
        seen.add(node.id);
        Object.assign(mergedMeta, node.meta);
        if (!node.body) continue;
        const block = `### ${node.meta.title || node.id}\n${node.body}`;
        const cost = Math.ceil(block.length / 4);
        if (usedTokens + cost > maxTokens && blocks.length > 0) continue;
        blocks.push(block);
        usedTokens += cost;
      }
    }

    return {
      text: blocks.join('\n\n'),
      meta: mergedMeta,
      includedIds: [...seen],
      estimatedTokens: usedTokens,
    };
  }
}

export default SkillTreeManager;
