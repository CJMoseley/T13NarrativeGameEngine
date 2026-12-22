import test from 'node:test';
import assert from 'node:assert/strict';

import { PlanetSurfaceEnvironment } from '../src/t13ne/procgen/planet/PlanetSurfaceEnvironment.js';
import { PlanetaryRenderer } from '../src/t13ne/rendering/PlanetaryRenderer.js';
import { PlanetGenerator } from '../src/t13ne/procgen/system/PlanetGenerator.js';
import { generateInteriors } from '../src/t13ne/core/ship/InteriorGenerator.js';
import { enrichShipComponentsAsDescendants } from '../src/t13ne/procgen/ships/ProceduralShipComponentGenerator.js';
import { ComponentDefs } from '../src/t13ne/procgen/ships/components/ComponentDefs.js';
import { ShipDesignerController } from '../src/t13ne/games/wormhole-racers/ShipDesignerController.js';

const terrestrial = {
    name: 'Kestrel Reach',
    seed: 'kestrel-reach',
    seeds: [0.13, 0.37, 0.61, 0.89],
    type: 'Terrestrial',
    biosphere: 'Complex Life',
    atmosphere: 'Breathable',
    population: 250000
};

test('planet surfaces produce deterministic, diverse terrain ecology and points of interest', () => {
    const first = new PlanetSurfaceEnvironment(terrestrial);
    const second = new PlanetSurfaceEnvironment(terrestrial);

    assert.deepEqual(first.generator.features, second.generator.features);
    assert.deepEqual(first.generator.pointsOfInterest, second.generator.pointsOfInterest);
    assert.ok(first.generator.features.some(feature => feature.type === 'mountain_range'));
    assert.ok(first.generator.features.some(feature => feature.type === 'lake'));
    assert.ok(first.generator.features.some(feature => feature.type === 'river'));
    assert.ok(first.generator.features.some(feature => feature.type === 'plain'));
    assert.ok(first.generator.features.some(feature => feature.type === 'valley'));
    assert.ok(first.generator.features.some(feature => feature.type === 'grove'));
    assert.ok(first.generator.features.some(feature => feature.type === 'forest'));
    assert.ok(first.generator.pointsOfInterest.length >= 10);
    assert.ok(new Set(first.vegetation.map(plant => plant.variant)).size >= 3);
    assert.ok(first.buildings.length > 10);
    assert.ok(new Set(first.buildings.map(building => building.type)).size >= 4);
    assert.equal(first.getTerrainHeight(37, -19), second.getTerrainHeight(37, -19));
});

test('planetary renderer builds low-poly surface props, liquids, POIs, and procedural textures', () => {
    const environment = new PlanetSurfaceEnvironment(terrestrial);
    const scene = new (awaitThreeScene())();
    const renderer = new PlanetaryRenderer(scene);
    renderer.render(environment);

    assert.equal(renderer.hasRendered, true);
    for (const name of [
        'procedural-vegetation',
        'procedural-buildings',
        'procedural-rocks',
        'points-of-interest'
    ]) {
        assert.ok(renderer.root.getObjectByName(name), `missing ${name}`);
    }
    const terrain = renderer.root.getObjectByName('terrain');
    assert.ok(terrain.material.vertexColors);
    assert.ok(terrain.geometry.attributes.position.count < 10000);
    assert.ok(renderer.root.getObjectByName('water'));
    renderer.update(0.25);
    renderer.dispose();
});

test('planet generator creates textured low-poly asteroids and comets', () => {
    const generator = new PlanetGenerator();
    const asteroid = generator.generateAsteroidMesh('rock-seed', 3);
    const comet = generator.generateCometMesh('comet-seed', 2);
    assert.ok(asteroid.geometry.attributes.position.count <= 120);
    assert.ok(asteroid.material.map);
    assert.equal(comet.name, 'procedural-comet');
    assert.equal(comet.children.length, 5);
});

test('generated ship components include T13 Descendant resonance and explorable logical rooms', () => {
    const components = [
        { id: 'hull-1', usage: 'fuselage', pos: [0, 0, 0], dims: { width: 4, height: 2, depth: 7 }, stats: { techLevel: 3, integrity: 100 } },
        { id: 'drive-1', usage: 'vortex-drive', pos: [0, 0, -4], dims: { width: 2, height: 2, depth: 3 }, stats: { techLevel: 4, integrity: 100 } },
        { id: 'cockpit-1', usage: 'cockpit', pos: [0, 0.5, 3], dims: { width: 2, height: 1.5, depth: 2 }, stats: { techLevel: 3, integrity: 100 } }
    ];
    enrichShipComponentsAsDescendants(components, 'ship-components');

    assert.ok(components.every(component => component.descendantType === 'ShipComponent'));
    assert.ok(components.every(component => component.frequency_characteristics.base_frequency_hz > 0));
    assert.ok(components.every(component => typeof component.tasksBits === 'bigint'));
    assert.ok((components.find(component => component.usage === 'vortex-drive').tasksBits & ComponentDefs.TASKS.WORMHOLE) > 0n);
    assert.ok(components.every(component => component.brochure?.renderKey));

    const interior = generateInteriors(components);
    assert.equal(interior.summary.fullyExplorable, true);
    assert.equal(interior.summary.externalHullFitRequired, false);
    assert.ok(interior.summary.roomCount >= 6);
    assert.ok(interior.some(room => room.roles?.includes('pilot')));
    assert.ok(interior.some(room => room.roles?.includes('engineer')));
});

test('ship designer supplies corporate brochures and damaged scrapyard models', () => {
    const designer = new ShipDesignerController();
    const catalog = designer.getCorporateCatalog();
    const scrapyard = designer.getScrapyardCatalog('test-yard', 8);

    assert.ok(catalog.length > 0);
    assert.ok(catalog.every(component => component.brochure?.camera && component.brochure?.specificationLines?.length === 3));
    assert.equal(scrapyard.length, 8);
    assert.ok(scrapyard.every(component => component.condition === 'scrapyard'));
    assert.ok(scrapyard.every(component => component.hp < component.maxHp));
    assert.ok(scrapyard.every(component => component.visual?.corrosion > 0));
    assert.ok(scrapyard.every(component => component.brochure?.condition === 'scrapyard'));
    assert.ok(scrapyard.every(component => designer.getBrochureModel(component).children.length > 1));
});

function awaitThreeScene() {
    return class TestScene {
        constructor() {
            this.children = [];
        }
        add(object) {
            this.children.push(object);
        }
    };
}
