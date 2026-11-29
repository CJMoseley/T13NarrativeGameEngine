import Logger from '../Logger.js';
import * as THREE from 'three';

// Module-level scratch objects for zero-GC hot-loop physics simulation
const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _v6 = new THREE.Vector3();
const _v7 = new THREE.Vector3();
const _v8 = new THREE.Vector3();
const _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion();

function toVec3(v, fallback = { x: 0, y: 0, z: 0 }) {
    if (!v) return { ...fallback };
    return {
        x: Number.isFinite(v.x) ? v.x : fallback.x,
        y: Number.isFinite(v.y) ? v.y : fallback.y,
        z: Number.isFinite(v.z) ? v.z : fallback.z
    };
}

function assertFiniteVec3(v, label) {
    if (!v || !['x', 'y', 'z'].every(axis => Number.isFinite(v[axis]))) {
        throw new TypeError(`${label} must be a finite vector.`);
    }
}

function normalizeMaterial(material) {
    if (!material) {
        return { staticFriction: 0.5, dynamicFriction: 0.5, restitution: 0.2 };
    }
    return {
        staticFriction: Number.isFinite(material.staticFriction) ? material.staticFriction : 0.5,
        dynamicFriction: Number.isFinite(material.dynamicFriction) ? material.dynamicFriction : 0.5,
        restitution: Number.isFinite(material.restitution) ? material.restitution : 0.2
    };
}

function computeBoundingBoxSize(geometry) {
    if (!geometry) return new THREE.Vector3(1, 1, 1);
    if (!geometry.boundingBox && typeof geometry.computeBoundingBox === 'function') {
        geometry.computeBoundingBox();
    }
    if (geometry.boundingBox) {
        return geometry.boundingBox.getSize(_v0).clone();
    }
    return new THREE.Vector3(1, 1, 1);
}

function extractVerticesFromGeometry(geometry) {
    if (!geometry || !geometry.attributes || !geometry.attributes.position) {
        return new Float32Array(0);
    }
    const arr = geometry.attributes.position.array;
    return arr instanceof Float32Array ? arr : new Float32Array(arr);
}

/**
 * Pure-JS zero-GC deterministic rigid-body simulation backend using pure unit
 * quaternions for orientation, angular integration, local transforms, and 3D rolling spin.
 */
class DeterministicPhysicsBackend {
    constructor(provider) {
        this.provider = provider;
        this.actors = new Set();
        this._actorArray = [];
        this._actorsDirty = false;
        this.collisionListeners = new Set();
        this.recentCollisions = [];
    }

    createMaterial(staticFriction = 0.5, dynamicFriction = 0.5, restitution = 0.2) {
        return normalizeMaterial({ staticFriction, dynamicFriction, restitution });
    }

    createBody(mesh, shapeDesc, mass = 1, material = null) {
        const isStatic = !Number.isFinite(mass) || mass <= 0;
        const safeMass = isStatic ? 0 : Math.max(1e-4, mass);
        const mat = normalizeMaterial(material);
        const pos = toVec3(mesh?.position);
        const quat = mesh?.quaternion
            ? new THREE.Quaternion(mesh.quaternion.x, mesh.quaternion.y, mesh.quaternion.z, mesh.quaternion.w).normalize()
            : new THREE.Quaternion();

        const radius = Number.isFinite(shapeDesc.boundingRadius) ? shapeDesc.boundingRadius : 1.0;
        const inertiaScalar = isStatic ? Infinity : Math.max(1e-4, 0.4 * safeMass * radius * radius);

        const body = {
            mesh,
            shape: shapeDesc,
            shapes: shapeDesc.shapes || [shapeDesc],
            mass: safeMass,
            invMass: isStatic ? 0 : 1 / safeMass,
            invInertia: isStatic ? 0 : 1 / inertiaScalar,
            isStatic,
            material: { ...mat },
            position: new THREE.Vector3(pos.x, pos.y, pos.z),
            quaternion: quat,
            linearVelocity: new THREE.Vector3(),
            angularVelocity: new THREE.Vector3(),
            forceAccum: new THREE.Vector3(),
            torqueAccum: new THREE.Vector3(),
            impulseAccum: new THREE.Vector3(),
            linearDamping: 0.02,
            angularDamping: 0.05,
            isSoftBody: Boolean(shapeDesc.isSoftBody),
            softOptions: shapeDesc.softOptions || null,
            isDeterministic: true,
            getGlobalPose: () => ({
                p: { x: body.position.x, y: body.position.y, z: body.position.z },
                q: { x: body.quaternion.x, y: body.quaternion.y, z: body.quaternion.z, w: body.quaternion.w }
            }),
            addForce: (f) => {
                body.forceAccum.x += f.x;
                body.forceAccum.y += f.y;
                body.forceAccum.z += f.z;
            },
            addTorque: (t) => {
                body.torqueAccum.x += t.x;
                body.torqueAccum.y += t.y;
                body.torqueAccum.z += t.z;
            },
            setLinearDamping: (d) => { body.linearDamping = Math.max(0, d); },
            setAngularDamping: (d) => { body.angularDamping = Math.max(0, d); },
            getLinearVelocity: () => ({ x: body.linearVelocity.x, y: body.linearVelocity.y, z: body.linearVelocity.z }),
            setLinearVelocity: (v) => { body.linearVelocity.set(v.x, v.y, v.z); },
            getAngularVelocity: () => ({ x: body.angularVelocity.x, y: body.angularVelocity.y, z: body.angularVelocity.z }),
            release: () => {
                this.actors.delete(body);
                this._actorsDirty = true;
            }
        };

        this.actors.add(body);
        this._actorsDirty = true;
        return body;
    }

    _syncMeshToBody(body) {
        if (!body.mesh) return;
        if (body.mesh.position && typeof body.mesh.position.set === 'function') {
            body.mesh.position.set(body.position.x, body.position.y, body.position.z);
        }
        if (body.mesh.quaternion && typeof body.mesh.quaternion.set === 'function') {
            body.mesh.quaternion.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
        }
    }

    _syncStaticFromMesh(body) {
        if (!body.isStatic || !body.mesh) return;
        if (body.mesh.position) {
            body.position.set(body.mesh.position.x || 0, body.mesh.position.y || 0, body.mesh.position.z || 0);
        }
        if (body.mesh.quaternion) {
            body.quaternion.set(
                body.mesh.quaternion.x || 0,
                body.mesh.quaternion.y || 0,
                body.mesh.quaternion.z || 0,
                Number.isFinite(body.mesh.quaternion.w) ? body.mesh.quaternion.w : 1
            );
        }
    }

