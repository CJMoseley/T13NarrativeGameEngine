/**
 * @module Animation/ConcurrentKinematicPhysicsEngine
 * @description Wave 8: Concurrent Kinematics, Analytical Two-Bone IK, FABRIK with terrain heightfield,
 * Bipedal/Theropod Counterbalance, PBD Soft-Body Clusters (8-32 nodes), Lorentz Verlet Field Solver
 * with ring-life piezo-fin pulsed charge thrusters, and Tiered Concurrent Animation Scheduler.
 * Deterministic: no Math.random().
 */

function vec3(x = 0, y = 0, z = 0) {
    return Array.isArray(x) ? [x[0] || 0, x[1] || 0, x[2] || 0] : [x, y, z];
}

function add(a, b) {
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub(a, b) {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale(a, s) {
    return [a[0] * s, a[1] * s, a[2] * s];
}

function dot(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a, b) {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0]
    ];
}

function len(a) {
    return Math.hypot(a[0], a[1], a[2]);
}

function normalize(a, fallback = [0, 1, 0]) {
    const l = len(a);
    if (l < 1e-8) return [...fallback];
    return [a[0] / l, a[1] / l, a[2] / l];
}

function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
}

/**
 * Analytical Two-Bone IK solver using Law of Cosines + pole vector plane.
 */
