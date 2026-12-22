/**
 * @module Procgen/Culture/ColonialDriftSimulation
 * @description Part 4: Colonial Divergence, Cultural Drift & Galactic History Simulation.
 * Implements Coupled Cultural State Vectors (T(t), H(t), A(t)), Founder-Effect Snapshots
 * with transit lag tau & Archaic Preservation, Indigenous Substrate & Absorbed-Colony
 * convex blending, Post-Contact Convergence & Trade-Lingua Persistence, and
 * Event-Driven Galactic Scaling with seed + delta reconstruction.
 */

import defaultDriftParams from '../../data/procgen/cultural-drift-params.json' with { type: 'json' };
import ProcGen from '../ProcGen.js';
import T13Boons from '../../modules/mechanics/t13ne-boon.js';
import { computeCanonicalGeometry, getCanonicalKey } from '../../modules/mechanics/T13GeometryRuntime.js';
import T13Tapestry, { MutableTapestryGraph } from '../../modules/world/T13Tapestry.js';
import { createT13Pact, advancePactSocialAge } from '../../modules/mechanics/T13PactSocialAges.js';
import { FACET_NAMES, normalizeFacetBoons } from './CultureProfile.js';

export const DOMAIN_BANDS = Object.freeze([
    'surface_environmental',
    'institutional_legal',
    'imported_immigrant'
]);

const DEFAULT_BAND_TRAITS = Object.freeze({
    surface_environmental: ['diet_idiom', 'climate_architecture', 'slang_cadence', 'fauna_metaphor'],
    institutional_legal: ['property_compact', 'pact_buy_in_law', 'core_syntax', 'rank_protocol'],
    imported_immigrant: ['enclave_craft', 'pilgrim_liturgy', 'diaspora_idiom']
});

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
}

function buildCanonicalPairsMap() {
    const pairs = {};
    for (const row of T13Tapestry.defaultStatblock.Stats) {
        const fA = FACET_NAMES[row.Facet];
        const fB = FACET_NAMES[row.Antifacet];
        if (fA && fB) {
            pairs[fA] = fB;
            pairs[fB] = fA;
        }
    }
    return pairs;
}

function computeHarmonicVector(speciesFormalName, polityName, activeAgeTitle) {
    const input = `${speciesFormalName || 'Species'} ${polityName || 'Polity'} ${activeAgeTitle || ''}`.trim();
    const geo = computeCanonicalGeometry(input);
    const keyInfo = getCanonicalKey(geo?.GeoHarmonics?.key ?? 0)?.Key || {};
    const primary = Number(geo?.GeometryNumber) || 1;
    return {
        primaryGeometry: primary,
        symmetryOrder: Math.max(2, (primary % 8) + 2),
        aspectRatio: Number((1.0 + ((primary % 5) * 0.15)).toFixed(3)),
        keyNote: keyInfo.Key || 'C',
        keyFrequency: Number(keyInfo.Frequency) || 440,
        harmonicTones: [...(geo?.GeoHarmonics?.Harmonic || [primary])],
        dissonantTones: [...(geo?.GeoHarmonics?.Dissonant || [])],
        perfectHarmonic: geo?.GeoHarmonics?.Perfect ?? primary,
        nemesisHarmonic: geo?.GeoHarmonics?.Nemesis ?? ((primary + 6) % 13 || 1),
        motifMode: keyInfo.Mode || 'Ionian'
    };
}

/**
 * 4.1 Creates a Coupled Cultural State Vector (T(t), H(t), A(t)).
 */