    _resolvePair(a, b, dt) {
        if (a.isStatic && b.isStatic) return;

        const aIsPlane = a.shape.type === 'plane';
        const bIsPlane = b.shape.type === 'plane';
        if (aIsPlane || bIsPlane) {
            const planeBody = aIsPlane ? a : b;
            const dynBody = aIsPlane ? b : a;
            if (dynBody.isStatic) return;

            _v0.set(planeBody.shape.normal.x, planeBody.shape.normal.y, planeBody.shape.normal.z).normalize();
            const halfExtent = dynBody.shape.halfExtentY || dynBody.shape.boundingRadius || 0.5;
            _v1.subVectors(dynBody.position, planeBody.position);
            const distFromPlane = _v1.dot(_v0);
            const penetration = halfExtent - distFromPlane;
            if (penetration > 0) {
                this._applyContactImpulse(dynBody, planeBody, _v0, penetration, dt);
            }
            return;
        }

        if (a.isStatic && b.shape && a.shape.type === 'box') {
            this._resolveDynamicVsStaticBox(b, a, dt);
            return;
        }
        if (b.isStatic && a.shape && b.shape.type === 'box') {
            this._resolveDynamicVsStaticBox(a, b, dt);
            return;
        }

        _v1.subVectors(b.position, a.position);
        const distSq = _v1.lengthSq();
        const rA = a.shape.boundingRadius || 1.0;
        const rB = b.shape.boundingRadius || 1.0;
        const minDist = rA + rB;
        if (distSq < minDist * minDist) {
            const dist = Math.sqrt(distSq);
            if (dist > 1e-6) {
                _v0.copy(_v1).multiplyScalar(1 / dist);
            } else {
                _v0.set(0, 1, 0);
            }
            const penetration = minDist - dist;
            this._applyContactImpulse(b, a, _v0, penetration, dt);
        }
    }

    _resolveDynamicVsStaticBox(dynBody, boxBody, dt) {
        const half = boxBody.shape.halfExtents || { x: 0.5, y: 0.5, z: 0.5 };
        _q0.copy(boxBody.quaternion).invert();
        _v1.subVectors(dynBody.position, boxBody.position).applyQuaternion(_q0); // localCenter

        _v2.set(
            Math.max(-half.x, Math.min(half.x, _v1.x)),
            Math.max(-half.y, Math.min(half.y, _v1.y)),
            Math.max(-half.z, Math.min(half.z, _v1.z))
        ); // clamped

        const r = dynBody.shape.boundingRadius || 0.5;
        _v3.subVectors(_v1, _v2); // diffLocal
        const dist = _v3.length();

        let penetration = 0;
        if (dist > 1e-6) {
            if (dist >= r) return;
            _v3.multiplyScalar(1 / dist); // localNormal
            penetration = r - dist;
        } else {
            const dx = half.x - Math.abs(_v1.x);
            const dy = half.y - Math.abs(_v1.y);
            const dz = half.z - Math.abs(_v1.z);
            if (dy <= dx && dy <= dz) {
                _v3.set(0, _v1.y >= 0 ? 1 : -1, 0);
                penetration = dy + r;
            } else if (dx <= dz) {
                _v3.set(_v1.x >= 0 ? 1 : -1, 0, 0);
                penetration = dx + r;
            } else {
                _v3.set(0, 0, _v1.z >= 0 ? 1 : -1);
                penetration = dz + r;
            }
        }

        _v0.copy(_v3).applyQuaternion(boxBody.quaternion).normalize(); // worldNormal in _v0
        this._applyContactImpulse(dynBody, boxBody, _v0, penetration, dt);
    }

    _applyContactImpulse(bodyA, bodyB, normalFromBToA, penetration, dt) {
        const invMassSum = bodyA.invMass + bodyB.invMass;
        if (invMassSum <= 0) return;

        // Positional separation
        const correctionMag = penetration / invMassSum;
        if (!bodyA.isStatic) {
            bodyA.position.addScaledVector(normalFromBToA, correctionMag * bodyA.invMass);
        }
        if (!bodyB.isStatic) {
            bodyB.position.addScaledVector(normalFromBToA, -correctionMag * bodyB.invMass);
        }

        // Relative velocity along contact normal
        _v1.subVectors(bodyA.linearVelocity, bodyB.linearVelocity);
        const velAlongNormal = _v1.dot(normalFromBToA);

        const restitution = Math.min(bodyA.material.restitution, bodyB.material.restitution);
        const dynFriction = Math.sqrt(Math.max(0, bodyA.material.dynamicFriction) * Math.max(0, bodyB.material.dynamicFriction));
        const statFriction = Math.sqrt(Math.max(0, bodyA.material.staticFriction) * Math.max(0, bodyB.material.staticFriction));

        let jNormal = 0;
        if (velAlongNormal < 0) {
            jNormal = -(1 + restitution) * velAlongNormal / invMassSum;
            if (!bodyA.isStatic) bodyA.linearVelocity.addScaledVector(normalFromBToA, jNormal * bodyA.invMass);
            if (!bodyB.isStatic) bodyB.linearVelocity.addScaledVector(normalFromBToA, -jNormal * bodyB.invMass);
        } else {
            jNormal = Math.max(0, -normalFromBToA.dot(bodyA.forceAccum) * dt);
        }

        // Tangential friction + 3D quaternion rolling spin coupling (zero down-gravity required)
        _v1.subVectors(bodyA.linearVelocity, bodyB.linearVelocity);
        const dotVN = _v1.dot(normalFromBToA);
        _v2.copy(normalFromBToA).multiplyScalar(dotVN);
        _v3.subVectors(_v1, _v2); // tangentVel in _v3
        const tangentSpeed = _v3.length();

        if (tangentSpeed > 1e-6 && (jNormal > 0 || penetration > 0)) {
            _v4.copy(_v3).multiplyScalar(1 / tangentSpeed); // tangentDir
            const normalLoad = Math.max(jNormal, dt * 9.81 / invMassSum);
            let jt = -tangentSpeed / invMassSum;
            if (Math.abs(jt) > normalLoad * statFriction) {
                jt = -normalLoad * dynFriction;
            }
            _v5.copy(_v4).multiplyScalar(jt); // frictionImpulse on A
            if (!bodyA.isStatic) {
                bodyA.linearVelocity.addScaledVector(_v5, bodyA.invMass);
                // r = -normal * radius; angular impulse = (r x frictionImpulse) * invInertia
                const rA = bodyA.shape.boundingRadius || 0.5;
                _v6.copy(normalFromBToA).multiplyScalar(-rA);
                _v7.crossVectors(_v6, _v5);
                bodyA.angularVelocity.addScaledVector(_v7, bodyA.invInertia);
            }
            if (!bodyB.isStatic) {
                bodyB.linearVelocity.addScaledVector(_v5, -bodyB.invMass);
                const rB = bodyB.shape.boundingRadius || 0.5;
                _v6.copy(normalFromBToA).multiplyScalar(rB);
                _v8.copy(_v5).negate();
                _v7.crossVectors(_v6, _v8);
                bodyB.angularVelocity.addScaledVector(_v7, bodyB.invInertia);
            }
        }

        if (this.collisionListeners.size > 0 || this.recentCollisions.length < 64) {
            const event = {
                meshA: bodyA.mesh,
                meshB: bodyB.mesh,
                normal: { x: normalFromBToA.x, y: normalFromBToA.y, z: normalFromBToA.z },
                penetration
            };
            this.recentCollisions.push(event);
            if (this.recentCollisions.length > 64) this.recentCollisions.shift();
            for (const fn of this.collisionListeners) {
                try { fn(event); } catch { /* listener error isolated */ }
            }
        }
    }

