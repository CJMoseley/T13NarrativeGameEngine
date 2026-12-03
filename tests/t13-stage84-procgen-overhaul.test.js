import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { createCultureProfile } from '../src/t13ne/procgen/culture/CultureProfile.js';
import { createTechniqueAnnex, extractTechniquesFromEntity } from '../src/t13ne/procgen/culture/TechniqueAnnexes.js';
import { createSpeciesDescendant } from '../src/t13ne/modules/characters/T13SpeciesDescendant.js';
import {
    CREATION_ORDEAL_SHAPES,
    CREATION_ORDEAL_LAYOUTS,
    buildCreationOrdeal,
    buildCreationFailureOutcome,
    poolCollectiveBoons
} from '../src/t13ne/procgen/sway/CreationOrdeal.js';
import { T13Session } from '../src/t13ne/modules/systems/T13Session.js';
import { SKIN_KINDS, createMaterialSkin, createMaterialSkinTexture, clearMaterialSkinCache } from '../src/t13ne/procgen/skin/MaterialSkins.js';
import { PROP_CATALOG, PROP_IDS, listPropCatalog, resolveCulturalPropSpec } from '../src/t13ne/procgen/props/PropCatalog.js';
import { buildCulturalPropLOD } from '../src/t13ne/procgen/props/PropMeshBuilder.js';
import { buildUHPPPropMesh, buildUHPPPropLOD } from '../src/t13ne/procgen/uhpp/UHPPPropBuilder.js';
import { buildComponentBrochureMesh, createScrapyardComponent } from '../src/t13ne/procgen/ships/ComponentBrochureGenerator.js';
import { countTriangles, getLevelObject } from '../src/t13ne/procgen/lod/LODPolicy.js';
import { PlanetSurfaceGenerator } from '../src/t13ne/procgen/planet/PlanetSurfaceGenerator.js';
import { PlanetSurfaceEnvironment } from '../src/t13ne/procgen/planet/PlanetSurfaceEnvironment.js';
import { generateSettlementLayout } from '../src/t13ne/procgen/planet/LocationLayoutGenerator.js';
import { PlanetaryRenderer } from '../src/t13ne/rendering/PlanetaryRenderer.js';
import { ShipAssembler } from '../src/t13ne/core/ship/ShipAssembler.js';

const richWorld = {
    type: 'Terrestrial',
    biosphere: 'Complex Life',
    treeDensity: 0.75,
    resources: ['Iron', 'Copper', 'Tin', 'Titanium', 'Quartz', 'Hydrocarbons', 'Gold']
};

test('8.4 Techniques as Annexes flow from Species, social Descendant, Pacts & Characters into CultureProfile', () => {
    const guildPact = {
        name: 'Voidwright Pact',
        descendantType: 'Pact',
        masterAnnex: createTechniqueAnnex('Voidcraft', ['Microelectronics', 'Coherence'], {
            facet: 'Craft',
            chiOverrides: { Coherence: 12 },
            source: 'pact'
        })
    };
    const species = createSpeciesDescendant({
        name: 'Aetherian',
        incarna: 'Key',
        techniqueAnnexes: [createTechniqueAnnex('Innate Lore', ['Telepathy'], { facet: 'Wyrd', source: 'species' })],
        socialDescendant: guildPact
    });

    const culture = createCultureProfile({
        name: 'Aetherian Conclave',
        world: richWorld,
        eras: ['medieval'],
        species
    });

    assert.ok(culture.techniques.includes('Telepathy'));
    assert.ok(culture.techniques.includes('Microelectronics'));
    assert.ok(culture.techniques.includes('Coherence'));
    assert.equal(culture.techniqueChi.Coherence, 12);
    assert.ok(culture.techniqueAnnexes.length === 2);
    assert.ok(culture.techniqueAnnexes.every(a => Array.isArray(a.proficiencies) && a.proficiencies.length > 0));
    assert.ok(extractTechniquesFromEntity(species).techniques.includes('Telepathy'));
});

