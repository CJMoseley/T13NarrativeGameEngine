/**
 * CargoAndHitchingSystem.js
 *
 * Stage 15.3:
 * 1. Elite-style cargo bay mass, slot capacity, and Center-of-Mass (CoM) / inertia physics.
 * 2. Mega-Vessel Hitching mission mechanics: tether attachment, tension physics,
 *    mass-coupled acceleration/drag, and mission completion/failure lifecycle.
 */

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

const vec3 = (v = {}) => ({
    x: Number.isFinite(v.x) ? v.x : 0,
    y: Number.isFinite(v.y) ? v.y : 0,
    z: Number.isFinite(v.z) ? v.z : 0
});

const sub3 = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len3 = (v) => Math.hypot(v.x, v.y, v.z);
const dot3 = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

export class CargoAndHitchingSystem {
    /**
     * @param {object} [options]
     * @param {number} [options.baseShipMass=100] Base dry mass of the ship.
     * @param {number} [options.baseInertia=100] Base rotational inertia of the ship.
     * @param {{x:number,y:number,z:number}} [options.baseCoM] Base center of mass.
     * @param {number} [options.maxSlots=16] Maximum cargo bay slot capacity.
     * @param {Record<string, {x:number,y:number,z:number}>} [options.namedSlots] Optional named bay slot coordinates.
     */
    constructor(options = {}) {
        this.baseShipMass = Number.isFinite(options.baseShipMass) ? Math.max(1, options.baseShipMass) : 100;
        this.baseInertia = Number.isFinite(options.baseInertia) ? Math.max(1, options.baseInertia) : 100;
        this.baseCoM = vec3(options.baseCoM);
        this.maxSlots = Number.isFinite(options.maxSlots) ? Math.max(1, Math.floor(options.maxSlots)) : 16;

        this.namedSlots = options.namedSlots && typeof options.namedSlots === 'object'
            ? { ...options.namedSlots }
            : {
                fore_port: { x: -1.5, y: 0, z: 2.0 },
                fore_starboard: { x: 1.5, y: 0, z: 2.0 },
                mid_port: { x: -1.5, y: 0, z: 0 },
                mid_starboard: { x: 1.5, y: 0, z: 0 },
                aft_port: { x: -1.5, y: 0, z: -2.0 },
                aft_starboard: { x: 1.5, y: 0, z: -2.0 },
                center: { x: 0, y: 0, z: 0 }
            };

        /** @type {Map<string, object>} */
        this.cargoItems = new Map();
        this.usedSlots = 0;

        this.physics = this.recalculatePhysics();
        this.mission = this._createIdleMission();
    }

    _resolvePosition(positionOrSlot) {
        if (typeof positionOrSlot === 'string') {
            if (this.namedSlots[positionOrSlot]) {
                return vec3(this.namedSlots[positionOrSlot]);
            }
            return null;
        }
        if (positionOrSlot && typeof positionOrSlot === 'object') {
            return vec3(positionOrSlot);
        }
        return { x: 0, y: 0, z: 0 };
    }

    /**
     * Load a cargo item into the bay.
     * @param {object} item
     * @param {string|{x:number,y:number,z:number}} [positionOrSlot='center']
     */
    loadCargo(item, positionOrSlot = 'center') {
        if (!item || typeof item !== 'object' || !item.id) {
            return { ok: false, reason: 'invalid_item' };
        }
        const id = String(item.id);
        if (this.cargoItems.has(id)) {
            return { ok: false, reason: 'duplicate_item_id' };
        }

        const mass = Number(item.mass);
        if (!Number.isFinite(mass) || mass <= 0) {
            return { ok: false, reason: 'invalid_mass' };
        }

        const slots = item.slots === undefined ? 1 : Math.floor(Number(item.slots));
        if (!Number.isFinite(slots) || slots <= 0) {
            return { ok: false, reason: 'invalid_slots' };
        }

        if (this.usedSlots + slots > this.maxSlots) {
            return {
                ok: false,
                reason: 'insufficient_slots',
                usedSlots: this.usedSlots,
                maxSlots: this.maxSlots,
                requestedSlots: slots
            };
        }

        const position = this._resolvePosition(positionOrSlot);
        if (!position) {
            return { ok: false, reason: 'unknown_slot' };
        }

        const stored = {
            id,
            name: item.name || id,
            mass,
            slots,
            category: item.category || 'general',
            slotName: typeof positionOrSlot === 'string' ? positionOrSlot : null,
            position
        };

        this.cargoItems.set(id, stored);
        this.usedSlots += slots;
        this.physics = this.recalculatePhysics();

        return {
            ok: true,
            item: { ...stored, position: { ...stored.position } },
            physics: this.getHandlingProfile()
        };
    }

