/**
 * @module Games/WormholeRacers/ShipInteriorController
 * @description Stage 12.4 Walkable 3D Ship Interior, Physical Station Consoles (Pilot/Navigator
 * Helm, Engine Room Tuning & Power Distribution Console, Tactical Turret, Security/Airlock),
 * Mid-Race Physical Component/Console Repairs, Vortex-Generator Inertial Dampening (piped to
 * artificial gravity plating on larger ships by the Engineer), and Mag Boots & Gloves traction.
 */
import * as THREE from 'three';
import { generateInteriors } from '../../core/ship/InteriorGenerator.js';
import {
    resolveFormationFacetBoonReduced,
    resolvePrimaryGeometryNodeCount,
    resolveHarmonicToneColors
} from '../../procgen/avatar/AvatarFacetBody.js';

const clamp01 = (v) => Math.min(1, Math.max(0, v));

const ROLE_TO_ROOM = Object.freeze({
    pilot: 'interior_helm',
    navigator: 'interior_helm',
    engineer: 'interior_engineering',
    gunner: 'interior_tactical',
    marine_security: 'interior_security'
});

const ROLE_TO_CONSOLE = Object.freeze({
    pilot: 'pilot_console',
    navigator: 'navigator_console',
    engineer: 'engine_tuning_console',
    gunner: 'weapons_console',
    marine_security: 'security_console'
});

const WINDOWED_ROOMS = new Set(['interior_helm', 'interior_tactical']);
const MONITOR_ROOMS = new Set(['interior_engineering', 'interior_security']);

export const SHIP_CLASS_LAYOUTS = Object.freeze({
    scout: {
        shipClass: 'scout',
        deckCount: 1,
        decks: [
            { deck: 0, label: 'Main Deck', yOffset: 0, rooms: ['interior_helm', 'interior_engineering'] }
        ]
    },
    racer: {
        shipClass: 'racer',
        deckCount: 2,
        decks: [
            { deck: 0, label: 'Engineering & Security Deck', yOffset: 0, rooms: ['interior_engineering', 'interior_security'] },
            { deck: 1, label: 'Bridge & Tactical Deck', yOffset: 2.4, rooms: ['interior_helm', 'interior_tactical'] }
        ]
    },
    corvette: {
        shipClass: 'corvette',
        deckCount: 3,
        decks: [
            { deck: 0, label: 'Lower Engineering Deck', yOffset: 0, rooms: ['interior_engineering', 'interior_cargo'] },
            { deck: 1, label: 'Mid Security & Quarters Deck', yOffset: 2.4, rooms: ['interior_security', 'interior_quarters'] },
            { deck: 2, label: 'Upper Bridge & Tactical Deck', yOffset: 4.8, rooms: ['interior_helm', 'interior_tactical'] }
        ]
    },
    freighter: {
        shipClass: 'freighter',
        deckCount: 4,
        decks: [
            { deck: 0, label: 'Cargo Hold Deck', yOffset: 0, rooms: ['interior_cargo'] },
            { deck: 1, label: 'Reactor & Engineering Deck', yOffset: 2.4, rooms: ['interior_engineering'] },
            { deck: 2, label: 'Crew & Security Deck', yOffset: 4.8, rooms: ['interior_security', 'interior_quarters'] },
            { deck: 3, label: 'Command & Tactical Deck', yOffset: 7.2, rooms: ['interior_helm', 'interior_tactical'] }
        ]
    }
});

const VALID_HAZARD_TYPES = new Set(['fire', 'plasma_leak', 'hull_decompression']);