export function createCulturalStateVector(spec = {}) {
    const id = String(spec.id ?? spec.name ?? 'polity-1');
    const name = String(spec.name ?? id);
    const seed = String(spec.seed ?? id);
    const params = spec.params || defaultDriftParams;
    const timestamp = Number(spec.timestamp ?? 0);
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(seed, 'cultural-state'));

    // T(t): Tapestry Vector with all 24 canonical Facets + MutableTapestryGraph
    const rawBoons = normalizeFacetBoons(spec.facets || {});
    const boons = {};
    const potency = {};
    for (const f of FACET_NAMES) {
        const b = Number.isFinite(rawBoons[f]) ? rawBoons[f] : 13;
        boons[f] = b;
        potency[f] = T13Tapestry.getSwayPotency(b);
    }
    const polarities = {};
    FACET_NAMES.forEach((f, idx) => { polarities[f] = idx % 2 === 0; });
    const graph = new MutableTapestryGraph(buildCanonicalPairsMap(), polarities);

    // H(t): Gematria / Harmonic Vector
    const H = computeHarmonicVector(spec.speciesFormalName || spec.species || 'Human', name, spec.activeAgeTitle || '');

    // A(t): Artifact & Language Feature Vector across 3 inertia bands
    const A = {
        surface_environmental: {},
        institutional_legal: {},
        imported_immigrant: {}
    };

    for (const band of DOMAIN_BANDS) {
        const bandCfg = params.domainBands[band];
        const customTraits = spec.traits?.[band] || {};
        for (const traitId of DEFAULT_BAND_TRAITS[band]) {
            const override = customTraits[traitId];
            A[band][traitId] = {
                id: traitId,
                label: traitId.replace(/_/g, ' '),
                band,
                weight: Number(clamp(override?.weight ?? (0.3 + prng.nextDouble() * 0.5), 0, 1).toFixed(4)),
                vintageTime: override?.vintageTime ?? timestamp,
                inertia: clamp(override?.inertia ?? bandCfg.defaultInertia, 0.01, 0.99),
                originPolityId: override?.originPolityId ?? id,
                isHighSignalIdentity: override?.isHighSignalIdentity ?? (traitId === 'core_syntax' || traitId === 'pilgrim_liturgy')
            };
        }
        for (const [k, v] of Object.entries(customTraits)) {
            if (!A[band][k]) {
                A[band][k] = {
                    id: k,
                    label: v.label || k.replace(/_/g, ' '),
                    band,
                    weight: Number(clamp(v.weight ?? 0.5, 0, 1).toFixed(4)),
                    vintageTime: v.vintageTime ?? timestamp,
                    inertia: clamp(v.inertia ?? bandCfg.defaultInertia, 0.01, 0.99),
                    originPolityId: v.originPolityId ?? id,
                    isHighSignalIdentity: Boolean(v.isHighSignalIdentity)
                };
            }
        }
    }

    return {
        id,
        name,
        seed,
        speciesFormalName: spec.speciesFormalName || spec.species || 'Human',
        timestamp,
        transitLagTau: Number(spec.transitLagTau ?? 0),
        populationCount: Math.max(1, Number(spec.populationCount ?? 100000)),
        pactBoon: Number(spec.pactBoon ?? 15),
        tradeLingua: spec.tradeLingua || id,
        technicalStandard: spec.technicalStandard || id,
        isFractured: Boolean(spec.isFractured),
        creolizedTraits: [],
        T: {
            boons,
            potency,
            facetGraph: graph.facetGraph,
            polarities: graph.polarities
        },
        H,
        A
    };
}

/**
 * Measures L2 cultural distance between two CulturalStateVectors (optionally restricted to one band).
 */
export function measureCulturalDistance(stateA, stateB, band = null) {
    const bands = band ? [band] : DOMAIN_BANDS;
    let sumSq = 0;
    for (const b of bands) {
        const keys = new Set([...Object.keys(stateA?.A?.[b] || {}), ...Object.keys(stateB?.A?.[b] || {})]);
        for (const k of keys) {
            const wa = stateA?.A?.[b]?.[k]?.weight ?? 0;
            const wb = stateB?.A?.[b]?.[k]?.weight ?? 0;
            const d = wa - wb;
            sumSq += d * d;
        }
    }
    return Number(Math.sqrt(sumSq).toFixed(6));
}

/**
 * 4.2 Founder-Effect Snapshot: A_colony(t0) = A_parent(t0) + epsilon_sample.
 */
export function createFounderColonySnapshot(parentState, {
    colonyId,
    colonyName,
    timestamp = 0,
    transitLagTau = 1.0,
    founderCohort = 'frontier_minority',
    populationCount = 50000,
    seed = null
} = {}) {
    const clone = structuredClone(parentState);
    const cId = String(colonyId || `${parentState.id}-col-${timestamp}`);
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(String(seed ?? cId), `founder:${founderCohort}`));

    for (const band of DOMAIN_BANDS) {
        for (const trait of Object.values(clone.A[band])) {
            const epsilonSample = (prng.nextDouble() * 2 - 1) * 0.08 * (1 - trait.inertia * 0.5);
            trait.weight = Number(clamp(trait.weight + epsilonSample, 0, 1).toFixed(4));
            trait.vintageTime = timestamp;
        }
    }

    clone.id = cId;
    clone.name = colonyName || cId;
    clone.seed = String(seed ?? cId);
    clone.timestamp = timestamp;
    clone.transitLagTau = Math.max(0, Number(transitLagTau) || 0);
    clone.populationCount = populationCount;
    clone.parentPolityId = parentState.id;
    clone.t0Snapshot = structuredClone(clone.A);
    return clone;
}

