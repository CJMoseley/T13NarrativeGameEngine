import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { Character } from '../src/t13ne/modules/characters/t13ne-chars.js';
import { Descendant } from '../src/t13ne/modules/characters/t13ne-descendants.js';
import { T13Location } from '../src/t13ne/modules/world/t13ne-locations.js';

const cards = JSON.parse(
    readFileSync(new URL('../src/t13ne/data/cards/cards.json', import.meta.url), 'utf8')
);

const codexLoader = {};

test('Character, Descendant, and T13Location default significator to null', () => {
    const char = new Character(codexLoader, { name: 'Aria' });
    const desc = new Descendant(codexLoader, { name: 'Sunblade' });
    const loc = new T13Location(codexLoader, { name: 'Sunken Keep' });

    assert.equal(char.significator, null);
    assert.equal(char.getSignificator(), null);
    assert.equal(desc.significator, null);
    assert.equal(desc.getSignificator(), null);
    assert.equal(loc.significator, null);
    assert.equal(loc.getSignificator(), null);
});

test('setSignificator extracts canonical Yarn.Significator metadata from card name or card object', () => {
    const char = new Character(codexLoader, { name: 'Aria' });
    const desc = new Descendant(codexLoader, { name: 'Sunblade' });
    const loc = new T13Location(codexLoader, { name: 'Sunken Keep' });

    const byName = char.setSignificator('The Ambition');
    assert.equal(byName.yarnName, 'The Ambition');
    assert.equal(byName.card, 'Ace');
    assert.equal(byName.iconSuit, '♦');
    assert.ok(byName.significator.Plot.includes('Rags-To-Riches'));
    assert.ok(byName.significator.Character.includes('Ambitions'));
    assert.ok(byName.significator.Diegetic_Character);

    const rawCard = cards[1];
    const byObject = desc.setSignificator(rawCard);
    assert.equal(byObject.yarnName, rawCard.Yarn.Yarn_Name);
    assert.deepEqual(byObject.significator, rawCard.Yarn.Significator);

    const customSpec = loc.setSignificator({
        yarnName: 'Custom Omen',
        significator: { Scene: 'A quiet crossroads.', Side: 'Watchful' }
    });
    assert.equal(customSpec.yarnName, 'Custom Omen');
    assert.equal(customSpec.significator.Scene, 'A quiet crossroads.');
});

test('getSignificator returns defensive clone and clearSignificator resets to null', () => {
    const char = new Character(codexLoader, { name: 'Aria' });
    char.setSignificator('The Ambition');

    const snapshot = char.getSignificator();
    snapshot.significator.Plot = 'MUTATED';
    assert.notEqual(char.getSignificator().significator.Plot, 'MUTATED');

    assert.equal(char.clearSignificator(), null);
    assert.equal(char.significator, null);
    assert.equal(char.getSignificator(), null);
});

test('Lossless serialization and restoration of significator on Character, Descendant, and T13Location', () => {
    const char = new Character(codexLoader, { name: 'Aria' });
    char.setSignificator('The Ambition');
    const charSerialized = char.serialize();
    const charRestored = new Character(codexLoader, charSerialized);
    assert.deepEqual(charRestored.getSignificator(), char.getSignificator());

    const desc = new Descendant(codexLoader, { name: 'Sunblade', incarna: 'Zeal' });
    desc.setSignificator(cards[2]);
    const descSerialized = desc.serialize();
    const descRestored = new Descendant(codexLoader, descSerialized);
    assert.deepEqual(descRestored.getSignificator(), desc.getSignificator());

    const loc = new T13Location(codexLoader, { name: 'Sunken Keep', size: 12 });
    loc.setSignificator(cards[3]);
    const locSerialized = loc.serialize();
    const locRestored = new T13Location(codexLoader, locSerialized);
    assert.deepEqual(locRestored.getSignificator(), loc.getSignificator());
});
