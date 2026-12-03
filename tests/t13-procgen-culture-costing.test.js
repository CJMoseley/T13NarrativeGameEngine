import test from 'node:test';
import assert from 'node:assert/strict';

import { costDescendant, resolveSettingTechniques, techniqueChi, canCultureMakeWithPotency, getMagicTier, PROTOTYPE_MIN_CHI } from '../src/t13ne/procgen/sway/SwayCosting.js';
import { createCultureProfile } from '../src/t13ne/procgen/culture/CultureProfile.js';
import { explainMaterial, deriveWorldSupply } from '../src/t13ne/procgen/culture/MaterialCatalog.js';
import T13Boons from '../src/t13ne/modules/mechanics/t13ne-boon.js';

const world = { type: 'Terrestrial', biosphere: 'Complex Life', treeDensity: 0.7, resources: ['Iron', 'Copper', 'Tin'] };
const alchemical = (culture) => culture.materials.filter(id => /ium$|chalcum$/.test(id));

test('Descendant costing applies exactly one Commonality/State/Age modifier, the one that raises the price most', () => {
    const both = costDescendant({ type: 'Weapon', annexChi: 4, commonality: 'Uncommon', age: 'Ancient' });
    assert.equal(both.modifier.kind, 'commonality');
    assert.equal(both.chi, both.baseChi * 2);

    const forced = costDescendant({ type: 'Weapon', annexChi: 4, commonality: 'Uncommon', age: 'Ancient', priority: 'age' });
    assert.equal(forced.modifier.kind, 'age');
    assert.ok(forced.chi < both.chi);

    const place = costDescendant({ type: 'Location', age: 'Brand New' });
    assert.equal(place.modifier, null, 'Age never applies to Locations');
});

test('Prototypes are Unique (Yarn) and cost at least the Invention / Discovery Activity, unless the Referee sets another floor', () => {
    assert.equal(PROTOTYPE_MIN_CHI, 101);
    const proto = costDescendant({ type: 'Item', annexChi: 3, prototype: true });
    assert.equal(proto.chi, PROTOTYPE_MIN_CHI);
    assert.equal(proto.currency, 'Yarn');
    assert.ok(proto.baseChi < PROTOTYPE_MIN_CHI);
    assert.equal(costDescendant({ type: 'Item', prototype: true, prototypeMinChi: 40 }).chi, 40);
});

test('collective Values pool through the existing Boon addition (2 x Boon 13 = Boon 21)', () => {
    assert.equal(T13Boons.addBoons(13, 13), 21);
});

test('era and genre give default techniques; technology and magic are one list', () => {
    const stone = resolveSettingTechniques({ eras: ['stone-age'] });
    assert.ok(stone.includes('Farming') && !stone.includes('Primitive Chemistry'));
    const highFantasy = resolveSettingTechniques({ eras: ['medieval'], genres: ['high-fantasy'] });
    assert.ok(highFantasy.includes('Mechanics') && highFantasy.includes('Transmutation'));
    assert.equal(techniqueChi('Transmutation'), 30);
});

test('a culture only works materials its world supplies and its techniques allow', () => {
    const stoneAge = createCultureProfile({ name: 'Stone', world, eras: ['stone-age'] });
    assert.ok(stoneAge.materials.includes('flint'));
    assert.ok(!stoneAge.materials.some(id => ['bronze', 'iron', 'steel'].includes(id)));

    const medieval = createCultureProfile({ name: 'Med', world, eras: ['medieval'] });
    assert.ok(medieval.materials.includes('steel'));
    assert.equal(alchemical(medieval).length, 0);

    const noIron = createCultureProfile({ name: 'NoIron', world: { ...world, resources: ['Copper', 'Tin'] }, eras: ['medieval'] });
    assert.ok(!noIron.materials.includes('steel'));
    assert.match(explainMaterial('steel', deriveWorldSupply({ ...world, resources: ['Copper'] }), ['Mechanics']).reasons.join(), /iron/);

    const noMechanics = createCultureProfile({ name: 'NoMech', world, eras: ['stone-age'], techniques: ['Primitive Chemistry'] });
    assert.ok(noMechanics.materials.includes('iron') && !noMechanics.materials.includes('steel'));
});

test('alchemical metals need Transmutation, which a culture can add or lower the cost of', () => {
    const base = createCultureProfile({ name: 'A', world, eras: ['medieval'] });
    assert.equal(alchemical(base).length, 0);
    const mages = createCultureProfile({ name: 'B', world, eras: ['medieval'], techniques: ['Transmutation'], techniqueChi: { Transmutation: 11 } });
    assert.equal(alchemical(mages).length, 9);
    assert.equal(mages.techniqueChi.Transmutation, 11);
    assert.equal(base.techniqueChi.Mechanics, techniqueChi('Mechanics'));
});

test('cultural design is deterministic and Facet-driven', () => {
    const spec = { name: 'Ashkar', world, eras: ['bronze-age'], facets: { Trial: 30, Rook: 20 } };
    const a = createCultureProfile(spec);
    assert.deepEqual(a.axes, createCultureProfile(spec).axes);
    const monks = createCultureProfile({ ...spec, name: 'Quillan', facets: { Quiet: 30, Orthodox: 22, Trial: 4 } });
    assert.ok(a.axes.martial > monks.axes.martial);
    assert.ok(monks.axes.austerity > a.axes.austerity);
});

test('unknown technique names are rejected so typos surface', () => {
    assert.throws(() => createCultureProfile({ techniques: ['Steelworking'] }), /unknown technique/);
});

test('Alchemical Tones stays in sway_magic.json while all alchemical metals gate on Transmutation', () => {
    const tones = getMagicTier('Alchemical Tones');
    assert.ok(tones && tones.chi === 30);
    const tonesOnly = createCultureProfile({ name: 'TonesOnly', world, eras: ['medieval'], techniques: ['Alchemical Tones'] });
    assert.equal(alchemical(tonesOnly).length, 0);
});

test('Facet potency sets Difficulty column and gates techniques while Commonality quotes purchase currency', () => {
    const culture = createCultureProfile({
        name: 'Artificers',
        world: { ...world, resources: [...world.resources, 'Titanium', 'Quartz', 'Hydrocarbons'] },
        eras: ['human-space'],
        genres: ['sci-fi'],
        potency: { Trial: 'Banal', Rook: 'Bold', Craft: 'Twisted' }
    });
    const weaponCost = costDescendant({ type: 'Weapon', annexChi: 4, commonality: 'Uncommon', culture });
    assert.equal(weaponCost.currency, 'Chi');
    assert.equal(weaponCost.difficulty.potency, 'Banal');
    assert.equal(weaponCost.difficulty.column, 'banal');
    assert.ok(weaponCost.difficulty.value > weaponCost.chi);

    const highTechGate = canCultureMakeWithPotency(culture, { type: 'Weapon', requiredTechniques: ['Force-fields'] });
    assert.equal(highTechGate.allowed, false, 'Trial Banal potency (max 14 Chi) blocks Force-fields (32 Chi)');
    const armourGate = canCultureMakeWithPotency(culture, { type: 'Armour', requiredTechniques: ['Force-fields'] });
    assert.equal(armourGate.allowed, true, 'Rook Bold potency (max 83 Chi) allows Force-fields (32 Chi)');
});
