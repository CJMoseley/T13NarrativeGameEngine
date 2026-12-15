import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import T13NE from '../src/t13ne/T13NE.js';
import CodexLoader from '../src/t13ne/modules/codex/CodexLoader.js';
import T13NE_Referee from '../src/t13ne/modules/systems/t13ne-referee.js';
import { CampaignLoopController } from '../src/t13ne/games/wormhole-racers/CampaignLoopController.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_T13NE_DIR = path.resolve(__dirname, '../src/t13ne');

const EXPECTED_T13NE_MODULES = [
    'Alternates',
    'Rivals',
    'Spinners',
    'Twists',
    'Atmospherics',
    'BulmasLea',
    'OrdealStageGraph',
    'PhysicalActionSpaces',
    'SimulationBridge',
    'DiegeticMaskRegistry',
    'ChronolithReplay',
    'SpeciesPortraitRenderer'
];

function collectJsFiles(dir) {
    const results = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === 'wasm') continue;
            results.push(...collectJsFiles(fullPath));
        } else if (entry.isFile() && entry.name.endsWith('.js')) {
            if (entry.name === 'AssetCatalogIndexers.js') continue;
            results.push(fullPath);
        }
    }
    return results;
}

test('Wave 12: T13NE registers all newly implemented T13 modules', async () => {
    const prevIndexedDB = globalThis.indexedDB;
    const prevFetch = globalThis.fetch;
    const prevDocument = globalThis.document;
    const prevWindow = globalThis.window;
    if (!globalThis.window) {
        globalThis.window = { addEventListener: () => {}, removeEventListener: () => {} };
    }
    if (!globalThis.document) {
        globalThis.document = {
            createElement: () => ({ style: {}, appendChild: () => {}, setAttribute: () => {} }),
            createElementNS: () => ({ style: {}, appendChild: () => {}, setAttribute: () => {} }),
            getElementById: () => null,
            body: { appendChild: () => {} }
        };
    }
    globalThis.fetch = async (url) => {
        const rel = String(url).replace(/^\.\//, '').replace(/^\//, '');
        const candidate = path.join(SRC_T13NE_DIR, rel);
        if (fs.existsSync(candidate)) {
            const text = fs.readFileSync(candidate, 'utf8');
            return {
                ok: true,
                status: 200,
                headers: { get: () => 'application/json' },
                json: async () => JSON.parse(text),
                text: async () => text
            };
        }
        return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            json: async () => ({}),
            text: async () => '{}'
        };
    };
    if (!globalThis.indexedDB) {
        globalThis.indexedDB = {
            open: () => {
                const req = {
                    result: {
                        objectStoreNames: { contains: () => true },
                        createObjectStore: () => ({}),
                        transaction: () => ({
                            objectStore: () => ({
                                get: () => {
                                    const r = {};
                                    queueMicrotask(() => r.onsuccess?.({ target: { result: undefined } }));
                                    return r;
                                },
                                put: () => {
                                    const r = {};
                                    queueMicrotask(() => r.onsuccess?.({ target: { result: undefined } }));
                                    return r;
                                },
                                getAll: () => {
                                    const r = {};
                                    queueMicrotask(() => r.onsuccess?.({ target: { result: [] } }));
                                    return r;
                                },
                                getAllKeys: () => {
                                    const r = {};
                                    queueMicrotask(() => r.onsuccess?.({ target: { result: [] } }));
                                    return r;
                                },
                                index: () => ({
                                    getAll: () => {
                                        const r = {};
                                        queueMicrotask(() => r.onsuccess?.({ target: { result: [] } }));
                                        return r;
                                    }
                                }),
                                count: () => {
                                    const r = {};
                                    queueMicrotask(() => r.onsuccess?.({ target: { result: 0 } }));
                                    return r;
                                }
                            })
                        })
                    }
                };
                queueMicrotask(() => req.onsuccess?.({ target: { result: req.result } }));
                return req;
            }
        };
    }
    const prevCodexInitialize = CodexLoader.initialize.bind(CodexLoader);
    const prevGetOrBuildManifest = CodexLoader.librarian._getOrBuildProficiencyManifest.bind(CodexLoader.librarian);
    const prevRefereeInit = T13NE_Referee.initialize.bind(T13NE_Referee);
    CodexLoader.initialize = async () => {};
    CodexLoader.librarian._getOrBuildProficiencyManifest = async () => ({ paths: {}, index: {} });
    T13NE_Referee.initialize = async () => {};
    try {
        await T13NE.loadModules({ loadCodex: false, skipCodex: true });

        for (const modName of EXPECTED_T13NE_MODULES) {
            assert.ok(
                T13NE.modules[modName],
                `Expected T13NE.modules.${modName} to be registered`
            );
        }
    } finally {
        CodexLoader.initialize = prevCodexInitialize;
        CodexLoader.librarian._getOrBuildProficiencyManifest = prevGetOrBuildManifest;
        T13NE_Referee.initialize = prevRefereeInit;
        if (prevIndexedDB === undefined) {
            delete globalThis.indexedDB;
        } else {
            globalThis.indexedDB = prevIndexedDB;
        }
        if (prevWindow === undefined) {
            delete globalThis.window;
        } else {
            globalThis.window = prevWindow;
        }
        if (prevDocument === undefined) {
            delete globalThis.document;
        } else {
            globalThis.document = prevDocument;
        }
        globalThis.fetch = prevFetch;
    }
});

test('Wave 12: CampaignLoopController integrates cargo, engineering, war director, harpoon, and portrait renderer', () => {
    const controller = new CampaignLoopController();

    assert.ok(controller.cargoSystem, 'Expected cargoSystem on CampaignLoopController');
    assert.ok(controller.deepEngineering, 'Expected deepEngineering on CampaignLoopController');
    assert.ok(controller.warDirector, 'Expected warDirector on CampaignLoopController');
    assert.ok(controller.harpoonController, 'Expected harpoonController on CampaignLoopController');
    assert.ok(controller.portraitRenderer, 'Expected portraitRenderer on CampaignLoopController');
});

test('Wave 12: No browser-bundled file in src/t13ne/ statically imports node:fs, node:path, or node:url', () => {
    const jsFiles = collectJsFiles(SRC_T13NE_DIR);
    const forbiddenPattern = /(?:^|\n)\s*import\s+[^;]*?['"]node:(?:fs|path|url)['"]/;
    const offenders = [];

    for (const filePath of jsFiles) {
        const content = fs.readFileSync(filePath, 'utf8');
        if (forbiddenPattern.test(content)) {
            offenders.push(path.relative(SRC_T13NE_DIR, filePath));
        }
    }

    assert.deepEqual(
        offenders,
        [],
        `Found forbidden node:fs/node:path/node:url static imports in browser-bundled files: ${offenders.join(', ')}`
    );
});