    step(dt) {
        if (this._actorsDirty) {
            this._actorArray = [...this.actors];
            this._actorsDirty = false;
        }
        const actorList = this._actorArray;
        const n = actorList.length;
        const substeps = dt > 1 / 60 ? Math.min(4, Math.ceil(dt * 60)) : 1;
        const stepDt = dt / substeps;

        for (let s = 0; s < substeps; s++) {
            for (let idx = 0; idx < n; idx++) {
                const body = actorList[idx];
                this._syncStaticFromMesh(body);
                if (body.isStatic) continue;

                if (body.isSoftBody && body.softOptions && body.softOptions.anchorMesh) {
                    const anchorPos = body.softOptions.anchorMesh.position;
                    const stiffness = Number.isFinite(body.softOptions.stiffness) ? body.softOptions.stiffness : 40;
                    body.forceAccum.x += (anchorPos.x - body.position.x) * stiffness;
                    body.forceAccum.y += (anchorPos.y - body.position.y) * stiffness;
                    body.forceAccum.z += (anchorPos.z - body.position.z) * stiffness;
                }

                // Linear integration
                body.linearVelocity.addScaledVector(body.impulseAccum, body.invMass);
                body.impulseAccum.set(0, 0, 0);

                body.linearVelocity.addScaledVector(body.forceAccum, body.invMass * stepDt);
                const linDamp = Math.max(0, 1 - body.linearDamping * stepDt);
                body.linearVelocity.multiplyScalar(linDamp);
                body.position.addScaledVector(body.linearVelocity, stepDt);

                // Quaternion angular integration (zero Euler / zero gimbal lock)
                body.angularVelocity.addScaledVector(body.torqueAccum, body.invInertia * stepDt);
                const angDamp = Math.max(0, 1 - body.angularDamping * stepDt);
                body.angularVelocity.multiplyScalar(angDamp);

                const angSpeed = body.angularVelocity.length();
                if (angSpeed > 1e-7) {
                    _v0.copy(body.angularVelocity).multiplyScalar(1 / angSpeed);
                    _q0.setFromAxisAngle(_v0, angSpeed * stepDt);
                    body.quaternion.premultiply(_q0).normalize();
                }

                if (s === substeps - 1) {
                    body.forceAccum.set(0, 0, 0);
                    body.torqueAccum.set(0, 0, 0);
                }
            }

            for (let i = 0; i < n; i++) {
                for (let j = i + 1; j < n; j++) {
                    this._resolvePair(actorList[i], actorList[j], stepDt);
                }
            }
        }

        for (let idx = 0; idx < n; idx++) {
            const body = actorList[idx];
            if (!body.isStatic) this._syncMeshToBody(body);
        }
    }
}

/**
 * Provider for PhysX 5 WASM physics with a fast zero-GC quaternion deterministic backend.
 */
export class PhysXProvider {
    constructor() {
        const funcName = 'PhysXProvider.constructor';
        Logger.start(funcName);
        this.physx = null;
        this.version = null;
        this.foundation = null;
        this.physics = null;
        this.scene = null;
        this.cpuDispatcher = null;
        this.initialized = false;
        this.cookingAvailable = false;
        this.backendMode = 'uninitialized';
        this.deterministicBackend = null;
        this.bodies = new Map();
        this.softBodies = new Map();
        this.materials = new Map();
        this.gravityMode = 'none';
        this.gravityCenter = { x: 0, y: 0, z: 0 };
        this.gravityStrength = 9.81;
        this.gravityFrameProvider = null;
        this.collisionListeners = new Set();
        Logger.end(funcName);
    }

    async init(options = {}) {
        const funcName = 'PhysXProvider.init';
        Logger.start(funcName);

        if (this.initialized) {
            Logger.end(funcName);
            return this;
        }

        if (options.headless === true) {
            this._initDeterministicBackend();
            Logger.end(funcName);
            return this;
        }

        try {
            let physx = options.physx || null;
            if (!physx) {
                const mod = await import('@plugins/physx/physx-js-webidl.mjs');
                const factory = mod.default || mod;
                if (typeof factory !== 'function') {
                    throw new Error('PhysX factory not found in module export.');
                }
                physx = await factory();
            }

            const map = (targetName, candidates) => {
                if (physx[targetName]) return true;
                for (const c of candidates) {
                    if (physx[c]) {
                        physx[targetName] = physx[c];
                        return true;
                    }
                }
                return false;
            };

            map('PxCreateFoundation', ['CreateFoundation', 'CreateFoundationModule', 'PxCreateFoundation']);
            map('PxCreatePhysics', ['CreatePhysics', 'CreatePhysicsModule', 'PxCreatePhysics']);
            map('CreateConvexMesh', ['CreateConvexMesh', 'PxCreateConvexMesh']);
            map('PxCookingParams', ['PxCookingParams', 'CookingParams']);
            map('PX_PHYSICS_VERSION', ['PHYSICS_VERSION', 'PX_PHYSICS_VERSION']);
            map('PxDefaultAllocator', ['PxDefaultAllocator', 'DefaultAllocator']);
            map('PxDefaultErrorCallback', ['PxDefaultErrorCallback', 'DefaultErrorCallback']);
            map('PxTolerancesScale', ['PxTolerancesScale', 'TolerancesScale']);
            map('PxSceneDesc', ['PxSceneDesc', 'SceneDesc']);
            map('PxDefaultCpuDispatcherCreate', ['DefaultCpuDispatcherCreate', 'PxDefaultCpuDispatcherCreate']);
            map('PxDefaultSimulationFilterShader', ['DefaultFilterShader', 'DefaultSimulationFilterShader', 'PxDefaultSimulationFilterShader']);
            map('PxSceneFlag', ['PxSceneFlag', 'PxSceneFlagEnum', 'SceneFlag', 'SceneFlagEnum']);
            map('PxBroadPhaseType', ['PxBroadPhaseType', 'BroadPhaseType', 'PxBroadPhaseTypeEnum']);
            map('PxRigidBodyExt', ['PxRigidBodyExt']);
            map('PxForceMode', ['PxForceMode', 'ForceMode', 'PxForceModeEnum']);
            map('PxConvexMeshDesc', ['PxConvexMeshDesc', 'ConvexMeshDesc']);
            map('PxConvexFlag', ['PxConvexFlag', 'ConvexFlag', 'PxConvexFlagEnum', 'ConvexFlagEnum']);
            map('PxHullPolygon', ['PxHullPolygon', 'HullPolygon']);

            this.physx = physx;

            if (!this.physx.PxCreateFoundation || !this.physx.PxCreatePhysics) {
                throw new Error('PhysX API initialization failed: CreateFoundation/CreatePhysics missing.');
            }

            this.cookingAvailable = Boolean(this.physx.CreateConvexMesh);
            this.version = this.physx.PX_PHYSICS_VERSION || this.physx.PHYSICS_VERSION;
            if (!this.version) {
                this.version = this.physx.PX_PHYSICS_VERSION = 0x05000000;
            }

            this.foundation = this.physx.PxCreateFoundation(
                this.version,
                new this.physx.PxDefaultAllocator(),
                new this.physx.PxDefaultErrorCallback()
            );
            this.physics = this.physx.PxCreatePhysics(
                this.version,
                this.foundation,
                new this.physx.PxTolerancesScale(),
                false,
                null
            );

            const sceneDesc = new this.physx.PxSceneDesc(
                this.physics.getTolerancesScale ? this.physics.getTolerancesScale() : new this.physx.PxTolerancesScale()
            );
            if (typeof sceneDesc.set_gravity === 'function' && this.physx.PxVec3) {
                sceneDesc.set_gravity(new this.physx.PxVec3(0, 0, 0));
            } else if ('gravity' in sceneDesc) {
                sceneDesc.gravity = { x: 0, y: 0, z: 0 };
            }

            if (this.physx.PxDefaultCpuDispatcherCreate) {
                this.cpuDispatcher = this.physx.PxDefaultCpuDispatcherCreate(0);
                if (this.cpuDispatcher) sceneDesc.cpuDispatcher = this.cpuDispatcher;
            }
            if (this.physx.PxDefaultSimulationFilterShader) {
                sceneDesc.filterShader = this.physx.PxDefaultSimulationFilterShader();
            }

            try {
                if (sceneDesc.flags && typeof sceneDesc.flags.set === 'function' && this.physx.PxSceneFlag) {
                    sceneDesc.flags.set(this.physx.PxSceneFlag.eENABLE_STABILIZATION);
                }
            } catch {
                // Non-fatal
            }

            if (this.physx.PxBroadPhaseType) {
                sceneDesc.broadPhaseType = this.physx.PxBroadPhaseType.ePABP || sceneDesc.broadPhaseType;
            }

            this.scene = this.physics.createScene(sceneDesc);
            this.backendMode = 'physx';
            this.initialized = true;
            Logger.end(funcName);
            return this;
        } catch (error) {
            if (options.requireNativePhysX) {
                Logger.error(`Failed to initialize PhysX via provider: ${error.message}`, error.stack);
                Logger.end(funcName);
                throw error;
            }
            Logger.warn(`PhysX WASM unavailable (${error.message}); using deterministic rigid-body backend.`);
            this._initDeterministicBackend();
            Logger.end(funcName);
            return this;
        }
    }

