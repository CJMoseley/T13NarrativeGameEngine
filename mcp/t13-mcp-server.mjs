#!/usr/bin/env node
/**
 * T13NGE MCP Server (Pure Node 24 ESM, JSON-RPC 2.0 over stdio)
 * Exposes 6 tools for rules search, engine graph queries, and T13 character creation.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

// Ensure engine module logs never pollute MCP JSON-RPC stdout
console.log = (...args) => console.error(...args);
console.info = (...args) => console.error(...args);
console.warn = (...args) => console.error(...args);
// Ensure engine module logs never pollute MCP JSON-RPC stdout
console.log = (...args) => console.error(...args);
console.info = (...args) => console.error(...args);
console.warn = (...args) => console.error(...args);

const {
  createCharacter,
  generateRoleNPC,
  transformIntoMonster,
  createGuidedCharacterSession
} = await import('../src/t13ne/modules/characters/T13CharacterCreator.js');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const INDEX_PATH = path.join(__dirname, 't13-knowledge-index.json');
const RULES_DIR = path.join(ROOT, 'docs', 'rules');

let cachedIndex = null;

function loadIndex() {
  if (cachedIndex) return cachedIndex;
  if (!fs.existsSync(INDEX_PATH)) {
    throw new Error(`Knowledge index not found at ${INDEX_PATH}. Run "npm run mcp:index" first.`);
  }
  const raw = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
  raw.chunks = raw.chunks.map((c) => {
    const buf = Buffer.from(c.vecInt8B64, 'base64');
    return {
      ...c,
      vec: new Int8Array(buf.buffer, buf.byteOffset, buf.byteLength)
    };
  });
  cachedIndex = raw;
  return cachedIndex;
}

function tokenize(text) {
  return (String(text || '').toLowerCase().match(/[a-z0-9_]{2,}/g) || []);
}

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function embedQuery(query, dim) {
  const vec = new Float32Array(dim);
  for (const term of tokenize(query)) {
    const h = fnv1a32(term);
    const bucket = h & (dim - 1);
    const sign = (h & dim) ? 1 : -1;
    vec[bucket] += sign;
  }
  let normSq = 0;
  for (let i = 0; i < dim; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq) || 1;
  for (let i = 0; i < dim; i++) vec[i] /= norm;
  return vec;
}

function searchT13Rules({ query, topK = 5 }) {
  const idx = loadIndex();
  const qVec = embedQuery(query, idx.vectorDim || 256);
  const qTerms = tokenize(query);

  const scored = idx.chunks.map((c) => {
    let dot = 0;
    for (let i = 0; i < qVec.length; i++) {
      dot += qVec[i] * (c.vec[i] / 127);
    }
    // Small lexical boost for exact term matches in heading/topic
    const hay = `${c.topic} ${c.heading}`.toLowerCase();
    let boost = 0;
    for (const t of qTerms) {
      if (hay.includes(t)) boost += 0.15;
    }
    return {
      score: Number((dot + boost).toFixed(4)),
      id: c.id,
      source: c.source,
      topic: c.topic,
      heading: c.heading,
      kind: c.kind,
      text: c.text
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, Math.min(25, Number(topK) || 5)));
}

function getRulePage({ topic }) {
  if (!fs.existsSync(RULES_DIR)) {
    return { error: `Rules directory not found: ${RULES_DIR}` };
  }
  const files = fs.readdirSync(RULES_DIR).filter((f) => f.endsWith('.md'));
  const norm = String(topic || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const match =
    files.find((f) => f.toLowerCase() === `${String(topic).toLowerCase()}.md`) ||
    files.find((f) => f.toLowerCase().replace(/[^a-z0-9]+/g, '') === norm) ||
    files.find((f) => f.toLowerCase().replace(/[^a-z0-9]+/g, '').includes(norm));

  if (!match) {
    return {
      error: `No rule page matched "${topic}".`,
      availableTopics: files.map((f) => f.replace(/\.md$/, ''))
    };
  }
  const fullPath = path.join(RULES_DIR, match);
  return {
    topic: match.replace(/\.md$/, ''),
    path: `docs/rules/${match}`,
    content: fs.readFileSync(fullPath, 'utf8')
  };
}

function queryEngineGraph({ query, kind = 'all', limit = 15 }) {
  const idx = loadIndex();
  const q = String(query || '').toLowerCase();
  const max = Math.max(1, Math.min(100, Number(limit) || 15));
  const results = [];

  for (const mod of idx.graph.modules) {
    if (kind === 'all' || kind === 'module') {
      if (mod.path.toLowerCase().includes(q) || mod.exports.some((e) => e.toLowerCase().includes(q))) {
        results.push({
          kind: 'module',
          path: mod.path,
          exports: mod.exports,
          imports: mod.imports
        });
      }
    }
    if (kind === 'all' || kind === 'class') {
      for (const cls of mod.classes) {
        if (cls.name.toLowerCase().includes(q) || cls.methods.some((m) => m.name.toLowerCase().includes(q))) {
          results.push({
            kind: 'class',
            module: mod.path,
            name: cls.name,
            line: cls.line,
            methods: cls.methods
          });
        }
      }
    }
    if (kind === 'all' || kind === 'function') {
      for (const fn of mod.functions) {
        if (fn.name.toLowerCase().includes(q)) {
          results.push({
            kind: 'function',
            module: mod.path,
            name: fn.name,
            line: fn.line,
            async: fn.async,
            exported: fn.exported
          });
        }
      }
    }
    if (results.length >= max) break;
  }

  return results.slice(0, max);
}

function handleCreateCharacter(args = {}) {
  if (args.role) {
    return generateRoleNPC({
      role: args.role,
      genre: args.genre,
      era: args.era,
      seed: args.seed,
      model: args.model,
      subtype: args.subtype
    });
  }
  return createCharacter(args);
}

function handleTransformToMonster(args = {}) {
  const { character, ...opts } = args;
  if (!character) {
    throw new Error('Missing required parameter: character');
  }
  return transformIntoMonster(character, opts);
}

function handleGuidedCharacterStep(args = {}) {
  const session = createGuidedCharacterSession({
    choices: args.choices || {},
    genre: args.genre,
    era: args.era
  });
  if (args.stepId && typeof session.getStep === 'function') {
    return session.getStep(args.stepId);
  }
  return session;
}

const TOOLS = [
  {
    name: 'search_t13_rules',
    description: 'Semantic + lexical search over T13NGE rules markdown and canonical JSON data.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query' },
        topK: { type: 'number', description: 'Number of results to return (default 5)' }
      },
      required: ['query']
    }
  },
  {
    name: 'get_rule_page',
    description: 'Retrieve the full markdown content of a T13NGE rules page by topic name.',
    inputSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: 'Rule topic or filename (e.g. "Ordeals", "Hitches")' }
      },
      required: ['topic']
    }
  },
  {
    name: 'query_engine_graph',
    description: 'Query the function-level T13NGE engine node graph (modules, classes, functions).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Substring to match against module, class, or function names' },
        kind: { type: 'string', enum: ['all', 'module', 'class', 'function'], description: 'Node kind filter' },
        limit: { type: 'number', description: 'Max results (default 15)' }
      },
      required: ['query']
    }
  },
  {
    name: 'create_t13_character',
    description: 'Create a T13NGE character (PC, Extra, Monster, or Role NPC).',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string' },
        seed: { type: 'string' },
        model: { type: 'string' },
        subtype: { type: 'string' },
        pcType: { type: 'string' },
        ageCategory: { type: 'string' },
        experienceTier: { type: 'string' },
        genre: { type: 'string' },
        era: { type: 'string' },
        role: { type: 'string' },
        monster: { type: 'object' },
        spec: { type: 'object' }
      }
    }
  },
  {
    name: 'transform_character_to_monster',
    description: 'Transform an existing T13NGE character into a Monster.',
    inputSchema: {
      type: 'object',
      properties: {
        character: { type: 'object' },
        trigger: { type: 'string' },
        tier: { type: 'string' },
        monsterFacets: { type: 'object' },
        isHuman: { type: 'boolean' }
      },
      required: ['character']
    }
  },
  {
    name: 'get_guided_character_step',
    description: 'Get guided character creation session state or a specific step.',
    inputSchema: {
      type: 'object',
      properties: {
        choices: { type: 'object' },
        stepId: { type: 'string' },
        genre: { type: 'string' },
        era: { type: 'string' }
      }
    }
  }
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function handleRequest(req) {
  const { id, method, params } = req;

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 't13nge-mcp-server', version: '1.0.0' }
      }
    });
    return;
  }

  if (method === 'notifications/initialized') {
    return;
  }

  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }

  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments || {};
    try {
      let data;
      switch (name) {
        case 'search_t13_rules':
          data = searchT13Rules(args);
          break;
        case 'get_rule_page':
          data = getRulePage(args);
          break;
        case 'query_engine_graph':
          data = queryEngineGraph(args);
          break;
        case 'create_t13_character':
          data = handleCreateCharacter(args);
          break;
        case 'transform_character_to_monster':
          data = handleTransformToMonster(args);
          break;
        case 'get_guided_character_step':
          data = handleGuidedCharacterStep(args);
          break;
        default:
          send({
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Unknown tool: ${name}` }
          });
          return;
      }
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }]
        }
      });
    } catch (err) {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `Error: ${err.message}` }]
        }
      });
    }
    return;
  }

  if (id !== undefined) {
    send({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const req = JSON.parse(trimmed);
    handleRequest(req);
  } catch (err) {
    send({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: `Parse error: ${err.message}` }
    });
  }
});
