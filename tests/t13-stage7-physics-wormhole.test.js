import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { PhysXProvider } from '../src/t13ne/core/physics/PhysXProvider.js';
import { AdvancedPhysicsEngine } from '../src/t13ne/core/AdvancedPhysicsEngine.js';
import { HyperphysicsEngine } from '../src/t13ne/core/HyperphysicsEngine.js';
import { WormholeEnvironment, CyclicPerlin12D } from '../src/t13ne/procgen/galaxy/WormholeEnvironment.js';
import { createWormholeShaderMaterial } from '../src/t13ne/rendering/WormholeShader.js';
import {
    SONG_TOTAL_BEATS,
    resolveSystemMusicalKey,
    buildSongSectionsForSystems,
    generateBreakbeatTrackPlan
} from '../src/t13ne/modules/minigames/adapters/wormhole/wormholeSong.js';
import { buildWormholeCourse } from '../src/t13ne/modules/minigames/adapters/wormhole/wormholeCourse.js';

const testStageCards = {
    intro: [{ pips: '3' }],
    verse: [{ pips: '10' }, { pips: '9' }],
    chorus: [{ pips: '11' }, { pips: '10' }],
    bridge: [{ pips: '12' }, { pips: '8' }],
    solo: [{ pips: '14' }, { pips: '13' }],
    outro: [{ pips: '4' }]
};

test('7.1 PhysXProvider supports headless addCapsule, addBox without precomputed bbox, compound/convex hulls, sliding friction, collisions & cleanup', async () => {
    const physx = new PhysXProvider();
    await physx.init({ headless: true });
    assert.equal(physx.initialized, true);
    assert.equal(physx.backendMode, 'deterministic');

    // Static floor slab (box without precomputed boundingBox)
    const floor = new THREE.Mesh(new THREE.BoxGeometry(200, 2, 200));
    floor.position.set(0, -1, 0);
    const lowFriction = physx.createMaterial(0.05, 0.04, 0.2);
    const highFriction = physx.createMaterial(1.4, 1.3, 0.0);
    assert.ok(physx.addBox(floor, 0, lowFriction));

    // Capsule body
    const capsuleMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 2.5, 4, 8));
    capsuleMesh.position.set(0, 1.5, 0);
    const capsuleBody = physx.addCapsule(capsuleMesh, 1.0, lowFriction);
    assert.ok(capsuleBody);

    // Compound ship collider (modular ShipFactory children)
    const shipGroup = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4));
    const leftWing = new THREE.Mesh(new THREE.BoxGeometry(2, 0.3, 1.5));
    leftWing.position.set(-1.5, 0, 0);
    const rightWing = new THREE.Mesh(new THREE.BoxGeometry(2, 0.3, 1.5));
    rightWing.position.set(1.5, 0, 0);
    shipGroup.add(leftWing, rightWing);
    shipGroup.position.set(10, 1.5, 0);
    assert.ok(physx.addCompoundCollider(shipGroup, [], 2.0, highFriction));

    // Rigid-body sliding comparison: low friction slides further than high friction under equal impulse
    physx.setGravity('planar', 9.81);
    physx.setLinearVelocity(capsuleMesh, { x: 0, y: 0, z: 12 });
    physx.setLinearVelocity(shipGroup, { x: 0, y: 0, z: 12 });

    let collisionSeen = false;
    const unsub = physx.onCollision(() => { collisionSeen = true; });
    for (let i = 0; i < 40; i++) physx.update(1 / 60);
    unsub();

    assert.equal(collisionSeen, true);
    assert.ok(capsuleMesh.position.z > shipGroup.position.z, 'low-friction capsule slides further than high-friction ship');

    // Torque rotates body quaternion deterministically
    const qBefore = capsuleMesh.quaternion.clone();
    physx.applyTorque(capsuleMesh, { x: 0, y: 40, z: 0 });
    physx.update(1 / 60);
    assert.ok(capsuleMesh.quaternion.angleTo(qBefore) > 1e-4);

    // Convex hull & softbody shield creation + actor removal cleanup
    const hullMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1.5, 0));
    hullMesh.position.set(-20, 5, 0);
    assert.ok(physx.addConvexHull(hullMesh, 1.0));
    const shieldMesh = new THREE.Mesh(new THREE.SphereGeometry(2, 8, 8));
    assert.ok(physx.addSoftBody(shieldMesh, { mass: 0.5, stiffness: 50, damping: 0.2, anchorMesh: capsuleMesh }));

    const bodyCountBefore = physx.bodies.size;
    assert.equal(physx.removeActor(hullMesh), true);
    assert.equal(physx.bodies.size, bodyCountBefore - 1);
    assert.equal(physx.removeActor(hullMesh), false);
    physx.dispose();
});

