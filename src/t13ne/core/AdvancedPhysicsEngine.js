import * as THREE from 'three';
import Logger from './Logger.js';
import { PhysXProvider } from './physics/PhysXProvider.js';
import { PlanetaryRenderer } from '../rendering/PlanetaryRenderer.js';
import { WormholeShader, createWormholeShaderMaterial } from '../rendering/WormholeShader.js';
import { PlanetSurfaceEnvironment } from '../procgen/planet/PlanetSurfaceEnvironment.js';
import { WormholeEnvironment } from '../procgen/galaxy/WormholeEnvironment.js';
import { Controls } from './Controls.js';
import { ComponentDefs } from '../procgen/ships/components/ComponentDefs.js';
import { applyPhysicalValueTest } from '../modules/mechanics/PhysicalValueTest.js';
import { octaveReducedRatio } from '../modules/minigames/adapters/wormhole/wormholeCourse.js';

export class AdvancedPhysicsEngine {
    constructor(gameEngine = null) {
        const funcName = 'AdvancedPhysicsEngine.constructor';
        Logger.start(funcName);
        this.engine = gameEngine || { playerShip: null, activeEnvironment: null };
        this.physx = new PhysXProvider();
        this.playerShip = { physicsBody: null, pxBody: null, physics: { rollAngle: 0, harmonyFactor: 0 } };
        this.shield = null;
        this.wormhole = null;
        this.wormholeEnvironment = null;
        this.scene = null;
        this.physics = null;
        this.camera = null;
        this.input = null;
        this.renderer = null;
        this.planetaryRenderer = null;
        this.planetGroundCollider = null;
        this.planetGroundMesh = null;
        this.keys = {
            w: { isDown: false },
            a: { isDown: false },
            s: { isDown: false },
            d: { isDown: false },
            space: { isDown: false },
            q: { isDown: false }
        };
        this._keysInitialized = false;

        this.events = {
            listeners: {},
            on(event, fn) {
                if (!this.listeners[event]) this.listeners[event] = [];
                this.listeners[event].push(fn);
            },
            emit(event, ...args) {
                if (this.listeners[event]) {
                    this.listeners[event].forEach(fn => fn(...args));
                }
            }
        };
        Logger.end(funcName);
    }

    setContext(scene) {
        this.sceneContext = scene;
        this.scene = scene?.scene || null;
        this.physics = scene?.physics || null;
        this.camera = scene?.camera || null;
        this.renderer = scene?.renderer || null;
        this.time = scene?.time || null;
        if (this.scene) {
            this.planetaryRenderer = new PlanetaryRenderer(this.scene);
        }
    }

    async init(options = {}) {
        const funcName = 'AdvancedPhysicsEngine.init';
        Logger.start(funcName);

        await this.physx.init(options);

        if (this.renderer) {
            this.renderer.setPixelRatio(1);
            if (typeof window !== 'undefined') {
                this.renderer.setSize(window.innerWidth, window.innerHeight);
            }

            if (this.renderer.domElement) {
                this.renderer.domElement.style.position = 'absolute';
                this.renderer.domElement.style.top = '0';
                this.renderer.domElement.style.left = '0';
                this.renderer.domElement.style.width = '100%';
                this.renderer.domElement.style.height = '100%';
                this.renderer.domElement.style.zIndex = '1';
            }
        }
        Logger.end(funcName);
        return this;
    }

    async create(options = {}) {
        const funcName = 'AdvancedPhysicsEngine.create';
        Logger.start(funcName);
        if (this.sceneContext && this.sceneContext.warpSpeed) {
            this.sceneContext.warpSpeed('-ground', '-orbitControls');
        }

        if (this.scene) {
            const hemiLight = new THREE.HemisphereLight(0xffffff, 0x444444, 1.0);
            hemiLight.position.set(0, 20, 0);
            this.scene.add(hemiLight);

            const dirLight = new THREE.DirectionalLight(0xffffff, 1.5);
            dirLight.position.set(10, 50, 20);
            this.scene.add(dirLight);
        }

        const slipperyMaterial = this.physx.createMaterial(0.15, 0.12, 0.1);
        const shipMesh = options.shipMesh || this.engine?.playerShip?.mesh || new THREE.Mesh(
            new THREE.CapsuleGeometry(0.75, 2.5, 8, 16),
            new THREE.MeshLambertMaterial({ color: 0xff3344 })
        );
        if (!options.shipMesh && !this.engine?.playerShip?.mesh) {
            shipMesh.position.set(0, 10, 0);
        }
        if (this.scene && !shipMesh.parent) this.scene.add(shipMesh);

        this.createShipPhysics(shipMesh, this.engine?.playerShip, slipperyMaterial);
        this.createShield(slipperyMaterial);
        this.createWormhole(slipperyMaterial, options.wormholeEnvironment || this.engine?.activeEnvironment);
        this.initKeys();
        this.setupEnvironment();
        Logger.end(funcName);
    }

