import test from 'node:test';
import assert from 'node:assert/strict';

import {
    CANONICAL_LOCATION_TYPES_BY_FACET,
    createVehicleLocationDescendant,
    createRoomLocationDescendant,
    addSubLocation,
    connectSubLocations,
    placeDescendant,
    dropDescendant,
    takeDescendant,
    transferDescendant,
    getSubLocations,
    listAllContents,
    createCompositeDescendant,
    mountChildDescendant,
    unmountChildDescendant,
    replaceChildDescendant,
    applyCompositeWound,
    evaluateCompositeCapabilities,
    calculateCompositeDescendantCost,
    findDescendantNode,
    serializeCompositeDescendant,
    deserializeCompositeDescendant
} from '../src/t13ne/modules/mechanics/T13CompositeDescendant.js';
import { T13Location } from '../src/t13ne/modules/world/t13ne-locations.js';
import { Descendant } from '../src/t13ne/modules/characters/t13ne-descendants.js';
import { TIE } from '../src/t13ne/modules/mechanics/t13ne-knots.js';
import {
    createAtmosphericPack,
    validateAtmosphericPack,
    resolveAtmosphericState
} from '../src/t13ne/modules/systems/T13AtmosphericBridge.js';
import { applyHealingToCompositeTarget } from '../src/t13ne/modules/mechanics/T13HealingRules.js';

function makeShip() {
    return createVehicleLocationDescendant({
        id: 'ship-sparrow',
        name: 'Sparrow Mk-I',
        size: 5,
        terrainType: 'Confined',
        mountSlots: [
            { id: 'slot-drive', name: 'Vortex Drive Bay', zone: 'engineering', acceptedUsages: ['vortex-drive'], maxSize: 3, required: true },
            { id: 'slot-core', name: 'Fusion Core Bay', zone: 'engineering', acceptedUsages: ['power-plant'], maxSize: 2, required: true, critical: true },
            { id: 'slot-shield', name: 'Shield Emitter', zone: 'tactical', acceptedUsages: ['shield'], maxSize: 2 }
        ]
    });
}

function makeDrive(id = 'drive-1', size = 2) {
    return createCompositeDescendant({
        id,
        name: 'Resonant Vortex Drive',
        descendantType: 'Item',
        usage: 'vortex-drive',
        incarna: 'Zeal',
        size,
        masterAnnex: {
            name: 'Vortex Propulsion',
            type: 'Talent',
            rootFacet: 'Zeal',
            channelFacet: 'Yonder'
        }
    });
}

function makeCore(id = 'core-1', size = 1) {
    return createCompositeDescendant({
        id,
        name: 'Micro Fusion Core',
        descendantType: 'Item',
        usage: 'power-plant',
        incarna: 'Virtue',
        size,
        masterAnnex: {
            name: 'Fusion Generation',
            type: 'Skill',
            rootFacet: 'Virtue',
            channelFacet: 'Craft'
        }
    });
}

test('Vehicle is modeled as a canonical Zeal (Vehicle) T13Location Descendant with SizeAnnex', () => {
    const ship = makeShip();
    assert.equal(Object.keys(CANONICAL_LOCATION_TYPES_BY_FACET).length, 24);
    assert.equal(CANONICAL_LOCATION_TYPES_BY_FACET.Zeal, 'Vehicle');
    assert.equal(ship.descendantType, 'Location');
    assert.equal(ship.locationFacet, 'Zeal');
    assert.equal(ship.locationType, 'Vehicle');
    assert.equal(ship.incarna, 'Yonder');
    assert.equal(ship.masterAnnex.type, 'Size');
    assert.match(ship.sizeLabel, /Truck\/Van/i);
});

test('Mounting validates slots, usage, size containment, volume, and cycles', () => {
    const ship = makeShip();
    const drive = makeDrive();
    const core = makeCore();

    mountChildDescendant(ship, drive, { slotId: 'slot-drive' });
    mountChildDescendant(ship, core, { slotId: 'slot-core' });
    assert.equal(ship.mountedDescendants.length, 2);

    // Wrong usage for shield slot
    assert.throws(() => mountChildDescendant(ship, makeDrive('drive-2', 1), { slotId: 'slot-shield' }), /does not accept usage/i);

    // Occupied slot
    assert.throws(() => mountChildDescendant(ship, makeDrive('drive-3', 1), { slotId: 'slot-drive' }), /already occupied/i);

    // Oversized child (size >= parent.size)
    assert.throws(() => mountChildDescendant(ship, makeDrive('drive-huge', 5)), /must be smaller/i);

    // Self-mount cycle
    assert.throws(() => mountChildDescendant(ship, ship), /Cannot mount Descendant .* into itself/i);
});

