#!/usr/bin/env node
/**
 * Builds the T13NGE MCP Knowledge Index:
 * - Function-level engine node graph (src/t13ne/**\/*.js, games/**\/*.js)
 * - Import edge graph
 * - Vector-compressed (256-dim signed feature-hashing + TF-IDF + Int8 Base64) rules & canonical JSON index
 * Writes: mcp/t13-knowledge-index.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const VECTOR_DIM = 256;

const CANONICAL_JSON_FILES = [
  'src/t13ne/data/json/facets/facets.json',
  'src/t13ne/data/json/annexes/curated_skills.json',
  'src/t13ne/data/json/hitches/core_hitches.json',
  'src/t13ne/data/json/characters/charTypes.json',
  'src/t13ne/data/json/characters/extraTypes.json',
  'src/t13ne/data/json/characters/monsterRules.json',
  'src/t13ne/data/json/characters/ageCategories.json',
  'src/t13ne/data/json/characters/experienceTiers.json'
];

function walkFiles(dir, ext, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, ext, out);
    } else if (entry.isFile() && entry.name.endsWith(ext)) {
      out.push(full);
    }
  }
  return out;
}

function toPosixRel(absPath) {
  return path.relative(ROOT, absPath).replace(/\\/g, '/');
}

function resolveImportPath(fromAbs, spec) {
  if (!spec.startsWith('.')) return spec;
  const baseDir = path.dirname(fromAbs);
  const candidates = [
    path.resolve(baseDir, spec),
    path.resolve(baseDir, `${spec}.js`),
    path.resolve(baseDir, `${spec}.mjs`),
    path.resolve(baseDir, spec, 'index.js')
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
      return toPosixRel(cand);
    }
  }
  return toPosixRel(path.resolve(baseDir, spec));
}

function parseJsModule(absPath) {
  const relPath = toPosixRel(absPath);
  const code = fs.readFileSync(absPath, 'utf8');
  const lines = code.split(/\r?\n/);

  const imports = [];
  const exports = new Set();
  const classes = [];
  const functions = [];

  // Match static ES imports
  const importRe = /^\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/;
  // Match export statements
  const exportDeclRe = /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/;
  const exportListRe = /^\s*export\s*\{([^}]+)\}/;
  const classRe = /^\s*(?:export\s+(?:default\s+)?)?class\s+([A-Za-z_$][\w$]*)/;
  const fnRe = /^\s*(export\s+(?:default\s+)?)?(async\s+)?function\*?\s+([A-Za-z_$][\w$]*)\s*\(/;
  const arrowFnRe = /^\s*(export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/;
  const methodRe = /^\s{2,6}(?:async\s+)?(?:static\s+)?(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/;

  let currentClass = null;
  let braceDepth = 0;
  let classBraceDepth = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    const impM = line.match(importRe);
    if (impM) {
      imports.push(resolveImportPath(absPath, impM[1]));
    }

    const expDeclM = line.match(exportDeclRe);
    if (expDeclM) exports.add(expDeclM[1]);

    const expListM = line.match(exportListRe);
    if (expListM) {
      for (const part of expListM[1].split(',')) {
        const cleaned = part.trim().split(/\s+as\s+/).pop()?.trim();
        if (cleaned) exports.add(cleaned);
      }
    }

    const clsM = line.match(classRe);
    if (clsM) {
      currentClass = { name: clsM[1], line: lineNum, methods: [] };
      classes.push(currentClass);
      classBraceDepth = braceDepth;
    }

    const fnM = line.match(fnRe);
    if (fnM) {
      functions.push({
        name: fnM[3],
        line: lineNum,
        async: Boolean(fnM[2]),
        exported: Boolean(fnM[1])
      });
    } else {
      const arrM = line.match(arrowFnRe);
      if (arrM) {
        functions.push({
          name: arrM[2],
          line: lineNum,
          async: Boolean(arrM[3]),
          exported: Boolean(arrM[1])
        });
      }
    }

    if (currentClass && braceDepth > classBraceDepth) {
      const methM = line.match(methodRe);
      if (methM) {
        const mName = methM[1];
        if (!['if', 'for', 'while', 'switch', 'catch', 'else', 'return'].includes(mName)) {
          currentClass.methods.push({ name: mName, line: lineNum });
        }
      }
    }

    // Track brace depth crudely for class scope
    for (const ch of line) {
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth--;
    }
    if (currentClass && braceDepth <= classBraceDepth) {
      currentClass = null;
      classBraceDepth = -1;
    }
  }

  return {
    id: relPath,
    path: relPath,
    imports: Array.from(new Set(imports)),
    exports: Array.from(exports),
    classes,
    functions
  };
}

function buildEngineGraph() {
  const jsFiles = [
    ...walkFiles(path.join(ROOT, 'src', 't13ne'), '.js'),
    ...walkFiles(path.join(ROOT, 'games'), '.js')
  ];
  const modules = jsFiles.map(parseJsModule);
  const moduleIds = new Set(modules.map((m) => m.id));
  const edges = [];

  for (const mod of modules) {
    for (const imp of mod.imports) {
      if (moduleIds.has(imp)) {
        edges.push({ from: mod.id, to: imp });
      }
    }
  }

  return { modules, edges };
}

function chunkMarkdown(absPath) {
  const relPath = toPosixRel(absPath);
  const topic = path.basename(absPath, '.md');
  const raw = fs.readFileSync(absPath, 'utf8');
  const lines = raw.split(/\r?\n/);

  const chunks = [];
  let currentHeading = topic;
  let currentLines = [];

  const flush = () => {
    const text = currentLines.join('\n').trim();
    if (text.length > 0) {
      chunks.push({
        id: `${topic}::${currentHeading}`.toLowerCase().replace(/[^a-z0-9:_-]+/g, '-'),
        source: relPath,
        topic,
        heading: currentHeading,
        kind: 'rule_md',
        text
      });
    }
  };

  for (const line of lines) {
    const hMatch = line.match(/^(#{2,3})\s+(.+)$/);
    if (hMatch) {
      flush();
      currentHeading = hMatch[2].trim();
      currentLines = [line];
    } else {
      currentLines.push(line);
    }
  }
  flush();
  return chunks;
}

function summarizeCanonicalJson(relPath) {
  const absPath = path.join(ROOT, relPath);
  if (!fs.existsSync(absPath)) return [];
  const raw = fs.readFileSync(absPath, 'utf8');
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  const topic = path.basename(relPath, '.json');
  const chunks = [];

  if (Array.isArray(data)) {
    const batchSize = 25;
    for (let i = 0; i < data.length; i += batchSize) {
      const slice = data.slice(i, i + batchSize);
      chunks.push({
        id: `json::${topic}::${i}`,
        source: relPath,
        topic,
        heading: `${topic} [${i + 1}-${i + slice.length}]`,
        kind: 'canonical_json',
        text: JSON.stringify(slice)
      });
    }
  } else if (data && typeof data === 'object') {
    for (const [key, val] of Object.entries(data)) {
      chunks.push({
        id: `json::${topic}::${key}`,
        source: relPath,
        topic,
        heading: `${topic}.${key}`,
        kind: 'canonical_json',
        text: `${key}: ${JSON.stringify(val)}`
      });
    }
  }
  return chunks;
}

function tokenize(text) {
  return (text.toLowerCase().match(/[a-z0-9_]{2,}/g) || []);
}

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function buildVectorIndex(chunks) {
  const N = chunks.length;
  const df = new Map();
  const docTokens = chunks.map((c) => {
    const toks = tokenize(`${c.topic} ${c.heading} ${c.text}`);
    const unique = new Set(toks);
    for (const t of unique) {
      df.set(t, (df.get(t) || 0) + 1);
    }
    return toks;
  });

  const indexedChunks = chunks.map((c, idx) => {
    const toks = docTokens[idx];
    const tf = new Map();
    for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);

    const vec = new Float32Array(VECTOR_DIM);
    for (const [term, count] of tf.entries()) {
      const idf = Math.log((N + 1) / ((df.get(term) || 1) + 1)) + 1;
      const weight = (1 + Math.log(count)) * idf;
      const h = fnv1a32(term);
      const bucket = h & (VECTOR_DIM - 1);
      const sign = (h & VECTOR_DIM) ? 1 : -1;
      vec[bucket] += sign * weight;
    }

    // L2 normalize then Int8 scalar quantize
    let normSq = 0;
    for (let i = 0; i < VECTOR_DIM; i++) normSq += vec[i] * vec[i];
    const norm = Math.sqrt(normSq) || 1;
    const q = new Int8Array(VECTOR_DIM);
    for (let i = 0; i < VECTOR_DIM; i++) {
      const v = Math.round((vec[i] / norm) * 127);
      q[i] = Math.max(-127, Math.min(127, v));
    }

    const vecInt8B64 = Buffer.from(q.buffer, q.byteOffset, q.byteLength).toString('base64');
    return {
      id: c.id,
      source: c.source,
      topic: c.topic,
      heading: c.heading,
      kind: c.kind,
      text: c.text,
      vecInt8B64
    };
  });

  return indexedChunks;
}

function main() {
  const graph = buildEngineGraph();
  const mdFiles = walkFiles(path.join(ROOT, 'docs', 'rules'), '.md');
  let chunks = [];
  for (const md of mdFiles) {
    chunks.push(...chunkMarkdown(md));
  }
  for (const jsonRel of CANONICAL_JSON_FILES) {
    chunks.push(...summarizeCanonicalJson(jsonRel));
  }

  const indexedChunks = buildVectorIndex(chunks);

  const outDir = path.join(ROOT, 'mcp');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 't13-knowledge-index.json');

  const payload = {
    version: '1.0.0',
    generatedAt: new Date().toISOString(),
    vectorDim: VECTOR_DIM,
    stats: {
      moduleCount: graph.modules.length,
      edgeCount: graph.edges.length,
      chunkCount: indexedChunks.length
    },
    graph,
    chunks: indexedChunks
  };

  fs.writeFileSync(outPath, JSON.stringify(payload), 'utf8');
  console.log(
    `[build_t13_mcp_index] Wrote ${toPosixRel(outPath)}: ` +
    `${graph.modules.length} modules, ${graph.edges.length} edges, ${indexedChunks.length} chunks.`
  );
}

main();
