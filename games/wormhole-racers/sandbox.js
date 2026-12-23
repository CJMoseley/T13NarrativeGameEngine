import * as THREE from 'three';
import { WormholeEnvironment } from '../../src/t13ne/procgen/galaxy/WormholeEnvironment.js';
import { createWormholeShaderMaterial } from '../../src/t13ne/rendering/WormholeShader.js';
import { createBasicWormholeRacer } from '../../src/t13ne/procgen/ships/T13ShipBlueprint.js';
import { ShipFactory } from '../../src/t13ne/core/ship/ShipFactory.js';
import { WormholeFlightController, resolveShipShieldCollisions } from '../../src/t13ne/games/wormhole-racers/WormholeFlightController.js';
import { WormholeRaceAudioEngine } from '../../src/t13ne/games/wormhole-racers/WormholeRaceAudioEngine.js';
import { sampleWaveformValue, computeShieldProfile } from '../../src/t13ne/games/wormhole-racers/ShieldWaveformPhysics.js';
import { T13NameGenerator } from '../../src/t13ne/modules/ai/T13NameGenerator.js';
import T13Name from '../../src/t13ne/modules/characters/t13ne-names.js';
import { computeCanonicalGeometry } from '../../src/t13ne/modules/mechanics/T13GeometryRuntime.js';
import { deriveIChingFromFacets } from '../../src/t13ne/modules/mechanics/T13IChingRuntime.js';
import { SilentOrdealPool } from '../../src/t13ne/games/wormhole-racers/WormholeCombatAndMotionEngine.js';
import { WormholeOpeningRig } from '../../src/t13ne/scenes/scenecomponents/WormholeOpeningRig.js';

const DEFAULTS = {
    topology: 'compound',
    length: 24000,
    baseRadius: 40,
    helixTurns: 3.5,
    helixRadius: 950,
    loopCount: 1,
    loopRadius: 1600,
    knotScale: 1100,
    knotP: 2,
    knotQ: 3,
    selfRepulsion: 2.25,
    gravStrength: 80000,
    axialSegments: 240,
    musicVolume: 0.55,
    opponentCount: 7,
    raceCuration: 0.65,
    shaderMode: 2,
    baseCruiseSpeed: 360,
    minSpeedMultiplier: 0.40,
    maxCleanMultiplier: 2.15,
    maxOverdriveMultiplier: 2.60,
    magneticPullGain: 2.40,
    consonanceOverrideEnabled: false,
    consonanceValue: 0.75,
    wiringSubharmonicFactor: 1.00,
    shieldWaveform: 'sine',
    overrideShieldStats: false,
    traction: 0.92,
    bounciness: 0.78,
    hardness: 0.45,
    rotationSpeed: 0.95,
    attackSpikes: 0.15,
    slideSpeed: 0.88,
    outwardGravity: 42,
    centrifugalScale: 0.48,
    insideLineBonusMax: 0.35,
    wallUpdateFrames: 6,
    coolingRate: 18
};

const PRESETS = {
    balanced: { ...DEFAULTS },
    rollercoaster: {
        ...DEFAULTS,
        topology: 'compound',
        length: 26000,
        helixTurns: 4.5,
        helixRadius: 1150,
        loopCount: 2,
        loopRadius: 1900,
        knotScale: 1250,
        centrifugalScale: 0.12
    },
    knot: {
        ...DEFAULTS,
        topology: 'knot',
        length: 22000,
        knotScale: 1700,
        knotP: 3,
        knotQ: 5,
        selfRepulsion: 2.4,
        axialSegments: 224
    },
    overdrive: {
        ...DEFAULTS,
        shieldWaveform: 'sawtooth',
        consonanceOverrideEnabled: true,
        consonanceValue: 0.25,
        maxOverdriveMultiplier: 2.85,
        magneticPullGain: 3.2,
        baseCruiseSpeed: 420
    },
    lowg: {
        ...DEFAULTS,
        outwardGravity: 14,
        centrifugalScale: 0.16,
        insideLineBonusMax: 0.50,
        shieldWaveform: 'square'
    }
};

const state = {
    ...DEFAULTS,
    camMode: 'chase', // 'chase' | 'overview'
    autoPilot: true,
    paused: false,
    audioOn: true,
    overdriveActive: false,
    slideHeld: false,
    thrusterHeld: false,
    orbitYaw: 0,
    orbitPitch: 0.22,
    chaseDist: 11.5,
    overviewDist: 5200
};

const canvas = document.getElementById('lab-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050814);

const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.5, 95000);
scene.add(new THREE.AmbientLight(0xffffff, 0.72));
const dirLight = new THREE.DirectionalLight(0xd8b236, 1.15);
dirLight.position.set(200, 400, 150);
scene.add(dirLight);
const camLight = new THREE.PointLight(0xffffff, 1.2, 320);
camera.add(camLight);
scene.add(camera);

let ship = createBasicWormholeRacer({ id: 'lab-sparrow', name: 'Tuning Lab Sparrow' });
ship.archetype = 'needle';
ship.livery = { hullColor: 0xeaf6ff, trimColor: 0x163868, canopyColor: 0x38e8ff, shieldColor: 0xffd166 };
const shipFactory = new ShipFactory(null, null);
const audio = new WormholeRaceAudioEngine();
let audioUnlocked = false;

const unlockSandboxAudio = () => {
    if (state.audioOn && !audioUnlocked) {
        audio.unlock();
        audio.applyAudioSettings({ masterVolume: state.masterVolume ?? 0.75 });
        audio.setPaused(tuningMenuOpen);
        audioUnlocked = true;
        syncTopButtons();
    }
};
window.addEventListener('pointerdown', unlockSandboxAudio);
window.addEventListener('keydown', unlockSandboxAudio);

async function upgradeToProceduralShipMesh(targetGroup) {
    if (!targetGroup) return;
    try {
        const components = await shipFactory.createRandomShip('tuning-lab-racer-1', {
            size: 'small',
            techLevel: 3,
            style: 'sleek'
        });
        const hullGroup = await shipFactory.generateProceduralShipAsync(
            components,
            { style: 'sleek', size: 'small' },
            null,
            null
        );
        if (!hullGroup) return;
        const box = new THREE.Box3().setFromObject(hullGroup);
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z);
        if (maxDim > 0.01) {
            hullGroup.scale.multiplyScalar(3.8 / maxDim);
        }
        const center = new THREE.Box3().setFromObject(hullGroup).getCenter(new THREE.Vector3());
        hullGroup.position.sub(center);

        // Remove placeholder geometry children while keeping/replacing the shield
        const oldShield = targetGroup.userData?.shieldMesh;
        for (let i = targetGroup.children.length - 1; i >= 0; i--) {
            const child = targetGroup.children[i];
            if (child !== oldShield) {
                targetGroup.remove(child);
            }
        }
        targetGroup.add(hullGroup);
        targetGroup.userData.hullGroup = hullGroup;

        const plumeMesh = new THREE.Mesh(
            new THREE.ConeGeometry(0.45, 2.6, 10),
            new THREE.MeshBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.78, depthWrite: false })
        );
        plumeMesh.rotation.x = -Math.PI / 2;
        plumeMesh.position.set(0, 0, -2.4);
        targetGroup.add(plumeMesh);
        targetGroup.userData.plumeMesh = plumeMesh;

        if (oldShield) {
            targetGroup.add(oldShield);
            targetGroup.userData.shieldMesh = oldShield;
        }
    } catch {
        // Fallback: keep basic racer mesh if ShipFactory fails
    }
}

let env = null;
let envArcLength = 24000;
let flight = null;
let rivals = [];
const collisionCooldowns = new Map();
let speedParticles = null;
let speedParticleUs = [];
let speedParticleThetas = [];
let speedParticleRads = [];
let prevForwardSpeed = 240;
let currentAccel = 0;
let raceElapsed = 0;
let topSpeed = 0;
let raceFinished = false;
let rivalsBeatenCount = 0;
let lastCommsToastAt = 0;
let commsToastTimer = null;
const finishOrder = [];
let exitTangent = new THREE.Vector3(0, 0, 1);
let exitCoastSpeed = 0;
let targetSystemGroup = null;
let landmarksGroup = null;
let obstaclesGroup = null;
let openingRig = null;
let openingActive = false;
let openingElapsed = 0;
const OPENING_DURATION = 4.0;
let openingEntryFrame = null;
let prevOpeningLeadPos = null;

function setWormholeInteriorVisible(visible) {
    if (tunnelMesh) tunnelMesh.visible = visible;
    if (speedParticles) speedParticles.visible = visible;
    if (obstaclesGroup) obstaclesGroup.visible = visible;
    if (centerLineMesh) centerLineMesh.visible = visible && (state.camMode === 'overview');
}
let tunnelObstacles = [];
let exitPortalMesh = null;
let exitPortalScale = 1.0;
let tunnelFrameCounter = 0;
let tunnelMesh = null;
let centerLineMesh = null;
let trackMat = null;

const t13NameGen = new T13NameGenerator();
const RIVAL_SPECIES = ['SPECIES_HUMANS', 'SPECIES_THERIOS', 'SPECIES_DRACO', 'SPECIES_GRENK', 'SPECIES_VEMLEK', 'SPECIES_CONVERGENT'];
const PERSONALITIES = ['Aggressor', 'Tactician', 'Reckless', 'Safe'];
const PERSONALITY_DIALOGUE = {
    Aggressor: {
        start: '"Try to hold my wake—I\'m taking the whole throat."',
        close: '"Push into my lane and I\'ll bounce you through the wall."',
        overtaken: '"Tch—clipped my shield and stole the apex. Not bad."'
    },
    Tactician: {
        start: '"Listen to the wall harmonic. Most pilots fight it—I ride it."',
        close: '"You\'re carrying too much heat into the pinch. Watch this line."',
        overtaken: '"Clean slide through the sticky band... respect."'
    },
    Reckless: {
        start: '"Heat sinks are for tourists! Full distortion from the mouth!"',
        close: '"Closer! Let\'s see whose shield cracks first!"',
        overtaken: '"Hah! You\'re even crazier than I am!"'
    },
    Safe: {
        start: '"Steady throttle, clean intervals. Finish in one piece."',
        close: '"Careful on the inside—the wall\'s going slippery ahead."',
        overtaken: '"Good pass. Hold your resonance through the bend."'
    }
};

function showCommsToast(sender, text, color = '#ffb703', durationMs = 3000) {
    const el = document.getElementById('comms-toast');
    if (!el) return;
    el.style.borderColor = color;
    el.innerHTML = `<b style="color:${color}">[${sender}]</b> ${text}`;
    el.style.display = 'block';
    clearTimeout(commsToastTimer);
    commsToastTimer = setTimeout(() => {
        el.style.display = 'none';
    }, durationMs);
}

function buildGravitationalSources(length, strength) {
    if (strength <= 0) return [];
    return [
        { position: { x: 420, y: 280, z: length * 0.28 }, strength, softening: 240 },
        { position: { x: -520, y: -320, z: length * 0.56 }, strength: strength * 1.15, softening: 260 },
        { position: { x: 360, y: -240, z: length * 0.80 }, strength: strength * 0.9, softening: 220 }
    ];
}