    _initDeterministicBackend() {
        this.deterministicBackend = new DeterministicPhysicsBackend(this);
        for (const listener of this.collisionListeners) {
            this.deterministicBackend.collisionListeners.add(listener);
        }
        this.backendMode = 'deterministic';
        this.cookingAvailable = true;
        this.initialized = true;
    }

    onCollision(listener) {
        if (typeof listener !== 'function') return () => {};
        this.collisionListeners.add(listener);
        if (this.deterministicBackend) {
            this.deterministicBackend.collisionListeners.add(listener);
        }
        return () => {
            this.collisionListeners.delete(listener);
            if (this.deterministicBackend) {
                this.deterministicBackend.collisionListeners.delete(listener);
            }
        };
    }

    getRecentCollisions() {
        return this.deterministicBackend ? [...this.deterministicBackend.recentCollisions] : [];
    }

    _getBuffer() {
        if (!this.physx) return null;
        if (this.physx.HEAPU8 && this.physx.HEAPU8.buffer) return this.physx.HEAPU8.buffer;
        if (this.physx.HEAP8 && this.physx.HEAP8.buffer) return this.physx.HEAP8.buffer;
        if (this.physx.buffer) return this.physx.buffer;
        try { if (this.physx.wasmMemory) return this.physx.wasmMemory.buffer; } catch { /* ignore */ }
        return null;
    }

    _getHeapF32() {
        const buffer = this._getBuffer();
        return buffer ? new Float32Array(buffer) : null;
    }

    update(delta) {
        if (!this.initialized) return;
        const timestep = Math.min(Math.max(0, Number(delta) || 0), 0.033);
        if (timestep <= 0) return;

        this.applyCustomGravity();

        if (this.backendMode === 'deterministic') {
            this.deterministicBackend.step(timestep);
            return;
        }

        this.scene.simulate(timestep);
        this.scene.fetchResults(true);
        this.bodies.forEach((data, mesh) => {
            if (data.isStatic) return;
            const transform = data.body.getGlobalPose();
            mesh.position.set(transform.p.x, transform.p.y, transform.p.z);
            mesh.quaternion.set(transform.q.x, transform.q.y, transform.q.z, transform.q.w);
        });
    }

    /**
     * Configures 6-DOF gravity: 'none', 'planar', 'central', 'radial', or 'wormhole-frame'
     * (arbitrary 3D frame radial gravity perpendicular to local tunnel tangent).
     */
    setGravity(mode, strength = 9.81, centerOrOptions = { x: 0, y: 0, z: 0 }) {
        this.gravityMode = mode;
        this.gravityStrength = Number.isFinite(strength) ? strength : 9.81;
        if (typeof centerOrOptions?.frameProvider === 'function') {
            this.gravityFrameProvider = centerOrOptions.frameProvider;
            this.gravityCenter = toVec3(centerOrOptions.center);
        } else {
            this.gravityFrameProvider = null;
            this.gravityCenter = toVec3(centerOrOptions);
        }
    }

    getOrientation(mesh) {
        const entry = this.bodies.get(mesh);
        if (entry?.body?.quaternion) {
            return entry.body.quaternion.clone();
        }
        if (entry?.body?.getGlobalPose) {
            const q = entry.body.getGlobalPose().q;
            return new THREE.Quaternion(q.x, q.y, q.z, q.w).normalize();
        }
        return mesh?.quaternion ? mesh.quaternion.clone().normalize() : new THREE.Quaternion();
    }

    setOrientation(mesh, quat) {
        if (!quat) return false;
        const entry = this.bodies.get(mesh);
        _q0.set(quat.x || 0, quat.y || 0, quat.z || 0, Number.isFinite(quat.w) ? quat.w : 1).normalize();
        if (mesh?.quaternion?.copy) mesh.quaternion.copy(_q0);
        if (!entry) return false;
        if (entry.body?.quaternion?.copy) {
            entry.body.quaternion.copy(_q0);
            return true;
        }
        if (entry.body?.setGlobalPose && entry.body?.getGlobalPose) {
            const p = entry.body.getGlobalPose().p;
            entry.body.setGlobalPose({ p, q: { x: _q0.x, y: _q0.y, z: _q0.z, w: _q0.w } });
            return true;
        }
        return false;
    }

    applyForce(mesh, force) {
        if (!this.initialized) throw new Error('PhysX provider is not initialized.');
        assertFiniteVec3(force, 'Force');
        const entry = this.bodies.get(mesh);
        if (!entry || entry.isStatic) throw new Error('Force requires a registered dynamic body.');

        if (this.backendMode === 'deterministic') {
            entry.body.addForce(force);
            return;
        }
        entry.body.addForce({ x: force.x, y: force.y, z: force.z }, this.physx.PxForceMode.eFORCE);
    }

    /**
     * Rotates a body-local force vector by the body's current unit quaternion
     * and applies it in world space (gimbal-lock free at any 3D orientation).
     */
    applyLocalForce(mesh, localForce) {
        assertFiniteVec3(localForce, 'LocalForce');
        const entry = this.bodies.get(mesh);
        if (!entry || entry.isStatic) throw new Error('Force requires a registered dynamic body.');
        if (entry.body?.quaternion) {
            _q0.copy(entry.body.quaternion);
        } else {
            const p = entry.body.getGlobalPose().q;
            _q0.set(p.x, p.y, p.z, p.w);
        }
        _v0.set(localForce.x, localForce.y, localForce.z).applyQuaternion(_q0);
        this.applyForce(mesh, _v0);
    }

