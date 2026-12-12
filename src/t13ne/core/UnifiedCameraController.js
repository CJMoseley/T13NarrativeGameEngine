/**
 * @module Core/UnifiedCameraController
 * @description Zero-allocation 1st-Person and 3rd-Person Unified Camera & Control Controller.
 * Preserves the player's chosen perspective across ship interiors and active flight,
 * mapping unified input controls identically in both perspectives and contexts.
 */

import * as THREE from 'three';

export const CAMERA_PERSPECTIVES = Object.freeze(['first_person', 'third_person']);
export const CAMERA_CONTEXTS = Object.freeze(['flight', 'interior']);

const _desiredPos = new THREE.Vector3();
const _offsetVec = new THREE.Vector3();
const _targetWorldPos = new THREE.Vector3();
const _targetWorldQuat = new THREE.Quaternion();
const _eulerOffset = new THREE.Euler(0, 0, 0, 'YXZ');
const _lookQuat = new THREE.Quaternion();
const _forwardQuat = new THREE.Quaternion();
const _chaseTiltQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.07);
const _FLIP_Y_180 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
}

function horizontalToVerticalFov(horizontalFovDeg = 95, aspect = 16 / 9) {
    const safeH = clamp(Number(horizontalFovDeg) || 95, 10, 170);
    const safeAspect = Math.max(0.25, Number(aspect) || (16 / 9));
    const halfHRad = (safeH * Math.PI) / 360;
    const halfVRad = Math.atan(Math.tan(halfHRad) / safeAspect);
    return Number(((halfVRad * 360) / Math.PI).toFixed(2));
}

export class UnifiedCameraController {
    constructor({
        perspective = 'third_person',
        context = 'flight',
        baseFov = 95,
        maxSpeedFovBoost = 12,
        maxAccelFovBoost = 10,
        accelFovScale = 1.0,
        fovPercent = 100,
        speciesLinkedFov = true,
        speciesFovProfile = null
    } = {}) {
        this.perspective = CAMERA_PERSPECTIVES.includes(perspective) ? perspective : 'third_person';
        this.context = CAMERA_CONTEXTS.includes(context) ? context : 'flight';
        // Stored as Horizontal FOV (standard game convention: Human 70..120 deg, default 95 deg)
        this.baseFov = Number.isFinite(baseFpsSafe(baseFov)) ? baseFov : 95;
        this.maxSpeedFovBoost = Number.isFinite(maxSpeedFovBoost) ? maxSpeedFovBoost : 12;
        this.maxAccelFovBoost = Number.isFinite(maxAccelFovBoost) ? maxAccelFovBoost : 10;
        this.accelFovScale = clamp(Number.isFinite(Number(accelFovScale)) ? Number(accelFovScale) : 1.0, -1.0, 2.0);
        this.fovPercent = clamp(Number.isFinite(Number(fovPercent)) ? Number(fovPercent) : 100, 70, 150);
        this.speciesLinkedFov = Boolean(speciesLinkedFov);
        this.speciesBaseFov = this.baseFov;
        this.speciesMinFov = 70;
        this.speciesMaxFov = 120;
        this.speciesId = 'SPECIES_HUMANS';
        this.eyeCount = 2;
        this.requiresPanoramic = false;

        this.smoothedAcceleration = 0;
        this._lastSpeedRatio = 0;
        this.currentHorizontalFov = this.baseFov;
        this.currentVerticalFov = horizontalToVerticalFov(this.baseFov, 16 / 9);

        // Player-relative free-look / head-turn offset shared cleanly between 1st and 3rd person
        this.lookYawOffset = 0;
        this.lookPitchOffset = 0;

        this.offsets = {
            flight: {
                first_person: new THREE.Vector3(0, 0.85, 1.35),
                third_person: new THREE.Vector3(0, 4.2, -14.5)
            },
            interior: {
                first_person: new THREE.Vector3(0, 1.65, 0.08),
                third_person: new THREE.Vector3(0.55, 2.15, -3.6)
            }
        };

        if (speciesFovProfile) {
            this.setSpeciesFovProfile(speciesFovProfile);
        }
    }