    createShipPhysics(shipMesh, ship = null, material = null) {
        if (!shipMesh) return null;
        const mat = material || this.physx.createMaterial(0.25, 0.2, 0.15);
        const mass = Number.isFinite(ship?.mass) ? Math.max(0.1, ship.mass) : 1.0;

        let pxBody = null;
        if (Array.isArray(shipMesh.children) && shipMesh.children.some(c => c.isMesh && c.geometry)) {
            pxBody = this.physx.addCompoundCollider(shipMesh, [], mass, mat);
        } else if (shipMesh.geometry?.type === 'CapsuleGeometry') {
            pxBody = this.physx.addCapsule(shipMesh, mass, mat);
        } else if (shipMesh.geometry?.attributes?.position) {
            pxBody = this.physx.addConvexHull(shipMesh, mass, mat);
        } else {
            pxBody = this.physx.addCapsule(shipMesh, mass, mat);
        }

        this.playerShip.physicsBody = shipMesh;
        this.playerShip.pxBody = pxBody;
        if (ship) {
            ship.physicsBody = shipMesh;
            ship.pxBody = pxBody;
            ship.physics = ship.physics || { rollAngle: 0, harmonyFactor: 0 };
        }
        return pxBody;
    }

    createShield(material = null) {
        const funcName = 'AdvancedPhysicsEngine.createShield';
        Logger.start(funcName);

        try {
            const shieldGeometry = new THREE.SphereGeometry(2, 16, 16);
            const shieldMaterial = new THREE.MeshLambertMaterial({
                color: 0x38e8ff,
                transparent: true,
                opacity: 0.35,
                wireframe: true
            });

            this.shield = new THREE.Mesh(shieldGeometry, shieldMaterial);
            if (this.playerShip?.physicsBody) {
                this.shield.position.copy(this.playerShip.physicsBody.position);
            }
            if (this.scene) this.scene.add(this.shield);

            const components = Array.isArray(this.engine?.playerShip?.components)
                ? this.engine.playerShip.components
                : [];
            const shieldComponent = components.find(c =>
                c?.definition?.hasTrait && c.definition.hasTrait(ComponentDefs.TASKS.SHIELD)
            );

            let softBodyOptions = {
                mass: 0.5,
                stiffness: 50.0,
                damping: 0.2,
                stretchStiffness: 100.0,
                anchorMesh: this.playerShip?.physicsBody || null
            };

            if (shieldComponent?.definition?.hyperphysics_interactions) {
                softBodyOptions = {
                    ...softBodyOptions,
                    ...shieldComponent.definition.hyperphysics_interactions
                };
            }

            const shieldBody = this.physx.addSoftBody(this.shield, softBodyOptions);
            if (shieldBody) {
                this.shield.userData.physicsBody = shieldBody;
            } else {
                const rigidShieldBody = this.physx.addBox(this.shield, 0.5, material);
                this.shield.userData.physicsBody = rigidShieldBody;
            }
        } catch (error) {
            Logger.warn(`ERROR in createShield: ${error.message}`);
        }
        Logger.end(funcName);
        return this.shield;
    }