function buildTrackAndFlight(preserveU = false) {
    const prevU = preserveU && flight ? flight.u : 0.03;
    const prevTheta = preserveU && flight ? flight.theta : 0;
    if (!preserveU) {
        ship = createBasicWormholeRacer({ id: 'lab-sparrow', name: 'Tuning Lab Sparrow' });
        state.paused = false;
        chaseOrbitYaw = 0;
        chaseOrbitPitch = 0;
        _camInitialized = false;
        prevForwardSpeed = 0;
        currentAccel = 0;
        exitCoastSpeed = 0;
        pendingLookYawDelta = 0;
    }

    if (tunnelMesh) {
        scene.remove(tunnelMesh);
        tunnelMesh.geometry?.dispose?.();
        tunnelMesh = null;
    }
    if (centerLineMesh) {
        scene.remove(centerLineMesh);
        centerLineMesh.geometry?.dispose?.();
        centerLineMesh.material?.dispose?.();
        centerLineMesh = null;
    }
    if (!trackMat) {
        trackMat = createWormholeShaderMaterial({ speed: 1.0, shaderModeIndex: Number(state.shaderMode) || 2 });
    }
    trackMat.transparent = false;
    trackMat.depthWrite = true;
    trackMat.side = THREE.FrontSide;
    scene.fog = new THREE.FogExp2(0x03050e, 0.0012);
    trackMat.uniforms.u_shaderMode.value = Number(state.shaderMode) || 2;
    if (!scene.getObjectByName('sandbox-starfield')) {
        const starCount = 900;
        const starPos = new Float32Array(starCount * 3);
        for (let i = 0; i < starCount; i++) {
            const u = ((i * 0.61803398875) % 1) * 2 - 1;
            const phi = (i * 2.3999632) % (Math.PI * 2);
            const r = 18000;
            const s = Math.sqrt(Math.max(0, 1 - u * u));
            starPos[i * 3] = r * s * Math.cos(phi);
            starPos[i * 3 + 1] = r * u;
            starPos[i * 3 + 2] = r * s * Math.sin(phi);
        }
        const starGeo = new THREE.BufferGeometry();
        starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
        const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xcfe8ff, size: 32, sizeAttenuation: false, fog: false }));
        stars.name = 'sandbox-starfield';
        scene.add(stars);
    }

    env = new WormholeEnvironment(
        { name: 'Lab Alpha', coords: { x: 0, y: 0, z: 0 } },
        { name: 'Lab Omega', coords: { x: 0, y: 0, z: state.length } },
        state.topology === 'orbital' ? 'Orbital' : 'Straight Line',
        {
            topology: state.topology,
            length: state.length,
            baseRadius: state.baseRadius,
            helixTurns: state.helixTurns,
            helixRadius: state.helixRadius,
            loopCount: state.loopCount,
            loopRadius: state.loopRadius,
            knotScale: state.knotScale,
            knotP: state.knotP,
            knotQ: state.knotQ,
            selfRepulsionClearanceFactor: state.selfRepulsion,
            frameResolution: 192,
            gravitationalSources: buildGravitationalSources(state.length, state.gravStrength)
        }
    );

    const geom = env.buildTunnelGeometry({ axialSegments: state.axialSegments, radialSegments: 32 });
    tunnelMesh = new THREE.Mesh(geom, trackMat);
    tunnelMesh.renderOrder = 0;
    scene.add(tunnelMesh);

    const baseSplineRes = Math.min(state.axialSegments, 192);
    env._computeFrames(baseSplineRes, 0);
    const pts = [];
    let arcLen = 0;
    for (let i = 0; i <= state.axialSegments; i++) {
        const p = env.getFrameAt(i / state.axialSegments, baseSplineRes, 0).position;
        if (i > 0) arcLen += p.distanceTo(pts[i - 1]);
        pts.push(p);
    }
    envArcLength = Math.max(100, arcLen);
    const lineGeom = new THREE.BufferGeometry().setFromPoints(pts);
    centerLineMesh = new THREE.Line(
        lineGeom,
        new THREE.LineBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.45 })
    );
    centerLineMesh.visible = state.camMode === 'overview';
    scene.add(centerLineMesh);

    if (flight?.mesh) {
        scene.remove(flight.mesh);
    }
    for (const r of rivals) {
        if (r.flight?.mesh) scene.remove(r.flight.mesh);
    }
    rivals = [];

    // 260 glowing speed-dust particles inside the tunnel for visceral sense of speed
    if (!speedParticles) {
        const count = 260;
        const pPos = new Float32Array(count * 3);
        speedParticleUs = new Float32Array(count);
        speedParticleThetas = new Float32Array(count);
        speedParticleRads = new Float32Array(count);
        for (let i = 0; i < count; i++) {
            speedParticleUs[i] = (i / count);
            speedParticleThetas[i] = (i * 2.39996) % (Math.PI * 2);
            speedParticleRads[i] = 0.35 + ((i * 17) % 55) / 100;
        }
        const pGeom = new THREE.BufferGeometry();
        pGeom.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
        speedParticles = new THREE.Points(
            pGeom,
            new THREE.PointsMaterial({ color: 0xeaf6ff, size: 0.45, transparent: true, opacity: 0.72, depthWrite: false })
        );
        scene.add(speedParticles);
    }

    const racePool = new SilentOrdealPool({
        seed: `race-ordeal-${state.topology}-${state.length}`,
        maxPool: 7
    });
    const ordealHand = [];
    const refillHand = () => {
        while (ordealHand.length < 7) {
            const drawn = racePool.drawCard();
            if (!drawn) break;
            ordealHand.push(drawn);
        }
    };
    const assignCardFromHand = ({ targetValue = 7, preferredSuit = null } = {}) => {
        refillHand();
        if (ordealHand.length === 0) return racePool.drawCard();
        let bestIdx = 0;
        let bestScore = Infinity;
        for (let i = 0; i < ordealHand.length; i++) {
            const c = ordealHand[i];
            const score = Math.abs((c?.value || 7) - targetValue) - (preferredSuit && c?.suit === preferredSuit ? 2.5 : 0);
            if (score < bestScore) {
                bestScore = score;
                bestIdx = i;
            }
        }
        const [picked] = ordealHand.splice(bestIdx, 1);
        refillHand();
        return picked;
    };
    refillHand();
    const playerCard = assignCardFromHand({ targetValue: 7 });
    const playerStartSpeed = 230 + (((playerCard?.value || 7) / 13) * 65);
    flight = new WormholeFlightController(ship, env, {
        startU: prevU,
        startTheta: prevTheta,
        startSpeed: playerStartSpeed,
        physicsMode: '3d-inertial',
        arcLength: envArcLength,
        engineerAutoTune: Boolean(state.engineerAutoTune),
        engineMode: env.song?.modeName || 'Ionian',
        shieldWaveform: state.shieldWaveform,
        overdriveActive: state.overdriveActive,
        tuningOverrides: buildOverrides()
    });
    scene.add(flight.mesh);
    upgradeToProceduralShipMesh(flight.mesh);

    const rivalWaves = ['triangle', 'sawtooth', 'square', 'sine'];
    const rivalArchetypes = ['delta', 'twin-boom', 'catamaran', 'needle'];
    const rivalLiveries = [
        { hullColor: 0xe63946, trimColor: 0x3c1642, canopyColor: 0xffd166, shieldColor: 0xff6b6b },
        { hullColor: 0x2ec4b6, trimColor: 0x102a43, canopyColor: 0xcbf3f0, shieldColor: 0x4cc9f0 },
        { hullColor: 0x7b2cbf, trimColor: 0x240046, canopyColor: 0xfcbf49, shieldColor: 0xc77dff },
        { hullColor: 0xf77f00, trimColor: 0x2b2d42, canopyColor: 0xffffff, shieldColor: 0xff9f1c }
    ];
    const rivalThetas = [-0.35, 0.35, -0.75, 0.75, -1.1, 1.1];
    const oppCount = Math.max(0, Math.min(24, Number(state.opponentCount) || 0));
    const curatedChase = (Number(state.raceCuration) || 0) >= 0.35;
    const speciesByArch = {
        SPECIES_DRACO: { archetype: 'delta', waveform: 'sawtooth' },
        SPECIES_CONVERGENT: { archetype: 'needle', waveform: 'sine' },
        SPECIES_GRENK: { archetype: 'catamaran', waveform: 'square' },
        SPECIES_THERIOS: { archetype: 'twin-boom', waveform: 'triangle' },
        SPECIES_VEMLEK: { archetype: 'delta', waveform: 'square' }
    };
    for (let i = 0; i < oppCount; i++) {
        const rShip = createBasicWormholeRacer({ id: `lab-rival-${i + 1}`, name: `Rival ${i + 1}` });
        const speciesKey = RIVAL_SPECIES[i % RIVAL_SPECIES.length];
        const rawName = t13NameGen.generatePlaceholder(
            { type: 'Pilot', speciesKey },
            `wormhole-racer-${i + 1}-${Math.floor(Date.now() / 60000)}`
        );
        const t13Name = new T13Name(rawName);
        const geom = computeCanonicalGeometry(t13Name.common);
        const gNum = Number.isFinite(geom?.geometryNumber) ? geom.geometryNumber : (t13Name.geometryData.geometryNumber % 13);
        const iching = deriveIChingFromFacets({
            Zeal: 4 + (gNum % 6),
            Craft: 4 + ((t13Name.geometryData.facade || 3) % 6),
            Rook: 4 + ((t13Name.geometryData.soul || 2) % 6)
        });
        const hexNum = Number(iching?.hexagramNumber || 32);
        const yangRatio = Math.max(0, Math.min(1, ((hexNum * 7) % 64) / 63));
        const personality = [1, 5, 8].includes(gNum) ? 'Reckless'
            : ([3, 9, 11].includes(gNum) ? 'Aggressor'
                : ([2, 6, 12].includes(gNum) ? 'Safe' : 'Tactician'));
        const spSpec = speciesByArch[speciesKey] || {
            archetype: rivalArchetypes[gNum % rivalArchetypes.length],
            waveform: rivalWaves[gNum % rivalWaves.length]
        };
        const hullHue = ((t13Name.geometryData.soul || 1) % 13) / 13;
        const hullCol = new THREE.Color().setHSL(hullHue, 0.72, 0.52).getHex();
        const shieldCol = new THREE.Color().setHSL((hullHue + 0.15) % 1, 0.85, 0.62).getHex();
        rShip.archetype = spSpec.archetype;
        rShip.livery = { hullColor: hullCol, trimColor: 0x162238, canopyColor: 0xeaf6ff, shieldColor: shieldCol };
        const row = Math.floor(i / 4);
        const col = i % 4;
        const rTheta = ((col / 4) * Math.PI * 2 + row * 0.45) % (Math.PI * 2) - Math.PI;
        const rStartU = curatedChase
            ? Math.min(0.85, prevU + 0.0012 + row * 0.0016 + col * 0.0004)
            : Math.min(0.85, prevU + 0.0008 * (row + 1) + col * 0.0003);
        const rCard = racePool.drawCard();
        const rFlight = new WormholeFlightController(rShip, env, {
            startU: rStartU,
            startTheta: rTheta,
            startSpeed: 230 + (((rCard?.value || 7) / 13) * 65),
            physicsMode: '3d-inertial',
            arcLength: envArcLength,
            engineerAutoTune: true,
            engineMode: env.song?.modeName || 'Ionian',
            shieldWaveform: spSpec.waveform,
            tuningOverrides: buildOverrides()
        });
        rFlight.mesh.scale.setScalar(1.0);
        scene.add(rFlight.mesh);
        rivals.push({
            id: `rival-${i + 1}`,
            name: t13Name.common,
            t13Name,
            personality,
            lines: PERSONALITY_DIALOGUE[personality],
            flight: rFlight,
            preferredTheta: rTheta,
            skill: 0.95 + yangRatio * 0.13,
            heatLimitRatio: 0.56 + yangRatio * 0.32,
            wasAhead: curatedChase,
            beaten: false,
            tauntedStart: false,
            tauntedClose: false,
            exitCoastSpeed: 0
        });
    }

    env.updateTunnelGeometry(tunnelMesh.geometry, 0);
    flight.snapToWall();
    flight.reclampToLiveWall(0);
    for (const r of rivals) {
        r.flight.snapToWall();
        r.flight.reclampToLiveWall(0);
    }

    if (landmarksGroup) {
        scene.remove(landmarksGroup);
    }
    if (obstaclesGroup) {
        scene.remove(obstaclesGroup);
    }
    landmarksGroup = new THREE.Group();
    obstaclesGroup = new THREE.Group();
    tunnelObstacles = [];
    // 1. Giant Ringed Planet at gravitationalSources[0] (or u=0.28 fallback)
    const gSrcs = Array.isArray(env.gravitationalSources) ? env.gravitationalSources : [];
    const fPlanet = env.getFrameAt(0.28, 192, 0);
    const ringedPlanet = new THREE.Mesh(
        new THREE.SphereGeometry(180, 24, 18),
        new THREE.MeshPhongMaterial({ color: 0xe09f5a, emissive: 0x241308 })
    );
    if (gSrcs[0]?.position) {
        ringedPlanet.position.set(gSrcs[0].position.x, gSrcs[0].position.y, gSrcs[0].position.z);
    } else {
        ringedPlanet.position.copy(fPlanet.position).addScaledVector(fPlanet.normal, 420).addScaledVector(fPlanet.binormal, 120);
    }
    const saturnRing = new THREE.Mesh(
        new THREE.RingGeometry(230, 340, 48),
        new THREE.MeshBasicMaterial({ color: 0xf4d58d, side: THREE.DoubleSide, transparent: true, opacity: 0.55 })
    );
    saturnRing.rotation.x = Math.PI * 0.38;
    ringedPlanet.add(saturnRing);
    landmarksGroup.add(ringedPlanet);

    // 2. Blazing Binary Star at gravitationalSources[1] (or u=0.55 fallback)
    const fStar = env.getFrameAt(0.55, 192, 0);
    const starA = new THREE.Mesh(new THREE.SphereGeometry(110, 20, 16), new THREE.MeshBasicMaterial({ color: 0xffe066 }));
    if (gSrcs[1]?.position) {
        starA.position.set(gSrcs[1].position.x, gSrcs[1].position.y, gSrcs[1].position.z);
    } else {
        starA.position.copy(fStar.position).addScaledVector(fStar.normal, -380).addScaledVector(fStar.binormal, 260);
    }
    const starB = new THREE.Mesh(new THREE.SphereGeometry(72, 18, 14), new THREE.MeshBasicMaterial({ color: 0x70d6ff }));
    starB.position.copy(starA.position).add(new THREE.Vector3(210, 90, -80));
    landmarksGroup.add(starA, starB);

    // 3. Black Hole with Accretion Disk at gravitationalSources[2] (or u=0.78 fallback)
    const fBH = env.getFrameAt(0.78, 192, 0);
    const blackHole = new THREE.Mesh(new THREE.SphereGeometry(130, 24, 18), new THREE.MeshBasicMaterial({ color: 0x020206 }));
    if (gSrcs[2]?.position) {
        blackHole.position.set(gSrcs[2].position.x, gSrcs[2].position.y, gSrcs[2].position.z);
    } else {
        blackHole.position.copy(fBH.position).addScaledVector(fBH.binormal, -360).addScaledVector(fBH.normal, 180);
    }
    const accretion = new THREE.Mesh(
        new THREE.TorusGeometry(210, 18, 12, 48),
        new THREE.MeshBasicMaterial({ color: 0xff6b35, transparent: true, opacity: 0.8 })
    );
    accretion.rotation.x = Math.PI * 0.42;
    blackHole.add(accretion);
    landmarksGroup.add(blackHole);

    // 4. Ordeal & Dramatic-Stage Triggered Tunnel Obstacles (no random rolls)
    const astGeom = new THREE.DodecahedronGeometry(3.4, 0);
    const astMat = new THREE.MeshStandardMaterial({ color: 0x7b8394, roughness: 0.85, metalness: 0.15 });
    const breachMat = new THREE.MeshStandardMaterial({ color: 0xff4b6e, emissive: 0x440818, roughness: 0.4 });
    const spawnOrdealObstacle = (au, aTheta, kind = 'dragged-debris', radius = 3.4) => {
        const af = env.getFrameAt(au, 192, 0);
        const ar = Math.max(8, env.getProfileRadiusAt(au) - 6.5);
        const mesh = new THREE.Mesh(astGeom, kind === 'realspace-breach' ? breachMat : astMat);
        mesh.scale.setScalar(radius / 3.4);
        mesh.position.copy(af.position)
            .addScaledVector(af.normal, Math.cos(aTheta) * ar)
            .addScaledVector(af.binormal, Math.sin(aTheta) * ar);
        obstaclesGroup.add(mesh);
        tunnelObstacles.push({ u: au, theta: aTheta, radius, kind, mesh });
    };
    const activeObs = typeof env.getActiveObstacles === 'function' ? env.getActiveObstacles(0) : [];
    for (const obs of activeObs) {
        spawnOrdealObstacle(obs.u ?? 0.5, obs.theta ?? 0, obs.kind || 'dragged-debris', obs.kind === 'mega-vessel' ? 6.0 : 3.6);
    }
    const courseSections = Array.isArray(env.course?.sections) ? env.course.sections : [];
    courseSections.forEach((sec, idx) => {
        const isOrdeal = sec?.ordealStage === 'Fork' || sec?.ordealStage === 'Cross'
            || sec?.name === 'Bridge' || sec?.name === 'Solo' || (Number(sec?.instability) || 0) >= 0.48;
        if (isOrdeal && Number.isFinite(sec.startU) && Number.isFinite(sec.endU)) {
            const su = (sec.startU + sec.endU) * 0.5;
            const targetValue = Math.max(1, Math.min(13, Math.round(1 + (Number(sec?.instability) || 0.4) * 12)));
            const preferredSuit = su > 0.7 ? 'Spades' : (su > 0.45 ? 'Diamonds' : 'Clubs');
            const sig = assignCardFromHand({ targetValue, preferredSuit });
            const sTheta = (((sig?.value || 1) / 13) * Math.PI * 2) - Math.PI;
            spawnOrdealObstacle(su, sTheta, sec.ordealStage ? 'realspace-breach' : 'dragged-debris', 3.5);
        }
    });
    scene.add(landmarksGroup);
    scene.add(obstaclesGroup);

    // Build Target Solar System beyond the wormhole exit
    if (targetSystemGroup) {
        scene.remove(targetSystemGroup);
    }
    targetSystemGroup = new THREE.Group();
    const exitFrame = env.getFrameAt(1.0, 192, 0);
    exitTangent.copy(exitFrame.tangent).normalize();
    const starPos = exitFrame.position.clone()
        .addScaledVector(exitTangent, 950)
        .addScaledVector(exitFrame.normal, 380)
        .addScaledVector(exitFrame.binormal, 220);
    const targetStar = new THREE.Mesh(
        new THREE.SphereGeometry(140, 24, 18),
        new THREE.MeshBasicMaterial({ color: 0xffe49e })
    );
    targetStar.position.copy(starPos);
    const planetPos = exitFrame.position.clone()
        .addScaledVector(exitTangent, 520)
        .addScaledVector(exitFrame.normal, -140)
        .addScaledVector(exitFrame.binormal, -60);
    const destPlanet = new THREE.Mesh(
        new THREE.SphereGeometry(110, 28, 22),
        new THREE.MeshPhongMaterial({ color: 0x3b82f6, emissive: 0x0b1f44, shininess: 28 })
    );
    destPlanet.position.copy(planetPos);
    targetSystemGroup.add(targetStar, destPlanet);
    exitPortalMesh = new THREE.Mesh(
        new THREE.CircleGeometry(state.baseRadius * 0.95, 32),
        new THREE.MeshBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false })
    );
    exitPortalMesh.position.copy(exitFrame.position);
    exitPortalMesh.lookAt(exitFrame.position.clone().add(exitTangent));
    exitPortalMesh.visible = false;
    exitPortalScale = 1.0;
    if (openingRig) {
        scene.remove(openingRig.group);
        openingRig.dispose();
        openingRig = null;
    }
    openingActive = false;
    openingElapsed = 0;
    openingEntryFrame = null;
    prevOpeningLeadPos = null;

    targetSystemGroup.add(exitPortalMesh);
    if (!preserveU) {
        openingActive = false;
        openingElapsed = 0;
        setWormholeInteriorVisible(!raceFinished);
        if (flight?.mesh) flight.mesh.visible = true;
        for (const r of rivals) {
            if (r.flight?.mesh) r.flight.mesh.visible = true;
        }
    } else {
        setWormholeInteriorVisible(!raceFinished);
    }
    scene.add(targetSystemGroup);

    if (!preserveU) {
        raceElapsed = 0;
        topSpeed = 0;
        raceFinished = false;
        rivalsBeatenCount = 0;
        finishOrder.length = 0;
        const toast = document.getElementById('comms-toast');
        if (toast) toast.style.display = 'none';
        if (exitPortalMesh) {
            exitPortalMesh.visible = false;
            exitPortalMesh.scale.setScalar(1.0);
        }
        exitPortalScale = 1.0;
        const fin = document.getElementById('finish-overlay');
        if (fin) {
            fin.style.display = 'none';
            const h2 = fin.querySelector('h2');
            if (h2) {
                h2.textContent = 'WORMHOLE CLEARED';
                h2.style.color = 'var(--accent)';
            }
        }
    }
    snapChaseCamera(1.0);
}