    setSpeciesFovProfile(profile = {}) {
        if (!profile || typeof profile !== 'object') return this.getEffectiveBaseFov();
        if (profile.speciesId) this.speciesId = String(profile.speciesId);
        const defH = profile.defaultHorizontalFov ?? profile.defaultFov;
        const minH = profile.minHorizontalFov ?? profile.minFov;
        const maxH = profile.maxHorizontalFov ?? profile.maxFov;
        if (Number.isFinite(Number(defH))) {
            this.speciesBaseFov = clamp(Number(defH), 60, 360);
        }
        if (Number.isFinite(Number(minH))) {
            this.speciesMinFov = clamp(Number(minH), 50, 340);
        }
        if (Number.isFinite(Number(maxH))) {
            this.speciesMaxFov = clamp(Number(maxH), this.speciesMinFov, 360);
        }
        if (Number.isFinite(Number(profile.eyeCount))) {
            this.eyeCount = Math.max(1, Math.trunc(Number(profile.eyeCount)));
        }
        this.requiresPanoramic = Boolean(profile.requiresPanoramic ?? this.speciesBaseFov > 140);
        if (Number.isFinite(Number(profile.eyeHeight))) {
            this.offsets.interior.first_person.y = clamp(Number(profile.eyeHeight), 0.9, 2.8);
        }
        this.currentHorizontalFov = this.getEffectiveBaseFov();
        return this.currentHorizontalFov;
    }

    setFovPercent(percent = 100) {
        this.fovPercent = clamp(Number(percent) || 100, 70, 150);
        this.currentHorizontalFov = this.getEffectiveBaseFov();
        return this.currentHorizontalFov;
    }

    setSpeciesLinkedFov(enabled = true) {
        this.speciesLinkedFov = Boolean(enabled);
        this.currentHorizontalFov = this.getEffectiveBaseFov();
        return this.currentHorizontalFov;
    }

    setAccelFovScale(scale = 1.0) {
        this.accelFovScale = clamp(Number.isFinite(Number(scale)) ? Number(scale) : 1.0, -1.0, 2.0);
        return this.accelFovScale;
    }

    /**
     * Returns effective Horizontal FOV in degrees (up to 360 deg for multi-eye Arachnid vision).
     */
    getEffectiveBaseFov() {
        const multiplier = this.fovPercent / 100;
        if (this.speciesLinkedFov) {
            return Number(clamp(this.speciesBaseFov * multiplier, this.speciesMinFov, this.speciesMaxFov).toFixed(2));
        }
        return Number(clamp(this.baseFov * multiplier, 70, 120).toFixed(2));
    }

    /**
     * Converts horizontal FOV into Three.js PerspectiveCamera vertical FOV (`fov` property).
     * For >140 deg panoramic species, caps single pinhole camera at 120 deg horizontal when fallback
     * single-camera projection is requested (PanoramicVisionRenderer handles full 360 deg output).
     */
    getEffectiveVerticalFov(aspect = 16 / 9, horizontalFovOverride = null) {
        const h = Number.isFinite(Number(horizontalFovOverride)) ? Number(horizontalFovOverride) : this.currentHorizontalFov;
        const pinholeH = Math.min(135, Math.max(50, h));
        return horizontalToVerticalFov(pinholeH, aspect);
    }

    setPerspective(mode) {
        if (!CAMERA_PERSPECTIVES.includes(mode)) {
            return { ok: false, error: 'UNKNOWN_PERSPECTIVE', perspective: this.perspective };
        }
        this.perspective = mode;
        return { ok: true, perspective: this.perspective, context: this.context };
    }

    togglePerspective() {
        const next = this.perspective === 'first_person' ? 'third_person' : 'first_person';
        return this.setPerspective(next);
    }

    /**
     * Switches between 'interior' and 'flight' WITHOUT forcing a perspective reset so a
     * player staying in 1st or 3rd person remains in that exact perspective seamlessly.
     */
    setContext(nextContext) {
        if (!CAMERA_CONTEXTS.includes(nextContext)) {
            return { ok: false, error: 'UNKNOWN_CONTEXT', context: this.context };
        }
        this.context = nextContext;
        return { ok: true, context: this.context, perspective: this.perspective };
    }

