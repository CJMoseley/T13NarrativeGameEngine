import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FACETS } from '../src/t13ne/modules/codex/CodexData.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const curatedPath = path.join(repoRoot, 'src/t13ne/data/json/annexes/curated_skills.json');

const USER_EXACT_ROOT_ALLOWLIST = new Set(['Politics', 'Persuasive', 'Range']);
const USER_EXACT_CHAN_ALLOWLIST = new Set(['Zealot', 'Thoughts', 'Trade', 'Aiming']);

test('curated_skills.json has >= 60 unique skills with valid canonical Facet indices, initials, and Annex texts', () => {
    const skills = JSON.parse(fs.readFileSync(curatedPath, 'utf8'));
    assert.ok(Array.isArray(skills));
    assert.ok(skills.length >= 60, `Expected >= 60 curated skills, got ${skills.length}`);

    const names = new Set();
    for (const s of skills) {
        assert.ok(s.id && s.name && s.description, `Missing fields on ${JSON.stringify(s)}`);
        assert.ok(!names.has(s.name), `Duplicate curated skill name: ${s.name}`);
        names.add(s.name);

        const rootFacet = FACETS[Number(s.tags?.facets?.[0])];
        const chanFacet = FACETS[Number(s.tags?.facets?.[1])];
        assert.ok(rootFacet, `Invalid root facet index on ${s.name}`);
        assert.ok(chanFacet, `Invalid channel facet index on ${s.name}`);
        assert.equal(s.root.facet, rootFacet.FacetName);
        assert.equal(s.root.initial, rootFacet.FacetInitial);
        assert.equal(s.channel.facet, chanFacet.FacetName);
        assert.equal(s.channel.initial, chanFacet.FacetInitial);

        if (!USER_EXACT_ROOT_ALLOWLIST.has(s.root.name)) {
            assert.ok(
                String(rootFacet.Annex_Root_Text || '').toLowerCase().includes(s.root.name.toLowerCase()),
                `${s.name}: root "${s.root.name}" not found in ${rootFacet.FacetName} Annex_Root_Text`
            );
        }
        if (!USER_EXACT_CHAN_ALLOWLIST.has(s.channel.name)) {
            assert.ok(
                String(chanFacet.Annex_Channel_Text || '').toLowerCase().includes(s.channel.name.toLowerCase()),
                `${s.name}: channel "${s.channel.name}" not found in ${chanFacet.FacetName} Annex_Channel_Text`
            );
        }
    }
});

test('user-verified skills match canonical Root + Channel Facet pairs', () => {
    const skills = JSON.parse(fs.readFileSync(curatedPath, 'utf8'));
    const byName = new Map(skills.map(s => [s.name, s]));

    assert.equal(byName.get('Revolution')?.root.initial, 'D');
    assert.equal(byName.get('Revolution')?.channel.initial, 'Z');
    assert.equal(byName.get('Telepathy')?.root.initial, 'Y');
    assert.equal(byName.get('Telepathy')?.channel.initial, 'Q');
    assert.equal(byName.get('Empathic Contact')?.root.initial, 'Y');
    assert.equal(byName.get('Empathic Contact')?.channel.initial, 'A');
    assert.equal(byName.get('Sabotage')?.root.initial, 'S');
    assert.equal(byName.get('Sabotage')?.channel.initial, 'C');
    assert.equal(byName.get('Marketing')?.root.initial, 'A');
    assert.equal(byName.get('Marketing')?.channel.initial, 'B');
    assert.equal(byName.get('Innovation')?.root.initial, 'K');
    assert.equal(byName.get('Innovation')?.channel.initial, 'C');
    assert.equal(byName.get('Engineering')?.root.initial, 'O');
    assert.equal(byName.get('Engineering')?.channel.initial, 'C');
    assert.equal(byName.get('Investigation')?.root.initial, 'E');
    assert.equal(byName.get('Investigation')?.channel.initial, 'K');
    assert.equal(byName.get('Seamanship')?.root.initial, 'F');
    assert.equal(byName.get('Athletics')?.root.initial, 'T');
    assert.equal(byName.get('Athletics')?.channel.initial, 'T');
    assert.equal(byName.get('Acrobatics')?.root.initial, 'N');
    assert.equal(byName.get('Acrobatics')?.channel.initial, 'Z');
    assert.equal(byName.get('Performance')?.root.initial, 'C');
    assert.equal(byName.get('Performance')?.channel.initial, 'J');
    assert.equal(byName.get('Fencing')?.root.initial, 'Z');
    assert.equal(byName.get('Marksmanship')?.root.name, 'Range');
    assert.equal(byName.get('Marksmanship')?.channel.name, 'Aiming');
    for (const combat of ['Fencing', 'Marksmanship', 'Brawling', 'Tactics']) {
        assert.equal(byName.get(combat)?.channel.initial, 'T', `${combat} must channel through Trial`);
    }
});