test('Multi-level nesting and recursive cost calculation work cleanly', () => {
    const corvette = createVehicleLocationDescendant({
        id: 'corvette-1',
        name: 'Aegis Corvette',
        size: 16
    });
    const shuttle = createVehicleLocationDescendant({
        id: 'shuttle-1',
        name: 'Docking Shuttle',
        size: 5
    });
    const drive = makeDrive('shuttle-drive', 2);

    mountChildDescendant(shuttle, drive);
    mountChildDescendant(corvette, shuttle);

    const found = findDescendantNode(corvette, 'shuttle-drive');
    assert.ok(found);
    assert.deepEqual(found.path, ['corvette-1', 'shuttle-1', 'shuttle-drive']);

    const costs = calculateCompositeDescendantCost(corvette);
    assert.ok(costs.combinedChi > costs.chassisCost.totalCost);
    assert.equal(costs.childrenCosts.length, 1);
    assert.equal(costs.childrenCosts[0].childrenCosts.length, 1);
});

test('Independent Wound routing, unmount preservation, atomic replace, and critical cascade', () => {
    const ship = makeShip();
    const drive = makeDrive('drive-main', 2);
    const core = makeCore('core-main', 1);
    mountChildDescendant(ship, drive, { slotId: 'slot-drive' });
    mountChildDescendant(ship, core, { slotId: 'slot-core' });

    // Crippling (4) wound to drive disables drive & immobilizes ship, hull stays unharmed
    const hit = applyCompositeWound(ship, { name: 'Waveguide Fracture', level: 4 }, { slotId: 'slot-drive' });
    assert.equal(hit.target.id, 'drive-main');
    assert.equal(ship.wounds.length, 0);

    let evalState = evaluateCompositeCapabilities(ship);
    assert.equal(evalState.operationalStatus, 'immobilized');
    assert.deepEqual(evalState.missingRequiredSlots, ['slot-drive']);

    // Unmount damaged drive: wound stays on detached drive
    const { detachedChild } = unmountChildDescendant(ship, 'drive-main');
    assert.equal(detachedChild.wounds.length, 1);
    assert.equal(detachedChild.parentDescendantId, null);

    // Mount spare drive
    mountChildDescendant(ship, makeDrive('drive-spare', 2), { slotId: 'slot-drive' });
    evalState = evaluateCompositeCapabilities(ship);
    assert.equal(evalState.operationalStatus, 'operational');

    // Atomic replace failure leaves existing drive intact
    assert.throws(() => replaceChildDescendant(ship, 'slot-drive', makeDrive('drive-bad', 5)), /exceeds slot/i);
    assert.ok(findDescendantNode(ship, 'drive-spare'));

    // Carnage (6) wound on critical core cascades structural wound to hull
    const coreHit = applyCompositeWound(ship, { name: 'Core Breach', level: 6 }, { slotId: 'slot-core' });
    assert.equal(coreHit.cascadedWounds.length, 1);
    assert.equal(ship.wounds.length, 1);
    assert.equal(ship.wounds[0].level, 4);
});

test('Lossless serializeCompositeDescendant / deserializeCompositeDescendant round-trip', () => {
    const ship = makeShip();
    mountChildDescendant(ship, makeDrive(), { slotId: 'slot-drive' });
    const snapshot = serializeCompositeDescendant(ship);
    const restored = deserializeCompositeDescendant(snapshot);

    assert.equal(restored.id, ship.id);
    assert.equal(restored.locationFacet, 'Zeal');
    assert.equal(restored.locationType, 'Vehicle');
    assert.equal(restored.mountedDescendants.length, 1);
    assert.equal(restored.mountedDescendants[0].parentDescendantId, ship.id);
});

