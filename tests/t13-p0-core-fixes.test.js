import test from 'node:test';
import assert from 'node:assert/strict';

import { buildStandardSessionDeck } from '../src/t13ne/modules/systems/T13SessionRules.js';
import { SeededRNG } from '../src/t13ne/modules/characters/t13ne-chars.js';
import { Archetype } from '../src/t13ne/modules/characters/npcs/t13ne-archetypes.js';
import CharacterArc from '../src/t13ne/modules/characters/t13ne-CharacterArc.js';
import T13Sway from '../src/t13ne/modules/mechanics/t13ne-sway.js';
import { costDescendant } from '../src/t13ne/procgen/sway/SwayCosting.js';

test('buildStandardSessionDeck hydrates card data from cards.json and names Red/Black Jokers', () => {
    const deck = buildStandardSessionDeck(1);
    assert.equal(deck.length, 54);

    const aceDiamonds = deck.find(c => c.suit === 'Diamonds' && c.pips === 14);
    assert.ok(aceDiamonds);
    assert.ok(aceDiamonds.data, 'Ace of Diamonds should have hydrated data');
    assert.equal(aceDiamonds.data.Card, 'Ace');

    const redJoker = deck.find(c => c.name === 'Red Joker');
    const blackJoker = deck.find(c => c.name === 'Black Joker');
    assert.ok(redJoker, 'Red Joker should exist');
    assert.ok(blackJoker, 'Black Joker should exist');
});

test('SeededRNG is exported from t13ne-chars.js and Archetype imports cleanly', () => {
    const rng = new SeededRNG(12345);
    assert.equal(typeof rng.next, 'function');
    assert.equal(typeof Archetype.generate, 'function');
});

test('CharacterArc.setAndApplyPitch sets pitch and returns indexed effect', async () => {
    const target = {
        arcs: [
            { id: 'arc-1', pitch: 0, effects: [{ name: 'Eff0' }, { name: 'Eff1' }] }
        ]
    };
    const res = await CharacterArc.setAndApplyPitch(target, 'arc-1', 3, 1);
    assert.equal(res.success, true);
    assert.equal(target.arcs[0].pitch, 3);
    assert.deepEqual(res.effect, { name: 'Eff1' });
});

test('getSizeDescription reads from sway_sizes.json and sway_durations.json', () => {
    const loc = T13Sway.getSizeDescription(0, 'Chi', 'Location');
    assert.equal(loc, 'A single smaller individual or point target.');

    const dur = T13Sway.getSizeDescription(0, 'Chi', 'Extend_Duration');
    assert.equal(dur, 'Instant');
});

test('SwayCosting Ubiquitous, Everyday, and Unique pay baseChi directly', () => {
    const ubiq = costDescendant({ type: 'Skill', commonality: 'Ubiquitous' });
    assert.equal(ubiq.amount, ubiq.chi);
    assert.equal(ubiq.currency, 'Banal Tao Sway');

    const every = costDescendant({ type: 'Skill', commonality: 'Everyday' });
    assert.equal(every.amount, every.chi);
    assert.equal(every.currency, 'Intrepid Facet Sway');

    const uniq = costDescendant({ type: 'Skill', commonality: 'Unique' });
    assert.equal(uniq.amount, uniq.chi);
    assert.equal(uniq.currency, 'Yarn');
});