    createWormhole(material = null, wormholeEnvOrOptions = null) {
        const funcName = 'AdvancedPhysicsEngine.createWormhole';
        Logger.start(funcName);

        try {
            let env = null;
            if (wormholeEnvOrOptions instanceof WormholeEnvironment) {
                env = wormholeEnvOrOptions;
            } else if (this.engine?.activeEnvironment instanceof WormholeEnvironment) {
                env = this.engine.activeEnvironment;
            } else {
                const start = wormholeEnvOrOptions?.startSystem || { id: 'origin', name: 'Origin', x: 0, y: 0, z: 0 };
                const end = wormholeEnvOrOptions?.endSystem || { id: 'terminus', name: 'Terminus', x: 0, y: 0, z: 5000 };
                env = new WormholeEnvironment(start, end, wormholeEnvOrOptions?.raceType || 'Straight Line', wormholeEnvOrOptions || {});
            }

            this.wormholeEnvironment = env;
            const wormholeGeometry = env.buildTunnelGeometry({
                axialSegments: 96,
                radialSegments: 24,
                length: env.length || 5000
            });
            const wormholeMaterial = createWormholeShaderMaterial({
                noiseStrength: 0.5,
                funnelRatio: 0.12
            });

            if (this.wormhole) {
                this.physx.removeActor(this.wormhole);
                if (this.scene && this.wormhole.parent === this.scene) {
                    this.scene.remove(this.wormhole);
                }
            }

            this.wormhole = new THREE.Mesh(wormholeGeometry, wormholeMaterial);
            if (this.scene) this.scene.add(this.wormhole);

            this.wormhole.userData.physicsBody = this.physx.addTriMesh(this.wormhole, material);
            this.wormhole.userData.wormholeEnvironment = env;
            Logger.message('Dynamic Wormhole mesh and collider created.');
        } catch (error) {
            Logger.warn(`ERROR in createWormhole: ${error.message}`);
        }
        Logger.end(funcName);
        return this.wormhole;
    }

    initKeys() {
        const funcName = 'AdvancedPhysicsEngine.initKeys';
        Logger.start(funcName);

        const input = this.sceneContext ? this.sceneContext.input : null;
        const keyboard = input ? input.keyboard : null;

        if (!keyboard) {
            this.keys = {
                w: { isDown: false },
                a: { isDown: false },
                s: { isDown: false },
                d: { isDown: false },
                space: { isDown: false },
                q: { isDown: false }
            };
            this._keysInitialized = false;
            Logger.end(funcName);
            return;
        }

        this.keys = keyboard.createCursorKeys();
        this.keys.w = keyboard.addKey('W');
        this.keys.a = keyboard.addKey('A');
        this.keys.s = keyboard.addKey('S');
        this.keys.d = keyboard.addKey('D');
        this.keys.space = keyboard.addKey('SPACE');
        this.keys.q = keyboard.addKey('Q');
        this._keysInitialized = true;
        Logger.end(funcName);
    }

    applyPhysicalValueTest(options) {
        return applyPhysicalValueTest({ ...options, physics: this.physx });
    }

    /**
     * Applies live hyperphysical ship state (material friction/restitution, damping,
     * resonance forces/torques, and optional calibrated T13 PhysicalValueTest) directly to PhysX.
     */
    applyHyperphysics(ship, state) {
        if (!ship || !state) return null;
        const targetMesh = ship.physicsBody || this.playerShip?.physicsBody;
        if (!targetMesh || !this.physx?.initialized) return null;

        const hasBody = this.physx.bodies.has(targetMesh);
        if (hasBody) {
            const frictionObj = typeof state.shield_friction === 'object' && state.shield_friction !== null
                ? state.shield_friction
                : { staticFriction: state.shield_friction, dynamicFriction: state.shield_friction };
            this.physx.setBodyMaterial(targetMesh, {
                staticFriction: frictionObj.staticFriction,
                dynamicFriction: frictionObj.dynamicFriction,
                restitution: state.elasticity
            });

            if (Number.isFinite(state.linear_damping) || Number.isFinite(state.angular_damping)) {
                this.physx.setDamping(
                    targetMesh,
                    Number.isFinite(state.linear_damping) ? state.linear_damping : 0.02,
                    Number.isFinite(state.angular_damping) ? state.angular_damping : 0.05
                );
            }

            if (state.resonance_force && !this.physx.bodies.get(targetMesh).isStatic) {
                this.physx.applyLocalForce(targetMesh, state.resonance_force);
            }
            if (state.external_world_force && !this.physx.bodies.get(targetMesh).isStatic) {
                const ew = state.external_world_force;
                if (ew.x !== 0 || ew.y !== 0 || ew.z !== 0) {
                    this.physx.applyForce(targetMesh, ew);
                }
            }
            if (state.resonance_torque && !this.physx.bodies.get(targetMesh).isStatic) {
                this.physx.applyLocalTorque(targetMesh, state.resonance_torque);
            }
        }

        let testResult = null;
        if (state.physicalValueTest && hasBody) {
            testResult = this.applyPhysicalValueTest({
                ...state.physicalValueTest,
                target: targetMesh
            });
        }

        ship.hyperphysicsState = state;
        return { applied: hasBody, state, physicalValueTestResult: testResult };
    }

