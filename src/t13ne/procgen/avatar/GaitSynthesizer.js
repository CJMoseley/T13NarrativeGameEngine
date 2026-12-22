import * as THREE from 'three';
import { solveTwoBoneIK, solveFABRIK } from '../animation/ConcurrentKinematicPhysicsEngine.js';

/**
 * @module Avatar/GaitSynthesizer
 * @description Handles procedural gaits for various body topologies.
 */
export class GaitSynthesizer {
    /**
     * @param {THREE.SkinnedMesh} mesh
     * @param {object} config
     */
    constructor(mesh, config = {}) {
        this.mesh = mesh;
        this.config = {
            speed: 1.0,
            amplitude: 1.0,
            frequency: 1.0,
            ...config
        };
    }

    /**
     * Updates bone rotations based on gait type and velocity.
     * @param {string} type - 'biped', 'quadruped', 'hexapod', 'centipede', 'radial'
     * @param {THREE.Vector3} velocity
     * @param {number} time
     */
    applyGait(type, velocity, time) {
        const speed = velocity.length();
        if (speed < 0.01) return;

        switch (type) {
            case 'centipede':
                this._centipedeGait(speed, time);
                break;
            case 'hexapod':
            case 'spider':
                this._tripodGait(speed, time);
                break;
            case 'radial':
                this._radialGait(speed, time);
                break;
            case 'quadruped':
                this._quadrupedGait(speed, time);
                break;
            case 'theropod':
                this._theropodGait(speed, time);
                break;
            case 'hopper':
                this._hopperGait(speed, time);
                break;
            case 'biped':
            case 'humanoid':
                this._bipedGait(speed, time);
                break;
            default:
                this._defaultGait(speed, time);
        }
    }

    _centipedeGait(speed, time) {
        const { amplitude, frequency } = this.config;
        const totalSpeed = speed * frequency;

        // Metachronal wave (ripple effect)
        this.mesh.skeleton.bones.forEach(bone => {
            if (bone.name.startsWith('leg_')) {
                const match = bone.name.match(/leg_(\d+)(l|r)/);
                if (match) {
                    const index = parseInt(match[1]);
                    const side = match[2];
                    const offset = index * 0.5 + (side === 'l' ? 0 : Math.PI);
                    bone.rotation.x = Math.sin(time * 5 * totalSpeed + offset) * 0.4 * amplitude;
                    bone.rotation.z = Math.cos(time * 5 * totalSpeed + offset) * 0.2 * (side === 'l' ? 1 : -1) * amplitude;
                }
            }
        });
    }

    _tripodGait(speed, time) {
        const { amplitude, frequency } = this.config;
        const totalSpeed = speed * frequency;

        // Arachnid/Hexapod tripod gait: 3 legs move together, then the other 3
        this.mesh.skeleton.bones.forEach(bone => {
            if (bone.name.startsWith('leg_')) {
                const match = bone.name.match(/leg_(\d+)(l|r)/);
                if (match) {
                    const index = parseInt(match[1]);
                    const side = match[2];
                    // Alternating groups
                    const group = (index + (side === 'l' ? 0 : 1)) % 2;
                    const offset = group * Math.PI;
                    bone.rotation.x = Math.sin(time * 8 * totalSpeed + offset) * 0.5 * amplitude;
                }
            }
        });
    }

    _radialGait(speed, time) {
        const { amplitude, frequency } = this.config;
        const totalSpeed = speed * frequency;

        // Pulsing movement
        this.mesh.skeleton.bones.forEach(bone => {
            if (bone.name.startsWith('arm_')) {
                const match = bone.name.match(/arm_(\d+)/);
                if (match) {
                    const index = parseInt(match[1]);
                    const offset = index * (Math.PI * 2 / 5);
                    bone.rotation.y = Math.sin(time * 3 * totalSpeed + offset) * 0.2 * amplitude;
                    bone.rotation.x = (Math.sin(time * 3 * totalSpeed) + 1) * 0.3 * amplitude;
                }
            }
        });
    }

    _bipedGait(speed, time) {
        const { amplitude, frequency } = this.config;
        const totalSpeed = speed * frequency;

        this.mesh.skeleton.bones.forEach(bone => {
            if (bone.name.startsWith('leg_')) {
                const offset = bone.name.includes('l') ? 0 : Math.PI;
                bone.rotation.x = Math.sin(time * 6 * totalSpeed + offset) * 0.6 * amplitude;
            }
            if (bone.name.startsWith('arm_')) {
                const offset = bone.name.includes('l') ? Math.PI : 0; // Arms swing opposite to legs
                bone.rotation.x = Math.sin(time * 6 * totalSpeed + offset) * 0.4 * amplitude;
            }
        });
    }

    _defaultGait(speed, time) {
        const { amplitude, frequency } = this.config;
        const totalSpeed = speed * frequency;

        this.mesh.skeleton.bones.forEach(bone => {
            if (bone.name.includes('leg') || bone.name.includes('arm')) {
                const offset = bone.name.includes('l') ? 0 : Math.PI;
                bone.rotation.x = Math.sin(time * 4 * totalSpeed + offset) * 0.3 * amplitude;
            }
        });
    }

    _quadrupedGait(speed, time) {
        const { amplitude, frequency } = this.config;
        const totalSpeed = speed * frequency;
        this.mesh.skeleton.bones.forEach(bone => {
            if (bone.name.startsWith('leg_')) {
                const isFront = bone.name.includes('front') || bone.name.includes('0');
                const isLeft = bone.name.includes('l');
                const offset = (isFront === isLeft) ? 0 : Math.PI;
                bone.rotation.x = Math.sin(time * 6 * totalSpeed + offset) * 0.5 * amplitude;
            }
        });
    }

    _theropodGait(speed, time) {
        const { amplitude, frequency } = this.config;
        const totalSpeed = speed * frequency;
        this.mesh.skeleton.bones.forEach(bone => {
            if (bone.name.startsWith('leg_')) {
                const offset = bone.name.includes('l') ? 0 : Math.PI;
                bone.rotation.x = Math.sin(time * 5.5 * totalSpeed + offset) * 0.65 * amplitude;
            } else if (bone.name.startsWith('tail_')) {
                bone.rotation.y = Math.sin(time * 5.5 * totalSpeed) * 0.25 * amplitude;
            }
        });
    }

    _hopperGait(speed, time) {
        const { amplitude, frequency } = this.config;
        const totalSpeed = speed * frequency;
        const hopPhase = Math.abs(Math.sin(time * 4 * totalSpeed));
        this.mesh.skeleton.bones.forEach(bone => {
            if (bone.name.startsWith('leg_')) {
                bone.rotation.x = -hopPhase * 0.8 * amplitude;
            }
        });
    }

    /**
     * Applies foot IK using Two-Bone IK or FABRIK with optional terrain heightfield.
     */
    applyFootIK(chains = [], terrainHeightFn = null) {
        return chains.map(chain => {
            if (chain.joints && chain.joints.length > 3) {
                return solveFABRIK(chain.joints, chain.targetPos, {
                    terrainHeightFn,
                    footClearance: chain.footClearance ?? 0.02
                });
            }
            const [r, m, e] = chain.joints || [chain.rootPos, chain.midPos, chain.endPos];
            const target = [...chain.targetPos];
            if (typeof terrainHeightFn === 'function') {
                const gy = terrainHeightFn(target[0], target[2]);
                if (Number.isFinite(gy)) target[1] = Math.max(target[1], gy + (chain.footClearance ?? 0.02));
            }
            return solveTwoBoneIK(r, m, e, target, chain.poleVector || [0, 0, 1]);
        });
    }
}