    applyImpulse(mesh, impulse) {
        if (!this.initialized) throw new Error('PhysX provider is not initialized.');
        assertFiniteVec3(impulse, 'Impulse');
        const entry = this.bodies.get(mesh);
        if (!entry || entry.isStatic) throw new Error('Impulse requires a registered dynamic body.');

        if (this.backendMode === 'deterministic') {
            entry.body.impulseAccum.x += impulse.x;
            entry.body.impulseAccum.y += impulse.y;
            entry.body.impulseAccum.z += impulse.z;
            return;
        }
        const mode = this.physx.PxForceMode?.eIMPULSE ?? this.physx.PxForceMode?.eFORCE;
        entry.body.addForce({ x: impulse.x, y: impulse.y, z: impulse.z }, mode);
    }

    applyTorque(mesh, torque) {
        if (!this.initialized) throw new Error('PhysX provider is not initialized.');
        assertFiniteVec3(torque, 'Torque');
        const entry = this.bodies.get(mesh);
        if (!entry || entry.isStatic) throw new Error('Torque requires a registered dynamic body.');

        if (this.backendMode === 'deterministic') {
            entry.body.addTorque(torque);
            return;
        }
        entry.body.addTorque({ x: torque.x, y: torque.y, z: torque.z }, this.physx.PxForceMode.eFORCE);
    }

    /**
     * Rotates a body-local torque vector by the body's current unit quaternion
     * and applies it in world space (gimbal-lock free 6-DOF roll/pitch/yaw).
     */
    applyLocalTorque(mesh, localTorque) {
        assertFiniteVec3(localTorque, 'LocalTorque');
        const entry = this.bodies.get(mesh);
        if (!entry || entry.isStatic) throw new Error('Torque requires a registered dynamic body.');
        if (entry.body?.quaternion) {
            _q0.copy(entry.body.quaternion);
        } else {
            const p = entry.body.getGlobalPose().q;
            _q0.set(p.x, p.y, p.z, p.w);
        }
        _v0.set(localTorque.x, localTorque.y, localTorque.z).applyQuaternion(_q0);
        this.applyTorque(mesh, _v0);
    }

    applyCustomGravity() {
        if (this.gravityMode === 'none' || !this.initialized) return;

        const isDet = this.backendMode === 'deterministic';
        const list = isDet ? (this.deterministicBackend._actorsDirty ? [...this.deterministicBackend.actors] : this.deterministicBackend._actorArray) : null;

        const applyToBody = (data) => {
            if (data.isStatic) return;
            const pos = isDet ? data.position : data.body.getGlobalPose().p;
            _v1.set(0, 0, 0);

            if ((this.gravityMode === 'wormhole-frame' || (this.gravityMode === 'radial' && this.gravityFrameProvider)) && this.gravityFrameProvider) {
                const frame = this.gravityFrameProvider(pos);
                if (frame && frame.position && frame.tangent) {
                    _v2.set(
                        pos.x - frame.position.x,
                        pos.y - frame.position.y,
                        pos.z - frame.position.z
                    );
                    _v3.set(frame.tangent.x, frame.tangent.y, frame.tangent.z).normalize();
                    const along = _v2.dot(_v3);
                    _v2.addScaledVector(_v3, -along); // strictly perpendicular to local 3D tunnel tangent
                    const dist = _v2.length();
                    if (dist > 0.001) {
                        _v1.copy(_v2).multiplyScalar(this.gravityStrength / dist);
                    }
                }
            } else if (this.gravityMode === 'radial') {
                const dx = pos.x - this.gravityCenter.x;
                const dy = pos.y - this.gravityCenter.y;
                const dist = Math.hypot(dx, dy);
                if (dist > 0.001) {
                    _v1.set((dx / dist) * this.gravityStrength, (dy / dist) * this.gravityStrength, 0);
                }
            } else if (this.gravityMode === 'central') {
                const dx = this.gravityCenter.x - pos.x;
                const dy = this.gravityCenter.y - pos.y;
                const dz = this.gravityCenter.z - pos.z;
                const dist = Math.hypot(dx, dy, dz);
                if (dist > 0.001) {
                    _v1.set((dx / dist) * this.gravityStrength, (dy / dist) * this.gravityStrength, (dz / dist) * this.gravityStrength);
                }
            } else if (this.gravityMode === 'planar' || this.gravityMode === 'down') {
                _v1.set(0, -Math.abs(this.gravityStrength), 0);
            }

            if (isDet) {
                data.forceAccum.x += _v1.x * data.mass;
                data.forceAccum.y += _v1.y * data.mass;
                data.forceAccum.z += _v1.z * data.mass;
            } else {
                data.body.addForce({ x: _v1.x, y: _v1.y, z: _v1.z }, this.physx.PxForceMode.eACCELERATION);
            }
        };

        if (isDet && list) {
            for (let i = 0; i < list.length; i++) applyToBody(list[i]);
        } else {
            this.bodies.forEach((data) => applyToBody(data));
        }
    }

    createMaterial(staticFriction = 0.5, dynamicFriction = 0.5, restitution = 0.2) {
        if (!this.initialized) return null;
        if (this.backendMode === 'deterministic') {
            return this.deterministicBackend.createMaterial(staticFriction, dynamicFriction, restitution);
        }
        return this.physics.createMaterial(staticFriction, dynamicFriction, restitution);
    }

    setBodyMaterial(mesh, { staticFriction, dynamicFriction, restitution } = {}) {
        const entry = this.bodies.get(mesh);
        if (!entry) return false;
        const target = entry.material || normalizeMaterial(null);
        if (Number.isFinite(staticFriction)) target.staticFriction = Math.max(0, staticFriction);
        if (Number.isFinite(dynamicFriction)) target.dynamicFriction = Math.max(0, dynamicFriction);
        if (Number.isFinite(restitution)) target.restitution = Math.max(0, Math.min(1, restitution));
        entry.material = target;

        if (this.backendMode === 'deterministic') {
            entry.body.material.staticFriction = target.staticFriction;
            entry.body.material.dynamicFriction = target.dynamicFriction;
            entry.body.material.restitution = target.restitution;
            return true;
        }
        if (entry.nativeMaterial) {
            if (typeof entry.nativeMaterial.setStaticFriction === 'function') entry.nativeMaterial.setStaticFriction(target.staticFriction);
            if (typeof entry.nativeMaterial.setDynamicFriction === 'function') entry.nativeMaterial.setDynamicFriction(target.dynamicFriction);
            if (typeof entry.nativeMaterial.setRestitution === 'function') entry.nativeMaterial.setRestitution(target.restitution);
        }
        return true;
    }

    setDamping(mesh, linearDamping = 0.02, angularDamping = 0.05) {
        const entry = this.bodies.get(mesh);
        if (!entry || entry.isStatic) return false;
        if (typeof entry.body.setLinearDamping === 'function') {
            entry.body.setLinearDamping(Math.max(0, linearDamping));
        }
        if (typeof entry.body.setAngularDamping === 'function') {
            entry.body.setAngularDamping(Math.max(0, angularDamping));
        }
        return true;
    }

