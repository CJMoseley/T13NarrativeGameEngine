import test from 'node:test';
import assert from 'node:assert/strict';
import CodexLoader from '../src/t13ne/modules/codex/CodexLoader.js';
import { CodexLibrary } from '../src/t13ne/modules/codex/CodexLibrary.js';
import { CodexLibrarian } from '../src/t13ne/modules/codex/CodexLibrarian.js';
import { CodexScribe } from '../src/t13ne/modules/codex/CodexScribe.js';
import CodexDB from '../src/t13ne/modules/codex/CodexDB.js';
import T13NE_Facets from '../src/t13ne/modules/mechanics/t13ne-facets.js';

test('T13NE_Facets.getFacet normalizes numeric IDs, string IDs, and mixed-case names', async () => {
    const byNum = await T13NE_Facets.getFacet(0);
    const byStrNum = await T13NE_Facets.getFacet('0');
    const byName = await T13NE_Facets.getFacet('Awe');
    const byLower = await T13NE_Facets.getFacet('awe');

    assert.ok(byNum);
    assert.equal(byNum.FacetIndex, 0);
    assert.equal(byStrNum.FacetIndex, 0);
    assert.equal(byName.FacetIndex, 0);
    assert.equal(byLower.FacetIndex, 0);
});

test('CodexLibrarian._indexProficiency normalizes Facet IDs and names', () => {
    const lib = new CodexLibrary();
    const librarian = new CodexLibrarian(lib);
    librarian.numerology = [{ Letter: 'a', Number: 1 }];
    const manifest = { paths: {}, indexes: { name: {}, facet: {}, geometry: {} } };

    librarian._indexProficiency(manifest, 'p1', { name: 'Alpha', tags: { Facets: [0, 'Burden', '2'] } });
    assert.deepEqual(manifest.indexes.facet.awe, ['p1']);
    assert.deepEqual(manifest.indexes.facet['0'], ['p1']);
    assert.deepEqual(manifest.indexes.facet.burden, ['p1']);
    assert.deepEqual(manifest.indexes.facet['1'], ['p1']);
    assert.deepEqual(manifest.indexes.facet.craft, ['p1']);
    assert.deepEqual(manifest.indexes.facet['2'], ['p1']);
});

test('CodexLibrarian._calculateGeometry handles digraphs without double-counting and UTF-8 normalization', () => {
    const lib = new CodexLibrary();
    const librarian = new CodexLibrarian(lib);
    librarian.numerology = [
        { Letter: 'th', Number: 9 },
        { Letter: 't', Number: 2 },
        { Letter: 'h', Number: 3 },
        { Letter: 'a', Number: 1 },
        { Letter: 'e', Number: 5 },
        { Letter: 's', Number: 4 }
    ];

    // 'th' should count as 9, NOT 9 + 2 + 3
    assert.equal(librarian._calculateGeometry('th'), 9);
    // 'Áß' -> 'ass' -> 1 + 4 + 4 = 9
    assert.equal(librarian._calculateGeometry('Áß'), 9);
});

test('CodexLibrary supports base config without hardcoded /plugins/t13ne/ paths', () => {
    const lib = new CodexLibrary();
    assert.equal(lib.basePath, './data/json/');
    lib.setConfig({ base: './custom-base' });
    assert.equal(lib.basePath, './custom-base/data/json/');
    const path = lib.getFilePath('knots/Knots', 'test.json');
    assert.equal(path, './custom-base/data/json/knots/Knots/test.json');
});

test('CodexLoader exposes saveGame and loadEntity', () => {
    assert.equal(typeof CodexLoader.saveGame, 'function');
    assert.equal(typeof CodexLoader.loadEntity, 'function');
});

test('CodexScribe.createKnot handles string IDs without NaN and enforces Core immutability', async () => {
    const lib = new CodexLibrary();
    const librarian = new CodexLibrarian(lib);
    librarian.knotManifest = { paths: {}, indexes: { name: {} } };
    librarian.coreProficiencyIds.add('core_knot_1');
    const scribe = new CodexScribe(lib, librarian);

    const origSaveKnot = CodexDB.saveKnot;
    const origGetFile = CodexDB.getFile;
    CodexDB.saveKnot = async () => {};
    CodexDB.getFile = async () => null;
    try {
        await assert.rejects(
            () => scribe.createKnot({ name: 'Core' }, 'core_knot_1'),
            /Cannot overwrite Core Knot ID/
        );

        const id = await scribe.createKnot({ name: 'Custom Knot' }, 'my_custom_knot');
        assert.equal(id, 'my_custom_knot');
        assert.ok(!librarian.knotManifest.paths[id].includes('NaN'));
        assert.ok(lib.cache['knots/Custom/my_custom_knot.json']);
    } finally {
        CodexDB.saveKnot = origSaveKnot;
        CodexDB.getFile = origGetFile;
    }
});

test('CodexDB._put preserves _ratchetStates', async () => {
    let captured = null;
    const origDb = CodexDB.db;
    CodexDB.db = {
        transaction() {
            return {
                objectStore() {
                    return {
                        put(item) {
                            captured = item;
                            const req = {};
                            queueMicrotask(() => req.onsuccess && req.onsuccess());
                            return req;
                        }
                    };
                }
            };
        }
    };
    try {
        await CodexDB._put('knots', { id: 'k1', _ratchetStates: { r1: 2 }, _privateTemp: 99 });
        assert.deepEqual(captured._ratchetStates, { r1: 2 });
        assert.equal(captured._privateTemp, undefined);
    } finally {
        CodexDB.db = origDb;
    }
});