function buildOverrides() {
    return {
        baseCruiseSpeed: state.baseCruiseSpeed,
        minSpeedMultiplier: state.minSpeedMultiplier,
        maxCleanMultiplier: state.maxCleanMultiplier,
        maxOverdriveMultiplier: state.maxOverdriveMultiplier,
        magneticPullGain: state.magneticPullGain,
        consonanceOverride: state.consonanceOverrideEnabled ? state.consonanceValue : null,
        wiringSubharmonicFactor: state.wiringSubharmonicFactor,
        overrideShieldStats: state.overrideShieldStats,
        traction: state.traction,
        bounciness: state.bounciness,
        hardness: state.hardness,
        rotationSpeed: state.rotationSpeed,
        attackSpikes: state.attackSpikes,
        slideSpeed: state.slideSpeed,
        outwardGravity: state.outwardGravity,
        centrifugalScale: state.centrifugalScale,
        insideLineBonusMax: state.insideLineBonusMax,
        coolingRate: state.coolingRate
    };
}

function syncFlightOverrides() {
    if (!flight) return;
    const ov = buildOverrides();
    flight.tuningOverrides = ov;
    flight.setShieldWaveform(state.shieldWaveform);
    flight.setOverdrive(state.overdriveActive);
    for (const r of rivals) {
        r.flight.tuningOverrides = ov;
    }
    updateDerivedStatSliders();
    updateJsonPreview();
}

