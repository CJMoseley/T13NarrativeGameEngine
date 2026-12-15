import test from 'node:test';
import assert from 'node:assert/strict';
import { unwrapProficiency } from '../src/t13ne/modules/codex/ProficiencyNormalizer.js';
import { Knot, Annex, SuperKnot, TIE } from '../src/t13ne/modules/mechanics/t13ne-knots.js';

function createMockCodexLoader(initial = []) {
    const store = new Map(initial.map(rec => [String(rec.id), rec]));
    let nextId = 1000;
    return {
        store,
        async getProficiency(id) {
            return store.get(String(id)) || null;
        },
        async createProficiency(data) {
            const id = String(nextId++);
            store.set(id, { id, ...data });
            return id;
        },
        async updateProficiency(id, patch) {
            const existing = store.get(String(id)) || {};
            store.set(String(id), { ...existing, ...patch });
            return true;
        }
    };
}

test('unwrapProficiency normalizes wrapped Core and flat records with String(id)', () => {
    const wrapped = unwrapProficiency({
        id: 42,
        prof: { Name: 'Blade', Description: 'Sharp', Tags: { facets: ['Body'] } }
    });
    assert.equal(wrapped.id, '42');
    assert.equal(wrapped.Name, 'Blade');
    assert.equal(wrapped.Description, 'Sharp');
    assert.deepEqual(wrapped.Tags, { facets: ['Body'] });

    const flat = unwrapProficiency({
        id: 7,
        Name: 'Spark',
        Description: 'Arc',
        Tags: { facets: ['Mind'] }
    });
    assert.equal(flat.id, '7');
    assert.equal(flat.Name, 'Spark');
    assert.equal(unwrapProficiency(null), null);
});

test('Knot normalizes profId Map keys to String(profId)', () => {
    const knot = new Knot([{ profId: 101, knot: TIE.ROOT }]);
    assert.equal(knot.get('101'), TIE.ROOT);
    assert.equal(knot.get(101), TIE.ROOT);
    assert.deepEqual(knot.getTiedProficiencies(), ['101']);

    const restored = Knot.deserialize([[202, TIE.CHANNEL]]);
    assert.equal(restored.get('202'), TIE.CHANNEL);
});

test('KnotWork defaults tags.facets to [] instead of ["All Facets"]', () => {
    const codex = createMockCodexLoader();
    const annex = new Annex(codex, { name: 'Empty', proficiencies: [] });
    assert.deepEqual(annex.tags.facets, []);
});

test('Annex.create restores proficiencies and type from sourceAnnex', () => {
    const codex = createMockCodexLoader();
    const restored = Annex.create(codex, {
        Name: 'Shadow Step',
        sourceAnnex: {
            name: 'Shadow Step',
            type: 'Skill',
            proficiencies: [
                ['10', TIE.ROOT | TIE.THREAD],
                ['20', TIE.CHANNEL | TIE.THREAD]
            ]
        }
    });
    assert.equal(restored.annexType, 'Skill');
    assert.deepEqual(restored.knot.getTiedProficiencies(), ['10', '20']);
});

test('Skill saveAsProficiency synthesizes dual-parent-Facet [rootFacet, channelFacet]', async () => {
    const codex = createMockCodexLoader([
        { id: 1, prof: { Name: 'Iron', Tags: { facets: ['Body'] } } },
        { id: 2, prof: { Name: 'Focus', Tags: { facets: ['Mind'] } } }
    ]);
    const skill = new Annex(codex, {
        name: 'Iron Focus',
        proficiencies: [
            { profId: 1, knot: TIE.ROOT | TIE.THREAD },
            { profId: 2, knot: TIE.CHANNEL | TIE.THREAD }
        ]
    });
    assert.equal(skill.annexType, 'Skill');
    const newId = await skill.saveAsProficiency();
    const saved = unwrapProficiency(await codex.getProficiency(newId));
    assert.deepEqual(saved.tags.facets, ['Body', 'Mind']);
});

test('SuperKnot.saveAsProficiency serializes descendants cleanly', async () => {
    const codex = createMockCodexLoader();
    const child = new SuperKnot(codex, { name: 'Child' });
    const parent = new SuperKnot(codex, { name: 'Parent', descendants: [child] });
    const parentId = await parent.saveAsProficiency();
    const saved = await codex.getProficiency(parentId);
    assert.equal(saved.sourceSuperKnot.descendants.length, 1);
    assert.equal(saved.sourceSuperKnot.descendants[0].name, 'Child');
    assert.ok(child.proficiencyId);
});