function distance3(a, b) {
    const dx = (a[0] || 0) - (b[0] || 0);
    const dy = (a[1] || 0) - (b[1] || 0);
    const dz = (a[2] || 0) - (b[2] || 0);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function mapComponentRoom(usage = '') {
    const u = String(usage || '').toLowerCase();
    if (u.includes('cockpit') || u.includes('bridge') || u.includes('sensor')) return 'interior_helm';
    if (u.includes('weapon') || u.includes('turret') || u.includes('shield')) return 'interior_tactical';
    if (u.includes('hull') || u.includes('airlock') || u.includes('security')) return 'interior_security';
    if (u.includes('cargo')) return 'interior_cargo';
    if (u.includes('life') || u.includes('quarter')) return 'interior_quarters';
    return 'interior_engineering';
}

export class ShipInteriorController {
    /**
     * @param {object} shipBlueprint From createBasicWormholeRacer() or custom ship
     * @param {object} [options]
     */
    constructor(shipBlueprint = {}, options = {}) {
        this.ship = shipBlueprint || {};
        const compCount = Array.isArray(this.ship.components) ? this.ship.components.length : 0;
        const sizeClass = String(this.ship.sizeClass || options.sizeClass || (compCount >= 8 ? 'large' : 'compact')).toLowerCase();
        const rawShipClass = String(options.shipClass || this.ship.shipClass || this.ship.class || (sizeClass === 'large' || sizeClass === 'capital' ? 'corvette' : 'racer')).toLowerCase();
        this.shipClass = SHIP_CLASS_LAYOUTS[rawShipClass] ? rawShipClass : 'racer';
        this.deckLayout = SHIP_CLASS_LAYOUTS[this.shipClass];
        this.deckCount = this.deckLayout.deckCount;
        this.requiresPipedGravity = options.requiresPipedGravity !== undefined
            ? Boolean(options.requiresPipedGravity)
            : (sizeClass === 'large' || sizeClass === 'capital' || compCount >= 8);

        const rawComps = Array.isArray(this.ship.components) ? this.ship.components : [];
        const normalizedComps = rawComps.map((c, idx) => ({
            ...c,
            pos: Array.isArray(c?.pos) ? c.pos : [0, 0, -idx * 2.5],
            dims: c?.dims || { width: 2.5, height: 2.0, depth: 2.5 }
        }));
        const rawSpaces = generateInteriors(normalizedComps);
        this.rooms = new Map();
        this.corridors = [];
        this.airlocks = [];

        for (const space of rawSpaces) {
            if (!space || !space.usage) continue;
            if (space.usage === 'interior_corridor') {
                this.corridors.push({ ...space });
            } else if (space.usage === 'interior_airlock') {
                this.airlocks.push({ ...space });
            } else {
                const halfW = ((space.dims?.width || 4.2) * 0.5) - 0.35;
                const halfD = ((space.dims?.depth || 4.8) * 0.5) - 0.35;
                this.rooms.set(space.id || space.usage, {
                    id: space.id || space.usage,
                    name: space.name || space.usage,
                    usage: space.usage,
                    pos: [...(space.pos || [0, 0, 0])],
                    dims: { ...(space.dims || { width: 4.2, height: 2.2, depth: 4.8 }) },
                    deck: space.deck ?? 0,
                    roles: [...(space.roles || [])],
                    hasWindow: WINDOWED_ROOMS.has(space.usage),
                    hasWallMonitor: MONITOR_ROOMS.has(space.usage),
                    bounds: {
                        minX: (space.pos?.[0] || 0) - halfW,
                        maxX: (space.pos?.[0] || 0) + halfW,
                        minZ: (space.pos?.[2] || 0) - halfD,
                        maxZ: (space.pos?.[2] || 0) + halfD
                    }
                });
            }
        }

        // Physical Station Consoles placed inside rooms
        this.consoles = new Map();
        const helmPos = this.rooms.get('interior_helm')?.pos || [0, 0, 2];
        const engPos = this.rooms.get('interior_engineering')?.pos || [0, -2.3, -1];
        const tacPos = this.rooms.get('interior_tactical')?.pos || [2.1, 2.3, -2];
        const secPos = this.rooms.get('interior_security')?.pos || [-2.1, -2.3, -3];

        const consoleSpecs = [
            { id: 'pilot_console', label: 'Helm Flight Console', roleId: 'pilot', roomId: 'interior_helm', offset: [-0.8, 0, 0.9] },
            { id: 'navigator_console', label: 'Astrogation & Mode Scanner Console', roleId: 'navigator', roomId: 'interior_helm', offset: [0.9, 0, 0.9] },
            { id: 'engine_tuning_console', label: 'Engine Room Tuning & Power Console', roleId: 'engineer', roomId: 'interior_engineering', offset: [0, 0, 1.0] },
            { id: 'weapons_console', label: 'Tactical Turret & Shield Console', roleId: 'gunner', roomId: 'interior_tactical', offset: [0, 0, 0.8] },
            { id: 'security_console', label: 'Security & Airlock Monitor Console', roleId: 'marine_security', roomId: 'interior_security', offset: [0, 0, 0.8] }
        ];

        const roomAnchorMap = {
            interior_helm: helmPos,
            interior_engineering: engPos,
            interior_tactical: tacPos,
            interior_security: secPos
        };

        for (const c of consoleSpecs) {
            const base = roomAnchorMap[c.roomId] || [0, 0, 0];
            this.consoles.set(c.id, {
                id: c.id,
                kind: 'console',
                label: c.label,
                roleId: c.roleId,
                roomId: c.roomId,
                pos: [base[0] + c.offset[0], base[1] + c.offset[1], base[2] + c.offset[2]],
                integrity: 1.0,
                damaged: false,
                lastDamageReason: null,
                occupiedBy: null
            });
        }

        // Physical Component Repair Nodes & Per-Room Gravity Plating Conduits
        this.repairNodes = new Map();
        const comps = Array.isArray(this.ship.components) ? this.ship.components : [];
        comps.forEach((comp, idx) => {
            const roomId = mapComponentRoom(comp.usage);
            const roomPos = this.rooms.get(roomId)?.pos || engPos;
            const nodeId = comp.instanceID || comp.id || `component_node_${idx}`;
            const offsetAngle = (idx % 6) * (Math.PI / 3);
            this.repairNodes.set(nodeId, {
                id: nodeId,
                kind: 'component',
                componentUsage: comp.usage || 'component',
                label: `${comp.name || comp.usage || 'Ship Module'} Access Panel`,
                roomId,
                pos: [
                    roomPos[0] + Math.cos(offsetAngle) * 1.15,
                    roomPos[1],
                    roomPos[2] - 0.65 + Math.sin(offsetAngle) * 0.75
                ],
                integrity: 1.0,
                damaged: false,
                lastDamageReason: null
            });
        });

        // Artificial Gravity Plating Conduits piped from Vortex Generator
        this.gravityConduits = new Map();
        for (const [roomId, room] of this.rooms.entries()) {
            const isEng = roomId === 'interior_engineering';
            const piped = isEng || !this.requiresPipedGravity;
            this.gravityConduits.set(roomId, {
                id: `gravity_conduit_${roomId}`,
                kind: 'gravity_conduit',
                label: `${room.name} Gravity Plating Conduit`,
                roomId,
                pos: [room.pos[0] - 1.1, room.pos[1], room.pos[2] - 1.1],
                piped,
                integrity: 1.0,
                damaged: false,
                lastDamageReason: null
            });
        }

        // Crew Occupants inside ship interior
        this.crewMembers = new Map();
        this.repairLog = [];
        this.hazards = new Map();
        this.boardingEncounter = {
            active: false,
            state: 'idle',
            airlockId: null,
            hostiles: 0,
            breachProgress: 0,
            repelled: 0,
            outcome: null
        };

        // Lightweight Three.js Interior Scene + Camera (rendered only when in interior/windowless bay)
        this.interiorScene = null;
        this.interiorCamera = null;
        this._consoleMeshes = new Map();
        this._nodeMeshes = new Map();
        this._crewMeshes = new Map();
        this._bodyRigs = new Map();
        this.buildThreeInterior();
    }

    buildThreeInterior() {
        this.interiorScene = new THREE.Scene();
        this.interiorScene.background = new THREE.Color(0x0b1224);
        this.interiorCamera = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 200);

        const ambient = new THREE.AmbientLight(0x6b87b8, 0.9);
        const dirLight = new THREE.DirectionalLight(0xc8ecff, 0.8);
        dirLight.position.set(4, 8, 6);
        this.interiorScene.add(ambient, dirLight);

        const wallMat = new THREE.MeshLambertMaterial({ color: 0x1e2c4a, wireframe: false });
        const floorMat = new THREE.MeshLambertMaterial({ color: 0x162138 });

        for (const room of this.rooms.values()) {
            const floorGeo = new THREE.BoxGeometry(room.dims.width, 0.14, room.dims.depth);
            const floorMesh = new THREE.Mesh(floorGeo, floorMat);
            floorMesh.position.set(room.pos[0], room.pos[1] - 1.05, room.pos[2]);
            floorMesh.name = `room_floor_${room.id}`;
            this.interiorScene.add(floorMesh);

            const frameGeo = new THREE.BoxGeometry(room.dims.width, room.dims.height, room.dims.depth);
            const frameMesh = new THREE.Mesh(frameGeo, wallMat.clone());
            frameMesh.material.transparent = true;
            frameMesh.material.opacity = 0.28;
            frameMesh.position.set(room.pos[0], room.pos[1], room.pos[2]);
            frameMesh.name = `room_volume_${room.id}`;
            this.interiorScene.add(frameMesh);
        }

        for (const con of this.consoles.values()) {
            const mesh = new THREE.Mesh(
                new THREE.BoxGeometry(0.75, 0.95, 0.55),
                new THREE.MeshLambertMaterial({ color: 0x29c7ff, emissive: 0x0a4055 })
            );
            mesh.position.set(con.pos[0], con.pos[1] - 0.5, con.pos[2]);
            mesh.name = `console_${con.id}`;
            this.interiorScene.add(mesh);
            this._consoleMeshes.set(con.id, mesh);
        }

        for (const node of this.repairNodes.values()) {
            const mesh = new THREE.Mesh(
                new THREE.BoxGeometry(0.45, 0.65, 0.35),
                new THREE.MeshLambertMaterial({ color: 0x4be37a, emissive: 0x0d381b })
            );
            mesh.position.set(node.pos[0], node.pos[1] - 0.55, node.pos[2]);
            mesh.name = `repair_node_${node.id}`;
            this.interiorScene.add(mesh);
            this._nodeMeshes.set(node.id, mesh);
        }
    }

    _syncMeshIndicator(target) {
        const mesh = target.kind === 'console'
            ? this._consoleMeshes.get(target.id)
            : this._nodeMeshes.get(target.id);
        if (!mesh?.material) return;
        if (target.damaged) {
            mesh.material.color?.setHex?.(0xff4242);
            mesh.material.emissive?.setHex?.(0x550808);
        } else if (target.integrity < 0.9) {
            mesh.material.color?.setHex?.(0xffb830);
            mesh.material.emissive?.setHex?.(0x4a2e04);
        } else {
            mesh.material.color?.setHex?.(target.kind === 'console' ? 0x29c7ff : 0x4be37a);
            mesh.material.emissive?.setHex?.(target.kind === 'console' ? 0x0a4055 : 0x0d381b);
        }
    }

    spawnCrewInRole(crewId = 'local-player', roleId = 'pilot', options = {}) {
        const cleanId = String(crewId || 'local-player');
        const cleanRole = ROLE_TO_ROOM[roleId] ? roleId : 'pilot';
        const roomId = ROLE_TO_ROOM[cleanRole];
        const consoleId = ROLE_TO_CONSOLE[cleanRole];
        const con = this.consoles.get(consoleId);
        const room = this.rooms.get(roomId);
        const startPos = con ? [...con.pos] : [...(room?.pos || [0, 0, 0])];

        // Clear any prior seat occupied by this crew member
        for (const c of this.consoles.values()) {
            if (c.occupiedBy === cleanId) c.occupiedBy = null;
        }
        if (con && options.seated !== false) {
            con.occupiedBy = cleanId;
        }

        const playerProfile = options.playerProfile || this.crewMembers.get(cleanId)?.playerProfile || null;
        const eyeHeight = Number.isFinite(Number(playerProfile?.fovProfile?.eyeHeight))
            ? Number(playerProfile.fovProfile.eyeHeight)
            : 1.65;

        const state = {
            crewId: cleanId,
            roleId: cleanRole,
            currentRoomId: roomId,
            pos: startPos,
            yaw: 0,
            pitch: 0,
            eyeHeight,
            speciesId: options.speciesId || playerProfile?.speciesId || 'SPECIES_HUMANS',
            playerProfile,
            seatedConsoleId: (con && options.seated !== false) ? consoleId : null,
            magBootsEnabled: Boolean(options.magBootsEnabled),
            magGlovesEnabled: Boolean(options.magGlovesEnabled),
            lastDriftMagnitude: 0,
            repairCount: this.crewMembers.get(cleanId)?.repairCount || 0
        };
        this.crewMembers.set(cleanId, state);
        this._ensureCrewBodyRig(state);
        return state;
    }

    _ensureCrewBodyRig(crew) {
        if (!this.interiorScene || !crew) return null;
        if (this._bodyRigs.has(crew.crewId)) {
            return this._bodyRigs.get(crew.crewId);
        }
        const skinHex = Number.isFinite(crew.playerProfile?.skinTone?.colorHex)
            ? crew.playerProfile.skinTone.colorHex
            : 0xc8956c;
        const rawSpeciesId = String(crew.playerProfile?.speciesId || crew.speciesId || '').toUpperCase();
        const inferredPlan = rawSpeciesId.includes('INSECTOID')
            ? 'insectoid'
            : rawSpeciesId.includes('ARACHNOID')
                ? 'spider'
                : (rawSpeciesId.includes('CRUSTACEAN') || rawSpeciesId.includes('DECAPOD'))
                    ? 'decapod'
                    : (rawSpeciesId.includes('MYRIAPOD') || rawSpeciesId.includes('CENTIPEDE'))
                        ? 'centipede'
                        : rawSpeciesId.includes('KATHORRI')
                            ? 'crystalline'
                            : (rawSpeciesId.includes('THFTHF') || rawSpeciesId.includes('THF_THF'))
                                ? 'amorphous'
                                : rawSpeciesId.includes('DRACO')
                                    ? 'draco'
                                    : (rawSpeciesId.includes('DRONES') || rawSpeciesId.includes('VEMLEK') || rawSpeciesId.includes('CONVERGENT'))
                                        ? 'networked'
                                        : 'humanoid';
        const bodyPlan = String(crew.playerProfile?.speciesDescendant?.bodyPlan || crew.playerProfile?.bodyPlan || inferredPlan).toLowerCase();

        const root = new THREE.Group();
        root.name = `crew_body_rig_${crew.crewId}`;

        const skinMat = new THREE.MeshLambertMaterial({ color: skinHex });
        const suitMat = new THREE.MeshLambertMaterial({ color: 0x26436e });
        const magBootMat = new THREE.MeshLambertMaterial({ color: 0x1c2838, emissive: 0x000000 });
        const magGloveMat = new THREE.MeshLambertMaterial({ color: skinHex, emissive: 0x000000 });

        const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.28, 0.26), skinMat);
        head.position.set(0, 0.78, 0);
        head.name = 'rig_head';

        const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.24), suitMat);
        torso.position.set(0, 0.34, 0.04);
        torso.name = 'rig_torso';

        const leftArm = new THREE.Group();
        leftArm.position.set(-0.28, 0.54, 0.08);
        leftArm.name = 'rig_left_arm';
        const leftUpper = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.42, 0.11), suitMat);
        leftUpper.position.set(0, -0.18, 0.18);
        const leftHand = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.14), magGloveMat);
        leftHand.position.set(0, -0.36, 0.32);
        leftHand.name = 'rig_left_hand';
        leftArm.add(leftUpper, leftHand);

        const rightArm = new THREE.Group();
        rightArm.position.set(0.28, 0.54, 0.08);
        rightArm.name = 'rig_right_arm';
        const rightUpper = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.42, 0.11), suitMat);
        rightUpper.position.set(0, -0.18, 0.18);
        const rightHand = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.14), magGloveMat.clone());
        rightHand.position.set(0, -0.36, 0.32);
        rightHand.name = 'rig_right_hand';
        rightArm.add(rightUpper, rightHand);

        const leftLeg = new THREE.Group();
        leftLeg.position.set(-0.13, 0.02, 0.04);
        leftLeg.name = 'rig_left_leg';
        const leftShin = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.72, 0.14), suitMat);
        leftShin.position.set(0, -0.36, 0);
        const leftFoot = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.1, 0.26), magBootMat);
        leftFoot.position.set(0, -0.74, 0.07);
        leftFoot.name = 'rig_left_foot';
        leftLeg.add(leftShin, leftFoot);

        const rightLeg = new THREE.Group();
        rightLeg.position.set(0.13, 0.02, 0.04);
        rightLeg.name = 'rig_right_leg';
        const rightShin = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.72, 0.14), suitMat);
        rightShin.position.set(0, -0.36, 0);
        const rightFoot = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.1, 0.26), magBootMat.clone());
        rightFoot.position.set(0, -0.74, 0.07);
        rightFoot.name = 'rig_right_foot';
        rightLeg.add(rightShin, rightFoot);

        root.add(head, torso, leftArm, rightArm, leftLeg, rightLeg);

        const harmonicPalette = resolveHarmonicToneColors({
            geometry: crew.playerProfile?.pilotIdentity?.geometry || crew.geometry,
            character: crew.playerProfile?.character,
            pilotIdentity: crew.playerProfile?.pilotIdentity,
            name: crew.playerProfile?.callsign || crew.crewId
        });

        const extraLimbs = [];
        if (bodyPlan === 'spider' || bodyPlan === 'insectoid') {
            const pairs = bodyPlan === 'spider' ? 3 : 2;
            for (let p = 0; p < pairs; p++) {
                const sideMeshL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.55, 0.08), suitMat);
                sideMeshL.position.set(-0.36 - p * 0.06, -0.2, -0.1 + p * 0.14);
                sideMeshL.rotation.z = 0.45;
                const sideMeshR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.55, 0.08), suitMat);
                sideMeshR.position.set(0.36 + p * 0.06, -0.2, -0.1 + p * 0.14);
                sideMeshR.rotation.z = -0.45;
                root.add(sideMeshL, sideMeshR);
                extraLimbs.push(sideMeshL, sideMeshR);
            }
        } else if (bodyPlan === 'decapod') {
            for (let p = 0; p < 4; p++) {
                const legL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.52, 0.08), suitMat);
                legL.position.set(-0.38 - p * 0.05, -0.22, -0.14 + p * 0.11);
                legL.rotation.z = 0.5;
                const legR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.52, 0.08), suitMat);
                legR.position.set(0.38 + p * 0.05, -0.22, -0.14 + p * 0.11);
                legR.rotation.z = -0.5;
                root.add(legL, legR);
                extraLimbs.push(legL, legR);
            }
            const pincerL = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, 0.34), skinMat);
            pincerL.position.set(-0.34, 0.18, 0.38);
            const pincerR = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, 0.34), skinMat);
            pincerR.position.set(0.34, 0.18, 0.38);
            root.add(pincerL, pincerR);
            extraLimbs.push(pincerL, pincerR);
        } else if (bodyPlan === 'centipede') {
            for (let p = 0; p < 5; p++) {
                const segLegL = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.44, 0.07), suitMat);
                segLegL.position.set(-0.32, -0.32, -0.18 + p * 0.11);
                segLegL.rotation.z = 0.55;
                const segLegR = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.44, 0.07), suitMat);
                segLegR.position.set(0.32, -0.32, -0.18 + p * 0.11);
                segLegR.rotation.z = -0.55;
                root.add(segLegL, segLegR);
                extraLimbs.push(segLegL, segLegR);
            }
        } else if (bodyPlan === 'draco') {
            const tailMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.72), skinMat);
            tailMesh.position.set(0, -0.04, -0.38);
            tailMesh.rotation.x = -0.22;
            tailMesh.name = 'rig_draco_tail';
            root.add(tailMesh);
            extraLimbs.push(tailMesh);
        } else if (bodyPlan === 'crystalline') {
            const shardCount = Number.isFinite(crew.playerProfile?.crystalCount)
                ? Math.max(1, Math.min(13, Math.trunc(crew.playerProfile.crystalCount)))
                : resolveFormationFacetBoonReduced({
                    facetBoons: crew.playerProfile?.facetBoons,
                    character: crew.playerProfile?.character,
                    species: crew.playerProfile?.speciesDescendant,
                    defaultFormation: 'Burden'
                }).reducedCount;
            for (let s = 0; s < shardCount; s++) {
                const angle = (s / shardCount) * Math.PI * 2 + Math.PI / 4;
                const yOff = shardCount > 6 ? (s % 2 === 0 ? 0.42 : 0.28) : 0.36;
                const shardColor = harmonicPalette.hexColors[s % Math.max(1, harmonicPalette.hexColors.length)] ?? 0x8be2ff;
                const crystalMat = new THREE.MeshLambertMaterial({ color: shardColor, transparent: true, opacity: 0.78 });
                const shard = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.36, 0.10), crystalMat);
                shard.position.set(Math.cos(angle) * 0.28, yOff, Math.sin(angle) * 0.22);
                shard.rotation.z = -Math.cos(angle) * 0.45;
                root.add(shard);
                extraLimbs.push(shard);
            }
        } else if (bodyPlan === 'amorphous') {
            const bubbleMat = new THREE.MeshLambertMaterial({ color: skinHex, transparent: true, opacity: 0.42 });
            const shell = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.76, 0.54), bubbleMat);
            shell.position.set(0, 0.34, 0.04);
            const lobeL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.22), bubbleMat);
            lobeL.position.set(-0.32, 0.28, 0.02);
            const lobeR = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.22), bubbleMat);
            lobeR.position.set(0.32, 0.28, 0.02);
            root.add(shell, lobeL, lobeR);
            extraLimbs.push(shell, lobeL, lobeR);
        } else if (bodyPlan === 'networked') {
            const nodeCount = Number.isFinite(crew.playerProfile?.nodeCount)
                ? Math.max(1, Math.min(13, Math.trunc(crew.playerProfile.nodeCount)))
                : resolvePrimaryGeometryNodeCount({
                    geometry: crew.playerProfile?.pilotIdentity?.geometry || crew.geometry,
                    character: crew.playerProfile?.character,
                    pilotIdentity: crew.playerProfile?.pilotIdentity,
                    name: crew.playerProfile?.callsign || crew.crewId,
                    fallbackCount: 4
                });
            for (let n = 0; n < nodeCount; n++) {
                const angle = (n / nodeCount) * Math.PI * 2 + Math.PI / 4;
                const yOff = nodeCount > 6 ? (n % 2 === 0 ? 0.50 : 0.36) : 0.44;
                const nodeColor = harmonicPalette.hexColors[n % Math.max(1, harmonicPalette.hexColors.length)] ?? 0x26436e;
                const nodeMat = new THREE.MeshLambertMaterial({ color: nodeColor });
                const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.08), nodeMat);
                strut.position.set(Math.cos(angle) * 0.27, yOff, Math.sin(angle) * 0.20);
                strut.rotation.z = -Math.cos(angle) * 0.4;
                root.add(strut);
                extraLimbs.push(strut);
            }
        }

        this.interiorScene.add(root);
        const rig = {
            root,
            head,
            torso,
            leftArm,
            leftHand,
            rightArm,
            rightHand,
            leftLeg,
            leftFoot,
            rightLeg,
            rightFoot,
            extraLimbs,
            bodyPlan,
            skinColorHex: skinHex,
            harmonicColors: [...harmonicPalette.hexColors]
        };
        this._bodyRigs.set(crew.crewId, rig);
        return rig;
    }

    setCrewLook(crewId = 'local-player', { yaw = null, pitch = null } = {}) {
        const crew = this.crewMembers.get(String(crewId));
        if (!crew) return null;
        if (Number.isFinite(Number(yaw))) crew.yaw = Number(yaw);
        if (Number.isFinite(Number(pitch))) crew.pitch = Math.max(-1.45, Math.min(1.45, Number(pitch)));
        return { yaw: crew.yaw, pitch: crew.pitch };
    }

    getFirstPersonBodyState(crewId = 'local-player', perspective = 'first_person') {
        const crew = this.crewMembers.get(String(crewId));
        if (!crew) return null;
        const rig = this._ensureCrewBodyRig(crew);
        this._syncCrewBodyRig(crew, perspective);
        return {
            perspective,
            pitch: crew.pitch,
            yaw: crew.yaw,
            headHiddenInFirstPerson: perspective === 'first_person' ? !rig.head.visible : false,
            torsoVisible: Boolean(rig.torso.visible),
            handsVisible: Boolean(rig.leftHand.visible && rig.rightHand.visible),
            feetVisible: Boolean(rig.leftFoot.visible && rig.rightFoot.visible),
            lookingDownAtFeet: crew.pitch <= -0.65,
            lookingAtHands: crew.pitch <= -0.25 || Boolean(crew.seatedConsoleId),
            bodyPlan: rig.bodyPlan,
            skinColorHex: rig.skinColorHex,
            harmonicColors: [...(rig.harmonicColors || [])],
            extraLimbCount: rig.extraLimbs.length,
            magBootsGlow: Boolean(crew.magBootsEnabled),
            magGlovesGlow: Boolean(crew.magGlovesEnabled)
        };
    }

    _syncCrewBodyRig(crew, perspective = 'first_person') {
        const rig = this._ensureCrewBodyRig(crew);
        if (!rig) return null;

        rig.root.position.set(crew.pos[0], crew.pos[1] - 0.15, crew.pos[2]);
        rig.root.rotation.set(0, crew.yaw, 0);

        // In 1st-person view: hide own head so camera never clips inside it, keep torso/hands/feet visible!
        const isFirst = perspective === 'first_person';
        rig.head.visible = !isFirst;
        rig.torso.visible = true;
        rig.leftHand.visible = true;
        rig.rightHand.visible = true;
        rig.leftFoot.visible = true;
        rig.rightFoot.visible = true;

        // Subtle console/work hand elevation so hands remain naturally visible near lower view edge
        const reachAngle = crew.seatedConsoleId ? -0.58 : -0.35;
        rig.leftArm.rotation.x = reachAngle;
        rig.rightArm.rotation.x = reachAngle;

        const bootEmissive = crew.magBootsEnabled ? 0x1688ff : 0x000000;
        const gloveEmissive = crew.magGlovesEnabled ? 0x22ccff : 0x000000;
        rig.leftFoot.material?.emissive?.setHex?.(bootEmissive);
        rig.rightFoot.material?.emissive?.setHex?.(bootEmissive);
        rig.leftHand.material?.emissive?.setHex?.(gloveEmissive);
        rig.rightHand.material?.emissive?.setHex?.(gloveEmissive);
        return rig;
    }

    leaveSeat(crewId = 'local-player') {
        const crew = this.crewMembers.get(String(crewId));
        if (!crew) return { ok: false, error: 'CREW_NOT_FOUND' };
        if (crew.seatedConsoleId) {
            const con = this.consoles.get(crew.seatedConsoleId);
            if (con && con.occupiedBy === crew.crewId) con.occupiedBy = null;
            // Step slightly back from console to walk freely
            crew.pos[2] -= 0.45;
            crew.seatedConsoleId = null;
        }
        return { ok: true, crewId: crew.crewId, currentRoomId: crew.currentRoomId, pos: [...crew.pos] };
    }

    toggleMagGear(crewId = 'local-player', enabled = null) {
        const crew = this.crewMembers.get(String(crewId));
        if (!crew) return { ok: false, error: 'CREW_NOT_FOUND' };
        const next = enabled === null ? !crew.magBootsEnabled : Boolean(enabled);
        crew.magBootsEnabled = next;
        crew.magGlovesEnabled = next;
        return {
            ok: true,
            crewId: crew.crewId,
            magBootsEnabled: crew.magBootsEnabled,
            magGlovesEnabled: crew.magGlovesEnabled
        };
    }

    evaluateRoomDampening(roomId, { vortexActive = true, vortexHarmony = 1.0 } = {}) {
        const cleanRoom = String(roomId || 'interior_helm');
        const conduit = this.gravityConduits.get(cleanRoom);
        const driveNode = Array.from(this.repairNodes.values()).find(n => n.componentUsage === 'vortex-drive');
        const driveHealth = driveNode ? driveNode.integrity : 1.0;

        // Inertial dampening is a direct byproduct of the Vortex Generator
        const baseVortexField = vortexActive
            ? clamp01((0.35 + 0.65 * clamp01(vortexHarmony)) * driveHealth)
            : 0;

        if (!this.requiresPipedGravity || cleanRoom === 'interior_engineering') {
            const effectiveDampening = clamp01(baseVortexField * (conduit ? conduit.integrity : 1.0));
            return {
                roomId: cleanRoom,
                requiresPipedGravity: this.requiresPipedGravity,
                piped: conduit ? conduit.piped : true,
                conduitIntegrity: conduit ? conduit.integrity : 1.0,
                vortexActive: Boolean(vortexActive),
                effectiveDampening,
                lowGravityHazard: effectiveDampening < 0.45
            };
        }

        const piped = Boolean(conduit?.piped);
        const conduitIntegrity = conduit ? conduit.integrity : 0;
        const effectiveDampening = piped ? clamp01(baseVortexField * conduitIntegrity) : 0;
        return {
            roomId: cleanRoom,
            requiresPipedGravity: true,
            piped,
            conduitIntegrity,
            vortexActive: Boolean(vortexActive),
            effectiveDampening,
            lowGravityHazard: effectiveDampening < 0.45
        };
    }

    pipeGravityConduit(crewId = 'local-player', roomId = null) {
        const crew = this.crewMembers.get(String(crewId));
        if (!crew) return { ok: false, error: 'CREW_NOT_FOUND' };
        if (crew.roleId !== 'engineer') {
            return { ok: false, error: 'ENGINEER_ROLE_REQUIRED' };
        }
        const targetRoom = roomId || crew.currentRoomId;
        const conduit = this.gravityConduits.get(targetRoom);
        if (!conduit) return { ok: false, error: 'ROOM_NOT_FOUND' };
        if (crew.currentRoomId !== 'interior_engineering' && crew.currentRoomId !== targetRoom) {
            return { ok: false, error: 'MUST_BE_IN_ENGINEERING_OR_TARGET_ROOM' };
        }
        conduit.piped = true;
        conduit.integrity = Math.max(0.85, conduit.integrity);
        conduit.damaged = conduit.integrity < 0.75;
        return {
            ok: true,
            roomId: targetRoom,
            conduitId: conduit.id,
            piped: true,
            integrity: conduit.integrity
        };
    }

    _resolveNearestRoom(pos) {
        let best = null;
        let bestDist = Infinity;
        for (const room of this.rooms.values()) {
            const d = distance3(pos, room.pos);
            if (d < bestDist) {
                bestDist = d;
                best = room;
            }
        }
        return best;
    }

    moveCrewToRoom(crewId = 'local-player', roomId = 'interior_engineering') {
        const crew = this.crewMembers.get(String(crewId));
        const room = this.rooms.get(String(roomId));
        if (!crew || !room) return { ok: false, error: 'NOT_FOUND' };
        if (crew.seatedConsoleId) this.leaveSeat(crew.crewId);
        crew.currentRoomId = room.id;
        crew.pos = [room.pos[0], room.pos[1], room.pos[2]];
        return { ok: true, crewId: crew.crewId, currentRoomId: crew.currentRoomId, pos: [...crew.pos] };
    }

    moveCrew(crewId = 'local-player', input = {}, dt = 1 / 60, envState = {}) {
        const crew = this.crewMembers.get(String(crewId));
        if (!crew) return { ok: false, moved: false, error: 'CREW_NOT_FOUND' };
        if (crew.seatedConsoleId) {
            return { ok: false, moved: false, reason: 'SEATED_AT_CONSOLE', seatedConsoleId: crew.seatedConsoleId };
        }

        const stepDt = Math.min(Math.max(0.001, Number(dt) || (1 / 60)), 0.1);
        const dampening = this.evaluateRoomDampening(crew.currentRoomId, envState);
        const magActive = Boolean(crew.magBootsEnabled && crew.magGlovesEnabled);
        const hasFooting = !dampening.lowGravityHazard || magActive;

        const baseSpeed = input.sprint ? 5.2 : 3.2;
        const speedMultiplier = magActive ? 0.74 : (dampening.lowGravityHazard ? 0.35 : 1.0);
        const walkSpeed = baseSpeed * speedMultiplier;

        if (Number.isFinite(Number(input.yawDelta))) {
            crew.yaw += Number(input.yawDelta) * stepDt;
        }

        const fwd = Math.max(-1, Math.min(1, Number(input.forward) || 0));
        const right = Math.max(-1, Math.min(1, Number(input.right) || 0));

        const sinY = Math.sin(crew.yaw);
        const cosY = Math.cos(crew.yaw);
        let dx = (right * cosY + fwd * sinY) * walkSpeed * stepDt;
        let dz = (fwd * cosY - right * sinY) * walkSpeed * stepDt;

        // If inertial dampening fails and mag boots/gloves are OFF, turbulence causes lateral/vertical drift!
        let driftMag = 0;
        if (!hasFooting) {
            const accelLoad = clamp01(Math.max(0.25, Number(envState.turbulence ?? 0.55)));
            driftMag = Number(((1 - dampening.effectiveDampening) * accelLoad).toFixed(3));
            dx += Math.sin((envState.time || 0) * 5.3) * driftMag * 2.2 * stepDt;
            dz -= driftMag * 1.4 * stepDt;
        }
        crew.lastDriftMagnitude = driftMag;

        crew.pos[0] += dx;
        crew.pos[2] += dz;

        const room = this._resolveNearestRoom(crew.pos);
        if (room) {
            crew.currentRoomId = room.id;
            crew.pos[1] = room.pos[1];
            // Clamp within expanded multi-room corridor envelope
            crew.pos[0] = Math.min(room.bounds.maxX + 4.5, Math.max(room.bounds.minX - 4.5, crew.pos[0]));
            crew.pos[2] = Math.min(room.bounds.maxZ + 6.5, Math.max(room.bounds.minZ - 6.5, crew.pos[2]));
        }

        return {
            ok: true,
            moved: Math.abs(dx) > 0 || Math.abs(dz) > 0,
            crewId: crew.crewId,
            currentRoomId: crew.currentRoomId,
            pos: [...crew.pos],
            dampening,
            magBootsEnabled: crew.magBootsEnabled,
            hasFooting,
            driftMagnitude: driftMag
        };
    }

    damageConsoleOrComponent(targetId, amount = 0.45, reason = 'resonance_surge') {
        const cleanId = String(targetId || '');
        const dmg = clamp01(Number(amount) || 0.45);
        const target = this.consoles.get(cleanId) || this.repairNodes.get(cleanId) || this.gravityConduits.get(cleanId);
        if (!target) return { ok: false, error: 'TARGET_NOT_FOUND' };

        target.integrity = Number(clamp01(target.integrity - dmg).toFixed(4));
        target.damaged = target.integrity < 0.75;
        target.lastDamageReason = reason;
        this._syncMeshIndicator(target);
        return {
            ok: true,
            targetId: target.id,
            kind: target.kind,
            roomId: target.roomId,
            integrity: target.integrity,
            damaged: target.damaged,
            reason
        };
    }

    _findNearestInteractiveTarget(crew, maxDistance = 3.2) {
        let best = null;
        let bestDist = maxDistance;
        const pool = [
            ...this.consoles.values(),
            ...this.repairNodes.values(),
            ...this.gravityConduits.values()
        ];
        for (const item of pool) {
            if (item.roomId !== crew.currentRoomId && distance3(crew.pos, item.pos) > maxDistance) continue;
            const d = distance3(crew.pos, item.pos);
            if (d <= bestDist) {
                // Prefer damaged targets first when repairing
                if (!best || (item.damaged && !best.damaged) || (item.damaged === best.damaged && d < bestDist)) {
                    best = item;
                    bestDist = d;
                }
            }
        }
        return best;
    }

    interactNearest(crewId = 'local-player', { targetId = null, repairAmount = 0.45, maxDistance = 3.4 } = {}) {
        const crew = this.crewMembers.get(String(crewId));
        if (!crew) return { ok: false, error: 'CREW_NOT_FOUND' };

        const target = targetId
            ? (this.consoles.get(targetId) || this.repairNodes.get(targetId) || this.gravityConduits.get(targetId))
            : this._findNearestInteractiveTarget(crew, maxDistance);

        if (!target) {
            return { ok: false, error: 'NO_NEARBY_TARGET' };
        }

        const dist = distance3(crew.pos, target.pos);
        if (dist > maxDistance && target.roomId !== crew.currentRoomId) {
            return { ok: false, error: 'OUT_OF_RANGE', distance: Number(dist.toFixed(2)) };
        }

        // 1. Repair damaged target physically in-person
        if (target.integrity < 0.999 && (target.damaged || target.kind !== 'console' || target.integrity < 0.85)) {
            const roleBonus = crew.roleId === 'engineer' ? 1.35 : 0.85;
            const prev = target.integrity;
            target.integrity = Number(clamp01(target.integrity + repairAmount * roleBonus).toFixed(4));
            target.damaged = target.integrity < 0.75;
            if (!target.damaged) target.lastDamageReason = null;
            if (target.kind === 'gravity_conduit' && crew.roleId === 'engineer') {
                target.piped = true;
            }
            crew.repairCount = (crew.repairCount || 0) + 1;
            this._syncMeshIndicator(target);
            const record = {
                action: 'repair',
                crewId: crew.crewId,
                roleId: crew.roleId,
                targetId: target.id,
                kind: target.kind,
                roomId: target.roomId,
                previousIntegrity: prev,
                integrity: target.integrity,
                repaired: !target.damaged
            };
            this.repairLog.push(record);
            return { ok: true, ...record };
        }

        // 2. If it's a station console, toggle sitting/operating it
        if (target.kind === 'console') {
            if (crew.seatedConsoleId === target.id) {
                return { action: 'leave_seat', ...this.leaveSeat(crew.crewId) };
            }
            if (crew.seatedConsoleId) this.leaveSeat(crew.crewId);
            target.occupiedBy = crew.crewId;
            crew.seatedConsoleId = target.id;
            crew.currentRoomId = target.roomId;
            crew.pos = [...target.pos];
            return {
                ok: true,
                action: 'seat_console',
                crewId: crew.crewId,
                consoleId: target.id,
                roleId: target.roleId,
                roomId: target.roomId
            };
        }

        // 3. Pipe unpiped gravity conduit when Engineer interacts with it
        if (target.kind === 'gravity_conduit' && !target.piped && crew.roleId === 'engineer') {
            return { action: 'pipe_gravity', ...this.pipeGravityConduit(crew.crewId, target.roomId) };
        }

        return { ok: true, action: 'inspect', targetId: target.id, integrity: target.integrity };
    }

    getStationEfficiency(roleId = 'pilot') {
        const consoleId = ROLE_TO_CONSOLE[roleId];
        const con = this.consoles.get(consoleId);
        const consoleFactor = con ? Math.max(0.25, con.integrity) : 1.0;

        let compUsage = 'vortex-drive';
        if (roleId === 'pilot' || roleId === 'gunner') compUsage = roleId === 'gunner' ? 'weapon' : 'vortex-drive';
        else if (roleId === 'navigator') compUsage = 'sensors';
        const matchingNodes = Array.from(this.repairNodes.values()).filter(n =>
            n.componentUsage === compUsage || (roleId === 'engineer' && n.componentUsage === 'power-plant')
        );
        const avgNodeHealth = matchingNodes.length
            ? matchingNodes.reduce((s, n) => s + n.integrity, 0) / matchingNodes.length
            : 1.0;

        return Number(clamp01(consoleFactor * 0.55 + avgNodeHealth * 0.45).toFixed(3));
    }

    shouldRenderExteriorTunnel(crewId = 'local-player') {
        const crew = this.crewMembers.get(String(crewId));
        if (!crew) return true;
        const room = this.rooms.get(crew.currentRoomId);
        return Boolean(room?.hasWindow);
    }

    shouldShowWallMonitor(crewId = 'local-player') {
        const crew = this.crewMembers.get(String(crewId));
        if (!crew) return false;
        const room = this.rooms.get(crew.currentRoomId);
        return Boolean(!room?.hasWindow && room?.hasWallMonitor);
    }

    updateInteriorCamera(crewId = 'local-player', perspective = 'first_person', { pitch = null, fov = null } = {}) {
        if (!this.interiorCamera) return null;
        const crew = this.crewMembers.get(String(crewId));
        if (!crew) return this.interiorCamera;
        if (Number.isFinite(Number(pitch))) {
            crew.pitch = Math.max(-1.45, Math.min(1.45, Number(pitch)));
        }
        this._syncCrewBodyRig(crew, perspective);

        const eyeY = crew.pos[1] + ((crew.eyeHeight || 1.65) - 1.0);
        if (perspective === 'third_person') {
            this.interiorCamera.position.set(
                crew.pos[0] - Math.sin(crew.yaw) * 2.1,
                eyeY + 0.7,
                crew.pos[2] - Math.cos(crew.yaw) * 2.1
            );
        } else {
            this.interiorCamera.position.set(crew.pos[0], eyeY, crew.pos[2]);
        }

        const cosPitch = Math.cos(crew.pitch);
        const sinPitch = Math.sin(crew.pitch);
        this.interiorCamera.lookAt(
            crew.pos[0] + Math.sin(crew.yaw) * cosPitch * 3.0,
            eyeY + sinPitch * 3.0,
            crew.pos[2] + Math.cos(crew.yaw) * cosPitch * 3.0
        );
        if (Number.isFinite(Number(fov)) && this.interiorCamera.fov !== Number(fov)) {
            this.interiorCamera.fov = Number(fov);
            this.interiorCamera.updateProjectionMatrix?.();
        }
        return this.interiorCamera;
    }

    getDeckLayout() {
        return {
            shipClass: this.shipClass,
            deckCount: this.deckCount,
            decks: this.deckLayout.decks.map(d => ({ ...d, rooms: [...d.rooms] }))
        };
    }

    evaluateFooting(crewId = 'local-player', envState = {}) {
        const crew = this.crewMembers.get(String(crewId));
        if (!crew) {
            return { ok: false, stable: true, footingState: 'unknown', slipRisk: 0, magBootsStabilized: false };
        }
        const gForce = Math.max(0, Number(envState.gForce ?? 1.0));
        const turbulence = clamp01(Number(envState.turbulence ?? 0));
        const dampening = typeof this.evaluateRoomDampening === 'function'
            ? this.evaluateRoomDampening(crew.currentRoomId, envState)
            : { effectiveGravity: 1.0, dampened: true };
        const magBoots = Boolean(crew.magBoots);
        const rawStress = Math.max(0, (gForce - 1.5) * 0.45) + turbulence * 0.75;
        const dampFactor = dampening?.dampened ? 0.35 : 1.0;
        const slipRisk = Number(clamp01(rawStress * dampFactor * (magBoots ? 0.15 : 1.0)).toFixed(3));
        const magBootsStabilized = magBoots && slipRisk < 0.85;
        const stable = magBootsStabilized || slipRisk < 0.55;
        const footingState = stable ? 'stable' : (slipRisk >= 0.8 ? 'knocked_down' : 'staggered');
        return {
            ok: true,
            crewId: crew.crewId,
            shipClass: this.shipClass,
            gForce,
            turbulence,
            magBoots,
            magBootsStabilized,
            slipRisk,
            stable,
            footingState
        };
    }

    triggerHazard({ id = null, type = 'fire', roomId = 'interior_engineering', severity = 0.6 } = {}) {
        const hazardType = VALID_HAZARD_TYPES.has(type) ? type : 'fire';
        const targetRoomId = this.rooms.has(roomId) ? roomId : (this.rooms.keys().next().value || 'interior_engineering');
        const hazardId = id || `hazard_${hazardType}_${targetRoomId}_${this.hazards.size + 1}`;
        const hazard = {
            id: hazardId,
            type: hazardType,
            roomId: targetRoomId,
            severity: Number(clamp01(severity).toFixed(3)),
            progress: 0,
            contained: false,
            active: true
        };
        this.hazards.set(hazardId, hazard);
        return { ...hazard };
    }

    containHazard(hazardId, crewId = 'local-player', { amount = 0.5 } = {}) {
        const hazard = this.hazards.get(String(hazardId));
        if (!hazard) return { ok: false, reason: 'hazard_not_found' };
        const step = Math.max(0.05, Number(amount) || 0.5);
        hazard.progress = Number(clamp01(hazard.progress + step).toFixed(3));
        hazard.severity = Number(clamp01(hazard.severity - step * 0.8).toFixed(3));
        if (hazard.progress >= 1.0 || hazard.severity <= 0) {
            hazard.contained = true;
            hazard.active = false;
            hazard.severity = 0;
        }
        return {
            ok: true,
            crewId: String(crewId),
            ...hazard
        };
    }

    getActiveHazards(roomId = null) {
        const list = Array.from(this.hazards.values()).filter(h => h.active);
        return roomId ? list.filter(h => h.roomId === roomId).map(h => ({ ...h })) : list.map(h => ({ ...h }));
    }

    startBoardingEncounter({ airlockId = 'airlock_main', hostiles = 2 } = {}) {
        this.boardingEncounter = {
            active: true,
            state: 'breaching',
            airlockId: String(airlockId),
            hostiles: Math.max(1, Math.round(Number(hostiles) || 2)),
            breachProgress: 0.25,
            repelled: 0,
            outcome: null
        };
        return { ...this.boardingEncounter };
    }

    repelBoarders(crewId = 'local-player', { force = 1 } = {}) {
        if (!this.boardingEncounter.active) {
            return { ok: false, ...this.boardingEncounter };
        }
        const defeated = Math.min(this.boardingEncounter.hostiles, Math.max(1, Math.round(Number(force) || 1)));
        this.boardingEncounter.hostiles -= defeated;
        this.boardingEncounter.repelled += defeated;
        if (this.boardingEncounter.hostiles <= 0) {
            this.boardingEncounter.active = false;
            this.boardingEncounter.state = 'repelled';
            this.boardingEncounter.outcome = 'repelled';
        } else {
            this.boardingEncounter.state = 'engaged';
        }
        return { ok: true, crewId: String(crewId), ...this.boardingEncounter };
    }

    getBoardingEncounterState() {
        return { ...this.boardingEncounter };
    }

    getSnapshot(crewId = 'local-player', envState = {}) {
        const crew = this.crewMembers.get(String(crewId)) || null;
        const damagedList = [
            ...Array.from(this.consoles.values()).filter(c => c.damaged),
            ...Array.from(this.repairNodes.values()).filter(n => n.damaged),
            ...Array.from(this.gravityConduits.values()).filter(g => g.damaged || !g.piped)
        ].map(item => ({
            id: item.id,
            kind: item.kind,
            roomId: item.roomId,
            label: item.label,
            integrity: item.integrity,
            damaged: item.damaged,
            ...(item.piped !== undefined ? { piped: item.piped } : {})
        }));

        return {
            shipClass: this.shipClass,
            deckCount: this.deckCount,
            requiresPipedGravity: this.requiresPipedGravity,
            roomCount: this.rooms.size,
            activeHazardCount: this.getActiveHazards().length,
            boardingEncounter: this.getBoardingEncounterState(),
            localCrew: crew ? {
                ...crew,
                pos: [...crew.pos],
                dampening: this.evaluateRoomDampening(crew.currentRoomId, envState),
                renderExteriorTunnel: this.shouldRenderExteriorTunnel(crew.crewId),
                showWallMonitor: this.shouldShowWallMonitor(crew.crewId)
            } : null,
            consoles: Array.from(this.consoles.values()).map(c => ({
                id: c.id,
                roleId: c.roleId,
                roomId: c.roomId,
                integrity: c.integrity,
                damaged: c.damaged,
                occupiedBy: c.occupiedBy
            })),
            damagedOrUnpipedCount: damagedList.length,
            damagedOrUnpiped: damagedList,
            repairLogCount: this.repairLog.length
        };
    }
}

export default ShipInteriorController;
