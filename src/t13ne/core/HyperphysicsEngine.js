import Logger from './Logger.js';
import { consonance } from '../modules/minigames/adapters/wormhole/wormholeCourse.js';
import { applyPhysicalValueTest } from '../modules/mechanics/PhysicalValueTest.js';

function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
}

function listShipComponents(ship) {
    if (!ship || !ship.components) return [];
    if (Array.isArray(ship.components)) return ship.components;
    if (ship.components instanceof Map) return [...ship.components.values()];
    if (typeof ship.components === 'object') return Object.values(ship.components);
    return [];
}

/**
 * Hyperphysics Engine
 *
 * Bridges modular ship component frequencies, dark-energy vortex generators,
 * harmonic resonance/instability, shield surface physics, and calibrated T13
 * PhysicalValueTest / Annex outcomes directly into live PhysX rigid-body forces,
 * torques, damping, and materials.
 */
export class HyperphysicsEngine {
    constructor(physicsEngine = null) {
        const funcName = 'HyperphysicsEngine.constructor';
        Logger.start(funcName);
        this.physicsEngine = physicsEngine;
        this.hyperphysicsProperties = new Map();
        Logger.end(funcName);
    }

    /**
     * Registers a component's hyperphysics properties with the engine.
     * @param {string} componentId
     * @param {object} properties
     */
    registerComponent(componentId, properties) {
        const funcName = 'HyperphysicsEngine.registerComponent';
        Logger.start(funcName);
        if (componentId && properties) {
            this.hyperphysicsProperties.set(componentId, properties);
        }
        Logger.end(funcName);
    }

    /**
     * Unregisters a component, removing its properties from the simulation.
     * @param {string} componentId
     */
    unregisterComponent(componentId) {
        const funcName = 'HyperphysicsEngine.unregisterComponent';
        Logger.start(funcName);
        this.hyperphysicsProperties.delete(componentId);
        Logger.end(funcName);
    }