    applyThrust(thrustAmount = 15.0) {
        if (!this.playerShip || !this.playerShip.physicsBody) return;
        this.physx.applyLocalForce(this.playerShip.physicsBody, { x: 0, y: 0, z: thrustAmount });
    }

    applySteering(sideForce) {
        if (!this.playerShip || !this.playerShip.physicsBody) return;
        this.physx.applyLocalForce(this.playerShip.physicsBody, { x: sideForce, y: 0, z: 0 });
        this.physx.applyLocalTorque(this.playerShip.physicsBody, { x: 0, y: 0, z: -sideForce * 0.2 });
    }

    applyRoll(rollForce) {
        if (!this.playerShip || !this.playerShip.physicsBody) return;
        this.physx.applyLocalTorque(this.playerShip.physicsBody, { x: 0, y: 0, z: rollForce });
    }

    updateCamera() {
        if (!this.playerShip || !this.playerShip.physicsBody || !this.camera) return;

        const mesh = this.playerShip.physicsBody;
        const shipPos = mesh.position;
        const wormholeEnv = this.engine?.activeEnvironment instanceof WormholeEnvironment
            ? this.engine.activeEnvironment
            : this.wormholeEnvironment;

        if (!wormholeEnv) {
            const time = Date.now() * 0.0005;
            const dist = 25;
            this.camera.position.x = shipPos.x + Math.sin(time) * dist;
            this.camera.position.z = shipPos.z + Math.cos(time) * dist;
            this.camera.position.y = shipPos.y + 10;
            this.camera.lookAt(shipPos);
            return;
        }

        // Pure quaternion + Parallel-Transport frame camera (no world-Z or Math.atan2 pole flips)
        const frame = wormholeEnv.getClosestFrameForPosition(shipPos, 48);
        const frameQuat = wormholeEnv.getFrameQuaternionAt(frame.u, 48);
        const shipQuat = this.physx.getOrientation(mesh);
        const wormholeRadius = wormholeEnv.getStabilizedTubeRadius();
        const radialOffset = shipPos.clone().sub(frame.position);
        radialOffset.addScaledVector(frame.tangent, -radialOffset.dot(frame.tangent));
        const radialDir = radialOffset.lengthSq() > 1e-4
            ? radialOffset.normalize()
            : frame.normal.clone();

        const targetCamPos = shipPos.clone()
            .addScaledVector(frame.tangent, -25.0)
            .addScaledVector(radialDir, -wormholeRadius * 0.15);

        if (this.camera.far < 10000) {
            this.camera.far = 10000;
            if (typeof this.camera.updateProjectionMatrix === 'function') {
                this.camera.updateProjectionMatrix();
            }
        }

        this.camera.position.lerp(targetCamPos, 0.25);
        const blendedQuat = frameQuat.clone().slerp(shipQuat, 0.65).normalize();
        this.camera.quaternion.slerp(blendedQuat, 0.2);
    }

    setupEnvironment() {
        const funcName = 'AdvancedPhysicsEngine.setupEnvironment';
        Logger.start(funcName);

        const activeEnv = this.engine?.activeEnvironment;
        if (activeEnv instanceof PlanetSurfaceEnvironment) {
            this.physx.setGravity('central', 9.81, { x: 0, y: 0, z: 0 });
            if (this.wormhole) this.wormhole.visible = false;
            if (this.shield) this.shield.visible = false;

            if (!this.planetGroundCollider) {
                const groundSize = 5000;
                const groundGeometry = new THREE.PlaneGeometry(groundSize, groundSize, 10, 10);
                groundGeometry.rotateX(-Math.PI / 2);
                const groundMesh = new THREE.Mesh(groundGeometry, new THREE.MeshBasicMaterial({ visible: false }));
                groundMesh.position.set(0, 0, 0);
                if (this.scene) this.scene.add(groundMesh);

                this.planetGroundMesh = groundMesh;
                this.planetGroundCollider = this.physx.addTriMesh(groundMesh);
            }
        } else if (activeEnv instanceof WormholeEnvironment || this.wormholeEnvironment) {
            const env = activeEnv instanceof WormholeEnvironment ? activeEnv : this.wormholeEnvironment;
            this.physx.setGravity('wormhole-frame', 1.0, {
                frameProvider: (pos) => env.getClosestFrameForPosition(pos, 32)
            });
            if (this.wormhole) this.wormhole.visible = true;
            if (this.shield) this.shield.visible = true;
            this._cleanupPlanetGround();
        } else {
            this.physx.setGravity('none');
            this._cleanupPlanetGround();
        }
        Logger.end(funcName);
    }

