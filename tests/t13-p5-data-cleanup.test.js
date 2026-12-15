import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import T13NE_Drama from '../src/t13ne/modules/narrative/t13ne-drama.js';
import T13NE_Tests from '../src/t13ne/modules/mechanics/t13ne-tests.js';
import {
    DRAMA_TYPES_BY_ROLL,
    getLatentLimitForTension
} from '../src/t13ne/modules/mechanics/T13CardPlayRules.js';
import {
    calculateChi,
    getBoonFromValue
} from '../src/t13ne/modules/mechanics/T13TestRules.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function readJson(relPath) {
    return JSON.parse(fs.readFileSync(path.join(rootDir, relPath), 'utf8'));
}

test('chiClass.json uses consistent "Character Types" key across all entries', () => {
    for (const relPath of [
        'src/t13ne/data/json/characters/chiClass.json',
        'src/t13ne/data/json/ordeals/chiClass.json'
    ]) {
        const data = readJson(relPath);
        assert.equal(Array.isArray(data), true, `${relPath} should be an array`);
        assert.equal(data.length, 4);
        for (const entry of data) {
            assert.ok('Character Types' in entry, `${relPath} entry ${entry.Chi_Class} missing "Character Types"`);
            assert.equal('Character Type' in entry, false, `${relPath} entry ${entry.Chi_Class} still has "Character Type"`);
        }
    }
});

test('facetSwayPotencyTypes.json has non-overlapping Bold (16-20) and Monstrous (21-25) Boon ranges', () => {
    for (const relPath of [
        'src/t13ne/data/json/other/facetSwayPotencyTypes.json',
        'src/t13ne/data/json/sway/facetSwayPotencyTypes.json'
    ]) {
        const data = readJson(relPath);
        const bold = data.find(d => d.Type === 'Bold');
        const monstrous = data.find(d => d.Type === 'Monstrous');
        assert.ok(bold && monstrous);
        assert.match(bold.Rules, /Tapestry Boon of 16 to 20/);
        assert.match(monstrous.Rules, /Tapestry Boon of 21 to 25/);
    }
});

test('cardspreads.json includes logue spread (Weft Recoiling)', () => {
    const data = readJson('src/t13ne/data/cardspreads.json');
    const logue = data.spreads.find(s => s.id === 'logue');
    assert.ok(logue, 'logue spread should exist');
    assert.match(logue.name, /Weft Recoiling/);
    assert.equal(logue.numCards, 4);
    assert.equal(logue.cardPositions.length, 4);
});

test('t13ne-drama.js delegates DRAMA_TYPES, setTensionLevel, and rollDramaPool to T13CardPlayRules', () => {
    const drama = T13NE_Drama;
    assert.equal(drama.DRAMA_TYPES, DRAMA_TYPES_BY_ROLL);

    drama.setTensionLevel(3);
    assert.equal(drama.tensionLevel, 3);
    assert.equal(drama.latentLimit, getLatentLimitForTension(3));

    drama.dramaPool = [
        { type: 'Dramatic', source: 'A', fixedRoll: 4 },
        { type: 'Dramatic', source: 'B', fixedRoll: 4 }
    ];
    const triggered = drama.rollDramaPool();
    assert.ok(Array.isArray(triggered));
    assert.equal(triggered.length, 1);
    assert.equal(triggered[0].type, 'Prod');
    assert.equal(triggered[0].roll, 4);
    assert.equal(drama.dramaPool.length, 0);
});

test('t13ne-tests.js delegates rollDiceString, calculateChi, and getBoonFromValue to T13TestRules', () => {
    const tests = T13NE_Tests;
    assert.equal(tests.calculateChi(66, 'Banal'), calculateChi(66, 'Banal'));
    assert.equal(tests.calculateChi(15, 'Intrepid'), calculateChi(15, 'Intrepid'));
    assert.equal(tests.calculateChi(10, 'Bold'), calculateChi(10, 'Bold'));
    assert.equal(tests.getBoonFromValue(66), getBoonFromValue(66));

    const rolled = tests.rollDiceString('2d6+3');
    assert.ok(rolled >= 5 && rolled <= 15);
    assert.equal(tests.rollDiceString(''), 0);
});