    /**
     * Calculates the ship's live hyperphysical state from its modular components
     * and current wormhole/realspace environment context.
     *
     * @param {object} ship
     * @param {object|null} [environmentContext=null]
     * @returns {object}
     */
    calculateShipState(ship, environmentContext = null) {
        const funcName = 'HyperphysicsEngine.calculateShipState';
        Logger.start(funcName);

        const components = listShipComponents(ship);
        const componentFrequencies = [];
        let resonance_stress = 0.0;
        let staticFriction = 0.42;
        let dynamicFriction = 0.32;
        let elasticity = 0.22;
        let linearDamping = 0.04;
        let angularDamping = 0.08;
        let tachyon_cross_section = 0.0;
        let vortexGeneratorPower = 0.0;

        for (let i = 0; i < components.length; i++) {
            const comp = components[i];
            const compId = comp?.instanceID || comp?.id || `comp-${i}`;
            const def = comp?.definition || comp || {};
            const regProps = this.hyperphysicsProperties.get(compId);
            const props = regProps || def.hyperphysics_interactions || comp?.hyperphysics_interactions || {};

            if (props.tachyon_beam_interaction) {
                tachyon_cross_section += props.tachyon_beam_interaction.cross_section || 0;
            }
            if (Number.isFinite(props.shield_friction)) {
                staticFriction += (props.shield_friction - 0.5) * 0.4;
                dynamicFriction += (props.shield_friction - 0.5) * 0.35;
            }
            if (Number.isFinite(props.elasticity)) {
                elasticity = (elasticity + props.elasticity) * 0.5;
            }
            if (Number.isFinite(props.linear_damping)) {
                linearDamping += props.linear_damping;
            }
            if (Number.isFinite(props.angular_damping)) {
                angularDamping += props.angular_damping;
            }

            const power = Number.isFinite(comp?.power)
                ? comp.power
                : Number.isFinite(def.power)
                    ? def.power
                    : Number.isFinite(props.vortexPower)
                        ? props.vortexPower
                        : 1.0;

            const typeLabel = String(def.type || comp?.type || def.name || '').toLowerCase();
            if (typeLabel.includes('vortex') || typeLabel.includes('dark') || typeLabel.includes('engine') || props.vortexPower) {
                vortexGeneratorPower += Math.max(0, power);
            }

            const freq = Number.isFinite(def.frequency_characteristics?.base_frequency_hz)
                ? def.frequency_characteristics.base_frequency_hz
                : Number.isFinite(comp?.frequencyHz)
                    ? comp.frequencyHz
                    : Number.isFinite(props.frequencyHz)
                        ? props.frequencyHz
                        : null;

            if (freq && freq > 0) {
                const amplitude = Number.isFinite(def.frequency_characteristics?.amplitude)
                    ? def.frequency_characteristics.amplitude
                    : Number.isFinite(comp?.amplitude)
                        ? comp.amplitude
                        : 0.4 + Math.min(1.5, power * 0.25);
                const harmonicOrder = Number.isInteger(def.frequency_characteristics?.harmonicOrder)
                    ? def.frequency_characteristics.harmonicOrder
                    : (i % 5) + 1;

                componentFrequencies.push({
                    id: compId,
                    type: def.type || comp?.type || 'component',
                    frequency: freq,
                    amplitude,
                    power,
                    harmonicOrder
                });
                resonance_stress += (freq / 1000) * 0.2;
            }
        }

        // Also incorporate any registered properties not attached directly to ship.components
        for (const [compId, props] of this.hyperphysicsProperties.entries()) {
            const alreadySeen = componentFrequencies.some(f => f.id === compId) ||
                components.some(c => (c?.instanceID || c?.id) === compId);
            if (alreadySeen) continue;
            if (props.tachyon_beam_interaction) {
                tachyon_cross_section += props.tachyon_beam_interaction.cross_section || 0;
            }
            if (Number.isFinite(props.frequencyHz) && props.frequencyHz > 0) {
                componentFrequencies.push({
                    id: compId,
                    type: 'registered',
                    frequency: props.frequencyHz,
                    amplitude: Number.isFinite(props.amplitude) ? props.amplitude : 0.4,
                    power: Number.isFinite(props.power) ? props.power : 1.0,
                    harmonicOrder: 1
                });
                resonance_stress += (props.frequencyHz / 1000) * 0.2;
            }
        }

        const dominantFrequency = componentFrequencies.length > 0
            ? componentFrequencies.reduce((best, cur) => (cur.power * cur.amplitude > best.power * best.amplitude ? cur : best), componentFrequencies[0]).frequency
            : (ship?.currentTuning?.frequency || 440);

        // Harmonic consonance against current wormhole key/mode segment
        let harmonicConsonance = 1.0;
        const tuningRatio = environmentContext?.tuning || ship?.currentTuning?.ratio || [1, 1];
        const segRoot = environmentContext?.segmentRoot || environmentContext?.root || [1, 1];
        try {
            harmonicConsonance = consonance(tuningRatio, segRoot);
        } catch {
            harmonicConsonance = 0.75;
        }
        if (environmentContext?.inMode === false) {
            harmonicConsonance *= 0.7;
        }

        const envInstability = clamp(Number(environmentContext?.instability) || 0, 0, 1);
        resonance_stress = resonance_stress * (1.2 - harmonicConsonance * 0.5) + envInstability * 0.65;

        // Lane surface interaction ('solid' spine, 'fast', 'slow', 'unsolid')
        const laneSurface = environmentContext?.lane?.surface || 'solid';
        if (laneSurface === 'fast') {
            staticFriction *= 0.45;
            dynamicFriction *= 0.4;
            linearDamping = Math.max(0.01, linearDamping * 0.5);
        } else if (laneSurface === 'slow') {
            staticFriction = clamp(staticFriction * 1.65, 0.05, 1.5);
            dynamicFriction = clamp(dynamicFriction * 1.75, 0.05, 1.5);
            linearDamping += 0.12;
        } else if (laneSurface === 'unsolid') {
            staticFriction = 0.03;
            dynamicFriction = 0.02;
            elasticity = Math.min(0.95, elasticity + 0.35);
        }

        // Vibration-induced ship-local drag/thrust vs world-space wall reaction
        const forwardThrustBias = (harmonicConsonance - 0.5) * (18.0 + vortexGeneratorPower * 4.0);
        const lateralJitter = resonance_stress > 0.15
            ? Math.sin((dominantFrequency / 100) + envInstability * 3.14) * resonance_stress * 3.5
            : 0;
        const externalReaction = environmentContext?.wallReactionForce || { x: 0, y: 0, z: 0 };

        // Ship-local force & torque (rotated cleanly by body quaternion in applyHyperphysics)
        const resonance_force = {
            x: lateralJitter,
            y: 0,
            z: forwardThrustBias
        };
        const external_world_force = {
            x: Number(externalReaction.x) || 0,
            y: Number(externalReaction.y) || 0,
            z: Number(externalReaction.z) || 0
        };
        const resonance_torque = {
            x: 0,
            y: 0,
            z: envInstability * (harmonicConsonance < 0.6 ? -1.5 : 0.4)
        };

        // Calibrated T13 PhysicalValueTest + Annex modifier support
        let physicalValueTest = environmentContext?.physicalValueTest || ship?.pendingPhysicalTest || null;
        if (physicalValueTest) {
            const annexBonus = Number.isFinite(ship?.annexBonus) ? Math.max(0, ship.annexBonus) : 0;
            const rawContrib = Array.isArray(physicalValueTest.contributions) ? [...physicalValueTest.contributions] : [0];
            if (annexBonus > 0) rawContrib.push(annexBonus);
            physicalValueTest = {
                ...physicalValueTest,
                contributions: rawContrib
            };
        }

        const state = {
            componentFrequencies,
            dominantFrequency,
            vortex_generator_power: vortexGeneratorPower,
            harmonic_consonance: harmonicConsonance,
            resonance_stress,
            tachyon_cross_section,
            shield_friction: {
                staticFriction: clamp(staticFriction, 0.01, 2.0),
                dynamicFriction: clamp(dynamicFriction, 0.01, 2.0)
            },
            elasticity: clamp(elasticity, 0.05, 0.95),
            linear_damping: clamp(linearDamping, 0.005, 0.95),
            angular_damping: clamp(angularDamping, 0.005, 0.95),
            resonance_force,
            external_world_force,
            resonance_torque,
            physicalValueTest,
            is_visible_to_tachyon_scanners: tachyon_cross_section < 0.5
        };
        Logger.end(funcName, state);
        return state;
    }

