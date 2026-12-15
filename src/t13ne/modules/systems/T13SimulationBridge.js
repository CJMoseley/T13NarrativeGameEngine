/**
 * @module Modules/Systems/T13SimulationBridge
 * @description Pure, deterministic, zero-DOM simulation bridge (Workstream D3).
 * Translates physics impulse, thermal load, and harmonic dissonance into canonical
 * T13 Stakes, WOUND_LEVELS (1-6), Freshness states, and Boon-Die-bound Stress,
 * emitting typed cues onto T13CueBus with zero hp/maxHp leakage.
 */

import T13Boons from '../mechanics/t13ne-boon.js';
import { applyCompositeWound } from '../mechanics/T13CompositeDescendant.js';
import {
    STAKES_RULES,
    WOUND_FRESHNESS_STATES,
    WOUND_LEVELS
} from './T13SessionRules.js';
import { T13CueBus } from './T13CueBus.js';

export const SIMULATION_STAKES_TIERS = Object.freeze([
    { minIntensity: 0.0, stakes: 'Test' },
    { minIntensity: 0.2, stakes: 'Low' },
    { minIntensity: 0.4, stakes: 'Medium' },
    { minIntensity: 0.6, stakes: 'High' },
    { minIntensity: 0.8, stakes: 'Extreme' },
    { minIntensity: 0.95, stakes: 'Ordeal' }
]);

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function clampWoundLevel(level) {
    return clamp(Math.trunc(Number(level) || 1), 1, 6);
}

function resolveStakesFromIntensity(intensity) {
    const norm = clamp(Number(intensity) || 0, 0, 1.5);
    let resolved = 'Test';
    for (const tier of SIMULATION_STAKES_TIERS) {
        if (norm >= tier.minIntensity) {
            resolved = tier.stakes;
        }
    }
    const rule = STAKES_RULES[resolved] || null;
    return {
        stakes: resolved,
        stakesRule: rule ? { ...rule } : null
    };
}

function resolveWoundLevelFromIntensity(intensity) {
    const norm = clamp(Number(intensity) || 0, 0, 1.5);
    if (norm >= 0.95) return 6; // Carnage
    if (norm >= 0.80) return 5; // Mortal
    if (norm >= 0.62) return 4; // Crippling
    if (norm >= 0.45) return 3; // Maiming
    if (norm >= 0.25) return 2; // Flesh
    return 1;                   // Distract
}

function computeBoonDieStress(intensity, boonDie = 1) {
    const die = Math.max(0, Math.trunc(Number(boonDie) || 0));
    const boonValue = die > 0 ? Number(T13Boons.getBoonValue(die)) || 1 : 1;
    const rawStress = Math.max(1, Math.round((clamp(Number(intensity) || 0, 0.05, 1.5) * 10) / Math.max(1, Math.sqrt(boonValue))));
    return {
        boonDie: die,
        boonValue,
        stress: clamp(rawStress, 1, 13)
    };
}

function buildCanonicalWoundSpec({
    level,
    freshness = 'Fresh',
    suit = 'Spades',
    source = 'simulation',
    stakes = 'Low',
    stress = 1,
    boonDie = 1,
    componentId = null,
    targetId = null
}) {
    const lvl = clampWoundLevel(level);
    const canon = WOUND_LEVELS[lvl] || WOUND_LEVELS[1];
    const validFreshness = WOUND_FRESHNESS_STATES.includes(freshness) ? freshness : 'Fresh';
    return {
        level: lvl,
        levelName: canon.name,
        pips: canon.basePips,
        minPips: canon.minPips,
        freshness: validFreshness,
        suit,
        source,
        stakes,
        stress,
        boonDie,
        componentId,
        targetId
    };
}

export class T13SimulationBridge {
    constructor({ cueBus = null } = {}) {
        this.cueBus = cueBus instanceof T13CueBus ? cueBus : new T13CueBus();
    }

    /**
     * Translates a physics collision / impulse event into canonical T13 Stakes,
     * WOUND_LEVELS (1-6), Freshness, and Boon-Die-bound Stress.
     */
    translateImpulse({
        impulse = 0,
        mass = 1,
        shieldAbsorption = 0,
        targetId = 'ship',
        componentId = null,
        boonDie = 1,
        freshness = 'Fresh'
    } = {}) {
        const effMass = Math.max(0.1, Number(mass) || 1);
        const absImpulse = Math.max(0, Number(impulse) || 0);
        const absorption = clamp(Number(shieldAbsorption) || 0, 0, 0.95);
        const netImpulse = absImpulse * (1 - absorption);
        const intensity = clamp(netImpulse / (effMass * 25), 0, 1.25);

        const { stakes, stakesRule } = resolveStakesFromIntensity(intensity);
        const level = resolveWoundLevelFromIntensity(intensity);
        const stressInfo = computeBoonDieStress(intensity, boonDie);
        const wound = buildCanonicalWoundSpec({
            level,
            freshness,
            suit: 'Spades',
            source: 'physics_impulse',
            stakes,
            stress: stressInfo.stress,
            boonDie: stressInfo.boonDie,
            componentId,
            targetId
        });

        const payload = {
            channel: 'impulse',
            targetId,
            componentId,
            intensity: Number(intensity.toFixed(4)),
            stakes,
            stakesRule,
            wound,
            stress: stressInfo.stress,
            boonDie: stressInfo.boonDie,
            boonValue: stressInfo.boonValue
        };

        this.cueBus.emit('WOUND_INFLICTED', payload, { bridge: 'T13SimulationBridge', channel: 'impulse' });
        return payload;
    }