    /**
     * Maps a single unified input object identically across 1st-person and 3rd-person modes
     * for either 'flight' or 'interior' locomotion.
     */
    normalizeControls(rawInput = {}, contextOverride = null) {
        const ctx = CAMERA_CONTEXTS.includes(contextOverride) ? contextOverride : this.context;
        const forward = clamp(Number(rawInput.forward ?? rawInput.thrust ?? 0), -1, 1);
        const strafe = clamp(Number(rawInput.strafe ?? rawInput.rollInput ?? 0), -2, 2);
        const vertical = clamp(Number(rawInput.vertical ?? 0), -1, 1);
        const yaw = clamp(Number(rawInput.yaw ?? 0), -2, 2);
        const pitch = clamp(Number(rawInput.pitch ?? 0), -2, 2);
        const primaryAction = Boolean(rawInput.primaryAction ?? rawInput.compressShield ?? rawInput.interact);
        const secondaryAction = Boolean(rawInput.secondaryAction ?? rawInput.sprint ?? rawInput.releaseJump);
        const togglePerspective = Boolean(rawInput.togglePerspective);
        const toggleComms = Boolean(rawInput.toggleComms);
        const retuneDelta = Math.trunc(Number(rawInput.retuneDelta || 0));

        if (ctx === 'interior') {
            this.lookYawOffset = clamp(this.lookYawOffset + yaw * 0.06, -Math.PI, Math.PI);
            this.lookPitchOffset = clamp(this.lookPitchOffset + pitch * 0.05, -1.45, 1.45);
            return {
                context: 'interior',
                perspective: this.perspective,
                moveForward: forward,
                moveRight: clamp(strafe, -1, 1),
                moveUp: vertical,
                lookYaw: yaw,
                lookPitch: pitch,
                interact: primaryAction,
                sprint: secondaryAction,
                togglePerspective,
                toggleComms
            };
        }

        // 'flight' controls stay identical in 1st-person cockpit and 3rd-person chase views
        return {
            context: 'flight',
            perspective: this.perspective,
            thrust: clamp(rawInput.thrust !== undefined ? Number(rawInput.thrust) : Math.max(0, forward), 0, 1.5),
            rollInput: strafe,
            yawInput: yaw,
            pitchInput: pitch,
            compressShield: primaryAction,
            releaseJump: secondaryAction,
            retuneDelta,
            togglePerspective,
            toggleComms
        };
    }