    /**
     * Computes hyperphysical state and actively mutates the coupled physics engine.
     *
     * @param {object} ship
     * @param {object|null} [environmentContext=null]
     * @returns {object} Computed hyperphysical state plus application outcome.
     */
    updatePhysics(ship, environmentContext = null) {
        const funcName = 'HyperphysicsEngine.updatePhysics';
        Logger.start(funcName);
        const state = this.calculateShipState(ship, environmentContext);

        let physicalValueTestResult = null;
        if (this.physicsEngine) {
            if (typeof this.physicsEngine.applyHyperphysics === 'function') {
                const outcome = this.physicsEngine.applyHyperphysics(ship, state);
                physicalValueTestResult = outcome?.physicalValueTestResult || null;
            } else {
                const mesh = ship?.physicsBody || ship?.mesh;
                if (mesh && this.physicsEngine.bodies?.has?.(mesh)) {
                    if (typeof this.physicsEngine.setBodyMaterial === 'function') {
                        this.physicsEngine.setBodyMaterial(mesh, {
                            ...state.shield_friction,
                            restitution: state.elasticity
                        });
                    }
                    if (typeof this.physicsEngine.setDamping === 'function') {
                        this.physicsEngine.setDamping(mesh, state.linear_damping, state.angular_damping);
                    }
                    const entry = this.physicsEngine.bodies.get(mesh);
                    if (entry && !entry.isStatic) {
                        if (typeof this.physicsEngine.applyLocalForce === 'function') {
                            this.physicsEngine.applyLocalForce(mesh, state.resonance_force);
                        } else if (typeof this.physicsEngine.applyForce === 'function') {
                            this.physicsEngine.applyForce(mesh, state.resonance_force);
                        }
                        if (state.external_world_force && typeof this.physicsEngine.applyForce === 'function') {
                            const ew = state.external_world_force;
                            if (ew.x !== 0 || ew.y !== 0 || ew.z !== 0) {
                                this.physicsEngine.applyForce(mesh, ew);
                            }
                        }
                        if (typeof this.physicsEngine.applyLocalTorque === 'function') {
                            this.physicsEngine.applyLocalTorque(mesh, state.resonance_torque);
                        } else if (typeof this.physicsEngine.applyTorque === 'function') {
                            this.physicsEngine.applyTorque(mesh, state.resonance_torque);
                        }
                        if (state.physicalValueTest) {
                            physicalValueTestResult = applyPhysicalValueTest({
                                ...state.physicalValueTest,
                                target: mesh,
                                physics: this.physicsEngine
                            });
                        }
                    }
                }
            }
        }

        if (ship) {
            ship.hyperphysicsState = {
                ...state,
                physicalValueTestResult
            };
        }
        Logger.end(funcName);
        return { ...state, physicalValueTestResult };
    }
}