    /**
     * Unload a cargo item by id.
     * @param {string} itemId
     */
    unloadCargo(itemId) {
        const id = String(itemId);
        const existing = this.cargoItems.get(id);
        if (!existing) {
            return { ok: false, reason: 'item_not_found' };
        }

        this.cargoItems.delete(id);
        this.usedSlots = Math.max(0, this.usedSlots - existing.slots);
        this.physics = this.recalculatePhysics();

        return {
            ok: true,
            item: { ...existing, position: { ...existing.position } },
            physics: this.getHandlingProfile()
        };
    }

    /**
     * Move an already-loaded cargo item to a new bay slot or 3D position.
     * @param {string} itemId
     * @param {string|{x:number,y:number,z:number}} newPositionOrSlot
     */
    moveCargo(itemId, newPositionOrSlot) {
        const id = String(itemId);
        const existing = this.cargoItems.get(id);
        if (!existing) {
            return { ok: false, reason: 'item_not_found' };
        }

        const position = this._resolvePosition(newPositionOrSlot);
        if (!position) {
            return { ok: false, reason: 'unknown_slot' };
        }

        existing.position = position;
        existing.slotName = typeof newPositionOrSlot === 'string' ? newPositionOrSlot : null;
        this.physics = this.recalculatePhysics();

        return {
            ok: true,
            item: { ...existing, position: { ...existing.position } },
            physics: this.getHandlingProfile()
        };
    }

    clearCargo() {
        this.cargoItems.clear();
        this.usedSlots = 0;
        this.physics = this.recalculatePhysics();
        return this.getHandlingProfile();
    }

    getCargoManifest() {
        return {
            items: Array.from(this.cargoItems.values()).map((it) => ({
                ...it,
                position: { ...it.position }
            })),
            usedSlots: this.usedSlots,
            maxSlots: this.maxSlots,
            remainingSlots: Math.max(0, this.maxSlots - this.usedSlots)
        };
    }

    /**
     * Recompute total mass, Center of Mass (CoM), rotational inertia, and handling modifiers.
     */
    recalculatePhysics() {
        let cargoMass = 0;
        let momentX = this.baseShipMass * this.baseCoM.x;
        let momentY = this.baseShipMass * this.baseCoM.y;
        let momentZ = this.baseShipMass * this.baseCoM.z;

        for (const item of this.cargoItems.values()) {
            cargoMass += item.mass;
            momentX += item.mass * item.position.x;
            momentY += item.mass * item.position.y;
            momentZ += item.mass * item.position.z;
        }

        const totalMass = this.baseShipMass + cargoMass;
        const centerOfMass = {
            x: momentX / totalMass,
            y: momentY / totalMass,
            z: momentZ / totalMass
        };

        // Parallel-axis inertia contribution around the combined CoM
        const baseDx = this.baseCoM.x - centerOfMass.x;
        const baseDy = this.baseCoM.y - centerOfMass.y;
        const baseDz = this.baseCoM.z - centerOfMass.z;
        let effectiveInertia = this.baseInertia + this.baseShipMass * (baseDx * baseDx + baseDy * baseDy + baseDz * baseDz);

        for (const item of this.cargoItems.values()) {
            const dx = item.position.x - centerOfMass.x;
            const dy = item.position.y - centerOfMass.y;
            const dz = item.position.z - centerOfMass.z;
            effectiveInertia += item.mass * (dx * dx + dy * dy + dz * dz);
        }

        const comOffsetMagnitude = len3(centerOfMass);
        const accelerationScale = this.baseShipMass / totalMass;
        const inertiaRatio = this.baseInertia / effectiveInertia;
        const comPenalty = 1 / (1 + comOffsetMagnitude * 0.25);
        const turnRateScale = clamp(inertiaRatio * comPenalty, 0.1, 1.0);
        const stabilityRating = clamp(1 - comOffsetMagnitude * 0.2, 0.1, 1.0);

        const torqueDrift = {
            roll: -centerOfMass.x * 0.15,
            pitch: centerOfMass.y * 0.15 - centerOfMass.z * 0.08,
            yaw: centerOfMass.x * 0.08
        };

        return {
            baseShipMass: this.baseShipMass,
            cargoMass,
            totalMass,
            centerOfMass,
            comOffsetMagnitude,
            effectiveInertia,
            accelerationScale,
            turnRateScale,
            stabilityRating,
            torqueDrift
        };
    }

    getHandlingProfile() {
        return {
            ...this.physics,
            centerOfMass: { ...this.physics.centerOfMass },
            torqueDrift: { ...this.physics.torqueDrift }
        };
    }

    // -------------------------------------------------------------------------
    // Mega-Vessel Hitching Mission Mechanics
    // -------------------------------------------------------------------------