function updateDerivedStatSliders() {
    if (state.overrideShieldStats) return;
    const p = computeShieldProfile(state.shieldWaveform, {
        overdrive: state.overdriveActive,
        wiringSubharmonicFactor: state.wiringSubharmonicFactor
    });
    for (const k of ['traction', 'bounciness', 'hardness', 'rotationSpeed', 'attackSpikes', 'slideSpeed']) {
        state[k] = p[k];
        const el = document.getElementById(`s-${k}`);
        const valEl = document.getElementById(`v-${k}`);
        if (el) el.value = p[k];
        if (valEl) valEl.textContent = Number(p[k]).toFixed(2);
    }
}

function updateJsonPreview() {
    const out = {
        track: {
            topology: state.topology,
            length: state.length,
            baseRadius: state.baseRadius,
            helixTurns: state.helixTurns,
            helixRadius: state.helixRadius,
            loopCount: state.loopCount,
            loopRadius: state.loopRadius,
            knotScale: state.knotScale,
            knotP: state.knotP,
            knotQ: state.knotQ,
            selfRepulsion: state.selfRepulsion,
            gravStrength: state.gravStrength,
            axialSegments: state.axialSegments
        },
        physics: buildOverrides(),
        shieldWaveform: state.shieldWaveform,
        overdriveActive: state.overdriveActive
    };
    const preview = document.getElementById('json-preview');
    if (preview) preview.value = JSON.stringify(out, null, 2);
}

// Input & camera orbit
const keys = new Set();
window.addEventListener('keydown', (e) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
    }
    if (e.repeat) return;
    keys.add(e.code);
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        flight?.retuneByFifth?.(1);
    } else if (e.code === 'ControlLeft' || e.code === 'ControlRight') {
        e.preventDefault();
        flight?.retuneByFifth?.(-1);
    } else if (e.code === 'KeyZ' || e.code === 'Backslash' || e.code === 'IntlBackslash') {
        state.overdriveActive = true;
        syncTopButtons();
    } else if (e.code === 'Space') {
        state.slideHeld = true;
    } else if (e.code === 'KeyF') {
        state.thrusterHeld = true;
    } else if (e.code === 'Escape') {
        toggleTuningMenu();
    } else if (e.code === 'KeyQ') {
        flight?.retuneByStep?.(-1);
    } else if (e.code === 'KeyE') {
        flight?.retuneByStep?.(1);
    } else if (e.code === 'KeyR') {
        chaseOrbitYaw = 0;
        chaseOrbitPitch = 0.28;
    } else if (e.code === 'Digit1') selectWaveform('sine');
    else if (e.code === 'Digit2') selectWaveform('triangle');
    else if (e.code === 'Digit3') selectWaveform('sawtooth');
    else if (e.code === 'Digit4') selectWaveform('square');
});
window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
    if (e.code === 'KeyZ' || e.code === 'Backslash' || e.code === 'IntlBackslash') {
        state.overdriveActive = false;
        syncTopButtons();
    } else if (e.code === 'Space') {
        state.slideHeld = false;
    } else if (e.code === 'KeyF') {
        state.thrusterHeld = false;
    }
});

let dragging = false;
let lastMouse = null;
let chaseOrbitYaw = 0;
let chaseOrbitPitch = 0.28;
let pendingLookYawDelta = 0;
let pendingAirYaw = 0;
let pendingAirPitch = 0;
const prevPadButtons = new Set();

function pollGamepad(dt) {
    const pads = navigator.getGamepads?.();
    const gp = pads ? Array.from(pads).find(Boolean) : null;
    if (!gp) {
        prevPadButtons.clear();
        return { moveFwd: 0, moveRight: 0, lookYaw: 0, slideHeld: false, thrusterHeld: false, distortionHeld: false };
    }
    const dz = (v) => (Math.abs(v) < 0.15 ? 0 : v);
    const moveRight = dz(gp.axes[0] || 0);
    const moveFwd = -dz(gp.axes[1] || 0);
    const lookYaw = -dz(gp.axes[2] || 0) * 2.2 * dt;
    const lookPitch = dz(gp.axes[3] || 0) * 1.6 * dt;
    if (lookPitch) {
        chaseOrbitPitch = Math.max(-0.55, Math.min(0.95, chaseOrbitPitch + lookPitch));
    }
    const edge = (idx) => {
        const pressed = Boolean(gp.buttons?.[idx]?.pressed);
        const was = prevPadButtons.has(idx);
        if (pressed) prevPadButtons.add(idx);
        else prevPadButtons.delete(idx);
        return pressed && !was;
    };
    if (edge(12)) flight?.retuneByStep?.(1);
    if (edge(13)) flight?.retuneByStep?.(-1);
    if (edge(15) || edge(5)) flight?.retuneByFifth?.(1);
    if (edge(14) || edge(4)) flight?.retuneByFifth?.(-1);
    if (edge(7) && audioUnlocked && state.audioOn) audio.playWeaponFire('cannon');
    return {
        moveFwd,
        moveRight,
        lookYaw,
        slideHeld: Boolean(gp.buttons?.[0]?.pressed),
        distortionHeld: Boolean(gp.buttons?.[1]?.pressed || gp.buttons?.[10]?.pressed),
        thrusterHeld: Boolean(gp.buttons?.[6]?.pressed)
    };
}
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
    if (state.camMode === 'chase' && !tuningMenuOpen && !raceFinished) {
        if (e.button === 0) {
            state.thrusterHeld = true;
            if (document.pointerLockElement !== canvas) {
                Promise.resolve(canvas.requestPointerLock?.()).catch(() => {});
            }
        } else if (e.button === 2) {
            if (audioUnlocked && state.audioOn) {
                audio.playWeaponFire('cannon');
            }
        }
        return;
    }
    dragging = true;
    lastMouse = { x: e.clientX, y: e.clientY };
});
window.addEventListener('pointerup', (e) => {
    if (e.button === 0) state.thrusterHeld = false;
    dragging = false;
});
window.addEventListener('pointermove', (e) => {
    if (state.camMode === 'chase' && !tuningMenuOpen) {
        if (document.pointerLockElement === canvas) {
            if (flight?.airborne) {
                pendingAirYaw -= (e.movementX || 0) * 0.004;
                pendingAirPitch -= (e.movementY || 0) * 0.004;
            } else {
                if (state.autoPilot || e.altKey) {
                    chaseOrbitYaw -= (e.movementX || 0) * 0.0045;
                } else {
                    pendingLookYawDelta -= (e.movementX || 0) * 0.0035;
                }
                chaseOrbitPitch = Math.max(-0.55, Math.min(0.95, chaseOrbitPitch + (e.movementY || 0) * 0.004));
            }
        }
        return;
    }
    if (!dragging) return;
    const dx = lastMouse ? (e.clientX - lastMouse.x) : 0;
    const dy = lastMouse ? (e.clientY - lastMouse.y) : 0;
    lastMouse = { x: e.clientX, y: e.clientY };
    state.orbitYaw -= dx * 0.006;
    state.orbitPitch = Math.max(-1.2, Math.min(1.2, state.orbitPitch + dy * 0.006));
});
canvas.addEventListener('wheel', (e) => {
    if (state.camMode === 'overview') {
        state.overviewDist = Math.max(400, Math.min(35000, state.overviewDist + e.deltaY * 4));
    } else {
        state.chaseDist = Math.max(8, Math.min(45, state.chaseDist + Math.sign(e.deltaY) * 1.5));
    }
}, { passive: true });

function selectWaveform(wave) {
    state.shieldWaveform = wave;
    document.querySelectorAll('#wave-btns [data-wave]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.wave === wave);
    });
    syncFlightOverrides();
}

function syncTopButtons() {
    document.getElementById('btn-cam-mode').textContent = state.camMode === 'chase' ? 'Cam: Chase Flight' : 'Cam: 3D Track Overview';
    document.getElementById('btn-autopilot').textContent = `Auto-Pilot: ${state.autoPilot ? 'ON' : 'OFF'}`;
    document.getElementById('btn-autopilot').classList.toggle('active', state.autoPilot);
    document.getElementById('btn-pause').textContent = state.paused ? 'Resume' : 'Pause';
    document.getElementById('btn-audio').textContent = !state.audioOn
        ? 'Audio: OFF'
        : (audioUnlocked ? 'Audio: ON' : 'Audio: CLICK TO START');
    document.getElementById('btn-audio').classList.toggle('active', state.audioOn);
    const ovrBtn = document.getElementById('btn-overdrive');
    ovrBtn.textContent = `Distortion [Z / \\]: ${state.overdriveActive ? 'ON' : 'OFF'}`;
    ovrBtn.classList.toggle('active', state.overdriveActive);
}

// Wire UI buttons & sliders
let tuningMenuOpen = false;
function toggleTuningMenu(force = null) {
    tuningMenuOpen = force === null ? !tuningMenuOpen : Boolean(force);
    const sidebar = document.getElementById('sidebar');
    if (sidebar) sidebar.classList.toggle('open', tuningMenuOpen);
    state.paused = tuningMenuOpen;
    if (audioUnlocked) {
        audio.setPaused(!state.audioOn || tuningMenuOpen);
    }
    syncTopButtons();
    resize();
}
document.getElementById('btn-tuning-menu')?.addEventListener('click', () => toggleTuningMenu());
document.getElementById('btn-close-tuning')?.addEventListener('click', () => toggleTuningMenu(false));

document.getElementById('btn-cam-mode').onclick = () => {
    state.camMode = state.camMode === 'chase' ? 'overview' : 'chase';
    if (centerLineMesh) centerLineMesh.visible = state.camMode === 'overview' && !raceFinished;
    if (raceFinished) setWormholeInteriorVisible(false);
    syncTopButtons();
};
document.getElementById('btn-autopilot').onclick = () => {
    state.autoPilot = !state.autoPilot;
    syncTopButtons();
};
document.getElementById('btn-pause').onclick = () => {
    state.paused = !state.paused;
    syncTopButtons();
};
document.getElementById('btn-reset-ship').onclick = () => {
    buildTrackAndFlight(false);
};
document.getElementById('btn-race-again')?.addEventListener('click', () => buildTrackAndFlight(false));
document.getElementById('btn-finish-tuning')?.addEventListener('click', () => {
    const fin = document.getElementById('finish-overlay');
    if (fin) fin.style.display = 'none';
    toggleTuningMenu(true);
});
document.getElementById('btn-audio').onclick = (e) => {
    e?.stopPropagation?.();
    document.getElementById('btn-audio')?.blur?.();
    if (!audioUnlocked) {
        state.audioOn = true;
        audio.unlock();
        audio.setPaused(tuningMenuOpen);
        audioUnlocked = true;
    } else {
        state.audioOn = !state.audioOn;
        audio.setPaused(!state.audioOn || tuningMenuOpen);
    }
    syncTopButtons();
};
document.getElementById('btn-overdrive').onclick = () => {
    state.overdriveActive = !state.overdriveActive;
    syncFlightOverrides();
    syncTopButtons();
};
const slideBtn = document.getElementById('btn-slide');
slideBtn.onpointerdown = () => { state.slideHeld = true; };
slideBtn.onpointerup = () => { state.slideHeld = false; };
slideBtn.onpointerleave = () => { state.slideHeld = false; };

document.querySelectorAll('#wave-btns [data-wave]').forEach(btn => {
    btn.onclick = () => selectWaveform(btn.dataset.wave);
});