test('7.1 + 7.2 AdvancedPhysicsEngine harmony calculation, shield softbody, Wormhole mount & live HyperphysicsEngine T13 coupling', async () => {
    const engine = new AdvancedPhysicsEngine({ playerShip: { components: [] }, activeEnvironment: null });
    await engine.init({ headless: true });

    // Fixed calculateHarmonyFactor distinguishes unison/octave/fifth from tritone dissonance
    assert.ok(engine.calculateHarmonyFactor(440, 440) > 0.95);
    assert.ok(engine.calculateHarmonyFactor(440, 880) > 0.95);
    assert.ok(engine.calculateHarmonyFactor(440, 660) >= 0.85);
    assert.equal(engine.calculateHarmonyFactor(440, 622.25), 0);

    const shipMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 2.5, 8, 12));
    shipMesh.position.set(0, 0, 200);
    const ship = {
        mass: 2.0,
        annexBonus: 4,
        physicsBody: shipMesh,
        currentTuning: { frequency: 440, ratio: [1, 1] },
        components: [
            { instanceID: 'drive-1', type: 'dark-vortex', power: 5, frequency_characteristics: { base_frequency_hz: 440, amplitude: 0.8, harmonicOrder: 1 } },
            { instanceID: 'shield-1', type: 'shield', power: 3, frequency_characteristics: { base_frequency_hz: 660, amplitude: 0.5, harmonicOrder: 2 }, hyperphysics_interactions: { elasticity: 0.45, linear_damping: 0.08 } }
        ]
    };
    engine.createShipPhysics(shipMesh, ship);
    engine.createShield();
    const wormholeMesh = engine.createWormhole(null, {
        startSystem: { id: 'sol', name: 'Sol', x: 0, y: 0, z: 0 },
        endSystem: { id: 'vega', name: 'Vega', x: 0, y: 0, z: 5000 },
        topology: 'helix'
    });
    assert.ok(wormholeMesh);
    assert.ok(engine.wormholeEnvironment);

    const hyper = new HyperphysicsEngine(engine);

    // Pass calibrated T13 PhysicalValueTest that succeeds (4 + 4 + annexBonus 4 = 12 > 9)
    const passState = hyper.updatePhysics(ship, {
        tuning: [1, 1],
        segmentRoot: [1, 1],
        inMode: true,
        instability: 0.15,
        lane: { surface: 'fast' },
        physicalValueTest: {
            contributions: [8],
            resistance: 9,
            force: { x: 0, y: 0, z: 120 }
        }
    });
    assert.equal(passState.physicalValueTestResult.outcome, 'success');
    assert.equal(passState.physicalValueTestResult.forceApplied, true);
    assert.equal(passState.vortex_generator_power, 5);
    assert.ok(passState.shield_friction.dynamicFriction < 0.25, 'fast lane lowers live shield friction');

    engine.physx.update(1 / 60);
    const velPass = engine.physx.getLinearVelocity(shipMesh);
    assert.ok(velPass.z > 0, 'successful hyperphysics + PhysicalValueTest accelerates ship');

    // Out-of-mode + slow lane raises resonance stress & friction and leaves failing PhysicalValueTest un-applied
    engine.physx.setLinearVelocity(shipMesh, { x: 0, y: 0, z: 0 });
    const failState = hyper.updatePhysics(ship, {
        tuning: [1, 1],
        segmentRoot: [45, 32],
        inMode: false,
        instability: 0.85,
        lane: { surface: 'slow' },
        physicalValueTest: {
            contributions: [1],
            resistance: 10,
            force: { x: 0, y: 0, z: 120 }
        }
    });
    assert.equal(failState.physicalValueTestResult.forceApplied, false);
    assert.ok(failState.resonance_stress > passState.resonance_stress);
    assert.ok(failState.shield_friction.dynamicFriction > passState.shield_friction.dynamicFriction);
    engine.physx.dispose();
});