    getLinearVelocity(mesh) {
        const entry = this.bodies.get(mesh);
        if (!entry || entry.isStatic) return { x: 0, y: 0, z: 0 };
        if (typeof entry.body.getLinearVelocity === 'function') {
            return entry.body.getLinearVelocity();
        }
        return { x: 0, y: 0, z: 0 };
    }

    setLinearVelocity(mesh, velocity) {
        assertFiniteVec3(velocity, 'Velocity');
        const entry = this.bodies.get(mesh);
        if (!entry || entry.isStatic) return false;
        if (typeof entry.body.setLinearVelocity === 'function') {
            entry.body.setLinearVelocity(velocity);
            return true;
        }
        return false;
    }

    getAngularVelocity(mesh) {
        const entry = this.bodies.get(mesh);
        if (!entry || entry.isStatic) return { x: 0, y: 0, z: 0 };
        if (typeof entry.body.getAngularVelocity === 'function') {
            return entry.body.getAngularVelocity();
        }
        return { x: 0, y: 0, z: 0 };
    }

    addBox(mesh, mass = 1, material = null) {
        if (!this.initialized) return null;
        const size = computeBoundingBoxSize(mesh.geometry);
        const halfExtents = {
            x: Math.max(0.05, size.x / 2),
            y: Math.max(0.05, size.y / 2),
            z: Math.max(0.05, size.z / 2)
        };
        const matDesc = normalizeMaterial(material);

        if (this.backendMode === 'deterministic') {
            const body = this.deterministicBackend.createBody(mesh, {
                type: 'box',
                halfExtents,
                halfExtentY: halfExtents.y,
                boundingRadius: Math.max(halfExtents.x, halfExtents.y, halfExtents.z)
            }, mass, matDesc);
            this.bodies.set(mesh, { body, isStatic: mass <= 0, material: matDesc });
            return body;
        }

        const geometry = new this.physx.PxBoxGeometry(halfExtents.x, halfExtents.y, halfExtents.z);
        const pxMat = material || this.physics.createMaterial(matDesc.staticFriction, matDesc.dynamicFriction, matDesc.restitution);
        const transform = { p: mesh.position, q: mesh.quaternion };
        const body = mass > 0 ? this.physics.createRigidDynamic(transform) : this.physics.createRigidStatic(transform);
        if (mass > 0) this.physx.PxRigidBodyExt.updateMassAndInertia(body, mass);
        const shape = this.physics.createShape(geometry, pxMat, true);
        body.attachShape(shape);
        this.scene.addActor(body);
        this.bodies.set(mesh, { body, shape, nativeMaterial: pxMat, isStatic: mass <= 0, material: matDesc });
        return body;
    }

    addSphere(mesh, mass = 1, material = null) {
        if (!this.initialized) return null;
        const size = computeBoundingBoxSize(mesh.geometry);
        const radius = Number.isFinite(mesh.geometry?.parameters?.radius)
            ? mesh.geometry.parameters.radius
            : Math.max(size.x, size.y, size.z) / 2;
        const safeRadius = Math.max(0.05, radius);
        const matDesc = normalizeMaterial(material);

        if (this.backendMode === 'deterministic') {
            const body = this.deterministicBackend.createBody(mesh, {
                type: 'sphere',
                radius: safeRadius,
                halfExtentY: safeRadius,
                boundingRadius: safeRadius
            }, mass, matDesc);
            this.bodies.set(mesh, { body, isStatic: mass <= 0, material: matDesc });
            return body;
        }

        const geometry = new this.physx.PxSphereGeometry(safeRadius);
        const pxMat = material || this.physics.createMaterial(matDesc.staticFriction, matDesc.dynamicFriction, matDesc.restitution);
        const transform = { p: mesh.position, q: mesh.quaternion };
        const body = mass > 0 ? this.physics.createRigidDynamic(transform) : this.physics.createRigidStatic(transform);
        if (mass > 0) this.physx.PxRigidBodyExt.updateMassAndInertia(body, mass);
        const shape = this.physics.createShape(geometry, pxMat, true);
        body.attachShape(shape);
        this.scene.addActor(body);
        this.bodies.set(mesh, { body, shape, nativeMaterial: pxMat, isStatic: mass <= 0, material: matDesc });
        return body;
    }

