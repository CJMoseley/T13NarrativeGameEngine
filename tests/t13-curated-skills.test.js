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

test('curated_skills.json has >= 60 unique skills with valid canonical Facet indices and initials', () => {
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
});