/**
 * 4.2 Internal Drift with Archaic Preservation under transit lag tau & MutableTapestryGraph Age transitions.
 */
export function stepInternalCulturalDrift(state, {
    deltaTime = 1,
    eventType = 'EPOCH_DRIFT',
    newSocialAge = null,
    requirementVector = null,
    seed = null,
    params = defaultDriftParams
} = {}) {
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(String(seed ?? state.seed), `${eventType}:${state.timestamp}:${deltaTime}`));
    const lag = Math.max(0, Number(state.transitLagTau) || 0);
    const lagDamping = 1 / (1 + lag * params.archaicPreservation.lagDampingCoeff);

    for (const band of DOMAIN_BANDS) {
        const bandCfg = params.domainBands[band];
        for (const trait of Object.values(state.A[band])) {
            const isHighInertia = band === 'institutional_legal' || trait.inertia >= 0.7;
            const effectiveLagFactor = isHighInertia ? lagDamping : 1.0;
            const mutRate = (1 - trait.inertia) * bandCfg.driftRate * effectiveLagFactor * Math.max(0.25, deltaTime);
            let delta = (prng.nextDouble() * 2 - 1) * mutRate;

            if (band === 'surface_environmental' && requirementVector) {
                const g = Number(requirementVector.surface_gravity_g) || 1.0;
                delta += (g > 1.3 ? 0.04 : -0.02) * (1 - trait.inertia);
            }
            trait.weight = Number(clamp(trait.weight + delta, 0, 1).toFixed(4));
            if (!isHighInertia || lag === 0) {
                trait.vintageTime = state.timestamp + deltaTime;
            }
        }
    }

    if (newSocialAge || eventType === 'AGE_TRANSITION') {
        const graph = new MutableTapestryGraph(state.T.facetGraph, state.T.polarities);
        const idxA = Math.floor(prng.nextDouble() * FACET_NAMES.length);
        const idxB = (idxA + 1 + Math.floor(prng.nextDouble() * (FACET_NAMES.length - 1))) % FACET_NAMES.length;
        const fA = FACET_NAMES[idxA];
        const fB = FACET_NAMES[idxB];
        graph.reconfigureAntiFacet(fA, fB);
        graph.setPolarity(fA, !state.T.polarities[fA]);
        state.T.facetGraph = graph.facetGraph;
        state.T.polarities = graph.polarities;
        state.H = computeHarmonicVector(state.speciesFormalName, state.name, newSocialAge?.title || eventType);
    }

    state.timestamp += deltaTime;
    return state;
}

/**
 * 4.3 Indigenous Substrate & Absorbed-Colony Mixing:
 * A_new = (1 - alpha - beta) * A_colonizer + alpha * A_substrate + beta * A_absorbed
 */
export function blendCulturalSubstrates(colonizerState, {
    substrateState = null,
    absorbedState = null,
    alphaOverrides = {},
    betaOverrides = {},
    timestamp = null,
    params = defaultDriftParams
} = {}) {
    for (const band of DOMAIN_BANDS) {
        const bandCfg = params.domainBands[band];
        let alpha = substrateState ? (alphaOverrides[band] ?? bandCfg.defaultAlphaSubstrate) : 0;
        let beta = absorbedState ? (betaOverrides[band] ?? bandCfg.defaultBetaAbsorbed) : 0;
        if (alpha + beta > 1) {
            const sum = alpha + beta;
            alpha /= sum;
            beta /= sum;
        }
        const wCol = Math.max(0, 1 - alpha - beta);

        const allKeys = new Set([
            ...Object.keys(colonizerState.A[band] || {}),
            ...Object.keys(substrateState?.A?.[band] || {}),
            ...Object.keys(absorbedState?.A?.[band] || {})
        ]);

        for (const k of allKeys) {
            const tCol = colonizerState.A[band][k];
            const tSub = substrateState?.A?.[band]?.[k];
            const tAbs = absorbedState?.A?.[band]?.[k];
            const wNew = wCol * (tCol?.weight ?? 0) + alpha * (tSub?.weight ?? 0) + beta * (tAbs?.weight ?? 0);
            const base = tCol || tSub || tAbs;
            colonizerState.A[band][k] = {
                ...base,
                weight: Number(clamp(wNew, 0, 1).toFixed(4)),
                vintageTime: timestamp ?? colonizerState.timestamp
            };
        }
    }
    return colonizerState;
}