    _createIdleMission() {
        return {
            status: 'idle',
            megaVessel: null,
            hitchRange: 25,
            restLength: 15,
            maxTetherLength: 60,
            maxTetherTension: 5000,
            tetherStiffness: 120,
            tetherDamping: 15,
            megaVesselDrag: 0.05,
            targetDistance: 200,
            targetDestination: null,
            arrivalRadius: 30,
            timeLimit: 0,
            elapsedTime: 0,
            distanceTowed: 0,
            tetherLength: 0,
            tetherTension: 0,
            failureReason: null
        };
    }

    /**
     * Initialize a Mega-Vessel Hitching mission.
     * @param {object} config
     */
    startHitchMission(config = {}) {
        const vessel = config.megaVessel || {};
        this.mission = {
            status: 'approaching',
            megaVessel: {
                id: vessel.id || 'mega_vessel_01',
                name: vessel.name || 'Leviathan Freighter',
                mass: Number.isFinite(vessel.mass) ? Math.max(100, vessel.mass) : 2000,
                position: vec3(vessel.position || { x: 0, y: 0, z: 20 }),
                velocity: vec3(vessel.velocity || { x: 0, y: 0, z: 0 })
            },
            hitchRange: Number.isFinite(config.hitchRange) ? Math.max(1, config.hitchRange) : 25,
            restLength: Number.isFinite(config.restLength) ? Math.max(1, config.restLength) : 15,
            maxTetherLength: Number.isFinite(config.maxTetherLength) ? Math.max(5, config.maxTetherLength) : 60,
            maxTetherTension: Number.isFinite(config.maxTetherTension) ? Math.max(10, config.maxTetherTension) : 5000,
            tetherStiffness: Number.isFinite(config.tetherStiffness) ? Math.max(1, config.tetherStiffness) : 120,
            tetherDamping: Number.isFinite(config.tetherDamping) ? Math.max(0, config.tetherDamping) : 15,
            megaVesselDrag: Number.isFinite(config.megaVesselDrag) ? Math.max(0, config.megaVesselDrag) : 0.05,
            targetDistance: Number.isFinite(config.targetDistance) ? Math.max(0, config.targetDistance) : 200,
            targetDestination: config.targetDestination ? vec3(config.targetDestination) : null,
            arrivalRadius: Number.isFinite(config.arrivalRadius) ? Math.max(1, config.arrivalRadius) : 30,
            timeLimit: Number.isFinite(config.timeLimit) ? Math.max(0, config.timeLimit) : 0,
            elapsedTime: 0,
            distanceTowed: 0,
            tetherLength: 0,
            tetherTension: 0,
            failureReason: null
        };

        return this.getMissionState();
    }

    /**
     * Attempt to attach the tow tether to the mega-vessel.
     * @param {{position:{x:number,y:number,z:number}, velocity?:{x:number,y:number,z:number}}} shipState
     */
    attachHitch(shipState) {
        if (this.mission.status !== 'approaching') {
            return { ok: false, reason: 'invalid_mission_state', status: this.mission.status };
        }
        const shipPos = vec3(shipState?.position);
        const distance = len3(sub3(shipPos, this.mission.megaVessel.position));

        if (distance > this.mission.hitchRange) {
            return {
                ok: false,
                reason: 'out_of_hitch_range',
                distance,
                hitchRange: this.mission.hitchRange
            };
        }

        this.mission.status = 'hitched';
        this.mission.tetherLength = distance;
        this.mission.tetherTension = 0;

        return { ok: true, state: this.getMissionState() };
    }

    /**
     * Manually release the tether.
     */
    releaseHitch() {
        if (this.mission.status === 'hitched' || this.mission.status === 'towing') {
            this.mission.status = 'failed';
            this.mission.failureReason = 'tether_released_early';
            this.mission.tetherTension = 0;
            return { ok: true, state: this.getMissionState() };
        }
        if (this.mission.status === 'approaching') {
            this.mission.status = 'idle';
            return { ok: true, state: this.getMissionState() };
        }
        return { ok: false, reason: 'not_hitched', status: this.mission.status };
    }