test('8.4 CreationOrdeal supports all shapes/layouts, Knacks, Fumble outcomes & T13Session Ordeal:Start', () => {
    for (const shape of Object.keys(CREATION_ORDEAL_SHAPES)) {
        assert.ok(CREATION_ORDEAL_SHAPES[shape].length >= 5);
    }
    assert.deepEqual([...CREATION_ORDEAL_LAYOUTS], ['Railroad', 'Forking', 'Pyramid']);

    const protoOrdeal = buildCreationOrdeal({
        descendant: { id: 'wormhole-core', name: 'Experimental Vortex Core', type: 'Item', annexChi: 6, prototype: true },
        participants: ['eng-1', 'pilot-1', 'nav-1'],
        layout: 'Pyramid',
        knacksSpent: 4,
        knackPotency: 'Bold'
    });
    assert.equal(protoOrdeal.shape, 'scientific-method');
    assert.equal(protoOrdeal.layout, 'Pyramid');
    assert.equal(protoOrdeal.boonsPooled, false);
    assert.equal(protoOrdeal.knacks.reduction, 8);
    assert.equal(protoOrdeal.effectiveDifficulty, Math.max(2, protoOrdeal.wholeDifficulty - 8));
    assert.equal(protoOrdeal.stages.reduce((s, st) => s + st.difficulty, 0), protoOrdeal.effectiveDifficulty);
    assert.equal(protoOrdeal.payload.type, 'Descendant Creation');
    assert.deepEqual(protoOrdeal.payload.participants, ['eng-1', 'pilot-1', 'nav-1']);

    const fumbleOutcome = buildCreationFailureOutcome({ facet: 'Craft', isFumble: true, stageIndex: 2, stageName: 'Build prototype' });
    assert.equal(fumbleOutcome.kind, 'fumble');
    assert.match(fumbleOutcome.title, /Junk/i);
    assert.equal(fumbleOutcome.woundApplied, true);
    assert.equal(fumbleOutcome.costReduced, false);

    assert.equal(poolCollectiveBoons([13, 13]), 21);

    const session = new T13Session({ sessionId: 'creation-test', seed: 'c-seed' });
    session.dispatch({ id: 'j1', sessionId: session.sessionId, type: 'Session:Join', actorId: 'referee', payload: { actorId: 'eng-1', role: 'player' } });
    session.dispatch({ id: 'j2', sessionId: session.sessionId, type: 'Session:Join', actorId: 'referee', payload: { actorId: 'pilot-1', role: 'player' } });
    session.dispatch({ id: 'j3', sessionId: session.sessionId, type: 'Session:Join', actorId: 'referee', payload: { actorId: 'nav-1', role: 'player' } });
    const res = session.dispatch({ id: 'ordeal-1', sessionId: session.sessionId, type: protoOrdeal.command, actorId: 'referee', payload: protoOrdeal.payload });
    assert.equal(res.ok, true);
    const proj = session.getProjection({ role: 'referee' });
    assert.equal(proj.table.activeOrdeal.type, 'Descendant Creation');
    assert.equal(proj.table.activeOrdeal.stages.length, protoOrdeal.stages.length);
});

test('8.4 MaterialSkins synthesizes deterministic MeshLambertMaterial textures across all 11 skin kinds', () => {
    clearMaterialSkinCache();
    const culture = createCultureProfile({ name: 'Skinned', world: richWorld, eras: ['medieval'], facets: { Craft: 24 } });

    for (const kind of SKIN_KINDS) {
        const texA = createMaterialSkinTexture({ skinKind: kind, culture, texSize: 16, seed: 'mat-test' });
        const texB = createMaterialSkinTexture({ skinKind: kind, culture, texSize: 16, seed: 'mat-test' });
        assert.equal(texA, texB, `cached deterministic texture for ${kind}`);
        assert.equal(texA.image.width, 16);
        assert.equal(texA.image.height, 16);

        const mat = createMaterialSkin({ skinKind: kind, culture, texSize: 16, seed: 'mat-test', corrosion: 0.4 });
        assert.equal(mat.type, 'MeshLambertMaterial');
        assert.equal(mat.userData.materialSkin.skinKind, kind);
    }
});

