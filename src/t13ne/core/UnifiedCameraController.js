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

function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
}

export class UnifiedCameraController {
    constructor({
        perspective = 'third_person',
        context = 'flight',
        baseFov = 68,
        maxSpeedFovBoost = 14,
        fovPercent = 100,
        speciesLinkedFov = true,
        speciesFovProfile = null
    } = {}) {
        this.perspective = CAMERA_PERSPECTIVES.includes(perspective) ? perspective : 'third_person';
        this.context = CAMERA_CONTEXTS.includes(context) ? context : 'flight';
        this.baseFov = Number.isFinite(baseFpsSafe(baseFov)) ? baseFov : 68;
        this.maxSpeedFovBoost = Number.isFinite(maxSpeedFovBoost) ? maxSpeedFovBoost : 14;
        this.fovPercent = clamp(Number.isFinite(Number(fovPercent)) ? Number(fovPercent) : 100, 70, 150);
        this.speciesLinkedFov = Boolean(speciesLinkedFov);
        this.speciesBaseFov = this.baseFov;
        this.speciesMinFov = 45;
        this.speciesMaxFov = 150;
        this.speciesId = 'SPECIES_HUMANS';

        // Player-relative free-look / head-turn offset shared cleanly between 1st and 3rd person
        this.lookYawOffset = 0;
        this.lookPitchOffset = 0;

        this.offsets = {
            flight: {
                first_person: new THREE.Vector3(0, 0.85, 1.35),
                third_person: new THREE.Vector3(0, 3.2, -16.0)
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
        if (Number.isFinite(Number(profile.defaultFov))) {
            this.speciesBaseFov = clamp(Number(profile.defaultFov), 45, 150);
        }
        if (Number.isFinite(Number(profile.minFov))) {
            this.speciesMinFov = clamp(Number(profile.minFov), 40, 140);
        }
        if (Number.isFinite(Number(profile.maxFov))) {
            this.speciesMaxFov = clamp(Number(profile.maxFov), this.speciesMinFov, 155);
        }
        if (Number.isFinite(Number(profile.eyeHeight))) {
            this.offsets.interior.first_person.y = clamp(Number(profile.eyeHeight), 0.9, 2.8);
        }
        return this.getEffectiveBaseFov();
    }

    setFovPercent(percent = 100) {
        this.fovPercent = clamp(Number(percent) || 100, 70, 150);
        return this.getEffectiveBaseFov();
    }

    setSpeciesLinkedFov(enabled = true) {
        this.speciesLinkedFov = Boolean(enabled);
        return this.getEffectiveBaseFov();
    }

    getEffectiveBaseFov() {
        const multiplier = this.fovPercent / 100;
        if (this.speciesLinkedFov) {
            return Number(clamp(this.speciesBaseFov * multiplier, this.speciesMinFov, this.speciesMaxFov).toFixed(2));
        }
        return Number(clamp(this.baseFov * multiplier, 45, 145).toFixed(2));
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
     * Zero-allocation per-frame camera transform update.
     */
    update(camera, targetObject, dt = 1 / 60, {
        speedRatio = 0,
        instability = 0,
        budget = null
    } = {}) {
        if (!camera || !targetObject) return camera;
        const safeDt = clamp(Number(dt) || (1 / 60), 0.001, 0.05);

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
        _offsetVec.copy(offsetTemplate).applyQuaternion(_targetWorldQuat);
        _desiredPos.copy(_targetWorldPos).add(_offsetVec);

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
            _eulerOffset.set(this.lookPitchOffset, this.lookYawOffset, 0, 'YXZ');
            _lookQuat.setFromEuler(_eulerOffset);
            camera.quaternion.copy(_targetWorldQuat).multiply(_lookQuat);
        } else {
            const posAlpha = 1 - Math.exp(-16 * safeDt);
            const rotAlpha = 1 - Math.exp(-14 * safeDt);
            camera.position.lerp(_desiredPos, posAlpha);
            camera.quaternion.slerp(_targetWorldQuat, rotAlpha);
        }

        if (typeof camera.updateProjectionMatrix === 'function') {
            const effectiveBase = this.getEffectiveBaseFov();
            const maxBoosted = Math.min(155, this.speciesMaxFov + 8);
            const targetFov = lowFps
                ? effectiveBase
                : clamp(effectiveBase + clamp(speedRatio, 0, 1.2) * this.maxSpeedFovBoost, 45, maxBoosted);
            if (Math.abs((camera.fov || effectiveBase) - targetFov) > 0.05) {
                camera.fov = THREE.MathUtils.lerp(camera.fov || effectiveBase, targetFov, 0.15);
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
            fovPercent: this.fovPercent,
            speciesLinkedFov: this.speciesLinkedFov,
            effectiveFov: this.getEffectiveBaseFov(),
            lookYawOffset: this.lookYawOffset,
            lookPitchOffset: this.lookPitchOffset
        };
    }
}

function baseFpsSafe(val) {
    return Number.isFinite(val) ? val : 65;
}
