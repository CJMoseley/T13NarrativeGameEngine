/**
 * @module Core/UnifiedRustPhysicsEngine
 * @description Wave 17: Unified 3D + 2D deterministic physics adapter backed by
 * `t13_physics.wasm` (via WasmManager.rustEngine.physics).
 * Zero static node:* imports; headless-safe.
 */

import PhysicsEngine from './PhysicsEngine.js';
import WasmManager from '../wasm/WasmManager.js';

export const PHYSICS_BODY_FLAGS = Object.freeze({
    ALIVE: 1 << 0,
    IS_2D: 1 << 1,
    KINEMATIC: 1 << 2,
    STATIC: 1 << 3,
    BAKED: 1 << 4,
});

export class UnifiedRustPhysicsEngine extends PhysicsEngine {
    constructor(options = {}) {
        super();
        this.mode = options.mode === '2d' ? '2d' : '3d';
        this.gravity = options.gravity || (this.mode === '2d' ? [0, 0, 0] : [0, -9.81, 0]);
        this.groundY = options.groundY ?? 0;
        this.bounds2D = options.bounds2D || [100, 100];
        this.wasm = options.wasm || null;
        this.bodies = new Map();
    }

    async init() {
        if (!this.wasm) {
            await WasmManager.initializeRust();
            this.wasm = WasmManager.rustEngine.physics;
        }
        this.wasm.reset();
        this.bodies.clear();
        this.physicsObjects = [];
        return this;
    }

    addPhysicsObject(obj = {}) {
        if (!this.wasm) return null;
        const pos = obj.position || [0, 0, 0];
        const flags = (obj.is2D || this.mode === '2d' ? PHYSICS_BODY_FLAGS.IS_2D : 0)
            | (obj.kinematic ? PHYSICS_BODY_FLAGS.KINEMATIC : 0)
            | (obj.static ? PHYSICS_BODY_FLAGS.STATIC : 0);
        const bodyId = this.wasm.addBody(
            pos[0] || 0, pos[1] || 0, pos[2] || 0,
            obj.radius ?? 0.5,
            obj.mass ?? 1.0,
            obj.restitution ?? 0.4,
            flags
        );
        if (bodyId === 0xffffffff) return null;
        const entry = { ...obj, bodyId };
        this.bodies.set(bodyId, entry);
        this.physicsObjects.push(entry);
        return entry;
    }

    removePhysicsObject(obj) {
        if (!this.wasm || !obj) return false;
        const id = typeof obj === 'number' ? obj : obj.bodyId;
        if (id === undefined) return false;
        const ok = this.wasm.removeBody(id);
        if (ok) {
            this.bodies.delete(id);
            this.physicsObjects = this.physicsObjects.filter((e) => e.bodyId !== id);
        }
        return ok;
    }

    applyForce(obj, force) {
        return this.applyImpulse(obj, force);
    }

    applyImpulse(obj, impulse) {
        if (!this.wasm || !obj || !impulse) return false;
        const id = typeof obj === 'number' ? obj : obj.bodyId;
        const ix = Array.isArray(impulse) ? impulse[0] : (impulse.x || 0);
        const iy = Array.isArray(impulse) ? impulse[1] : (impulse.y || 0);
        const iz = Array.isArray(impulse) ? impulse[2] : (impulse.z || 0);
        return this.wasm.applyImpulse(id, ix, iy, iz);
    }

    update(dt = 0.016) {
        if (!this.wasm) return 0;
        let collisions = 0;
        if (this.mode === '2d') {
            collisions = this.wasm.step2D(dt, this.gravity[0], this.gravity[1], this.bounds2D[0], this.bounds2D[1]);
        } else {
            collisions = this.wasm.step3D(dt, this.gravity[0], this.gravity[1], this.gravity[2], this.groundY);
        }
        this.wasm.stepTethers(dt);
        this.wasm.stepPortals();
        return collisions;
    }

    dispose() {
        if (this.wasm) this.wasm.reset();
        this.bodies.clear();
        this.physicsObjects = [];
    }
}

export default UnifiedRustPhysicsEngine;