    _cleanupPlanetGround() {
        if (this.planetGroundMesh) {
            this.physx.removeActor(this.planetGroundMesh);
            if (this.scene && this.planetGroundMesh.parent === this.scene) {
                this.scene.remove(this.planetGroundMesh);
            }
            this.planetGroundMesh = null;
        }
        this.planetGroundCollider = null;
    }

    /**
     * Swing-twist quaternion decomposition extracting ship roll twist around local
     * forward axis relative to the local Wormhole Parallel-Transport frame.
     */
    extractFrameTwistAngle(shipQuat, frameQuat) {
        const qRel = frameQuat.clone().invert().multiply(shipQuat).normalize();
        const twistLen = Math.hypot(qRel.z, qRel.w);
        if (twistLen < 1e-6) return 0;
        const tz = qRel.z / twistLen;
        const tw = qRel.w / twistLen;
        return 2 * Math.atan2(tz, tw);
    }

    handleShieldInteraction(ship, environment) {
        if (!ship?.physicsBody || !environment) return 0;
        const funcName = 'AdvancedPhysicsEngine.handleShieldInteraction';
        Logger.start(funcName);

        const frame = typeof environment.getClosestFrameForPosition === 'function'
            ? environment.getClosestFrameForPosition(ship.physicsBody.position, 48)
            : { u: Math.min(1, Math.max(0, ship.physicsBody.position.z / Math.max(1, environment.length || 5000))) };
        const progress = frame.u;
        const envState = typeof environment.getStateAt === 'function' ? environment.getStateAt(progress) : null;

        let rollAngle = ship.physics?.rollAngle || 0;
        if (typeof environment.getFrameQuaternionAt === 'function') {
            const frameQuat = environment.getFrameQuaternionAt(progress, 48);
            const shipQuat = this.physx.getOrientation(ship.physicsBody);
            rollAngle = this.extractFrameTwistAngle(shipQuat, frameQuat);
            ship.physics = ship.physics || {};
            ship.physics.rollAngle = rollAngle;
        }

        const shipBaseFrequency = ship.currentTuning?.frequency || 440;
        const rollSemitoneOffset = (rollAngle / (2 * Math.PI)) * 12;
        const shipEffectiveFrequency = shipBaseFrequency * Math.pow(2, rollSemitoneOffset / 12);

        let targetFrequency = envState?.tuningHz || 440;
        if (!envState?.tuningHz && typeof environment.getCurrentChord === 'function') {
            const currentChord = environment.getCurrentChord(progress);
            const targetNote = environment.getNoteFromChord(currentChord);
            targetFrequency = this.getFrequencyForNote(targetNote, environment.song?.key || 'C');
        }

        const harmonyFactor = this.calculateHarmonyFactor(shipEffectiveFrequency, targetFrequency);
        ship.physics = ship.physics || {};
        ship.physics.harmonyFactor = harmonyFactor;

        const maxBoost = 50;
        const boostMagnitude = maxBoost * harmonyFactor;
        if (this.physx.bodies.has(ship.physicsBody) && !this.physx.bodies.get(ship.physicsBody).isStatic) {
            this.physx.applyLocalForce(ship.physicsBody, { x: 0, y: 0, z: boostMagnitude });
        }

        Logger.end(funcName);
        return harmonyFactor;
    }