test('8.4 PropCatalog & PropMeshBuilder generate tagged cultural props with 4-level PS1/PS2 LODs', () => {
    const sciFiCulture = createCultureProfile({
        name: 'Orbital League',
        world: richWorld,
        eras: ['human-space'],
        genres: ['sci-fi'],
        facets: { Trial: 26, Craft: 22, Key: 20 },
        potency: { Trial: 'Bold', Rook: 'Bold', Craft: 'Bold', Phoenix: 'Bold', Key: 'Bold', Burden: 'Bold', Wyrd: 'Bold', Awe: 'Bold' }
    });
    const stoneCulture = createCultureProfile({
        name: 'Flint Clans',
        world: richWorld,
        eras: ['stone-age'],
        facets: { Nature: 24 }
    });

    assert.ok(PROP_IDS.length >= 19);
    const sciFiProps = listPropCatalog({ genre: 'sci-fi' });
    assert.ok(sciFiProps.some(p => p.id === 'laser_gun'));
    assert.ok(sciFiProps.some(p => p.id === 'space_suit'));

    for (const propId of PROP_IDS) {
        const { lod, spec } = buildCulturalPropLOD(propId, sciFiCulture);
        assert.equal(lod.userData.lod.levels, 4, `${propId} should have 4 LOD levels`);
        const tris = lod.userData.lod.triangles;
        assert.ok(tris[0] > 0 && tris[0] <= 250, `${propId} LOD0 (${tris[0]}) within PS1/PS2 budget`);
        for (let i = 1; i < tris.length; i++) {
            assert.ok(tris[i] <= tris[i - 1], `${propId} LOD${i} (${tris[i]}) <= LOD${i - 1} (${tris[i - 1]})`);
        }
        assert.ok(spec.creationOrdeal.payload.numStages >= 5);
        getLevelObject(lod, 0).traverse(node => {
            if (node.isMesh) assert.equal(node.material.type, 'MeshLambertMaterial');
        });
    }

    const stoneLaser = resolveCulturalPropSpec('laser_gun', stoneCulture);
    assert.equal(stoneLaser.allowed, false);
    const stoneSpear = resolveCulturalPropSpec('spear', stoneCulture);
    assert.equal(stoneSpear.allowed, true);
    assert.ok(['flint', 'obsidian', 'bone', 'wood'].includes(stoneSpear.materials.primary));

    // UHPPPropBuilder & ComponentBrochureGenerator integration
    const uhppSword = buildUHPPPropMesh({ propType: 'sword', culture: sciFiCulture });
    assert.equal(uhppSword.userData.uhppProp.propType, 'sword');
    assert.ok(countTriangles(uhppSword) <= 250);
    const uhppLod = buildUHPPPropLOD({ propType: 'laser_gun', culture: sciFiCulture });
    assert.equal(uhppLod.levels.length, 4);

    const scrap = createScrapyardComponent({ id: 'eng-1', name: 'Test Thruster', usage: 'vortex-drive', wealthSway: 12 }, { seed: 'scrap-84' });
    const brochureLod = buildComponentBrochureMesh({ ...scrap, culture: sciFiCulture });
    assert.equal(brochureLod.userData.lod.levels, 4);
    assert.ok(brochureLod.children.length > 1);
});

test('8.4 LocationLayoutGenerator WFC+fBm, PlanetaryRenderer instancing/LOD & ShipAssembler LODPolicy work deterministically', () => {
    const culture = createCultureProfile({
        name: 'Highland Builders',
        world: richWorld,
        eras: ['medieval'],
        facets: { Yonder: 22, Burden: 20, Nature: 18 }
    });
    const terrainGen = new PlanetSurfaceGenerator({ name: 'Kestrel', seed: 'wfc-kestrel', type: 'Terrestrial', biosphere: 'Complex Life' });
    const layoutA = generateSettlementLayout({ x: 20, z: -15 }, terrainGen, { culture, gridSize: 9, cellSize: 10 });
    const layoutB = generateSettlementLayout({ x: 20, z: -15 }, terrainGen, { culture, gridSize: 9, cellSize: 10 });
    assert.deepEqual(layoutA.tiles, layoutB.tiles);
    assert.ok(layoutA.streets.length >= 1);
    assert.ok(layoutA.buildings.length >= 1);

    const env = new PlanetSurfaceEnvironment({
        name: 'Kestrel Reach',
        seed: 'kestrel-reach',
        seeds: [0.13, 0.37, 0.61, 0.89],
        type: 'Terrestrial',
        biosphere: 'Complex Life',
        population: 250000,
        culture
    });
    assert.ok(env.settlementLayouts.length >= 1);
    assert.ok(env.denseFoliage.length >= 1);

    const scene = new THREE.Scene();
    const renderer = new PlanetaryRenderer(scene);
    renderer.render(env);

    const vegGroup = renderer.root.getObjectByName('procedural-vegetation');
    let instancedFloraCount = 0;
    vegGroup.traverse(obj => { if (obj.isInstancedMesh) instancedFloraCount += 1; });
    assert.ok(instancedFloraCount >= 1, 'flora uses THREE.InstancedMesh');

    const bldgGroup = renderer.root.getObjectByName('procedural-buildings');
    assert.ok(bldgGroup.children.some(child => child.isLOD && child.userData.lod?.levels === 4), 'buildings use LODPolicy THREE.LOD');
    assert.ok(renderer.root.getObjectByName('procedural-paths'), 'settlement paths rendered');
    renderer.dispose();

    // ShipAssembler.buildShipLOD routes through LODPolicy
    const assembler = new ShipAssembler(null, null, null, null, null);
    const mockShip = new THREE.Group();
    mockShip.name = 'test-hull-ship';
    mockShip.add(new THREE.Mesh(new THREE.BoxGeometry(2, 1, 5, 2, 2, 2), new THREE.MeshLambertMaterial({ color: 0x99aabb })));
    const shipLod = assembler.buildShipLOD(mockShip, { culture, size: 10 });
    assert.equal(shipLod.isLOD, true);
    assert.equal(shipLod.userData.lod.levels, 4);
    assert.equal(shipLod.levels.length, 4);
});