test('T13Location, Descendant, and SuperKnot.saveAsProficiency persist nested descendants', async () => {
    const created = [];
    const updated = [];
    let nextId = 100;
    const mockCodex = {
        async createProficiency(data) {
            const id = `prof-${++nextId}`;
            created.push({ id, ...data });
            return id;
        },
        async updateProficiency(id, patch) {
            updated.push({ id, ...patch });
        },
        async getProficiency(id) {
            return created.find(c => c.id === id) || null;
        }
    };

    const loc = new T13Location(mockCodex, {
        name: 'Dart Racer',
        size: 5,
        locationFacet: 'Zeal',
        locationType: 'Vehicle',
        mountSlots: [{ id: 'engine', name: 'Engine' }]
    });
    const engine = new Descendant(mockCodex, {
        name: 'Ion Thruster',
        descendantType: 'Item',
        incarna: 'Zeal'
    });

    loc.mountDescendant(engine, { slotId: 'engine', zone: 'aft' });
    assert.equal(loc.getMountedDescendants().length, 1);

    const serialized = loc.serialize();
    assert.equal(serialized.locationFacet, 'Zeal');
    assert.equal(serialized.locationType, 'Vehicle');
    assert.equal(serialized.descendants.length, 1);
    assert.equal(serialized.descendants[0].mountedSlotId, 'engine');

    const locProfId = await loc.saveAsProficiency();
    assert.ok(locProfId);
    assert.ok(engine.proficiencyId);
    assert.ok((loc.knot.get(engine.proficiencyId) & TIE.LINK) !== 0);

    const removed = loc.unmountDescendant('engine');
    assert.equal(removed, engine);
    assert.equal(loc.getMountedDescendants().length, 0);
});

test('T13AtmosphericBridge creates, validates, and resolves layered atmospheric cues', () => {
    const pack = createAtmosphericPack({
        id: 'wr-atmos',
        gameId: 'wormhole-racers',
        name: 'Wormhole Racers Atmospherics',
        defaultCue: {
            audio: { musicStem: 'stems/base.ogg', ambientLoop: 'amb/hum.ogg' },
            visuals: { lightingPreset: 'neon-void', fogDensity: 0.02 }
        },
        facetCues: {
            Zeal: {
                visuals: { shaderMood: 'plasma-bloom' },
                animations: ['thruster-flare']
            }
        },
        tensionCues: {
            Suspense: {
                audio: { sfxTriggers: ['alarm-pulse'] },
                visuals: { fogDensity: 0.08 }
            }
        }
    });

    const validResult = validateAtmosphericPack(pack);
    assert.equal(validResult.valid, true);

    const state = resolveAtmosphericState({
        pack,
        facet: 'Zeal',
        tensionLevel: 10
    });
    assert.equal(state.tensionTier, 'Suspense');
    assert.equal(state.tensionName, 'Dread');
    assert.equal(state.cue.visuals.shaderMood, 'plasma-bloom');
    assert.equal(state.cue.visuals.fogDensity, 0.08);
    assert.deepEqual(state.missingAssets, []);

    const badPack = createAtmosphericPack({
        id: 'bad',
        gameId: 'test',
        facetCues: { NotARealFacet: {} },
        tensionCues: { 99: {} }
    });
    const invalidResult = validateAtmosphericPack(badPack);
    assert.equal(invalidResult.valid, false);
    assert.equal(invalidResult.errors.length, 2);
});