    /**
     * Measures octave-folded consonance between two frequencies (1.0 for unison/octave,
     * 0.9 for fifth 3:2, 0.85 for fourth 4:3, ~0.7 for thirds, decaying for dissonant ratios).
     */
    calculateHarmonyFactor(freq1, freq2) {
        if (!Number.isFinite(freq1) || !Number.isFinite(freq2) || freq1 <= 0 || freq2 <= 0) {
            return 0;
        }
        let ratio = Math.max(freq1, freq2) / Math.min(freq1, freq2);
        while (ratio >= 2.0) ratio /= 2.0;
        while (ratio < 1.0) ratio *= 2.0;

        // Fold near-octave 1.97..2.0 back toward unison 1.0
        const distFromOctave = Math.abs(ratio - 2.0);
        const effectiveRatio = distFromOctave < 0.08 ? 1.0 + distFromOctave : ratio;

        const consonantTargets = [
            { ratio: 1.0, quality: 1.0 },
            { ratio: 1.5, quality: 0.9 },
            { ratio: 4 / 3, quality: 0.85 },
            { ratio: 5 / 4, quality: 0.78 },
            { ratio: 6 / 5, quality: 0.72 },
            { ratio: 5 / 3, quality: 0.68 },
            { ratio: 9 / 8, quality: 0.55 }
        ];

        const tolerance = 0.06;
        let bestQuality = 0;
        for (const target of consonantTargets) {
            const diff = Math.abs(effectiveRatio - target.ratio);
            if (diff <= tolerance) {
                const falloff = 1 - (diff / tolerance) * 0.25;
                bestQuality = Math.max(bestQuality, target.quality * falloff);
            }
        }
        return bestQuality;
    }

    getFrequencyForNote(noteName = 'C', key = 'C') {
        const noteOffsets = {
            'C': 0, 'C#': 1, 'Db': 1, 'D': 2, 'D#': 3, 'Eb': 3,
            'E': 4, 'F': 5, 'F#': 6, 'Gb': 6, 'G': 7, 'G#': 8, 'Ab': 8,
            'A': 9, 'A#': 10, 'Bb': 10, 'B': 11
        };
        const parseNote = (str) => {
            const s = String(str || 'C').trim();
            return s.length > 1 && (s[1] === '#' || s[1] === 'b') ? s.slice(0, 2) : s.slice(0, 1);
        };
        const targetOffset = noteOffsets[parseNote(noteName)] ?? 0;
        const keyOffset = noteOffsets[parseNote(key)] ?? 0;
        const semitonesFromA4 = (targetOffset - 9) + (keyOffset > 0 ? 0 : 0);
        void keyOffset;
        return 440 * Math.pow(2, semitonesFromA4 / 12);
    }

    update(time, delta) {
        const funcName = 'AdvancedPhysicsEngine.update';
        Logger.start(funcName);
        if (!this._keysInitialized) {
            this.initKeys();
        }

        if (this.keys.w?.isDown) this.applyThrust();
        if (this.keys.a?.isDown) this.applyRoll(50.0);
        if (this.keys.d?.isDown) this.applyRoll(-50.0);

        const mouseDeltas = Controls.consumeMouseMovement();
        if (mouseDeltas.x !== 0) {
            this.applySteering(mouseDeltas.x * 0.1);
        }

        this.updateCamera();

        const dtSec = Math.max(0, Number(delta) || 0) / 1000;
        const activeEnv = this.engine?.activeEnvironment || this.wormholeEnvironment;

        if (activeEnv instanceof WormholeEnvironment && this.wormhole) {
            const uniformUpdate = activeEnv.updateTunnelGeometry(this.wormhole.geometry, dtSec);
            const uniforms = this.wormhole.material?.uniforms;
            if (uniforms && uniformUpdate) {
                if (uniforms.u_time) uniforms.u_time.value = time / 1000;
                if (uniforms.u_instability && Number.isFinite(uniformUpdate.instability)) uniforms.u_instability.value = uniformUpdate.instability;
                if (uniforms.u_consonance && Number.isFinite(uniformUpdate.consonance)) uniforms.u_consonance.value = uniformUpdate.consonance;
                if (uniforms.u_turbulence && Number.isFinite(uniformUpdate.turbulence)) uniforms.u_turbulence.value = uniformUpdate.turbulence;
                if (uniforms.u_beatPulse && Number.isFinite(uniformUpdate.beatPulse)) uniforms.u_beatPulse.value = uniformUpdate.beatPulse;
            }
            this.handleShieldInteraction(this.playerShip, activeEnv);
        } else if (activeEnv && !(activeEnv instanceof PlanetSurfaceEnvironment)) {
            this.handleShieldInteraction(this.playerShip, activeEnv);
        }

        if (this.engine?.playerShip?.mesh) {
            this.engine.playerShip.mesh.traverse((child) => {
                if (child.isMesh && child.material?.uniforms?.time) {
                    child.material.uniforms.time.value = time / 1000;
                }
            });
        }

        this.physx.update(dtSec);
        Logger.end(funcName);
    }
}