    /**
     * Step the Mega-Vessel Hitching physics and mission state.
     * @param {number} dt Time step in seconds.
     * @param {{position:{x:number,y:number,z:number}, velocity?:{x:number,y:number,z:number}}} shipState
     * @param {{x?:number,y?:number,z?:number}} [thrustForce]
     */
    updateHitchMission(dt, shipState, thrustForce = {}) {
        const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
        const m = this.mission;

        if (m.status === 'idle' || m.status === 'completed' || m.status === 'failed') {
            return this.getMissionState();
        }

        m.elapsedTime += safeDt;
        if (m.timeLimit > 0 && m.elapsedTime > m.timeLimit) {
            m.status = 'failed';
            m.failureReason = 'mission_timeout';
            return this.getMissionState();
        }

        const shipPos = vec3(shipState?.position);
        const shipVel = vec3(shipState?.velocity);
        const vessel = m.megaVessel;

        if (m.status === 'approaching') {
            // Advance mega-vessel drift while approaching
            vessel.position.x += vessel.velocity.x * safeDt;
            vessel.position.y += vessel.velocity.y * safeDt;
            vessel.position.z += vessel.velocity.z * safeDt;
            m.tetherLength = len3(sub3(shipPos, vessel.position));
            return this.getMissionState();
        }

        // Active 'hitched' or 'towing'
        m.status = 'towing';

        const delta = sub3(shipPos, vessel.position);
        const distance = len3(delta);
        m.tetherLength = distance;

        if (distance > m.maxTetherLength) {
            m.status = 'failed';
            m.failureReason = 'tether_snapped_length';
            m.tetherTension = 0;
            return this.getMissionState();
        }

        const dir = distance > 1e-6
            ? { x: delta.x / distance, y: delta.y / distance, z: delta.z / distance }
            : { x: 0, y: 0, z: 1 };

        const relVel = sub3(shipVel, vessel.velocity);
        const radialVel = dot3(relVel, dir);
        const stretch = Math.max(0, distance - m.restLength);
        const rawTension = stretch * m.tetherStiffness + Math.max(0, radialVel) * m.tetherDamping;
        m.tetherTension = Math.max(0, rawTension);

        if (m.tetherTension > m.maxTetherTension) {
            m.status = 'failed';
            m.failureReason = 'tether_snapped_tension';
            return this.getMissionState();
        }

        const shipMass = this.physics.totalMass;
        const thrust = vec3(thrustForce);

        // Tether force pulls vessel toward ship, and pulls back on ship
        const tetherForce = {
            x: dir.x * m.tetherTension,
            y: dir.y * m.tetherTension,
            z: dir.z * m.tetherTension
        };

        // Update mega-vessel velocity & position (mass-coupled + drag)
        const vesselAccel = {
            x: tetherForce.x / vessel.mass - vessel.velocity.x * m.megaVesselDrag,
            y: tetherForce.y / vessel.mass - vessel.velocity.y * m.megaVesselDrag,
            z: tetherForce.z / vessel.mass - vessel.velocity.z * m.megaVesselDrag
        };

        const prevPos = { ...vessel.position };
        vessel.velocity.x += vesselAccel.x * safeDt;
        vessel.velocity.y += vesselAccel.y * safeDt;
        vessel.velocity.z += vesselAccel.z * safeDt;

        vessel.position.x += vessel.velocity.x * safeDt;
        vessel.position.y += vessel.velocity.y * safeDt;
        vessel.position.z += vessel.velocity.z * safeDt;

        const stepDist = len3(sub3(vessel.position, prevPos));
        m.distanceTowed += stepDist;

        // Apply mass-coupled reaction to shipState if mutable
        if (shipState && shipState.velocity) {
            const shipAccel = {
                x: (thrust.x - tetherForce.x) / shipMass,
                y: (thrust.y - tetherForce.y) / shipMass,
                z: (thrust.z - tetherForce.z) / shipMass
            };
            shipState.velocity.x += shipAccel.x * safeDt;
            shipState.velocity.y += shipAccel.y * safeDt;
            shipState.velocity.z += shipAccel.z * safeDt;

            if (shipState.position) {
                shipState.position.x += shipState.velocity.x * safeDt;
                shipState.position.y += shipState.velocity.y * safeDt;
                shipState.position.z += shipState.velocity.z * safeDt;
            }
        }

        // Check completion
        if (m.targetDestination) {
            const distToDest = len3(sub3(vessel.position, m.targetDestination));
            if (distToDest <= m.arrivalRadius) {
                m.status = 'completed';
            }
        } else if (m.targetDistance > 0 && m.distanceTowed >= m.targetDistance) {
            m.status = 'completed';
        }

        return this.getMissionState();
    }

    getMissionState() {
        const m = this.mission;
        return {
            ...m,
            coupledMass: m.megaVessel ? this.physics.totalMass + m.megaVessel.mass : this.physics.totalMass,
            megaVessel: m.megaVessel
                ? {
                    ...m.megaVessel,
                    position: { ...m.megaVessel.position },
                    velocity: { ...m.megaVessel.velocity }
                }
                : null,
            targetDestination: m.targetDestination ? { ...m.targetDestination } : null
        };
    }
}

export default CargoAndHitchingSystem;