test('House -> Kitchen -> Cooker (mounted) + Pots/Pans/Food/Knife (loose) & room transfer', () => {
    const house = createCompositeDescendant({
        id: 'house-1',
        name: 'Townhouse',
        descendantType: 'Location',
        size: 12
    });
    const { subLocation: kitchen } = addSubLocation(house, {
        id: 'room-kitchen',
        name: 'Kitchen',
        roomType: 'Kitchen',
        size: 5,
        mountSlots: [{ id: 'appliance-1', name: 'Cooker Alcove', acceptedUsages: ['cooker'], maxSize: 2 }]
    });
    const { subLocation: dining } = addSubLocation(house, {
        id: 'room-dining',
        name: 'Dining Room',
        roomType: 'Dining',
        size: 5
    });
    const { subLocation: pantryBox } = addSubLocation(house, {
        id: 'box-tiny',
        name: 'Spice Tin',
        roomType: 'Container',
        size: 1
    });

    connectSubLocations(kitchen, dining, { connectionType: 'Archway' });
    assert.equal(kitchen.connections[0].targetId, 'room-dining');
    assert.equal(dining.connections[0].targetId, 'room-kitchen');

    mountChildDescendant(kitchen, { id: 'cooker-1', name: 'Gas Cooker', usage: 'cooker', size: 2 }, { slotId: 'appliance-1' });
    placeDescendant(kitchen, { id: 'pots-1', name: 'Copper Pots', size: 1 });
    placeDescendant(kitchen, { id: 'pans-1', name: 'Cast Iron Pans', size: 1 });
    placeDescendant(kitchen, { id: 'food-1', name: 'Fresh Provisions', size: 1 });
    placeDescendant(kitchen, { id: 'knife-1', name: 'Chef Knife', size: 0 });

    const rooms = getSubLocations(house);
    assert.equal(rooms.length, 3);
    const allItems = listAllContents(house);
    assert.equal(allItems.length, 5);
    assert.equal(allItems.find(e => e.item.id === 'cooker-1').containment, 'mounted');
    assert.equal(allItems.find(e => e.item.id === 'knife-1').containment, 'loose');
    assert.equal(kitchen.mountedDescendants.length, 1);
    assert.equal(kitchen.contents.length, 4);

    // Transfer knife to dining room
    const xfer = transferDescendant(house, 'knife-1', 'room-dining');
    assert.equal(xfer.fromLocationId, 'room-kitchen');
    assert.equal(xfer.toLocationId, 'room-dining');
    assert.equal(xfer.containment, 'loose');
    assert.ok(findDescendantNode(dining, 'knife-1'));
    assert.equal(dining.contents.length, 1);

    // Dropping an empty mag clip or food wrapper puts it in contents, not mountedDescendants, and doesn't inflate build Chi
    const beforeCost = calculateCompositeDescendantCost(house).combinedChi;
    dropDescendant(dining, { id: 'mag-1', name: 'Empty Mag Clip', size: 0 });
    dropDescendant(dining, { id: 'wrapper-1', name: 'Food Wrapper', size: 0 });
    assert.equal(dining.mountedDescendants.length, 0);
    assert.equal(dining.contents.length, 3);
    assert.equal(calculateCompositeDescendantCost(house).combinedChi, beforeCost);
    const { takenItem } = takeDescendant(dining, 'mag-1');
    assert.equal(takenItem.id, 'mag-1');
    assert.equal(dining.contents.length, 2);

    // Atomic failure when destination is too small
    assert.throws(() => transferDescendant(house, 'pots-1', 'box-tiny'), /must be smaller/i);
    assert.ok(findDescendantNode(kitchen, 'pots-1'));
    assert.equal(pantryBox.mountedDescendants.length, 0);
});

test('Ship -> Cargo Bay & Engine Room transfer, wound, Jury-rig, and Repair', () => {
    const ship = createVehicleLocationDescendant({
        id: 'ship-corvette',
        name: 'Horizon Runner',
        size: 16
    });
    const { subLocation: cargo } = addSubLocation(ship, {
        id: 'bay-cargo',
        name: 'Cargo Bay',
        roomType: 'Cargo',
        size: 8
    });
    const { subLocation: eng } = addSubLocation(ship, {
        id: 'bay-eng',
        name: 'Engine Room',
        roomType: 'Engineering',
        size: 8,
        mountSlots: [{ id: 'drive-bay', name: 'Main Drive', acceptedUsages: ['vortex-drive'], maxSize: 3, required: true }]
    });
    connectSubLocations(cargo, eng, { connectionType: 'Bulkhead Hatch' });

    placeDescendant(cargo, makeDrive('spare-drive', 2));
    transferDescendant(ship, 'spare-drive', 'bay-eng', { slotId: 'drive-bay' });
    assert.equal(findDescendantNode(ship, 'spare-drive').node.mountedSlotId, 'drive-bay');

    applyCompositeWound(ship, { id: 'w-drive', name: 'Coil Burnout', level: 4, pips: 8 }, { targetChildId: 'spare-drive' });
    const jury = applyHealingToCompositeTarget(ship, {
        targetChildId: 'spare-drive',
        mode: 'Jury-rigging',
        playedPips: 11,
        cardSuit: 'Hearts'
    });
    assert.equal(jury.result.success, true);
    assert.equal(jury.target.wounds[0].freshness, 'Stabilized');

    const repaired = applyHealingToCompositeTarget(ship, {
        targetChildId: 'spare-drive',
        mode: 'Repair',
        playedPips: 12,
        cardSuit: 'Hearts'
    });
    assert.equal(repaired.result.success, true);
    assert.equal(repaired.target.wounds.length, 0);
});