document.getElementById('btn-copy-json').onclick = () => {
    const text = document.getElementById('json-preview').value;
    navigator.clipboard?.writeText?.(text);
};
document.getElementById('btn-reset-defaults').onclick = () => applyPreset('balanced');
document.querySelectorAll('[data-preset]').forEach(btn => {
    btn.onclick = () => applyPreset(btn.dataset.preset);
});

const TRACK_KEYS = new Set(['topology', 'length', 'baseRadius', 'helixTurns', 'helixRadius', 'loopCount', 'loopRadius', 'knotScale', 'knotP', 'knotQ', 'selfRepulsion', 'gravStrength', 'axialSegments', 'opponentCount']);

function bindSlider(id, key, rebuildTrack = false, decimals = 2) {
    const el = document.getElementById(id);
    const valEl = document.getElementById(`v-${key}`);
    if (!el) return;
    el.addEventListener('input', () => {
        state[key] = el.tagName === 'SELECT' ? el.value : Number(el.value);
        if (valEl) valEl.textContent = el.tagName === 'SELECT' ? el.value : Number(el.value).toFixed(decimals);
        if (rebuildTrack || TRACK_KEYS.has(key)) {
            buildTrackAndFlight(true);
        } else {
            syncFlightOverrides();
        }
        updateJsonPreview();
    });
}

bindSlider('s-topology', 'topology', true, 0);
bindSlider('s-length', 'length', true, 0);
bindSlider('s-baseRadius', 'baseRadius', true, 0);
bindSlider('s-helixTurns', 'helixTurns', true, 2);
bindSlider('s-helixRadius', 'helixRadius', true, 0);
bindSlider('s-loopCount', 'loopCount', true, 0);
bindSlider('s-loopRadius', 'loopRadius', true, 0);
bindSlider('s-knotScale', 'knotScale', true, 0);
bindSlider('s-knotP', 'knotP', true, 0);
bindSlider('s-knotQ', 'knotQ', true, 0);
bindSlider('s-selfRepulsion', 'selfRepulsion', true, 2);
bindSlider('s-gravStrength', 'gravStrength', true, 0);
bindSlider('s-axialSegments', 'axialSegments', true, 0);
document.getElementById('s-musicVolume')?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    state.musicVolume = val;
    const valEl = document.getElementById('v-musicVolume');
    if (valEl) valEl.textContent = val.toFixed(2);
    audio.applyAudioSettings({ masterVolume: val });
});
bindSlider('s-opponentCount', 'opponentCount', true, 0);
bindSlider('s-raceCuration', 'raceCuration', false, 2);
bindSlider('s-shaderMode', 'shaderMode', false, 0);

bindSlider('s-baseCruiseSpeed', 'baseCruiseSpeed', false, 0);
bindSlider('s-minSpeedMultiplier', 'minSpeedMultiplier', false, 2);
bindSlider('s-maxCleanMultiplier', 'maxCleanMultiplier', false, 2);
bindSlider('s-maxOverdriveMultiplier', 'maxOverdriveMultiplier', false, 2);
bindSlider('s-magneticPullGain', 'magneticPullGain', false, 2);
bindSlider('s-consonanceValue', 'consonanceValue', false, 2);
bindSlider('s-wiringSubharmonicFactor', 'wiringSubharmonicFactor', false, 2);

bindSlider('s-traction', 'traction', false, 2);
bindSlider('s-bounciness', 'bounciness', false, 2);
bindSlider('s-hardness', 'hardness', false, 2);
bindSlider('s-rotationSpeed', 'rotationSpeed', false, 2);
bindSlider('s-attackSpikes', 'attackSpikes', false, 2);
bindSlider('s-slideSpeed', 'slideSpeed', false, 2);
bindSlider('s-outwardGravity', 'outwardGravity', false, 0);
bindSlider('s-centrifugalScale', 'centrifugalScale', false, 2);
bindSlider('s-insideLineBonusMax', 'insideLineBonusMax', false, 2);
bindSlider('s-coolingRate', 'coolingRate', false, 0);
bindSlider('s-wallUpdateFrames', 'wallUpdateFrames', false, 0);

document.getElementById('c-engineerAutoTune')?.addEventListener('change', (e) => {
    state.engineerAutoTune = e.target.checked;
    if (flight) flight.engineerAutoTune = state.engineerAutoTune;
});
document.getElementById('c-consonanceOverride').addEventListener('change', (e) => {
    state.consonanceOverrideEnabled = e.target.checked;
    syncFlightOverrides();
});
document.getElementById('c-overrideShieldStats').addEventListener('change', (e) => {
    state.overrideShieldStats = e.target.checked;
    syncFlightOverrides();
});

function applyPreset(name) {
    const p = PRESETS[name] || PRESETS.balanced;
    const prevOpps = state.opponentCount;
    Object.assign(state, p);
    if (name !== 'balanced') {
        state.opponentCount = prevOpps;
    }
    state.overdriveActive = name === 'overdrive';
    for (const [k, v] of Object.entries(p)) {
        const el = document.getElementById(`s-${k}`);
        const valEl = document.getElementById(`v-${k}`);
        if (el) el.value = v;
        if (valEl) valEl.textContent = typeof v === 'number' ? (Number.isInteger(v) && v > 10 ? String(v) : v.toFixed(2)) : String(v);
    }
    document.getElementById('c-consonanceOverride').checked = state.consonanceOverrideEnabled;
    document.getElementById('c-overrideShieldStats').checked = state.overrideShieldStats;
    selectWaveform(state.shieldWaveform);
    buildTrackAndFlight(false);
    syncTopButtons();
    updateJsonPreview();
}

// Oscilloscope renderer
const scopeCanvas = document.getElementById('lab-oscilloscope');
const scopeCtx = scopeCanvas.getContext('2d');
let scopePhase = 0;

function drawScope(tel, dt) {
    scopePhase += dt * (tel.overdriveActive ? 10 : 5);
    const w = scopeCanvas.width;
    const h = scopeCanvas.height;
    scopeCtx.clearRect(0, 0, w, h);

    // Center line
    scopeCtx.strokeStyle = 'rgba(255,255,255,0.12)';
    scopeCtx.beginPath();
    scopeCtx.moveTo(0, h / 2);
    scopeCtx.lineTo(w, h / 2);
    scopeCtx.stroke();

    // Wormhole reference sine
    scopeCtx.strokeStyle = 'rgba(56, 232, 255, 0.45)';
    scopeCtx.lineWidth = 1.5;
    scopeCtx.beginPath();
    for (let x = 0; x < w; x++) {
        const t = (x / w) * Math.PI * 4 + scopePhase * 0.7;
        const y = h / 2 - Math.sin(t) * (h * 0.28);
        if (x === 0) scopeCtx.moveTo(x, y);
        else scopeCtx.lineTo(x, y);
    }
    scopeCtx.stroke();

    // Live Shield Waveform (with Overdrive clipping/spikes)
    scopeCtx.strokeStyle = tel.overdriveActive ? '#ff4b6e' : '#ffb703';
    scopeCtx.lineWidth = 2.2;
    scopeCtx.beginPath();
    for (let x = 0; x < w; x++) {
        const t = (x / w) * Math.PI * 4 * (tel.slidePitchRatio || 1.0) + scopePhase;
        const v = sampleWaveformValue(tel.shieldWaveform, t, tel.overdriveActive);
        const y = h / 2 - v * (h * 0.36);
        if (x === 0) scopeCtx.moveTo(x, y);
        else scopeCtx.lineTo(x, y);
    }
    scopeCtx.stroke();

    document.getElementById('scope-mode-label').textContent =
        `${String(tel.shieldWaveform || 'sine').toUpperCase()}${tel.overdriveActive ? ' + OVR' : ''}`;
}

const gaugeCanvas = document.getElementById('hud-gauges');
const gaugeCtx = gaugeCanvas?.getContext?.('2d');

function drawArcDial(ctx, cx, cy, r, ratio, color, label, centerText, warnRatio = 0.85, flash = false) {
    const startA = Math.PI * 0.75;
    const sweep = Math.PI * 1.5;
    const clamped = Math.max(0, Math.min(1, ratio));
    const endA = startA + sweep * clamped;

    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.beginPath();
    ctx.arc(cx, cy, r, startA, startA + sweep);
    ctx.stroke();

    if (warnRatio < 1) {
        ctx.strokeStyle = 'rgba(255, 75, 110, 0.25)';
        ctx.beginPath();
        ctx.arc(cx, cy, r, startA + sweep * warnRatio, startA + sweep);
        ctx.stroke();
    }

    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, r, startA, endA);
    ctx.stroke();

    // Needle
    const na = endA;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(na) * (r - 6), cy + Math.sin(na) * (r - 6));
    ctx.stroke();

    ctx.fillStyle = flash ? '#ff4b6e' : '#e8f1ff';
    ctx.font = '700 11px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(centerText, cx, cy + 16);

    ctx.fillStyle = '#8ea4c8';
    ctx.font = '600 9px system-ui, sans-serif';
    ctx.fillText(label, cx, cy + 32);
}