    /**
     * Zero-allocation per-frame camera transform update with flight acceleration + speed FOV scaling
     * and horizontal -> vertical PerspectiveCamera FOV conversion.
     */
    update(camera, targetObject, dt = 1 / 60, {
        speedRatio = 0,
        acceleration = null,
        instability = 0,
        budget = null
    } = {}) {
        if (!camera || !targetObject) return camera;
        const safeDt = clamp(Number(dt) || (1 / 60), 0.001, 0.05);

        const rawAccel = acceleration !== null && Number.isFinite(Number(acceleration))
            ? Number(acceleration)
            : (speedRatio - this._lastSpeedRatio) / safeDt;
        this._lastSpeedRatio = speedRatio;
        const accelNorm = clamp(rawAccel, -1.2, 1.8);
        this.smoothedAcceleration = THREE.MathUtils.lerp(this.smoothedAcceleration, accelNorm, Math.min(1, safeDt * 8));

        if (targetObject.position) {
            _targetWorldPos.copy(targetObject.position);
        } else {
            _targetWorldPos.set(0, 0, 0);
        }
        if (targetObject.quaternion) {
            _targetWorldQuat.copy(targetObject.quaternion);
        } else {
            _targetWorldQuat.identity();
        }

        const offsetTemplate = this.offsets[this.context][this.perspective];
        _eulerOffset.set(this.lookPitchOffset, this.lookYawOffset, 0, 'YXZ');
        _lookQuat.setFromEuler(_eulerOffset);

        if (this.context === 'flight') {
            // Ship local forward is +Z while Three.js PerspectiveCamera looks down -Z
            _forwardQuat.copy(_targetWorldQuat).multiply(_FLIP_Y_180);
            if (this.perspective === 'first_person') {
                _offsetVec.copy(offsetTemplate).applyQuaternion(_targetWorldQuat);
                _desiredPos.copy(_targetWorldPos).add(_offsetVec);
            } else {
                _offsetVec.copy(offsetTemplate).applyQuaternion(_lookQuat).applyQuaternion(_targetWorldQuat);
                _desiredPos.copy(_targetWorldPos).add(_offsetVec);
            }
        } else {
            _offsetVec.copy(offsetTemplate).applyQuaternion(_targetWorldQuat);
            _desiredPos.copy(_targetWorldPos).add(_offsetVec);
        }

        // Micro-shake proportional to instability when above 30 FPS
        const lowFps = budget?.tier === 'base_ops_only' || budget?.tier === 'emergency_survival';
        if (!lowFps && instability > 0.2 && this.context === 'flight') {
            const amp = (instability - 0.2) * 0.12;
            const phase = (typeof performance !== 'undefined' ? performance.now() : 0) * 0.017;
            _desiredPos.x += Math.sin(phase * 1.3) * amp;
            _desiredPos.y += Math.cos(phase * 1.7) * amp;
        }

        if (this.perspective === 'first_person') {
            // Rigid zero-lag cockpit / eye lock
            camera.position.copy(_desiredPos);
            if (this.context === 'flight') {
                camera.quaternion.copy(_forwardQuat).multiply(_lookQuat);
            } else {
                camera.quaternion.copy(_targetWorldQuat).multiply(_lookQuat);
            }
        } else {
            const posAlpha = 1 - Math.exp(-16 * safeDt);
            const rotAlpha = 1 - Math.exp(-14 * safeDt);
            camera.position.lerp(_desiredPos, posAlpha);
            if (this.context === 'flight') {
                _forwardQuat.multiply(_lookQuat);
                if (Math.abs(this.lookPitchOffset) < 0.01) {
                    _forwardQuat.multiply(_chaseTiltQuat);
                }
                camera.quaternion.slerp(_forwardQuat, rotAlpha);
            } else {
                camera.quaternion.slerp(_targetWorldQuat, rotAlpha);
            }
        }

        const effectiveBaseH = this.getEffectiveBaseFov();
        const flightDeltaH = (!lowFps && this.context === 'flight')
            ? clamp(speedRatio, 0, 1.2) * this.maxSpeedFovBoost + (this.smoothedAcceleration * this.maxAccelFovBoost * this.accelFovScale)
            : 0;
        const maxCeilingH = this.speciesLinkedFov ? Math.min(360, this.speciesMaxFov + 10) : 132;
        const minFloorH = this.speciesLinkedFov ? Math.max(55, this.speciesMinFov - 6) : 64;
        const targetH = clamp(effectiveBaseH + flightDeltaH, minFloorH, maxCeilingH);
        this.currentHorizontalFov = THREE.MathUtils.lerp(this.currentHorizontalFov || effectiveBaseH, targetH, 0.18);

        if (typeof camera.updateProjectionMatrix === 'function') {
            const aspect = Number.isFinite(camera.aspect) && camera.aspect > 0 ? camera.aspect : (16 / 9);
            const targetV = this.getEffectiveVerticalFov(aspect, this.currentHorizontalFov);
            this.currentVerticalFov = targetV;
            if (Math.abs((camera.fov || targetV) - targetV) > 0.05) {
                camera.fov = THREE.MathUtils.lerp(camera.fov || targetV, targetV, 0.25);
                camera.updateProjectionMatrix();
            }
        }
        return camera;
    }

    getState() {
        return {
            perspective: this.perspective,
            context: this.context,
            baseFov: this.baseFov,
            speciesId: this.speciesId,
            speciesBaseFov: this.speciesBaseFov,
            eyeCount: this.eyeCount,
            requiresPanoramic: this.requiresPanoramic,
            fovPercent: this.fovPercent,
            speciesLinkedFov: this.speciesLinkedFov,
            accelFovScale: this.accelFovScale,
            smoothedAcceleration: Number(this.smoothedAcceleration.toFixed(3)),
            effectiveFov: this.getEffectiveBaseFov(),
            currentHorizontalFov: Number(this.currentHorizontalFov.toFixed(2)),
            currentVerticalFov: Number(this.currentVerticalFov.toFixed(2)),
            lookYawOffset: this.lookYawOffset,
            lookPitchOffset: this.lookPitchOffset
        };
    }
}

function baseFpsSafe(val) {
    return Number.isFinite(val) ? val : 65;
}