    /**
     * Translates thermal load into canonical T13 Stakes, WOUND_LEVELS (1-6),
     * Freshness (overheating can escalate to Re-opened or Festering), and Stress.
     */
    translateThermalLoad({
        thermalLoad = 0,
        coolingCapacity = 100,
        targetId = 'ship',
        componentId = null,
        boonDie = 1
    } = {}) {
        const cap = Math.max(1, Number(coolingCapacity) || 100);
        const load = Math.max(0, Number(thermalLoad) || 0);
        const ratio = load / cap;
        const intensity = clamp(ratio - 0.35, 0, 1.25);

        const { stakes, stakesRule } = resolveStakesFromIntensity(intensity);
        const level = resolveWoundLevelFromIntensity(intensity);
        const freshness = ratio >= 1.2 ? 'Festering' : ratio >= 0.95 ? 'Re-opened' : 'Fresh';
        const stressInfo = computeBoonDieStress(intensity, boonDie);

        const wound = buildCanonicalWoundSpec({
            level,
            freshness,
            suit: 'Diamonds',
            source: 'thermal_load',
            stakes,
            stress: stressInfo.stress,
            boonDie: stressInfo.boonDie,
            componentId,
            targetId
        });

        const payload = {
            channel: 'thermal',
            targetId,
            componentId,
            thermalRatio: Number(ratio.toFixed(4)),
            intensity: Number(intensity.toFixed(4)),
            stakes,
            stakesRule,
            wound,
            stress: stressInfo.stress,
            boonDie: stressInfo.boonDie,
            boonValue: stressInfo.boonValue
        };

        this.cueBus.emit('WOUND_INFLICTED', payload, { bridge: 'T13SimulationBridge', channel: 'thermal' });
        if (ratio >= 1.0) {
            this.cueBus.emit('ATMOSPHERE_SHIFT', {
                targetId,
                componentId,
                reason: 'thermal_overload',
                stakes,
                stress: stressInfo.stress
            }, { bridge: 'T13SimulationBridge', channel: 'thermal' });
        }
        return payload;
    }

    /**
     * Translates harmonic dissonance into canonical T13 Stakes, WOUND_LEVELS (1-6),
     * Freshness, Boon-Die-bound Stress, and Hitch/Atmosphere cues.
     */
    translateHarmonicDissonance({
        dissonance = 0,
        frequencyDeltaHz = 0,
        subharmonicRatio = 1.0,
        targetId = 'ship',
        componentId = null,
        boonDie = 1
    } = {}) {
        const diss = clamp(Number(dissonance) || 0, 0, 1.5);
        const freqFactor = clamp(Math.abs(Number(frequencyDeltaHz) || 0) / 220, 0, 0.5);
        const ratioDrift = Math.abs((Number(subharmonicRatio) || 1.0) - 1.0);
        const intensity = clamp(diss + freqFactor * 0.5 + ratioDrift * 0.4, 0, 1.25);

        const { stakes, stakesRule } = resolveStakesFromIntensity(intensity);
        const level = resolveWoundLevelFromIntensity(intensity);
        const stressInfo = computeBoonDieStress(intensity, boonDie);

        const wound = buildCanonicalWoundSpec({
            level,
            freshness: intensity >= 0.85 ? 'Re-opened' : 'Fresh',
            suit: 'Clubs',
            source: 'harmonic_dissonance',
            stakes,
            stress: stressInfo.stress,
            boonDie: stressInfo.boonDie,
            componentId,
            targetId
        });

        const payload = {
            channel: 'harmonic',
            targetId,
            componentId,
            dissonance: Number(diss.toFixed(4)),
            intensity: Number(intensity.toFixed(4)),
            stakes,
            stakesRule,
            wound,
            stress: stressInfo.stress,
            boonDie: stressInfo.boonDie,
            boonValue: stressInfo.boonValue
        };

        this.cueBus.emit('WOUND_INFLICTED', payload, { bridge: 'T13SimulationBridge', channel: 'harmonic' });
        if (intensity >= 0.6) {
            this.cueBus.emit('HITCH_TRIGGERED', {
                targetId,
                componentId,
                reason: 'harmonic_dissonance',
                stakes,
                stress: stressInfo.stress
            }, { bridge: 'T13SimulationBridge', channel: 'harmonic' });
        }
        return payload;
    }

    /**
     * Dispatches a simulation event, translates it, and optionally applies the resulting
     * canonical wound to a T13CompositeDescendant target.
     */
    applySimulationEvent(event = {}, compositeTarget = null) {
        const type = String(event.type || 'impulse').toLowerCase();
        let result;
        if (type === 'thermal' || type === 'thermal_load') {
            result = this.translateThermalLoad(event);
        } else if (type === 'harmonic' || type === 'harmonic_dissonance') {
            result = this.translateHarmonicDissonance(event);
        } else {
            result = this.translateImpulse(event);
        }

        if (compositeTarget && typeof compositeTarget === 'object') {
            const targetNodeId = result.componentId || compositeTarget.id || compositeTarget.instanceID;
            const woundResult = applyCompositeWound(compositeTarget, targetNodeId, result.wound);
            result.compositeResult = woundResult;
            if (woundResult?.disabled) {
                this.cueBus.emit('COMPONENT_DISABLED', {
                    targetId: result.targetId,
                    componentId: targetNodeId,
                    woundLevel: result.wound.level,
                    freshness: result.wound.freshness,
                    stakes: result.stakes
                }, { bridge: 'T13SimulationBridge', channel: result.channel });
            }
        }

        return result;
    }
}

export function createSimulationBridge(options = {}) {
    return new T13SimulationBridge(options);
}

export default {
    SIMULATION_STAKES_TIERS,
    T13SimulationBridge,
    createSimulationBridge
};