function drawHudGauges(tel) {
    if (!gaugeCtx || !gaugeCanvas) return;
    const w = gaugeCanvas.width;
    const h = gaugeCanvas.height;
    gaugeCtx.clearRect(0, 0, w, h);

    const speed = Number(tel.forwardSpeed) || 0;
    const speedRatio = Math.min(1, speed / 1000);
    const speedColor = speed > 650 ? '#ff4b6e' : '#38e8ff';
    drawArcDial(gaugeCtx, 56, 52, 34, speedRatio, speedColor, 'SPEED', `${Math.round(speed)}`, 0.65);

    // Generator Relay Rhythm Beat Ring around Speedometer
    const beatPhase = Number(tel.rhythmBeatPhase) || 0;
    const beatPulse = Math.max(0, 1 - Math.min(beatPhase, 1 - beatPhase) * 5.0);
    if (beatPulse > 0.05 || tel.rhythmBoostActive) {
        gaugeCtx.strokeStyle = tel.rhythmBoostActive ? '#ffd166' : `rgba(56, 232, 255, ${(beatPulse * 0.55).toFixed(2)})`;
        gaugeCtx.lineWidth = tel.rhythmBoostActive ? 3 : 1.5;
        gaugeCtx.beginPath();
        gaugeCtx.arc(56, 52, 39, 0, Math.PI * 2);
        gaugeCtx.stroke();
    }

    const heatRatio = Math.max(0, Math.min(1, Number(tel.heatRatio) || 0));
    const heatColor = (tel.overheated || heatRatio > 0.8) ? '#ff4b6e' : (heatRatio > 0.5 ? '#ffb703' : '#38e8ff');
    const flash = Boolean(tel.overheated) && (Math.floor(performance.now() / 200) % 2 === 0);
    drawArcDial(gaugeCtx, 152, 52, 34, heatRatio, heatColor, 'HEAT', `${Math.round(heatRatio * 100)}%`, 0.80, flash);

    // Harmony / Distortion center-up VU meter
    const res = Math.max(0, Math.min(1, Number(tel.sympatheticResonance) || 0));
    const dis = Math.max(0, Math.min(1, Number(tel.dissonanceLevel) || 0));
    const vuBalance = 0.5 + (res - dis) * 0.5;
    const vuColor = dis > 0.42 ? '#ff4b6e' : '#38e8ff';
    drawArcDial(gaugeCtx, 248, 52, 34, vuBalance, vuColor, 'HARMONY', `${(tel.speedMultiplier || 1).toFixed(2)}x`, 1.0);

    // Twin vertical segmented LED bar meters: Wall Solidity & Centrifugal Load
    const drawBar = (x, label, val, color) => {
        const segs = 8;
        const barW = 14;
        const barH = 62;
        const topY = 12;
        const lit = Math.round(Math.max(0, Math.min(1, val)) * segs);
        for (let i = 0; i < segs; i++) {
            const sy = topY + barH - ((i + 1) * (barH / segs)) + 2;
            const sh = (barH / segs) - 2;
            gaugeCtx.fillStyle = i < lit ? color : 'rgba(255,255,255,0.09)';
            gaugeCtx.fillRect(x, sy, barW, sh);
        }
        gaugeCtx.fillStyle = '#8ea4c8';
        gaugeCtx.font = '600 9px system-ui, sans-serif';
        gaugeCtx.textAlign = 'center';
        gaugeCtx.fillText(label, x + barW / 2, topY + barH + 13);
    };
    drawBar(316, 'WALL', Number(tel.wallSolidity) || 0, '#38e8ff');

    // Bipolar center-zero ±G bar meter (up = +G pressed into wall, down = -G unloaded on downward curve)
    const gVal = Math.max(-1, Math.min(1, (Number(tel.centrifugalLoad) || 0) / 120));
    const gSegs = 8;
    const gBarW = 14;
    const gBarH = 62;
    const gTopY = 12;
    const gMidY = gTopY + gBarH / 2;
    const halfSegs = gSegs / 2;
    const litCount = Math.round(Math.abs(gVal) * halfSegs);
    for (let i = 0; i < halfSegs; i++) {
        const segH = (gBarH / gSegs) - 2;
        const upY = gMidY - ((i + 1) * (gBarH / gSegs)) + 1;
        const dnY = gMidY + (i * (gBarH / gSegs)) + 1;
        const posLit = gVal >= 0 && i < litCount;
        const negLit = gVal < 0 && i < litCount;
        gaugeCtx.fillStyle = posLit ? (i >= 3 ? '#ff4b6e' : '#ffb703') : 'rgba(255,255,255,0.09)';
        gaugeCtx.fillRect(352, upY, gBarW, segH);
        gaugeCtx.fillStyle = negLit ? '#38e8ff' : 'rgba(255,255,255,0.09)';
        gaugeCtx.fillRect(352, dnY, gBarW, segH);
    }
    gaugeCtx.fillStyle = 'rgba(255,255,255,0.35)';
    gaugeCtx.fillRect(350, gMidY - 0.5, gBarW + 4, 1);
    gaugeCtx.fillStyle = '#8ea4c8';
    gaugeCtx.font = '600 9px system-ui, sans-serif';
    gaugeCtx.textAlign = 'center';
    gaugeCtx.fillText('±G', 352 + gBarW / 2, gTopY + gBarH + 13);

    // Contact State & Overdrive Annunciator Lamps
    const lamps = [
        { label: 'ROLL', on: !tel.airborne && !tel.shieldCompressed, color: '#2ec4b6' },
        { label: 'SLIDE', on: !tel.airborne && Boolean(tel.shieldCompressed), color: '#ffb703' },
        { label: 'AIR', on: Boolean(tel.airborne), color: '#38e8ff' },
        { label: 'OVR', on: Boolean(tel.overdriveActive) || flash, color: '#ff4b6e' }
    ];
    lamps.forEach((lamp, i) => {
        const lx = 398 + (i % 2) * 56;
        const ly = 16 + Math.floor(i / 2) * 36;
        gaugeCtx.fillStyle = lamp.on ? lamp.color : 'rgba(255,255,255,0.07)';
        gaugeCtx.strokeStyle = lamp.on ? lamp.color : 'rgba(255,255,255,0.18)';
        gaugeCtx.lineWidth = 1.2;
        gaugeCtx.beginPath();
        gaugeCtx.roundRect(lx, ly, 48, 26, 5);
        gaugeCtx.fill();
        gaugeCtx.stroke();

        gaugeCtx.fillStyle = lamp.on ? '#050811' : '#6c7ea0';
        gaugeCtx.font = '700 10px system-ui, sans-serif';
        gaugeCtx.textAlign = 'center';
        gaugeCtx.fillText(lamp.label, lx + 24, ly + 17);
    });

    // Live Race Position & Surface/Wake badge
    const surfLabel = tel.inSlipstreamWake ? 'WAKE' : String(tel.surfaceType || 'grip').toUpperCase();
    const surfColor = tel.inSlipstreamWake ? '#38e8ff' : (surfLabel === 'STICKY' ? '#ffb703' : (surfLabel === 'SLIPPERY' ? '#c77dff' : '#2ec4b6'));
    gaugeCtx.fillStyle = surfColor;
    gaugeCtx.font = '700 9px ui-monospace, monospace';
    gaugeCtx.textAlign = 'left';
    gaugeCtx.fillText(surfLabel, 398, h - 4);
    const activeRivals = rivals.filter(r => !r.flight.ejected);
    const totalRacers = activeRivals.length + 1;
    const playerPlace = finishOrder.includes('player')
        ? (finishOrder.indexOf('player') + 1)
        : (1 + activeRivals.filter(r => r.flight.u > flight.u).length);
    const ord = (n) => (n === 1 ? '1st' : (n === 2 ? '2nd' : (n === 3 ? '3rd' : `${n}th`)));
    const posEl = document.getElementById('pos-badge');
    if (posEl) posEl.textContent = `${ord(playerPlace)} / ${totalRacers}`;
    gaugeCtx.fillStyle = '#8ea4c8';
    gaugeCtx.font = '700 9px ui-monospace, monospace';
    gaugeCtx.textAlign = 'right';
    gaugeCtx.fillText(`POS ${playerPlace}/${totalRacers}`, w - 6, h - 4);
}

const radarCanvas = document.getElementById('hud-radar');
const radarCtx = radarCanvas?.getContext?.('2d');

function drawRadar(playerFlight, rivalList) {
    if (!radarCtx || !radarCanvas || !playerFlight) return;
    const w = radarCanvas.width;
    const h = radarCanvas.height;
    radarCtx.clearRect(0, 0, w, h);

    // 1. Left: Straight-line full-race progress bar (u=0 bottom -> u=1 top)
    const lineX = 14;
    const topY = 10;
    const botY = h - 10;
    const spanY = botY - topY;
    radarCtx.strokeStyle = 'rgba(56, 232, 255, 0.35)';
    radarCtx.lineWidth = 2;
    radarCtx.beginPath();
    radarCtx.moveTo(lineX, topY);
    radarCtx.lineTo(lineX, botY);
    radarCtx.stroke();
    radarCtx.fillStyle = '#ffffff';
    radarCtx.fillRect(lineX - 5, topY - 1, 10, 2);

    for (const r of rivalList) {
        if (!r?.flight || r.flight.ejected) continue;
        const ry = botY - Math.max(0, Math.min(1, r.flight.u)) * spanY;
        radarCtx.fillStyle = r.flight.u >= playerFlight.u ? '#ffb703' : '#ff4b6e';
        radarCtx.beginPath();
        radarCtx.arc(lineX, ry, 2.5, 0, Math.PI * 2);
        radarCtx.fill();
    }
    const pyLine = botY - Math.max(0, Math.min(1, playerFlight.u)) * spanY;
    radarCtx.fillStyle = '#38e8ff';
    radarCtx.fillRect(lineX - 4, pyLine - 2, 8, 4);

    // 2. Right: Straight unwrapped local tunnel corridor (X = wall theta, Y = du ahead/behind)
    const boxX = 32;
    const boxW = w - boxX - 6;
    const midX = boxX + boxW / 2;
    const midY = (topY + botY) / 2;
    radarCtx.strokeStyle = 'rgba(56, 232, 255, 0.25)';
    radarCtx.lineWidth = 1;
    radarCtx.strokeRect(boxX, topY, boxW, spanY);
    radarCtx.beginPath();
    radarCtx.moveTo(boxX, midY);
    radarCtx.lineTo(boxX + boxW, midY);
    radarCtx.moveTo(midX, topY);
    radarCtx.lineTo(midX, botY);
    radarCtx.stroke();

    // Player triangle at center
    radarCtx.fillStyle = '#38e8ff';
    radarCtx.beginPath();
    radarCtx.moveTo(midX, midY - 5);
    radarCtx.lineTo(midX - 4, midY + 4);
    radarCtx.lineTo(midX + 4, midY + 4);
    radarCtx.closePath();
    radarCtx.fill();

    // Rivals mapped linearly onto the straight corridor
    const windowU = 0.045;
    for (const r of rivalList) {
        if (!r?.flight || r.flight.ejected) continue;
        const du = r.flight.u - playerFlight.u;
        if (Math.abs(du) > windowU) continue;
        const relTheta = Math.atan2(
            Math.sin(r.flight.theta - playerFlight.theta),
            Math.cos(r.flight.theta - playerFlight.theta)
        );
        const rx = midX + (relTheta / Math.PI) * (boxW * 0.46);
        const ry = midY - (du / windowU) * (spanY * 0.46);
        radarCtx.fillStyle = du >= 0 ? '#ffb703' : '#ff4b6e';
        radarCtx.beginPath();
        radarCtx.arc(rx, ry, 3, 0, Math.PI * 2);
        radarCtx.fill();
    }
}