test('7.3 Wormhole funnels, ship-count/vortex-power width, multi-system musical keys & fast complex breakbeats evolve together', () => {
    const sysA = { id: 'alpha', name: 'Alpha Centauri', x: 0, y: 0, z: 0, musicalKey: { mode: 'Ionian', tonic: 'C', root: [1, 1], tuningHz: 440 } };
    const sysB = { id: 'sirius', name: 'Sirius', x: 120, y: 40, z: 2500, musicalKey: { mode: 'Phrygian', tonic: 'E', root: [5, 4], tuningHz: 444 } };
    const sysC = { id: 'vega', name: 'Vega', x: 0, y: 0, z: 5000, musicalKey: { mode: 'Mixolydian', tonic: 'A', root: [27, 16], tuningHz: 432 } };

    // Deterministic resolution fallback for systems without explicit musicalKey
    const autoKey = resolveSystemMusicalKey({ id: 'proc-99', x: 12, y: -8, z: 40 });
    assert.ok(autoKey.mode && autoKey.tonic && Array.isArray(autoKey.root) && autoKey.tuningHz > 200);

    // Every system in a 3-system transit contributes its key to the 288-beat song
    const sections3 = buildSongSectionsForSystems([sysA, sysB, sysC]);
    assert.equal(sections3.reduce((s, x) => s + x.beats, 0), SONG_TOTAL_BEATS);
    const seenSystems = new Set(sections3.flatMap(sec => sec.keys.map(k => k.systemId)));
    assert.deepEqual([...seenSystems].sort(), ['alpha', 'sirius', 'vega']);

    const course = buildWormholeCourse({
        stageCardsByKey: testStageCards,
        systems: [sysA, sysB, sysC],
        tuning: [1, 1],
        engineMode: 'Ionian'
    });
    assert.equal(course.systemKeys.length, 3);
    const plan = generateBreakbeatTrackPlan(course, { bpm: 174 });
    assert.equal(plan.style, 'fast-complex-breakbeat');
    assert.equal(plan.bpm, 174);
    assert.ok(plan.segments.some(s => s.keyChangeFromPrevious === true));
    assert.ok(plan.segments.every(s => s.patterns.snare.length === 16 && s.patterns.kick.some(v => v === 1)));

    const env = new WormholeEnvironment(sysA, sysC, 'Straight Line', {
        transitSystems: [sysA, sysB, sysC],
        stageCardsByKey: testStageCards,
        bpm: 174,
        topology: 'compound'
    });

    // Opening entry funnel -> stabilized tube -> closing exit funnel
    const rEntry = env.getProfileRadiusAt(0.0);
    const rMidBase = env.getProfileRadiusAt(0.5);
    const rExit = env.getProfileRadiusAt(1.0);
    assert.ok(rEntry > rMidBase * 1.8, 'entry opens with a wide funnel');
    assert.ok(rExit > rMidBase * 1.8, 'exit closes with a wide funnel');

    // Tunnel width expands with number of ships and dark-energy vortex generator power
    env.registerShip('ship-1', { u: 0.35, theta: 0, vortexPower: 2, componentFrequencies: [{ frequency: 220, amplitude: 0.8, harmonicOrder: 1 }] });
    const rOneShip = env.getStabilizedTubeRadius();
    env.registerShip('ship-2', { u: 0.65, theta: Math.PI, vortexPower: 8, componentFrequencies: [{ frequency: 330, amplitude: 1.0, harmonicOrder: 2 }] });
    const rTwoShips = env.getStabilizedTubeRadius();
    assert.ok(rTwoShips > rOneShip && rOneShip > rMidBase);

    // Music cue reflects system key changes along the track, and engine retuning shifts instability & breakbeat chop density
    const startCue = env.getMusicCueAt(0.05, 0.25);
    const midCue = env.getMusicCueAt(0.5, 0.25);
    const endCue = env.getMusicCueAt(0.95, 0.25);
    assert.equal(startCue.systemId, 'alpha');
    assert.equal(midCue.systemId, 'sirius');
    assert.equal(endCue.systemId, 'vega');
    assert.notEqual(startCue.tuningHz, endCue.tuningHz);

    const beforeInstab = env.getStateAt(0.5).instability;
    env.retuneEngine([5, 4], 'Ionian'); // Match Sirius root [5,4] more closely -> consonance increases, instability changes
    const afterInstab = env.getStateAt(0.5).instability;
    assert.notEqual(beforeInstab, afterInstab);
});