/**
 * 4.4 Computes Dominant-Standard Gravity & Pact-Boon switching cost.
 */
export function computeDominantStandardGravity(polity, params = defaultDriftParams) {
    const yonder = polity?.T?.boons?.Yonder ?? 13;
    const burden = polity?.T?.boons?.Burden ?? 13;
    const pactBoon = polity?.pactBoon ?? 15;
    const pactVal = T13Boons.getBoonValue(pactBoon);
    const switchingCost = Number((
        params.networkExternality.baseSwitchingCost +
        Math.log1p(pactVal) * params.networkExternality.pactBoonLogScale
    ).toFixed(4));
    const gravityScore = Number((
        (yonder + burden) * params.networkExternality.yonderBurdenGravityWeight + switchingCost
    ).toFixed(4));

    return {
        gravityScore,
        switchingCost,
        standardId: polity.technicalStandard || polity.id,
        tradeLinguaId: polity.tradeLingua || polity.id
    };
}

/**
 * 4.4 Post-Contact Convergence, Trade-Lingua Persistence, Creolization & Dissonant Gematria Rebound.
 */
export function applyPostContactConvergence(polityI, polityJ, fluxFij = 0.5, options = {}) {
    const params = options.params || defaultDriftParams;
    const F = clamp(fluxFij, 0, 1);
    const gravI = computeDominantStandardGravity(polityI, params);
    const gravJ = computeDominantStandardGravity(polityJ, params);

    const isDissonant = polityI.H.nemesisHarmonic === polityJ.H.primaryGeometry
        || polityJ.H.nemesisHarmonic === polityI.H.primaryGeometry
        || Math.abs(polityI.H.primaryGeometry - polityJ.H.primaryGeometry) >= params.gematriaRebound.dissonanceThreshold * 3;

    for (const band of DOMAIN_BANDS) {
        const kappa = params.domainBands[band].kappaConvergence;
        for (const [k, traitI] of Object.entries(polityI.A[band])) {
            const traitJ = polityJ.A[band]?.[k];
            if (!traitJ) continue;
            const diff = traitJ.weight - traitI.weight;

            if (isDissonant && traitI.isHighSignalIdentity) {
                // Dissonant Gematria rebound: sharpen identity marker away from rival
                const rebound = -params.gematriaRebound.identitySharpeningFactor * F * diff;
                traitI.weight = Number(clamp(traitI.weight + rebound, 0, 1).toFixed(4));
            } else {
                const delta = kappa * F * diff;
                traitI.weight = Number(clamp(traitI.weight + delta, 0, 1).toFixed(4));
                if (band === 'surface_environmental' && !traitI.isHighSignalIdentity && F >= params.gematriaRebound.creoleSmoothingThreshold) {
                    if (!polityI.creolizedTraits.includes(k)) polityI.creolizedTraits.push(k);
                }
            }
        }
    }

    // Trade-lingua & technical standard persistence
    if (!polityJ.isFractured && gravJ.gravityScore > gravI.gravityScore && F >= 0.4) {
        polityI.tradeLingua = polityJ.tradeLingua;
        polityI.technicalStandard = polityJ.technicalStandard;
    }

    return {
        isDissonant,
        tradeLingua: polityI.tradeLingua,
        technicalStandard: polityI.technicalStandard,
        gravI,
        gravJ
    };
}

/**
 * 4.5 Event-Driven Galactic Scaling & Seed + Delta Persistence.
 */
export class EventDrivenGalacticHistoryEngine {
    constructor({ rootSeed = 'galaxy-history', params = defaultDriftParams } = {}) {
        this.rootSeed = String(rootSeed);
        this.params = params;
        this.polities = new Map();
        this.initialPolitySpecs = [];
        this.deltaLog = [];
    }

    registerPolity(spec = {}) {
        const state = createCulturalStateVector({ ...spec, params: this.params });
        state.pact = createT13Pact({
            id: `pact-${state.id}`,
            name: state.name,
            pactCategory: spec.pactCategory || 'society',
            pactType: spec.pactType || 'Society Pact',
            populationCount: state.populationCount,
            seed: state.seed
        });
        this.polities.set(state.id, state);
        this.initialPolitySpecs.push(structuredClone(spec));
        return state;
    }

    dispatchMacroEvent(event = {}) {
        this.deltaLog.push(structuredClone(event));
        return this._applyEvent(event);
    }