function resize() {
    const wrap = document.getElementById('viewport-wrap');
    const w = Math.max(320, wrap.clientWidth);
    const h = Math.max(240, wrap.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// Main loop
let lastTime = performance.now();
const _camTarget = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _radialDir = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _smoothCamPos = new THREE.Vector3();
const _smoothCamUp = new THREE.Vector3(0, 1, 0);
const _smoothLookTarget = new THREE.Vector3();
let _camInitialized = false;

const _shipFwd = new THREE.Vector3();
const _shipUp = new THREE.Vector3();
const _armFwd = new THREE.Vector3(0, 0, 1);
const _armUp = new THREE.Vector3(0, 1, 0);
const _wallDelta = new THREE.Vector3();

function snapChaseCamera(dampAlpha = 1.0) {
    if (!flight || !env || state.camMode !== 'chase') return;
    _shipFwd.set(0, 0, 1).applyQuaternion(flight.mesh.quaternion).normalize();
    _shipUp.set(0, 1, 0).applyQuaternion(flight.mesh.quaternion).normalize();

    if (!_camInitialized || dampAlpha >= 0.99) {
        _armFwd.copy(_shipFwd);
        _armUp.copy(_shipUp);
        _camInitialized = true;
    } else {
        const oriAlpha = Math.min(1, dampAlpha * 1.15);
        _armFwd.lerp(_shipFwd, oriAlpha).normalize();
        _armUp.lerp(_shipUp, oriAlpha).normalize();
        _armUp.addScaledVector(_armFwd, -_armUp.dot(_armFwd)).normalize();
    }

    const speedFactor = Math.max(0, Math.min(1, ((flight.forwardSpeed || 240) - 180) / 600));
    const accelKick = Math.max(-2.0, Math.min(3.5, currentAccel * 0.012));
    const camDist = Math.max(8, (state.chaseDist || 11.5) + speedFactor * 3.0 + accelKick * 0.45);
    const _armRight = new THREE.Vector3().crossVectors(_armFwd, _armUp).normalize();
    if (flight?.airborne) {
        const retAlpha = Math.min(1, dampAlpha * 0.65);
        chaseOrbitYaw += (0 - chaseOrbitYaw) * retAlpha;
        chaseOrbitPitch += (0 - chaseOrbitPitch) * retAlpha;
    }
    const totalYaw = chaseOrbitYaw;
    const totalPitch = chaseOrbitPitch;
    const cosP = Math.cos(totalPitch);
    const sinP = Math.sin(totalPitch);
    const cosY = Math.cos(totalYaw);
    const sinY = Math.sin(totalYaw);
    _camPos.copy(flight.mesh.position)
        .addScaledVector(_armFwd, -cosP * cosY * camDist)
        .addScaledVector(_armRight, cosP * sinY * camDist)
        .addScaledVector(_armUp, sinP * camDist + 1.2);

    // Clamp perpendicular to canonical 192-point tunnel spline so camera is ALWAYS inside the tunnel
    const shipFrame = env.getFrameAt(flight.u, 192, env.globalTime || 0);
    const camAxialOffset = _camPos.clone().sub(shipFrame.position).dot(shipFrame.tangent);
    const camU = Math.max(0.001, Math.min(0.999, flight.u + camAxialOffset / Math.max(100, envArcLength)));
    const camFrame = env.getFrameAt(camU, 192, env.globalTime || 0);
    _wallDelta.subVectors(_camPos, camFrame.position);
    const axialProj = _wallDelta.dot(camFrame.tangent);
    _wallDelta.addScaledVector(camFrame.tangent, -axialProj);
    const camTheta = Math.atan2(_wallDelta.dot(camFrame.binormal), _wallDelta.dot(camFrame.normal));
    const liveWallR = env.sampleWallDisplacementRadius(camU, camTheta, env.globalTime || 0)
        + (camFrame?.gravity?.tidalAmplitude || 0) * Math.cos(2 * (camTheta - (camFrame?.gravity?.tidalAngle || 0)));
    const camChordMargin = 1.5 + Math.min(5.0, (Number(camFrame?.curvature) || 0) * 4000);
    const maxCamR = Math.max(3.5, liveWallR - 7.5 - camChordMargin);
    if (_wallDelta.length() > maxCamR) {
        _wallDelta.setLength(maxCamR);
        _camPos.copy(camFrame.position)
            .addScaledVector(camFrame.tangent, axialProj)
            .add(_wallDelta);
    }

    camera.position.copy(_camPos);
    camera.up.copy(_armUp);
    _camTarget.copy(flight.mesh.position)
        .addScaledVector(_armFwd, cosY * 14)
        .addScaledVector(_armRight, -sinY * 10)
        .addScaledVector(_armUp, 0.8);
    camera.lookAt(_camTarget);

    const targetFov = Math.max(58, Math.min(86, 62 + speedFactor * 18 + accelKick * 2.5));
    if (Math.abs(camera.fov - targetFov) > 0.1) {
        camera.fov += (targetFov - camera.fov) * 0.18;
        camera.updateProjectionMatrix();
    }
}

function animate(now) {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    if (!state.paused && flight && env) {
        if (openingActive && openingRig && !tuningMenuOpen) {
            openingElapsed += dt;
            const p = Math.min(1, openingElapsed / OPENING_DURATION);
            openingRig.setOpenProgress(p);
            openingRig.update(openingElapsed, dt);
            if (openingRig.throatMesh) {
                openingRig.throatMesh.visible = p >= 0.72;
            }
            openingRig.group.updateMatrixWorld(true);
            const leadEntry = openingRig.ships?.[0];
            if (leadEntry?.mesh) {
                const leadPos = new THREE.Vector3();
                const leadQuat = new THREE.Quaternion();
                leadEntry.mesh.getWorldPosition(leadPos);
                leadEntry.mesh.getWorldQuaternion(leadQuat);
                const shipFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(leadQuat).normalize();
                const shipUp = new THREE.Vector3(0, 1, 0).applyQuaternion(leadQuat).normalize();
                const followDist = state.chaseDist || 11.5;
                camera.position.copy(leadPos)
                    .addScaledVector(shipFwd, -followDist)
                    .addScaledVector(shipUp, 2.8);
                camera.lookAt(leadPos.clone().addScaledVector(shipFwd, 30));
            } else if (openingEntryFrame) {
                const dist = state.baseRadius * (5.2 - 3.6 * p);
                const lift = state.baseRadius * (1.2 - 0.9 * p);
                camera.position.copy(openingEntryFrame.position)
                    .addScaledVector(openingEntryFrame.tangent, -dist)
                    .addScaledVector(openingEntryFrame.normal, lift);
                camera.lookAt(openingEntryFrame.position);
            }
            if (p >= 1) {
                openingActive = false;
                prevOpeningLeadPos = null;
                scene.remove(openingRig.group);
                openingRig.dispose();
                openingRig = null;
                setWormholeInteriorVisible(true);
                if (flight?.mesh) flight.mesh.visible = true;
                for (const r of rivals) {
                    if (r.flight?.mesh) r.flight.visible = true;
                }
                if (tunnelMesh?.geometry) {
                    env._cachedFrameKey = null;
                    env.updateTunnelGeometry(tunnelMesh.geometry, 0);
                }
                const placeAirborneInThroat = (ctrl) => {
                    ctrl.snapToWall();
                    ctrl.radialOffset = Math.max(8, ctrl.radialOffset * 0.52);
                    ctrl._visualRadialOffset = ctrl.radialOffset;
                    ctrl.airborne = true;
                    ctrl.radialVelocity = 4;
                    ctrl._syncTransform(0);
                    ctrl.position.copy(ctrl.mesh.position);
                };
                placeAirborneInThroat(flight);
                for (const r of rivals) {
                    placeAirborneInThroat(r.flight);
                }
                _camInitialized = false;
                snapChaseCamera(1.0);
                showCommsToast('LAUNCH CONTROL', 'Wormhole throat open — GO!', '#4cc9f0', 1600);
            }
            renderer.render(scene, camera);
            return;
        }
        const pad = (!tuningMenuOpen && !raceFinished)
            ? pollGamepad(dt)
            : { moveFwd: 0, moveRight: 0, lookYaw: 0, slideHeld: false, thrusterHeld: false, distortionHeld: false };
        const manualThrust = (keys.has('KeyW') || keys.has('ArrowUp')) ? 1 : ((keys.has('KeyS') || keys.has('ArrowDown')) ? -0.6 : pad.moveFwd);
        const manualRoll = (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0);
        const moveRight = ((keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0)) || pad.moveRight;
        const rollCmd = state.autoPilot && manualRoll === 0 ? -pad.moveRight : (manualRoll || -pad.moveRight);
        let tel;
        const computeWakeFor = (target) => {
            let best = 0;
            const pool = [flight, ...rivals.map(o => o.flight)];
            for (const lead of pool) {
                if (!lead || lead === target || lead.ejected) continue;
                const du = lead.u - target.u;
                if (du > 0.0006 && du < 0.006) {
                    const dT = Math.abs(Math.atan2(Math.sin(lead.theta - target.theta), Math.cos(lead.theta - target.theta)));
                    if (dT < 0.55) {
                        best = Math.max(best, (1 - du / 0.006) * (1 - dT / 0.55));
                    }
                }
            }
            return best;
        };
        if (!raceFinished) {
            env.update(dt);
            const playerWake = computeWakeFor(flight);
            tel = flight.step(dt, {
                thrust: state.autoPilot && manualThrust === 0 ? 0.85 : manualThrust,
                rollInput: rollCmd,
                moveForward: state.autoPilot && manualThrust === 0 ? 0.85 : manualThrust,
                moveRight,
                lookYawDelta: pendingLookYawDelta + pad.lookYaw,
                airPitch: ((keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0)) + pendingAirPitch,
                airYaw: ((keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0)) + pendingAirYaw,
                autoPilot: state.autoPilot,
                compressShield: state.slideHeld || pad.slideHeld,
                overdriveActive: state.overdriveActive || pad.distortionHeld,
                thrusterBoost: state.thrusterHeld || pad.thrusterHeld,
                wakeBoost: playerWake,
                skipEnvUpdate: true
            });
            pendingAirYaw = 0;
            pendingAirPitch = 0;
            const boundFrame = env.getFrameAt(flight.u, 192, env.globalTime || 0);
            const boundSample = env.sampleWallDisplacement(flight.u, flight.theta, env.globalTime || 0);
            const relDist = flight.mesh.position.clone().sub(boundFrame.position);
            relDist.addScaledVector(boundFrame.tangent, -relDist.dot(boundFrame.tangent));
            if (relDist.length() > boundSample.totalRadius + 1.5) {
                if (flight.wormholeDangerClass === 'extreme') {
                    flight.ejected = true;
                } else {
                    const clampDir = relDist.clone().normalize();
                    flight.mesh.position.copy(boundFrame.position).addScaledVector(clampDir, Math.max(1, boundSample.totalRadius - 0.5));
                    flight.triggerShieldFlare?.(0.75);
                }
            }
            // Black hole gravitational anomaly slowdown around u=0.78
            if (flight.u > 0.76 && flight.u < 0.80) {
                flight.velocity.multiplyScalar(Math.max(0.8, 1 - 0.18 * dt));
            }
            // Tunnel asteroid collisions
            for (const ast of tunnelObstacles) {
                if (Math.abs(ast.u - flight.u) < 0.004 && flight.mesh.position.distanceTo(ast.mesh.position) < 5.5) {
                    flight.velocity.multiplyScalar(0.62);
                    flight.triggerShieldFlare?.(0.9);
                    if (audioUnlocked && state.audioOn) audio.playImpact({ hullHit: true });
                }
            }
            pendingLookYawDelta = 0;
            const rawAccel = (tel.forwardSpeed - prevForwardSpeed) / Math.max(0.001, dt);
            currentAccel += (rawAccel - currentAccel) * Math.min(1, dt * 4);
            prevForwardSpeed = tel.forwardSpeed;
            raceElapsed += dt;
            topSpeed = Math.max(topSpeed, tel.forwardSpeed || 0);
        } else {
            // Smoothly coast out of the wormhole into the target solar system
            exitCoastSpeed = Math.max(45, exitCoastSpeed * Math.max(0.85, 1 - dt * 0.85));
            flight.mesh.position.addScaledVector(exitTangent, exitCoastSpeed * dt);
            if (exitPortalMesh && exitPortalMesh.visible) {
                exitPortalScale = Math.max(0, exitPortalScale - dt * 0.28);
                exitPortalMesh.scale.setScalar(Math.max(0.001, exitPortalScale));
                if (exitPortalMesh.material) exitPortalMesh.material.opacity = exitPortalScale * 0.78;
                if (exitPortalScale <= 0.005) exitPortalMesh.visible = false;
            }
            tel = flight.getTelemetry();
        }
        if (trackMat?.uniforms?.u_time) {
            trackMat.uniforms.u_time.value += dt * Math.max(0.35, (tel.forwardSpeed || 240) / 300);
        }
        if (flight.ejected && !raceFinished) {
            raceFinished = true;
            setWormholeInteriorVisible(false);
            if (document.pointerLockElement) document.exitPointerLock?.();
            exitCoastSpeed = tel.forwardSpeed || 180;
            const fin = document.getElementById('finish-overlay');
            const stats = document.getElementById('finish-stats');
            if (fin) {
                const h2 = fin.querySelector('h2');
                if (h2) {
                    h2.textContent = 'WORMHOLE BREACH — GAME OVER';
                    h2.style.color = '#ff4b6e';
                }
                if (stats) {
                    stats.innerHTML = `Ejected through tunnel wall<br>Time: <b>${raceElapsed.toFixed(2)}s</b><br>Top Speed: <b>${Math.round(topSpeed)} u/s</b>`;
                }
                fin.style.display = 'flex';
            }
        }
        if (flight.u >= 0.992 && !raceFinished) {
            raceFinished = true;
            setWormholeInteriorVisible(false);
            if (document.pointerLockElement) document.exitPointerLock?.();
            exitCoastSpeed = tel.forwardSpeed || 260;
            if (exitPortalMesh) {
                exitPortalMesh.visible = true;
                exitPortalScale = 1.0;
                exitPortalMesh.scale.setScalar(1.0);
                if (exitPortalMesh.material) exitPortalMesh.material.opacity = 0.78;
            }
            if (!finishOrder.includes('player')) finishOrder.push('player');
            const place = finishOrder.indexOf('player') + 1;
            const totalRacers = rivals.length + 1;
            const fin = document.getElementById('finish-overlay');
            const stats = document.getElementById('finish-stats');
            if (stats) {
                stats.innerHTML = `Position: <b>${place} / ${totalRacers}</b><br>Rivals Overtaken: <b>${rivalsBeatenCount} / ${rivals.length}</b><br>Time: <b>${raceElapsed.toFixed(2)}s</b><br>Top Speed: <b>${Math.round(topSpeed)} u/s</b>`;
            }
            if (fin) fin.style.display = 'flex';
        }
        for (let idx = 0; idx < rivals.length; idx++) {
            const r = rivals[idx];
            if (r.flight.ejected) {
                r.flight.mesh.position.y -= 18 * dt;
                continue;
            }
            if (r.flight.u < 0.992) {
                const pers = r.personality || 'Tactician';
                const lookFrame = env.getFrameAt(Math.min(0.999, r.flight.u + 0.003), 192, env.globalTime || 0);
                let targetTheta = (r.flight.resonantTheta || 0) + r.preferredTheta * 0.35;
                if (lookFrame?.curvature > 1e-4 && lookFrame.curvatureNormal) {
                    targetTheta = Math.atan2(
                        lookFrame.curvatureNormal.dot(lookFrame.binormal),
                        lookFrame.curvatureNormal.dot(lookFrame.normal)
                    );
                }
                const allOther = [flight, ...rivals.filter((_, j) => j !== idx).map(o => o.flight)];
                for (const other of allOther) {
                    const du = other.u - r.flight.u;
                    if (du > -0.0005 && du < 0.0025) {
                        const sep = Math.atan2(Math.sin(r.flight.theta - other.theta), Math.cos(r.flight.theta - other.theta));
                        if (pers === 'Aggressor' && Math.abs(sep) < 0.7) {
                            targetTheta += (sep >= 0 ? -0.25 : 0.25);
                        } else if (Math.abs(sep) < 0.45) {
                            targetTheta += (sep >= 0 ? 0.55 : -0.55);
                        }
                    }
                }
                // Avoid tunnel asteroids
                for (const ast of tunnelObstacles) {
                    const duA = ast.u - r.flight.u;
                    if (duA > 0 && duA < 0.004) {
                        const sepA = Math.atan2(Math.sin(r.flight.theta - ast.theta), Math.cos(r.flight.theta - ast.theta));
                        if (Math.abs(sepA) < 0.35) targetTheta += (sepA >= 0 ? 0.5 : -0.5);
                    }
                }
                const dTheta = Math.atan2(Math.sin(targetTheta - r.flight.theta), Math.cos(targetTheta - r.flight.theta));
                const rRoll = Math.max(-0.85, Math.min(0.85, dTheta * 1.45));
                const rSlide = pers === 'Tactician' && r.flight.surfaceType === 'sticky' && r.flight.forwardSpeed > 180;
                const heatCap = pers === 'Reckless' ? 0.92 : (pers === 'Safe' ? 0.55 : (r.heatLimitRatio || 0.7));
                const canOverdrive = !r.flight.airborne && !r.flight.overheated
                    && (r.flight.heat || 0) < (r.flight.thermalCapacity || 100) * heatCap;
                const wantOverdrive = (r.flight.wallSolidity < 0.55) || ((lookFrame?.curvature || 0) < 0.00025);
                const rOverdrive = canOverdrive && wantOverdrive;
                const curation = Number(state.raceCuration) || 0;
                const duToPlayer = r.flight.u - flight.u;
                const ordealEase = (curation > 0.1 && duToPlayer > 0.012) ? (1 - 0.18 * curation) : 1.0;
                const catchUpBoost = r.flight.u < flight.u ? 0.08 : 0;
                const rThrust = Math.max(0.76, Math.min(1.08, (r.skill || 0.98) * (pers === 'Safe' ? 0.95 : 1.0) * ordealEase + catchUpBoost));
                if (curation > 0.1 && !raceFinished) {
                    if (raceElapsed > 2.5 && idx === 0 && !r.tauntedStart && (now - lastCommsToastAt) > 3500) {
                        r.tauntedStart = true;
                        lastCommsToastAt = now;
                        showCommsToast(r.name, r.lines.start);
                    } else if (duToPlayer > 0 && duToPlayer < 0.0014 && !r.tauntedClose && (now - lastCommsToastAt) > 3500) {
                        r.tauntedClose = true;
                        lastCommsToastAt = now;
                        showCommsToast(r.name, r.lines.close);
                    } else if (r.wasAhead && !r.beaten && flight.u > r.flight.u + 0.0004) {
                        r.beaten = true;
                        rivalsBeatenCount++;
                        lastCommsToastAt = now;
                        if (audioUnlocked && state.audioOn) audio.playCountdownTick(true);
                        showCommsToast(`OVERTAKE · ${r.name}`, r.lines.overtaken, '#38e8ff', 2800);
                    }
                }
                r.flight.step(dt, {
                    thrust: rThrust,
                    rollInput: rRoll,
                    moveForward: rThrust,
                    moveRight: -rRoll,
                    autoPilot: true,
                    compressShield: rSlide,
                    overdriveActive: rOverdrive,
                    wakeBoost: computeWakeFor(r.flight),
                    skipEnvUpdate: true
                });
                if (r.flight.u >= 0.992 && !finishOrder.includes(r.id)) {
                    finishOrder.push(r.id);
                }
            } else {
                if (!finishOrder.includes(r.id)) finishOrder.push(r.id);
                r.exitCoastSpeed = Math.max(45, (r.exitCoastSpeed || r.flight.forwardSpeed || 240) * Math.max(0.85, 1 - dt * 0.85));
                r.flight.mesh.position.addScaledVector(exitTangent, r.exitCoastSpeed * dt);
            }
        }
        if (!raceFinished && raceElapsed > 0.75) {
            const activeRacers = [flight, ...rivals.filter(r => r.flight.u < 0.992).map(r => r.flight)];
            resolveShipShieldCollisions(activeRacers, {
                arcLength: envArcLength,
                nowMs: now,
                cooldownMap: collisionCooldowns,
                onImpact: (a, b) => {
                    if (audioUnlocked && state.audioOn && (a === flight || b === flight)) {
                        audio.playImpact({ shieldSoaked: true });
                    }
                }
            });
        }

        // Update 260 speed-dust particles in a window ahead of the ship
        if (speedParticles?.geometry?.attributes?.position) {
            const pArr = speedParticles.geometry.attributes.position.array;
            const windowU = 0.035;
            for (let i = 0; i < speedParticleUs.length; i++) {
                const relU = ((speedParticleUs[i] - flight.u) % 1 + 1) % 1;
                const pu = (flight.u + 0.0025 + (relU % windowU)) % 1;
                const pf = env.getFrameAt(pu, 192, env.globalTime || 0);
                const pr = env.getProfileRadiusAt(pu) * speedParticleRads[i];
                const pt = speedParticleThetas[i];
                const dx = pf.normal.x * Math.cos(pt) + pf.binormal.x * Math.sin(pt);
                const dy = pf.normal.y * Math.cos(pt) + pf.binormal.y * Math.sin(pt);
                const dz = pf.normal.z * Math.cos(pt) + pf.binormal.z * Math.sin(pt);
                pArr[i * 3] = pf.position.x + dx * pr;
                pArr[i * 3 + 1] = pf.position.y + dy * pr;
                pArr[i * 3 + 2] = pf.position.z + dz * pr;
            }
            speedParticles.geometry.attributes.position.needsUpdate = true;
        }

        // Visual weight, suspension pitch & thruster plume (no airplane banking)
        const hull = flight.mesh.userData?.hullGroup;
        if (hull) {
            const targetPitch = tel.shieldCompressed ? 0.16 : (tel.airborne ? -0.12 : 0);
            hull.rotation.z += (0 - hull.rotation.z) * Math.min(1, dt * 10);
            hull.rotation.x += (targetPitch - hull.rotation.x) * Math.min(1, dt * 10);
        }
        const plume = flight.mesh.userData?.plumeMesh;
        if (plume) {
            const boostScale = state.thrusterHeld ? 1.85 : (state.overdriveActive ? 1.45 : 0.85);
            plume.scale.set(1, boostScale, 1);
            plume.material?.color?.setHex?.(state.overdriveActive ? 0xff4b6e : 0x38e8ff);
        }

        if (trackMat?.uniforms) {
            trackMat.uniforms.u_speed.value = 1.0;
            trackMat.uniforms.u_consonance.value = tel.sympatheticResonance ?? 0.8;
            trackMat.uniforms.u_shaderMode.value = Number(state.shaderMode) || 2;
            trackMat.uniforms.u_playerU.value = flight.u;
            trackMat.uniforms.u_contactPoint.value.set(flight.u, flight.theta, tel.shieldCompressed ? 1.0 : 0.45);
        }
        if (tunnelMesh?.geometry && tunnelMesh.visible) {
            env._cachedFrameKey = null;
            env.updateTunnelGeometry(tunnelMesh.geometry, 0, {
                normalRecomputeStride: 1
            });
        }
        if (!raceFinished) {
            flight.reclampToLiveWall(rollCmd);
        }
        for (const r of rivals) {
            if (!r.flight.ejected && r.flight.u < 0.992) {
                r.flight.reclampToLiveWall(0);
            }
        }

        // Camera placement
        if (state.camMode === 'overview') {
            const center = new THREE.Vector3(0, 0, state.length * 0.5);
            const r = state.overviewDist;
            camera.position.set(
                center.x + Math.sin(state.orbitYaw) * Math.cos(state.orbitPitch) * r,
                center.y + Math.sin(state.orbitPitch) * r,
                center.z + Math.cos(state.orbitYaw) * Math.cos(state.orbitPitch) * r
            );
            camera.lookAt(center);
        } else {
            snapChaseCamera(1 - Math.exp(-8 * dt));
        }

        drawHudGauges(tel);
        drawRadar(flight, rivals);
        if (tel.overheated && state.overdriveActive) {
            state.overdriveActive = false;
            syncTopButtons();
        }

        drawScope(tel, dt);

        if (audioUnlocked) {
            const cue = env.getMusicCueAt?.(flight.u, env.globalTime) || null;
            audio.update({ musicCue: cue, telemetry: tel, paused: !state.audioOn || tuningMenuOpen });
        }
    }

    renderer.render(scene, camera);
}

resize();
buildTrackAndFlight(false);
syncTopButtons();
updateJsonPreview();
requestAnimationFrame(animate);