test('7.3 Complex 3D topologies (helix, loop, knot, orbital), gravity lensing, planetary orbital perturbation, standing waves, wall contact & 23-tick 12D Perlin', () => {
    // 1. Complex topologies with continuous orthonormal Parallel-Transport Frames
    for (const topology of ['helix', 'loop', 'knot', 'orbital', 'compound']) {
        const env = new WormholeEnvironment(
            { id: 's1', x: 0, y: 0, z: 0 },
            { id: 's2', x: 0, y: 0, z: 1200 },
            topology === 'orbital' ? 'Orbital' : 'Straight Line',
            { topology, orbitRadius: 300, helixRadius: 90, loopRadius: 140, knotScale: 100 }
        );
        const frameA = env.getFrameAt(0.25, 32);
        const frameB = env.getFrameAt(0.5, 32);
        const frameC = env.getFrameAt(0.75, 32);
        for (const f of [frameA, frameB, frameC]) {
            assert.ok(Number.isFinite(f.position.x) && Number.isFinite(f.position.y) && Number.isFinite(f.position.z));
            assert.ok(Math.abs(f.tangent.length() - 1) < 1e-4);
            assert.ok(Math.abs(f.normal.length() - 1) < 1e-4);
            assert.ok(Math.abs(f.tangent.dot(f.normal)) < 1e-4);
        }
        // Distinctly non-collinear 3D path (unlike a straight Z line)
        const offAxis = Math.hypot(frameA.position.x, frameA.position.y) + Math.hypot(frameB.position.x, frameB.position.y);
        assert.ok(offAxis > 10, `${topology} forms genuine 3D curves`);
    }

    // 2. Gravitational source bends wormhole centerline toward heavy source
    const unbent = new WormholeEnvironment({ id: 'a', x: 0, y: 0, z: 0 }, { id: 'b', x: 0, y: 0, z: 2000 }, 'Straight Line', { topology: 'straight' });
    const bent = new WormholeEnvironment({ id: 'a', x: 0, y: 0, z: 0 }, { id: 'b', x: 0, y: 0, z: 2000 }, 'Straight Line', {
        topology: 'straight',
        gravitationalSources: [{ position: { x: 250, y: 50, z: 1000 }, mass: 900, softening: 120 }]
    });
    const midUnbent = unbent.getCurvePointAt(0.5);
    const midBent = bent.getCurvePointAt(0.5);
    assert.ok(midBent.x > midUnbent.x + 1, 'gravity well bends centerline');

    // 3. Orbital planetary perturbation evolves dynamically as planets orbit
    const orbital = new WormholeEnvironment({
        id: 'home',
        x: 0,
        y: 0,
        z: 0,
        planets: [{ id: 'p1', orbitRadius: 320, orbitSpeed: 1.8, phase: 0.2, perturbationStrength: 45, influenceRadius: 500 }]
    }, null, 'Orbital', { topology: 'orbital', orbitRadius: 300 });
    const pAtT0 = orbital.getCurvePointAt(0.1, 0.0);
    const pAtT2 = orbital.getCurvePointAt(0.1, 2.0);
    assert.ok(pAtT0.distanceTo(pAtT2) > 0.5, 'orbiting planet perturbs orbital wormhole over time');

    // 4. Multi-ship standing-wave superposition + wall contact push & opposite-node reaction + 23-tick 12D noise
    orbital.registerShip('alpha', {
        u: 0.25,
        theta: 0,
        wallContactPressure: 0.9,
        vortexPower: 3,
        componentFrequencies: [{ frequency: 240, amplitude: 0.9, harmonicOrder: 2 }]
    });
    const wOne = orbital.getStandingWaveDisplacement(0.25, 0, 0.1);
    orbital.registerShip('beta', {
        u: 0.75,
        theta: Math.PI / 2,
        vortexPower: 4,
        componentFrequencies: [{ frequency: 360, amplitude: 0.8, harmonicOrder: 3 }]
    });
    const wTwo = orbital.getStandingWaveDisplacement(0.25, 0, 0.1);
    assert.notEqual(wOne, wTwo, 'second ship superposes onto standing wave field');

    const contactPushAtShip = orbital.getWallContactDisplacementAt(0.25, 0);
    const contactPushBeyondNode = orbital.getWallContactDisplacementAt(0.75, 0);
    assert.ok(contactPushAtShip > 0, 'wall pushes outward at contact location');
    assert.ok(contactPushBeyondNode < 0, 'opposite phase displacement appears beyond nearest string node');

    const reaction = orbital.computeWallContactResponse(orbital.ships.get('alpha'));
    assert.ok(Math.hypot(reaction.reactionForce.x, reaction.reactionForce.y, reaction.reactionForce.z) > 10);

    // Mid-tunnel turbulence peaks at u = 0.5 via sin(PI * u)
    assert.ok(orbital.getStateAt(0.5).turbulence > orbital.getStateAt(0.1).turbulence);
    assert.ok(orbital.getStateAt(0.5).turbulence > orbital.getStateAt(0.9).turbulence);

    // 12D Perlin noise stays inside same step for ticks 0..22 and steps cleanly at tick 23
    const perlin = new CyclicPerlin12D(42, 23);
    const s0 = perlin.sample12DCycled(0.3, 0.7, 1.1, 0);
    const s22 = perlin.sample12DCycled(0.3, 0.7, 1.1, 22);
    const s23 = perlin.sample12DCycled(0.3, 0.7, 1.1, 23);
    assert.equal(s0, s22);
    assert.notEqual(s0, s23);

    // Geometry build + WormholeShader material smoke
    const geom = orbital.buildTunnelGeometry({ axialSegments: 32, radialSegments: 12 });
    const mat = createWormholeShaderMaterial({ instability: 0.6, tuningRatio: 1.5 });
    assert.ok(geom.getAttribute('position').count > 0);
    assert.ok(mat.uniforms.u_waveFreqs && mat.uniforms.u_beatPulse);
    const stepInfo = orbital.updateTunnelGeometry(geom, 1 / 60);
    assert.equal(stepInfo.tick, 1);
});

