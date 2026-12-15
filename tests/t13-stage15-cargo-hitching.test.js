import test from 'node:test';
import assert from 'node:assert/strict';
import { CargoAndHitchingSystem } from '../src/t13ne/games/wormhole-racers/CargoAndHitchingSystem.js';

test('Cargo bay enforces slot limits and validates items', () => {
    const sys = new CargoAndHitchingSystem({ baseShipMass: 100, maxSlots: 4 });

    assert.equal(sys.loadCargo(null).ok, false);
    assert.equal(sys.loadCargo({ id: 'bad_mass', mass: -5, slots: 1 }).ok, false);
    assert.equal(sys.loadCargo({ id: 'bad_slots', mass: 10, slots: 0 }).ok, false);

    const r1 = sys.loadCargo({ id: 'c1', name: 'Gold', mass: 50, slots: 2 }, 'center');
    assert.equal(r1.ok, true);
    assert.equal(sys.getCargoManifest().usedSlots, 2);
    assert.equal(sys.getCargoManifest().remainingSlots, 2);

    // Duplicate ID rejected
    assert.equal(sys.loadCargo({ id: 'c1', mass: 10, slots: 1 }).ok, false);

    // Exceeding maxSlots rejected
    const rOver = sys.loadCargo({ id: 'c2', mass: 30, slots: 3 }, 'fore_port');
    assert.equal(rOver.ok, false);
    assert.equal(rOver.reason, 'insufficient_slots');

    // Exact fit succeeds
    const r2 = sys.loadCargo({ id: 'c2', mass: 30, slots: 2 }, 'fore_port');
    assert.equal(r2.ok, true);
    assert.equal(sys.getCargoManifest().usedSlots, 4);
    assert.equal(sys.getCargoManifest().remainingSlots, 0);

    // Unload frees slots
    const u1 = sys.unloadCargo('c1');
    assert.equal(u1.ok, true);
    assert.equal(sys.getCargoManifest().usedSlots, 2);
});

test('Cargo mass and placement shift Center of Mass, inertia, and handling', () => {
    const sys = new CargoAndHitchingSystem({ baseShipMass: 100, baseInertia: 100, maxSlots: 10 });

    // Balanced load at center
    sys.loadCargo({ id: 'center_mass', mass: 100, slots: 2 }, { x: 0, y: 0, z: 0 });
    let profile = sys.getHandlingProfile();
    assert.equal(profile.totalMass, 200);
    assert.equal(profile.accelerationScale, 0.5);
    assert.equal(profile.comOffsetMagnitude, 0);
    assert.equal(profile.stabilityRating, 1);

    // Move cargo to starboard-fore: CoM shifts, inertia increases, turnRate & stability drop
    const moved = sys.moveCargo('center_mass', { x: 2, y: 0, z: 2 });
    assert.equal(moved.ok, true);
    profile = sys.getHandlingProfile();
    assert.equal(profile.centerOfMass.x, 1);
    assert.equal(profile.centerOfMass.z, 1);
    assert.ok(profile.comOffsetMagnitude > 1.4);
    assert.ok(profile.effectiveInertia > 100);
    assert.ok(profile.turnRateScale < 1);
    assert.ok(profile.stabilityRating < 1);
    assert.ok(profile.torqueDrift.roll < 0);

    // Counterbalance with equal mass on opposite side restores CoM to origin
    sys.loadCargo({ id: 'counter', mass: 100, slots: 2 }, { x: -2, y: 0, z: -2 });
    profile = sys.getHandlingProfile();
    assert.ok(Math.abs(profile.centerOfMass.x) < 1e-9);
    assert.ok(Math.abs(profile.centerOfMass.z) < 1e-9);
    assert.equal(profile.stabilityRating, 1);
});

test('Mega-Vessel Hitching: attach range check and successful tow to targetDistance', () => {
    const sys = new CargoAndHitchingSystem({ baseShipMass: 100 });
    sys.startHitchMission({
        megaVessel: { id: 'mv1', mass: 1000, position: { x: 0, y: 0, z: 50 }, velocity: { x: 0, y: 0, z: 0 } },
        hitchRange: 25,
        restLength: 10,
        maxTetherLength: 80,
        maxTetherTension: 10000,
        tetherStiffness: 150,
        tetherDamping: 10,
        megaVesselDrag: 0.02,
        targetDistance: 20
    });

    // Too far to attach
    const shipState = { position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } };
    const failAttach = sys.attachHitch(shipState);
    assert.equal(failAttach.ok, false);
    assert.equal(failAttach.reason, 'out_of_hitch_range');

    // Move within hitchRange
    shipState.position.z = 65;
    const okAttach = sys.attachHitch(shipState);
    assert.equal(okAttach.ok, true);
    assert.equal(okAttach.state.status, 'hitched');
    assert.equal(okAttach.state.coupledMass, 1100);

    // Tow forward until targetDistance (20) is reached
    let state = sys.getMissionState();
    for (let i = 0; i < 200 && state.status !== 'completed'; i++) {
        state = sys.updateHitchMission(0.1, shipState, { x: 0, y: 0, z: 1200 });
    }

    assert.equal(state.status, 'completed');
    assert.ok(state.distanceTowed >= 20);
    assert.ok(state.megaVessel.position.z > 50);
});

test('Mega-Vessel Hitching: failure states (length snap, tension snap, timeout, early release)', () => {
    const sys = new CargoAndHitchingSystem({ baseShipMass: 100 });

    // 1. Tether snapped by length
    sys.startHitchMission({
        megaVessel: { position: { x: 0, y: 0, z: 0 } },
        hitchRange: 20,
        maxTetherLength: 30
    });
    const ship = { position: { x: 0, y: 0, z: 10 }, velocity: { x: 0, y: 0, z: 0 } };
    assert.equal(sys.attachHitch(ship).ok, true);
    ship.position.z = 35;
    let state = sys.updateHitchMission(0.1, ship, { z: 0 });
    assert.equal(state.status, 'failed');
    assert.equal(state.failureReason, 'tether_snapped_length');

    // 2. Tether snapped by tension
    sys.startHitchMission({
        megaVessel: { position: { x: 0, y: 0, z: 0 } },
        hitchRange: 20,
        restLength: 5,
        maxTetherLength: 100,
        maxTetherTension: 100,
        tetherStiffness: 500
    });
    ship.position.z = 10;
    assert.equal(sys.attachHitch(ship).ok, true);
    state = sys.updateHitchMission(0.1, ship, { z: 0 });
    assert.equal(state.status, 'failed');
    assert.equal(state.failureReason, 'tether_snapped_tension');

    // 3. Mission timeout
    sys.startHitchMission({
        megaVessel: { position: { x: 0, y: 0, z: 0 } },
        hitchRange: 20,
        timeLimit: 1.0
    });
    ship.position.z = 10;
    assert.equal(sys.attachHitch(ship).ok, true);
    state = sys.updateHitchMission(1.5, ship, { z: 0 });
    assert.equal(state.status, 'failed');
    assert.equal(state.failureReason, 'mission_timeout');

    // 4. Early release
    sys.startHitchMission({
        megaVessel: { position: { x: 0, y: 0, z: 0 } },
        hitchRange: 20
    });
    ship.position.z = 10;
    assert.equal(sys.attachHitch(ship).ok, true);
    const rel = sys.releaseHitch();
    assert.equal(rel.ok, true);
    assert.equal(rel.state.status, 'failed');
    assert.equal(rel.state.failureReason, 'tether_released_early');
});