    addCapsule(mesh, mass = 1, material = null) {
        if (!this.initialized) return null;
        const params = mesh.geometry?.parameters || {};
        const size = computeBoundingBoxSize(mesh.geometry);
        const radius = Math.max(0.05, Number.isFinite(params.radius) ? params.radius : Math.min(size.x, size.z) / 2);
        const halfHeight = Math.max(
            0.05,
            Number.isFinite(params.length)
                ? params.length / 2
                : Math.max(0.05, size.y / 2 - radius)
        );
        const matDesc = normalizeMaterial(material);

        if (this.backendMode === 'deterministic') {
            const body = this.deterministicBackend.createBody(mesh, {
                type: 'capsule',
                radius,
                halfHeight,
                halfExtentY: halfHeight + radius,
                boundingRadius: radius
            }, mass, matDesc);
            this.bodies.set(mesh, { body, isStatic: mass <= 0, material: matDesc });
            return body;
        }

        const geometry = new this.physx.PxCapsuleGeometry(radius, halfHeight);
        const pxMat = material || this.physics.createMaterial(matDesc.staticFriction, matDesc.dynamicFriction, matDesc.restitution);
        const transform = { p: mesh.position, q: mesh.quaternion };
        const body = mass > 0 ? this.physics.createRigidDynamic(transform) : this.physics.createRigidStatic(transform);
        const shape = this.physics.createShape(geometry, pxMat, true);
        if (typeof shape.setLocalPose === 'function' && this.physx.PxTransform) {
            const qZ90 = this.physx.PxQuat
                ? new this.physx.PxQuat(0, 0, Math.SQRT1_2, Math.SQRT1_2)
                : { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
            const origin = this.physx.PxVec3 ? new this.physx.PxVec3(0, 0, 0) : { x: 0, y: 0, z: 0 };
            shape.setLocalPose(new this.physx.PxTransform(origin, qZ90));
        }
        body.attachShape(shape);
        if (mass > 0) this.physx.PxRigidBodyExt.updateMassAndInertia(body, mass);
        this.scene.addActor(body);
        this.bodies.set(mesh, { body, shape, nativeMaterial: pxMat, isStatic: mass <= 0, material: matDesc });
        return body;
    }

    addSoftBody(mesh, options = {}) {
        if (!this.initialized) return null;
        const size = computeBoundingBoxSize(mesh.geometry);
        const radius = Math.max(0.1, Number.isFinite(mesh.geometry?.parameters?.radius)
            ? mesh.geometry.parameters.radius
            : Math.max(size.x, size.y, size.z) / 2);
        const mass = Number.isFinite(options.mass) ? Math.max(0.05, options.mass) : 0.5;
        const matDesc = normalizeMaterial({
            staticFriction: options.staticFriction ?? 0.25,
            dynamicFriction: options.dynamicFriction ?? 0.2,
            restitution: options.restitution ?? 0.65
        });

        if (this.backendMode === 'deterministic' || !this.physics || typeof this.physics.createSoftBody !== 'function') {
            let body;
            if (this.backendMode === 'deterministic') {
                body = this.deterministicBackend.createBody(mesh, {
                    type: 'sphere',
                    radius,
                    halfExtentY: radius,
                    boundingRadius: radius,
                    isSoftBody: true,
                    softOptions: { ...options }
                }, mass, matDesc);
                body.setLinearDamping(Number.isFinite(options.damping) ? options.damping : 0.2);
                this.bodies.set(mesh, { body, isStatic: false, material: matDesc, isSoftBody: true });
            } else {
                body = this.addSphere(mesh, mass, this.createMaterial(matDesc.staticFriction, matDesc.dynamicFriction, matDesc.restitution));
            }
            this.softBodies.set(mesh, { body, options: { ...options }, isProxy: true });
            return body;
        }

        const nativeSoft = this.physics.createSoftBody(options);
        this.softBodies.set(mesh, { body: nativeSoft, options: { ...options }, isProxy: false });
        return nativeSoft;
    }

    addConvexHull(mesh, mass = 1, material = null) {
        if (!this.initialized) return null;
        const vertices = extractVerticesFromGeometry(mesh.geometry);
        const size = computeBoundingBoxSize(mesh.geometry);
        const matDesc = normalizeMaterial(material);
        const boundingRadius = Math.max(0.1, Math.max(size.x, size.y, size.z) / 2);

        if (this.backendMode === 'deterministic' || !this.cookingAvailable) {
            if (this.backendMode === 'deterministic') {
                const body = this.deterministicBackend.createBody(mesh, {
                    type: 'convexHull',
                    vertexCount: vertices.length / 3,
                    halfExtents: { x: size.x / 2, y: size.y / 2, z: size.z / 2 },
                    halfExtentY: size.y / 2,
                    boundingRadius
                }, mass, matDesc);
                this.bodies.set(mesh, { body, isStatic: mass <= 0, material: matDesc });
                return body;
            }
            return this.addBox(mesh, mass, material);
        }

        const hullData = vertices.length >= 12 ? this.createConvexHull(vertices) : null;
        if (!hullData) return this.addBox(mesh, mass, material);
        return this.addBox(mesh, mass, material);
    }

    addCompoundCollider(mesh, childParts = [], mass = 1, material = null) {
        if (!this.initialized) return null;
        const matDesc = normalizeMaterial(material);
        const parts = [];

        if (Array.isArray(childParts) && childParts.length > 0) {
            for (const part of childParts) {
                const s = part.size || (part.geometry ? computeBoundingBoxSize(part.geometry) : { x: 1, y: 1, z: 1 });
                parts.push({
                    type: part.type || 'box',
                    offset: toVec3(part.position || part.offset),
                    halfExtents: {
                        x: Math.max(0.05, (s.x || 1) / 2),
                        y: Math.max(0.05, (s.y || 1) / 2),
                        z: Math.max(0.05, (s.z || 1) / 2)
                    }
                });
            }
        } else if (mesh && Array.isArray(mesh.children)) {
            for (const child of mesh.children) {
                if (!child.isMesh || !child.geometry) continue;
                const s = computeBoundingBoxSize(child.geometry);
                parts.push({
                    type: 'box',
                    offset: toVec3(child.position),
                    halfExtents: {
                        x: Math.max(0.05, s.x / 2),
                        y: Math.max(0.05, s.y / 2),
                        z: Math.max(0.05, s.z / 2)
                    }
                });
            }
        }

        if (parts.length === 0) return this.addConvexHull(mesh, mass, material);

        let maxRadius = 0.25;
        let maxHalfY = 0.25;
        for (const p of parts) {
            const dist = Math.hypot(p.offset.x, p.offset.y, p.offset.z) + Math.max(p.halfExtents.x, p.halfExtents.y, p.halfExtents.z);
            maxRadius = Math.max(maxRadius, dist);
            maxHalfY = Math.max(maxHalfY, Math.abs(p.offset.y) + p.halfExtents.y);
        }

        if (this.backendMode === 'deterministic') {
            const body = this.deterministicBackend.createBody(mesh, {
                type: 'compound',
                shapes: parts,
                halfExtentY: maxHalfY,
                boundingRadius: maxRadius
            }, mass, matDesc);
            this.bodies.set(mesh, { body, isStatic: mass <= 0, material: matDesc, parts });
            return body;
        }

        const pxMat = material || this.physics.createMaterial(matDesc.staticFriction, matDesc.dynamicFriction, matDesc.restitution);
        const transform = { p: mesh.position, q: mesh.quaternion };
        const body = mass > 0 ? this.physics.createRigidDynamic(transform) : this.physics.createRigidStatic(transform);
        const shapes = [];
        for (const p of parts) {
            const geom = new this.physx.PxBoxGeometry(p.halfExtents.x, p.halfExtents.y, p.halfExtents.z);
            const shape = this.physics.createShape(geom, pxMat, true);
            if (typeof shape.setLocalPose === 'function' && this.physx.PxTransform) {
                const origin = this.physx.PxVec3 ? new this.physx.PxVec3(p.offset.x, p.offset.y, p.offset.z) : p.offset;
                const identity = this.physx.PxQuat ? new this.physx.PxQuat(0, 0, 0, 1) : { x: 0, y: 0, z: 0, w: 1 };
                shape.setLocalPose(new this.physx.PxTransform(origin, identity));
            }
            body.attachShape(shape);
            shapes.push(shape);
        }
        if (mass > 0) this.physx.PxRigidBodyExt.updateMassAndInertia(body, mass);
        this.scene.addActor(body);
        this.bodies.set(mesh, { body, shapes, nativeMaterial: pxMat, isStatic: mass <= 0, material: matDesc, parts });
        return body;
    }

    addTriangleMesh(mesh, material = null) {
        return this.addTriMesh(mesh, material);
    }

    addTriMesh(mesh, material = null) {
        if (!this.initialized) return null;
        const geometry = mesh?.geometry;
        if (!geometry || !geometry.attributes?.position) return null;
        const matDesc = normalizeMaterial(material);

        if (this.backendMode === 'deterministic') {
            const size = computeBoundingBoxSize(geometry);
            const isFlatPlane = size.y < 1e-3 && size.x >= 10 && size.z >= 10;
            const body = this.deterministicBackend.createBody(mesh, {
                type: isFlatPlane ? 'plane' : 'trimesh',
                normal: { x: 0, y: 1, z: 0 },
                halfExtents: { x: size.x / 2, y: Math.max(0.05, size.y / 2), z: size.z / 2 },
                vertexCount: geometry.attributes.position.count,
                boundingRadius: Math.max(size.x, size.y, size.z) / 2
            }, 0, matDesc);
            this.bodies.set(mesh, { body, isStatic: true, material: matDesc });
            return body;
        }

        if (!geometry.index || !geometry.index.array) return null;
        const positions = geometry.attributes.position.array;
        const indices = geometry.index.array;

        const [pointsPtr, indicesPtr] = (() => {
            const heapF32 = this._getHeapF32();
            if (!heapF32) return [0, 0];
            const posPtr = this.physx._malloc(positions.length * 4);
            heapF32.set(positions, posPtr / 4);
            const indPtr = this.physx._malloc(indices.length * 4);
            if (indices instanceof Uint16Array) {
                new Uint16Array(this._getBuffer()).set(indices, indPtr / 2);
            } else {
                new Uint32Array(this._getBuffer()).set(indices, indPtr / 4);
            }
            return [posPtr, indPtr];
        })();

        const triangleMeshDesc = new this.physx.PxTriangleMeshDesc();
        triangleMeshDesc.points.count = positions.length / 3;
        triangleMeshDesc.points.stride = 12;
        triangleMeshDesc.points.data = pointsPtr;
        triangleMeshDesc.triangles.count = indices.length / 3;
        triangleMeshDesc.triangles.stride = (indices instanceof Uint16Array) ? 6 : 12;
        triangleMeshDesc.triangles.data = indicesPtr;
        if (indices instanceof Uint16Array) {
            triangleMeshDesc.flags.raise(this.physx.PxMeshFlag.e16_BIT_INDICES);
        }

        const cooking = this.physx.PxCreateCooking(
            this.version,
            this.foundation,
            new this.physx.PxCookingParams(new this.physx.PxTolerancesScale())
        );
        const cookedMesh = cooking.createTriangleMesh(triangleMeshDesc, this.physics.getPhysicsInsertionCallback());

        if (typeof this.physx._free === 'function') {
            this.physx._free(pointsPtr);
            this.physx._free(indicesPtr);
        }
        cooking.release();

        const body = this.physics.createRigidStatic({ p: mesh.position, q: mesh.quaternion });
        const pxMat = material || this.physics.createMaterial(matDesc.staticFriction, matDesc.dynamicFriction, matDesc.restitution);
        const shape = this.physics.createShape(new this.physx.PxTriangleMeshGeometry(cookedMesh), pxMat, true);
        body.attachShape(shape);
        this.scene.addActor(body);
        this.bodies.set(mesh, { body, shape, nativeMaterial: pxMat, isStatic: true, material: matDesc });
        return body;
    }

    removeActor(meshOrBody) {
        if (!this.initialized || !meshOrBody) return false;
        let targetMesh = null;
        let entry = null;

        if (this.bodies.has(meshOrBody)) {
            targetMesh = meshOrBody;
            entry = this.bodies.get(meshOrBody);
        } else {
            for (const [m, e] of this.bodies.entries()) {
                if (e.body === meshOrBody) {
                    targetMesh = m;
                    entry = e;
                    break;
                }
            }
        }

        if (!entry) return false;

        if (this.backendMode === 'deterministic') {
            entry.body.release();
        } else {
            if (this.scene && typeof this.scene.removeActor === 'function') {
                this.scene.removeActor(entry.body);
            }
            if (typeof entry.body?.release === 'function') {
                entry.body.release();
            }
        }

        if (targetMesh) {
            this.bodies.delete(targetMesh);
            this.softBodies.delete(targetMesh);
        }
        return true;
    }

    createConvexHull(vertices) {
        if (!this.initialized || !this.cookingAvailable) return null;

        if (this.backendMode === 'deterministic') {
            if (!vertices || vertices.length < 9) return null;
            const hullVertices = vertices instanceof Float32Array ? new Float32Array(vertices) : new Float32Array(vertices);
            const triCount = Math.floor(hullVertices.length / 9);
            const indices = new Uint16Array(triCount * 3);
            for (let i = 0; i < indices.length; i++) indices[i] = i;
            return { vertices: hullVertices, indices };
        }

        try {
            const physx = this.physx;
            const params = new physx.PxCookingParams(new physx.PxTolerancesScale());
            const desc = new physx.PxConvexMeshDesc();
            const pointsPtr = physx._malloc(vertices.length * 4);
            const heapF32 = this._getHeapF32();
            if (!heapF32) throw new Error('Cannot access WASM memory.');
            heapF32.set(vertices, pointsPtr >> 2);

            desc.points.count = vertices.length / 3;
            desc.points.stride = 12;
            desc.points.data = pointsPtr;
            desc.flags.raise(physx.PxConvexFlag.eCOMPUTE_CONVEX);

            const cookedMesh = physx.CreateConvexMesh(params, desc);
            if (typeof physx._free === 'function') physx._free(pointsPtr);
            if (!cookedMesh) return null;

            const nbVerts = cookedMesh.getNbVertices();
            const vertBuffer = cookedMesh.getVertices();
            const hullVertices = new Float32Array(nbVerts * 3);
            const heapF32Vertices = this._getHeapF32();
            const vertOffset = vertBuffer >> 2;
            for (let i = 0; i < nbVerts; i++) {
                hullVertices[i * 3 + 0] = heapF32Vertices[vertOffset + i * 3 + 0];
                hullVertices[i * 3 + 1] = heapF32Vertices[vertOffset + i * 3 + 1];
                hullVertices[i * 3 + 2] = heapF32Vertices[vertOffset + i * 3 + 2];
            }

            const nbPolygons = cookedMesh.getNbPolygons();
            const indicesBufferPtr = cookedMesh.getIndexBuffer();
            const hullIndices = [];
            const polygonData = new physx.PxHullPolygon();
            const useU16 = nbVerts > 256;
            const heapIndices = useU16 ? new Uint16Array(this._getBuffer()) : new Uint8Array(this._getBuffer());

            for (let i = 0; i < nbPolygons; i++) {
                cookedMesh.getPolygonData(i, polygonData);
                const nbVertsInPolygon = polygonData.get_mNbVerts();
                const indexBase = polygonData.get_mIndexBase();
                const heapIndex = useU16 ? (indicesBufferPtr >> 1) + indexBase : indicesBufferPtr + indexBase;
                for (let j = 0; j < nbVertsInPolygon - 2; j++) {
                    hullIndices.push(heapIndices[heapIndex + 0]);
                    hullIndices.push(heapIndices[heapIndex + j + 1]);
                    hullIndices.push(heapIndices[heapIndex + j + 2]);
                }
            }
            physx.destroy(polygonData);
            cookedMesh.release();

            return { vertices: hullVertices, indices: new Uint16Array(hullIndices) };
        } catch (error) {
            Logger.warn(`PhysXProvider: Convex Hull generation failed: ${error.message}`);
            return null;
        }
    }

    dispose() {
        if (!this.initialized) return;
        for (const mesh of [...this.bodies.keys()]) {
            this.removeActor(mesh);
        }
        this.initialized = false;
        this.bodies.clear();
        this.softBodies.clear();
        this.collisionListeners.clear();
        if (this.deterministicBackend) {
            this.deterministicBackend.actors.clear();
            this.deterministicBackend.collisionListeners.clear();
            this.deterministicBackend = null;
        }
        if (this.scene && typeof this.scene.release === 'function') this.scene.release();
        if (this.cpuDispatcher && typeof this.cpuDispatcher.release === 'function') this.cpuDispatcher.release();
        if (this.physics && typeof this.physics.release === 'function') this.physics.release();
        if (this.foundation && typeof this.foundation.release === 'function') this.foundation.release();
        this.scene = null;
        this.physics = null;
        this.foundation = null;
        this.cpuDispatcher = null;
        this.physx = null;
        this.backendMode = 'uninitialized';
    }
}