test('7.3 Race Ordeals split wall surfaces (Fork/Cross + melodic routes) without splitting tunnel, and unofficial mega-vessels require wave squeeze corridors', () => {
    const sysA = { id: 'sys-a', name: 'Aurelia', x: 0, y: 0, z: 0 };
    const sysB = { id: 'sys-b', name: 'Boreal', x: 0, y: 0, z: 4000 };

    const envOfficial = new WormholeEnvironment(sysA, sysB, 'Straight Line', {
        stageCardsByKey: testStageCards,
        isOfficialRace: true,
        ordealStagesByKey: {
            intro: { type: 'straight', melodicRoutes: 2 },
            verse: { type: 'fork', melodicRoutes: 2, stakes: 'Medium' },
            bridge: { type: 'cross', melodicRoutes: 3, stakes: 'High' }
        }
    });

    const introState = envOfficial.getStateAt(0.02);
    assert.equal(introState.tunnelBranches, false);
    assert.equal(introState.ordealSplitType, 'none');
    assert.equal(introState.wallPaths.filter(w => w.melodicSafe).length, 2, 'intro supports 2 safe melodic routes');

    const verseState = envOfficial.getStateAt(0.12);
    assert.equal(verseState.tunnelBranches, false, 'Fork splits wall surfaces, never the wormhole tunnel');
    assert.equal(verseState.ordealSplitType, 'fork');
    assert.ok(verseState.wallPaths.filter(w => w.diverging).length >= 2);
    assert.ok(verseState.lanes.length >= 2);

    const bridgeState = envOfficial.getStateAt(0.62);
    assert.equal(bridgeState.tunnelBranches, false, 'Cross splits wall surfaces, never the wormhole tunnel');
    assert.equal(bridgeState.ordealSplitType, 'cross');
    assert.ok(bridgeState.wallPaths.filter(w => w.crossing && w.diverging).length >= 3);
    assert.ok(bridgeState.lanes.length >= 3);

    // Official races include realspace-breach and dragged-debris, but NEVER mega-vessels
    assert.ok(envOfficial.obstacles.some(o => o.kind === 'realspace-breach'));
    assert.ok(envOfficial.obstacles.some(o => o.kind === 'dragged-debris' && o.originEnd === 'entry'));
    assert.ok(envOfficial.obstacles.some(o => o.kind === 'dragged-debris' && o.originEnd === 'exit'));
    assert.equal(envOfficial.obstacles.some(o => o.kind === 'mega-vessel'), false);

    // Non-official races can spawn a massive tanker/liner/freighter nearly filling the tunnel
    const envUnofficial = new WormholeEnvironment(sysA, sysB, 'Straight Line', {
        stageCardsByKey: testStageCards,
        isOfficialRace: false
    });
    const mega = envUnofficial.obstacles.find(o => o.kind === 'mega-vessel');
    assert.ok(mega, 'unofficial race spawns mega-vessel obstacle');

    // Without ship standing waves, clearance around the mega-vessel is tighter than a ship
    const staticCorridor = envUnofficial.findSqueezeCorridor(mega, 0.0, 7.5);
    assert.equal(staticCorridor.canSqueeze, false, 'mega-vessel blocks passage without standing wave wall flex');

    // Register racing ships generating strong standing-wave crests -> opens a squeeze corridor!
    envUnofficial.registerShip('racer-1', {
        u: mega.u,
        theta: 0,
        vortexPower: 1,
        componentFrequencies: [{ frequency: 160, amplitude: 3.5, harmonicOrder: 1 }]
    });
    const waveCorridor = envUnofficial.findSqueezeCorridor(mega, 0.0, 7.5);
    assert.equal(waveCorridor.canSqueeze, true, 'standing wave crests expand tunnel wall enough for racer to squeeze through');
    assert.equal(waveCorridor.requiresWaveSqueeze, true);
});

