import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    WORMHOLE_RACERS_PACKAGE,
    WORMHOLE_RACERS_TECH_TREE,
    CORE_SCIFI_TROPES_BACKLOG,
    getWormholeProficiency,
    listWormholeProficiencies,
    getWormholeAnnex,
    listWormholeAnnexes,
    getSkillDerivedProficiencies,
    getTechTreeBranch,
    getUnlockableAnnexes,
    getPrerequisiteChain,
    verifyWormholeCatalogIntegrity
} from '../src/t13ne/games/wormhole-racers/WormholeRacersCatalog.js';
import { isSafeProficiencyId } from '../src/t13ne/modules/codex/ProficiencyIdentity.js';
import { validateProficiency } from '../src/t13ne/modules/codex/ProficiencyValidation.js';
import { normalizeT13Tags } from '../src/t13ne/modules/codex/T13TagTaxonomy.js';
import { calculateAnnexBoon, extractAnnexRoleFacets } from '../src/t13ne/modules/mechanics/T13AnnexRules.js';
import { importContentPackageJSON } from '../src/t13ne/modules/workbench/T13PackageManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CORE_PROFS_DIR = path.resolve(__dirname, '../src/t13ne/data/json/proficiencies/Profs');

async function loadCoreIds() {
    const inventory = JSON.parse(await fs.readFile(path.join(CORE_PROFS_DIR, 'bundles.json'), 'utf8'));
    const ids = new Set();
    for (const bundle of inventory.bundles) {
        const rel = bundle.path.replace(/^proficiencies\/Profs\//, '');
        const raw = JSON.parse(await fs.readFile(path.join(CORE_PROFS_DIR, rel), 'utf8'));
        for (const id of Object.keys(raw)) ids.add(String(id));
    }
    return ids;
}

test('Wormhole Racers package validates cleanly against all 3,899 Core Proficiency IDs', async () => {
    const coreIds = await loadCoreIds();
    assert.equal(coreIds.size, 3899);

    const integrity = verifyWormholeCatalogIntegrity(coreIds);
    assert.equal(integrity.valid, true, `Integrity errors: ${integrity.errors?.join('; ')}`);
    assert.equal(integrity.checksumOk, true);

    const reimported = importContentPackageJSON(JSON.stringify(WORMHOLE_RACERS_PACKAGE), { coreProficiencyIds: coreIds });
    assert.equal(reimported.ok, true, `Re-import errors: ${reimported.errors?.join('; ')}`);
});

test('Strict generic-vs-setting separation: 11 named Wormhole Racers races only; generic tropes in backlog', () => {
    const speciesProfs = listWormholeProficiencies({ category: 'species' });
    assert.equal(speciesProfs.length, 11);

    const profs = listWormholeProficiencies();
    assert.equal(profs.length, 136);
    for (const p of profs) {
        assert.ok(isSafeProficiencyId(p.id), `Unsafe ID: ${p.id}`);
        validateProficiency(p);
        const norm = normalizeT13Tags(p.prof.Tags);
        assert.ok(norm.genres.includes('sci-fi'), `${p.id} missing Sci-Fi genre`);
        assert.ok(norm.scopes.includes('game') || norm.scopes.includes('verse'), `${p.id} must have Game or Universal scope`);
        assert.ok(!norm.scopes.includes('omni'), `${p.id} must not be Omniversal`);
    }

    assert.ok(getWormholeProficiency('Kathorri'));
    assert.ok(getWormholeProficiency('Thf-Thf'));
    assert.ok(getWormholeProficiency('Draco'));
    assert.equal(getWormholeProficiency('Arachnoids'), null);
    assert.equal(getWormholeProficiency('Insectoids'), null);

    assert.ok(CORE_SCIFI_TROPES_BACKLOG.entries.length >= 30);
    assert.ok(CORE_SCIFI_TROPES_BACKLOG.entries.some(e => e.category === 'species' && e.name === 'Arachnoids'));
    assert.ok(CORE_SCIFI_TROPES_BACKLOG.entries.some(e => e.category === 'world' && e.name === 'Micro-G Asteroid Ports'));
    assert.ok(CORE_SCIFI_TROPES_BACKLOG.entries.some(e => e.category === 'technology' && e.name === 'Bio-Neural Conduits'));
});

test('Skills have canonical Names (no IDs) and generate Proficiencies in BOTH parent Facets', () => {
    const annexes = listWormholeAnnexes();
    assert.equal(annexes.length, 53);
    assert.equal(WORMHOLE_RACERS_TECH_TREE.branches.length, 7);

    for (const a of annexes) {
        assert.equal(a.id, undefined, `Annex '${a.name}' must not have a synthetic id`);
        const boon = calculateAnnexBoon(a, {});
        assert.ok(Number.isFinite(boon.boon) && boon.boon > 0, `Invalid boon for ${a.name}`);
        const roles = extractAnnexRoleFacets(a);
        assert.ok(roles.rootFacet && roles.channelFacet, `Missing root/channel for ${a.name}`);

        // Verify Skill-derived Proficiency exists in BOTH parent Facets
        const derived = getSkillDerivedProficiencies(a.name);
        assert.equal(derived.length, 1, `Expected 1 dual-facet Proficiency for ${a.name}`);
        const byRoot = listWormholeProficiencies({ derivedOnly: true, facet: roles.rootFacet });
        const byChannel = listWormholeProficiencies({ derivedOnly: true, facet: roles.channelFacet });
        assert.ok(byRoot.some(p => p.prof.Name[0] === a.name), `${a.name} missing from root facet ${roles.rootFacet}`);
        assert.ok(byChannel.some(p => p.prof.Name[0] === a.name), `${a.name} missing from channel facet ${roles.channelFacet}`);
    }

    const branch = getTechTreeBranch('vortex-propulsion');
    assert.ok(branch && branch.nodes.length >= 8);

    const unlockedT1 = getUnlockableAnnexes(['Engine', 'Subspace Vortex Drives'], []);
    assert.ok(unlockedT1.some(a => a.name === 'Harmonic Vortex Ignition'));

    const chain = getPrerequisiteChain('Galactic Formula Sovereign');
    assert.ok(chain.some(a => a.name === 'Galactic Formula Apex Ace'));
    assert.ok(chain.some(a => a.name === 'Founder Cup Team Principal'));
    assert.ok(getWormholeAnnex('First-Tier Harmonic Ascendant'));
});