    _applyEvent(event) {
        const { type } = event;
        if (type === 'COLONY_FOUNDING') {
            const parent = this.polities.get(event.parentId);
            if (!parent) return null;
            const colony = createFounderColonySnapshot(parent, event);
            colony.pact = createT13Pact({
                id: `pact-${colony.id}`,
                name: colony.name,
                pactCategory: 'society',
                pactType: 'Society Pact',
                populationCount: colony.populationCount,
                seed: colony.seed
            });
            this.polities.set(colony.id, colony);
            return colony;
        }
        if (type === 'EPOCH_DRIFT' || type === 'AGE_TRANSITION' || type === 'PACT_RANK_COUP' || type === 'GEOLOGICAL_CATASTROPHE') {
            const target = this.polities.get(event.polityId);
            if (!target) return null;
            stepInternalCulturalDrift(target, { ...event, params: this.params });
            if (type === 'AGE_TRANSITION' && target.pact) {
                advancePactSocialAge(target.pact, { seed: `${target.seed}:${event.timestamp || target.timestamp}` });
            }
            return target;
        }
        if (type === 'SUBSTRATE_MIXING' || type === 'COLONY_ABSORPTION') {
            const col = this.polities.get(event.polityId);
            if (!col) return null;
            const sub = event.substrateId ? this.polities.get(event.substrateId) : null;
            const abs = event.absorbedId ? this.polities.get(event.absorbedId) : null;
            return blendCulturalSubstrates(col, { ...event, substrateState: sub, absorbedState: abs, params: this.params });
        }
        if (type === 'TRADE_CORRIDOR_FLUX') {
            const pI = this.polities.get(event.polityI);
            const pJ = this.polities.get(event.polityJ);
            if (!pI || !pJ) return null;
            return applyPostContactConvergence(pI, pJ, event.fluxFij ?? 0.5, { params: this.params });
        }
        if (type === 'HEGEMON_FRACTURE') {
            const heg = this.polities.get(event.polityId);
            if (!heg) return null;
            heg.isFractured = true;
            return heg;
        }
        return null;
    }

    /**
     * Hierarchical Pact rollup: settlements -> regional Pacts -> interstellar Trade Blocs.
     */
    rollupPactHierarchy(childPolityIds = [], { id = 'bloc-1', name = 'Interstellar Bloc', pactType = 'Nation Pact', timestamp = 0 } = {}) {
        const children = childPolityIds.map(cid => this.polities.get(cid)).filter(Boolean);
        if (children.length === 0) return null;

        const totalPop = children.reduce((s, c) => s + c.populationCount, 0);
        const pooledBoons = {};
        for (const f of FACET_NAMES) {
            pooledBoons[f] = T13Boons.combineCooperativeValues(children.map(c => c.T.boons[f] ?? 13), { mode: 'horde' });
        }

        const rolled = createCulturalStateVector({
            id,
            name,
            seed: `${this.rootSeed}:${id}`,
            timestamp,
            populationCount: totalPop,
            facets: pooledBoons,
            pactBoon: Math.max(...children.map(c => c.pactBoon)),
            tradeLingua: children[0].tradeLingua,
            technicalStandard: children[0].technicalStandard,
            params: this.params
        });
        rolled.pact = createT13Pact({
            id: `pact-${id}`,
            name,
            pactCategory: 'people',
            pactType,
            populationCount: totalPop,
            seed: rolled.seed
        });
        this.polities.set(id, rolled);
        return rolled;
    }

    serializeSeedAndDeltas() {
        return {
            rootSeed: this.rootSeed,
            initialPolitySpecs: structuredClone(this.initialPolitySpecs),
            deltaLog: structuredClone(this.deltaLog)
        };
    }

    static reconstructFromSeedAndDeltas(serialized) {
        const engine = new EventDrivenGalacticHistoryEngine({ rootSeed: serialized.rootSeed });
        for (const spec of serialized.initialPolitySpecs || []) {
            engine.registerPolity(spec);
        }
        for (const ev of serialized.deltaLog || []) {
            engine.dispatchMacroEvent(ev);
        }
        return engine;
    }
}

export default {
    DOMAIN_BANDS,
    createCulturalStateVector,
    measureCulturalDistance,
    createFounderColonySnapshot,
    stepInternalCulturalDrift,
    blendCulturalSubstrates,
    computeDominantStandardGravity,
    applyPostContactConvergence,
    EventDrivenGalacticHistoryEngine
};