test('7.1 + 7.3 Quaternion-native 6-DOF transforms, 3D sphere roll without down-gravity, wormhole-frame radial gravity, swing-twist roll & rapid step speed', async () => {
    const physx = new PhysXProvider();
    await physx.init({ headless: true });

    // 1. Local force + local torque on an inverted / 90-degree-pitched body transforms cleanly via quaternion (zero gimbal lock)
    const shipMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 2.5, 4, 8));
    shipMesh.position.set(0, 0, 0);
    // Rotate +90 deg around X (local +Z now points along world -Y!)
    const pitch90 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    shipMesh.quaternion.copy(pitch90);
    physx.addCapsule(shipMesh, 1.0);
    physx.applyLocalForce(shipMesh, { x: 0, y: 0, z: 50 });
    physx.applyLocalTorque(shipMesh, { x: 0, y: 0, z: 25 });
    physx.update(1 / 60);
    const vAfterPitch = physx.getLinearVelocity(shipMesh);
    assert.ok(vAfterPitch.y < -0.5 && Math.abs(vAfterPitch.z) < 1e-4, 'local +Z thrust follows rotated quaternion into world -Y');
    const qNorm = physx.getOrientation(shipMesh).length();
    assert.ok(Math.abs(qNorm - 1.0) < 1e-5, 'integrated quaternion stays strictly normalized');

    // 2. 3D sphere accumulates quaternion spin when sliding across a surface under zero down-gravity
    const roller = new THREE.Mesh(new THREE.SphereGeometry(1.0, 8, 8));
    roller.position.set(0, 0.9, 0);
    const slab = new THREE.Mesh(new THREE.BoxGeometry(100, 1, 100));
    slab.position.set(0, -0.5, 0);
    const matHighFric = physx.createMaterial(1.0, 1.0, 0.0);
    physx.addBox(slab, 0, matHighFric);
    physx.addSphere(roller, 1.0, matHighFric);
    physx.setGravity('none');
    physx.setLinearVelocity(roller, { x: 0, y: 0, z: 10 });
    const qStart = physx.getOrientation(roller);
    for (let i = 0; i < 15; i++) physx.update(1 / 60);
    const angVel = physx.getAngularVelocity(roller);
    assert.ok(Math.abs(angVel.x) > 0.05, 'rolling sphere acquires quaternion angular spin from surface friction without down gravity');
    assert.ok(physx.getOrientation(roller).angleTo(qStart) > 1e-3);

    // 3. Wormhole-frame radial gravity pushes perpendicular to vertical loop tangent (not world XY)
    const loopEnv = new WormholeEnvironment(
        { id: 'l1', x: 0, y: 0, z: 0 },
        { id: 'l2', x: 0, y: 0, z: 1000 },
        'Straight Line',
        { topology: 'loop', loopRadius: 150 }
    );
    const apexFrame = loopEnv.getFrameAt(0.5, 48);
    const gravShip = new THREE.Mesh(new THREE.SphereGeometry(1.0, 8, 8));
    gravShip.position.copy(apexFrame.position).addScaledVector(apexFrame.normal, 8);
    physx.addSphere(gravShip, 1.0);
    physx.setGravity('wormhole-frame', 15.0, {
        frameProvider: (pos) => loopEnv.getClosestFrameForPosition(pos, 32)
    });
    physx.update(1 / 60);
    const gravVel = physx.getLinearVelocity(gravShip);
    assert.ok(Math.hypot(gravVel.x, gravVel.y, gravVel.z) > 0.1, 'wormhole-frame radial gravity accelerates radially in arbitrary 3D frame');

    // 4. Swing-twist roll extraction + quaternion camera tracking across 3D loop + rapid 200-step budget check
    const ape = new AdvancedPhysicsEngine({ playerShip: { components: [] }, activeEnvironment: loopEnv });
    await ape.init({ headless: true });
    const camDummy = {
        position: new THREE.Vector3(),
        quaternion: new THREE.Quaternion(),
        far: 10000,
        updateProjectionMatrix() {}
    };
    ape.setContext({ scene: null, camera: camDummy });
    const racingMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 2.5, 4, 8));
    racingMesh.position.copy(apexFrame.position).addScaledVector(apexFrame.normal, 5);
    const fq = loopEnv.getFrameQuaternionAt(0.5, 48);
    const rollTwist = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 3);
    racingMesh.quaternion.copy(fq).multiply(rollTwist);
    ape.createShipPhysics(racingMesh, { physicsBody: racingMesh });
    ape.updateCamera();
    assert.ok(Number.isFinite(camDummy.position.x) && Math.abs(camDummy.quaternion.length() - 1) < 1e-4);

    const extracted = ape.extractFrameTwistAngle(ape.physx.getOrientation(racingMesh), fq);
    assert.ok(Math.abs(extracted - Math.PI / 3) < 0.05, 'swing-twist quaternion decomposition recovers roll angle across 3D loop');

    const geom = loopEnv.buildTunnelGeometry({ axialSegments: 48, radialSegments: 16 });
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) {
        physx.update(1 / 60);
        loopEnv.updateTunnelGeometry(geom, 1 / 60);
    }
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 2000, `200 headless physics + dynamic tunnel ticks ran rapidly in ${elapsedMs.toFixed(1)}ms`);

    ape.physx.dispose();
    physx.dispose();
});