export function solveTwoBoneIK(rootPos, midPos, endPos, targetPos, poleVector = [0, 0, 1], lengths = null) {
    const r = vec3(rootPos);
    const m = vec3(midPos);
    const e = vec3(endPos);
    const t = vec3(targetPos);
    const pole = vec3(poleVector);

    const l1 = lengths ? lengths[0] : Math.max(1e-5, len(sub(m, r)));
    const l2 = lengths ? lengths[1] : Math.max(1e-5, len(sub(e, m)));

    const toTarget = sub(t, r);
    const rawDist = len(toTarget);
    const minDist = Math.abs(l1 - l2) + 1e-4;
    const maxDist = l1 + l2 - 1e-4;
    const d = clamp(rawDist, minDist, maxDist);

    const dir = normalize(toTarget, [0, -1, 0]);
    const cosUpper = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
    const upperAngle = Math.acos(cosUpper);

    const cosLower = clamp((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2), -1, 1);
    const lowerAngle = Math.acos(cosLower);

    // Orthonormal basis for bend plane using pole vector
    const poleDir = sub(pole, r);
    let bendNormal = cross(dir, poleDir);
    if (len(bendNormal) < 1e-6) {
        bendNormal = cross(dir, Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
    }
    bendNormal = normalize(bendNormal, [1, 0, 0]);
    const bendAxis = normalize(cross(bendNormal, dir), [0, 0, 1]);

    const newMid = add(
        r,
        add(
            scale(dir, l1 * Math.cos(upperAngle)),
            scale(bendAxis, l1 * Math.sin(upperAngle))
        )
    );
    const newEnd = add(r, scale(dir, d));

    return {
        rootPos: r,
        midPos: newMid,
        endPos: newEnd,
        upperAngle,
        lowerAngle,
        reached: rawDist <= maxDist + 1e-3 && rawDist >= minDist - 1e-3
    };
}

/**
 * FABRIK (Forward And Backward Reaching Inverse Kinematics) with optional terrain heightfield raycast.
 */
export function solveFABRIK(joints, targetPos, options = {}) {
    const {
        iterations = 10,
        tolerance = 1e-4,
        terrainHeightFn = null,
        footIndex = -1,
        footClearance = 0.02
    } = options;

    if (!Array.isArray(joints) || joints.length < 2) {
        throw new Error('solveFABRIK requires at least 2 joints.');
    }

    const pts = joints.map(j => vec3(j));
    const n = pts.length;
    const lengths = [];
    let totalLen = 0;
    for (let i = 0; i < n - 1; i++) {
        const seg = Math.max(1e-5, len(sub(pts[i + 1], pts[i])));
        lengths.push(seg);
        totalLen += seg;
    }

    const root = [...pts[0]];
    const target = vec3(targetPos);
    if (typeof terrainHeightFn === 'function') {
        const groundY = terrainHeightFn(target[0], target[2]);
        if (Number.isFinite(groundY)) {
            target[1] = Math.max(target[1], groundY + footClearance);
        }
    }

    let iter = 0;
    let err = len(sub(pts[n - 1], target));

    if (len(sub(target, root)) > totalLen) {
        // Unreachable: stretch toward target
        const dir = normalize(sub(target, root), [0, 1, 0]);
        for (let i = 0; i < n - 1; i++) {
            pts[i + 1] = add(pts[i], scale(dir, lengths[i]));
        }
        err = len(sub(pts[n - 1], target));
    } else {
        while (err > tolerance && iter < iterations) {
            // Forward reaching
            pts[n - 1] = [...target];
            for (let i = n - 2; i >= 0; i--) {
                const dir = normalize(sub(pts[i], pts[i + 1]), [0, 1, 0]);
                pts[i] = add(pts[i + 1], scale(dir, lengths[i]));
            }
            // Backward reaching
            pts[0] = [...root];
            for (let i = 0; i < n - 1; i++) {
                const dir = normalize(sub(pts[i + 1], pts[i]), [0, -1, 0]);
                pts[i + 1] = add(pts[i], scale(dir, lengths[i]));
            }
            iter++;
            err = len(sub(pts[n - 1], target));
        }
    }

    if (typeof terrainHeightFn === 'function') {
        const idx = footIndex >= 0 && footIndex < n ? footIndex : n - 1;
        const groundY = terrainHeightFn(pts[idx][0], pts[idx][2]);
        if (Number.isFinite(groundY) && pts[idx][1] < groundY + footClearance) {
            pts[idx][1] = groundY + footClearance;
        }
    }

    return {
        joints: pts,
        reached: err <= tolerance,
        iterationsUsed: iter,
        residualError: err
    };
}

/**
 * Computes bipedal COM pelvis/ankle counterbalance torque and optional theropod tail counterbalance.
 */
export function computeBipedalCounterbalance({
    comPos = [0, 1, 0],
    pelvisPos = [0, 0.9, 0],
    leftFootPos = [-0.15, 0, 0],
    rightFootPos = [0.15, 0, 0],
    velocity = [0, 0, 0],
    tailPos = null,
    tailMass = 0,
    bodyMass = 1.0,
    gravity = 9.81
} = {}) {
    const com = vec3(comPos);
    const pelvis = vec3(pelvisPos);
    const lf = vec3(leftFootPos);
    const rf = vec3(rightFootPos);
    const vel = vec3(velocity);

    const supportCenter = scale(add(lf, rf), 0.5);
    const comOffset = sub(com, supportCenter);
    const footSpan = Math.max(0.05, len(sub(rf, lf)));

    // Ankle torque: tau = r x F_gravity
    const gravityForce = [0, -bodyMass * gravity, 0];
    const ankleTorque = cross(comOffset, gravityForce);

    // Pelvis pitch/roll correction proportional to COM offset + velocity lead
    const pelvisCorrection = [
        -comOffset[2] * 0.6 - vel[2] * 0.15,
        0,
        comOffset[0] * 0.6 + vel[0] * 0.15
    ];

    let tailCounterbalanceTorque = [0, 0, 0];
    if (tailPos && tailMass > 0) {
        const tailOffset = sub(vec3(tailPos), pelvis);
        const tailForce = [0, -tailMass * gravity, 0];
        tailCounterbalanceTorque = cross(tailOffset, tailForce);
    }

    const horizDist = Math.hypot(comOffset[0], comOffset[2]);
    const stabilityMargin = clamp(1.0 - horizDist / (footSpan * 0.5 + 0.25), 0, 1);

    return {
        supportCenter,
        comOffset,
        pelvisCorrection,
        ankleTorque,
        tailCounterbalanceTorque,
        stabilityMargin
    };
}

/**
 * Position-Based Dynamics (PBD) Soft-Body Cluster (8-32 nodes)
 * Supports distance + volume preservation, peristaltic waves, and collision contact activation.
 */
export class PBDSoftBodyCluster {
    constructor(nodeCount = 12, { radius = 0.5, stiffness = 0.85, volumeStiffness = 0.7 } = {}) {
        const count = clamp(Math.floor(nodeCount), 8, 32);
        this.nodeCount = count;
        this.radius = radius;
        this.stiffness = clamp(stiffness, 0.01, 1.0);
        this.volumeStiffness = clamp(volumeStiffness, 0.0, 1.0);
        this.phase = 0;

        this.nodes = [];
        this.prevNodes = [];
        this.invMass = [];
        this.constraints = [];

        // Deterministic Fibonacci sphere / ring distribution
        const goldenAngle = Math.PI * (3 - Math.sqrt(5));
        for (let i = 0; i < count; i++) {
            const y = 1 - (i / Math.max(1, count - 1)) * 2;
            const r = Math.sqrt(Math.max(0, 1 - y * y));
            const theta = goldenAngle * i;
            const p = [Math.cos(theta) * r * radius, y * radius, Math.sin(theta) * r * radius];
            this.nodes.push([...p]);
            this.prevNodes.push([...p]);
            this.invMass.push(1.0);
        }

        // Ring + cross-brace distance constraints
        for (let i = 0; i < count; i++) {
            const next = (i + 1) % count;
            const opp = (i + Math.floor(count / 2)) % count;
            this.constraints.push({ i, j: next, restLen: Math.max(1e-4, len(sub(this.nodes[next], this.nodes[i]))) });
            if (opp !== i && opp !== next) {
                this.constraints.push({ i, j: opp, restLen: Math.max(1e-4, len(sub(this.nodes[opp], this.nodes[i]))) });
            }
        }
        this.restVolume = this._computeApproxVolume();
        this.contactCount = 0;
    }

    _computeApproxVolume() {
        let sumR = 0;
        const center = this._computeCenter();
        for (let i = 0; i < this.nodeCount; i++) {
            sumR += len(sub(this.nodes[i], center));
        }
        const avgR = sumR / this.nodeCount;
        return (4 / 3) * Math.PI * avgR * avgR * avgR;
    }

    _computeCenter() {
        let cx = 0, cy = 0, cz = 0;
        for (let i = 0; i < this.nodeCount; i++) {
            cx += this.nodes[i][0];
            cy += this.nodes[i][1];
            cz += this.nodes[i][2];
        }
        return [cx / this.nodeCount, cy / this.nodeCount, cz / this.nodeCount];
    }

    step(dt, {
        externalForce = [0, 0, 0],
        peristalticSpeed = 2.0,
        peristalticAmp = 0.12,
        colliderFn = null,
        substeps = 4
    } = {}) {
        const subDt = dt / Math.max(1, substeps);
        this.phase += dt * peristalticSpeed;
        this.contactCount = 0;

        for (let s = 0; s < substeps; s++) {
            for (let i = 0; i < this.nodeCount; i++) {
                const p = this.nodes[i];
                const prev = this.prevNodes[i];
                const vel = scale(sub(p, prev), 0.98);
                this.prevNodes[i] = [...p];

                // Peristaltic radial wave along node index
                const wave = Math.sin(this.phase + (i / this.nodeCount) * Math.PI * 2) * peristalticAmp;
                const radial = normalize(p, [0, 1, 0]);
                const acc = add(vec3(externalForce), scale(radial, wave * 10.0));
                this.nodes[i] = add(p, add(vel, scale(acc, subDt * subDt)));
            }

            // Distance constraints
            for (const c of this.constraints) {
                const d = sub(this.nodes[c.j], this.nodes[c.i]);
                const dist = Math.max(1e-6, len(d));
                const diff = (dist - c.restLen) / dist;
                const corr = scale(d, 0.5 * this.stiffness * diff);
                this.nodes[c.i] = add(this.nodes[c.i], corr);
                this.nodes[c.j] = sub(this.nodes[c.j], corr);
            }

            // Volume preservation
            const curVol = Math.max(1e-6, this._computeApproxVolume());
            const volRatio = this.restVolume / curVol;
            const radialScale = 1 + (Math.cbrt(volRatio) - 1) * this.volumeStiffness;
            const center = this._computeCenter();
            for (let i = 0; i < this.nodeCount; i++) {
                this.nodes[i] = add(center, scale(sub(this.nodes[i], center), radialScale));
            }

            // Collision contact activation
            if (typeof colliderFn === 'function') {
                for (let i = 0; i < this.nodeCount; i++) {
                    const hit = colliderFn(this.nodes[i], i);
                    if (hit && hit.collided) {
                        this.contactCount++;
                        if (hit.resolvedPos) {
                            this.nodes[i] = vec3(hit.resolvedPos);
                        }
                    }
                }
            }
        }

        let maxStretchError = 0;
        for (const c of this.constraints) {
            const dist = len(sub(this.nodes[c.j], this.nodes[c.i]));
            maxStretchError = Math.max(maxStretchError, Math.abs(dist - c.restLen));
        }

        return {
            nodes: this.nodes.map(n => [...n]),
            volumeRatio: this._computeApproxVolume() / Math.max(1e-6, this.restVolume),
            maxStretchError,
            contactCount: this.contactCount
        };
    }
}

/**
 * Lorentz Verlet Field Solver for linked Verlet splines under q(v x B)
 * + ring-life piezo-fin pulsed charge thrusters.
 */
export class LorentzVerletFieldSolver {
    constructor(nodeCount = 8, segmentLength = 0.25) {
        this.nodeCount = Math.max(2, nodeCount);
        this.segmentLength = segmentLength;
        this.nodes = [];
        this.prevNodes = [];
        for (let i = 0; i < this.nodeCount; i++) {
            const p = [0, -i * segmentLength, 0];
            this.nodes.push([...p]);
            this.prevNodes.push([...p]);
        }
    }

    applyPiezoFinPulse(time, { frequency = 4.0, dutyCycle = 0.35, thrust = 2.5, charge = 1.0 } = {}) {
        const cycle = (time * frequency) % 1.0;
        const active = cycle < dutyCycle;
        return active ? thrust * charge : 0;
    }

    step(dt, time = 0, {
        charge = 1.0,
        bField = [0, 0, 1],
        eField = [0, 0, 0],
        damping = 0.99,
        thrusterConfig = null
    } = {}) {
        const invDt = dt > 1e-6 ? 1 / dt : 0;
        const pulseThrust = thrusterConfig ? this.applyPiezoFinPulse(time, { ...thrusterConfig, charge }) : 0;

        for (let i = 1; i < this.nodeCount; i++) {
            const p = this.nodes[i];
            const prev = this.prevNodes[i];
            const vel = scale(sub(p, prev), invDt);
            // Lorentz force: F = q * (E + v x B)
            const lorentz = scale(add(vec3(eField), cross(vel, vec3(bField))), charge);
            const thruster = i === this.nodeCount - 1 ? [pulseThrust, 0, 0] : [0, 0, 0];
            const acc = add(lorentz, thruster);

            this.prevNodes[i] = [...p];
            this.nodes[i] = add(p, add(scale(sub(p, prev), damping), scale(acc, dt * dt)));
        }

        // Distance constraint pass (root pinned at index 0)
        for (let iter = 0; iter < 3; iter++) {
            for (let i = 0; i < this.nodeCount - 1; i++) {
                const d = sub(this.nodes[i + 1], this.nodes[i]);
                const dist = Math.max(1e-6, len(d));
                const diff = (dist - this.segmentLength) / dist;
                if (i === 0) {
                    this.nodes[i + 1] = sub(this.nodes[i + 1], scale(d, diff));
                } else {
                    const corr = scale(d, 0.5 * diff);
                    this.nodes[i] = add(this.nodes[i], corr);
                    this.nodes[i + 1] = sub(this.nodes[i + 1], corr);
                }
            }
        }

        return {
            nodes: this.nodes.map(n => [...n]),
            pulseThrust
        };
    }
}

/**
 * Tiered Concurrent Animation Scheduler:
 * NEAR (0-30m), MID (30-150m), FAR (150m+).
 */
export class ConcurrentAnimationScheduler {
    classifyTier(distance) {
        if (distance < 30) return 'NEAR';
        if (distance < 150) return 'MID';
        return 'FAR';
    }

    scheduleEntity(entityId, distance, frameIndex = 0) {
        const tier = this.classifyTier(distance);
        if (tier === 'NEAR') {
            return { entityId, tier, shouldUpdate: true, substeps: 4, ikEnabled: true, pbdEnabled: true };
        }
        if (tier === 'MID') {
            return { entityId, tier, shouldUpdate: frameIndex % 2 === 0, substeps: 2, ikEnabled: true, pbdEnabled: false };
        }
        return { entityId, tier, shouldUpdate: frameIndex % 6 === 0, substeps: 1, ikEnabled: false, pbdEnabled: false };
    }

    stepAll(entities, dt, frameIndex = 0) {
        const results = [];
        for (const ent of entities) {
            const sched = this.scheduleEntity(ent.id, ent.distance ?? 0, frameIndex);
            if (sched.shouldUpdate && typeof ent.update === 'function') {
                ent.update(dt, sched);
            }
            results.push(sched);
        }
        return results;
    }
}
