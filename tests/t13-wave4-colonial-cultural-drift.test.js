import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DOMAIN_BANDS,
    createCulturalStateVector,
    measureCulturalDistance,
    createFounderColonySnapshot,
    stepInternalCulturalDrift,
    blendCulturalSubstrates,
    applyPostContactConvergence,
    EventDrivenGalacticHistoryEngine
} from '../src/t13ne/procgen/culture/ColonialDriftSimulation.js';
import { FACET_NAMES } from '../src/t13ne/procgen/culture/CultureProfile.js';

test('Wave 4.1: Coupled Cultural State Vector (T(t), H(t), A(t)) preserves 24 Facets & 3 bands', () => {
    const state = createCulturalStateVector({ id: 'sol', name: 'Solari Union', species: 'Humans', seed: 'sol-1' });
    assert.equal(Object.keys(state.T.boons).length, 24);
    for (const f of FACET_NAMES) assert.ok(state.T.potency[f]);
    assert.ok(state.H.primaryGeometry >= 1);
    assert.deepEqual(Object.keys(state.A), [...DOMAIN_BANDS]);
});

test('Wave 4.2: Founder-Effect Snapshot & Archaic Preservation under high transit lag tau', () => {
    const parent = createCulturalStateVector({ id: 'metro', name: 'Metropolis', seed: 'metro-1', transitLagTau: 0 });
    const parentT0 = structuredClone(parent);
    const colony = createFounderColonySnapshot(parent, { colonyId: 'rim-col', colonyName: 'Rimward', timestamp: 0, transitLagTau: 12.0, seed: 'rim-1' });

    for (let step = 0; step < 6; step++) {
        stepInternalCulturalDrift(parent, { deltaTime: 10, eventType: 'EPOCH_DRIFT', seed: `p-${step}` });
        stepInternalCulturalDrift(colony, { deltaTime: 10, eventType: 'EPOCH_DRIFT', seed: `c-${step}` });
    }

    const parentInstDrift = measureCulturalDistance(parent, parentT0, 'institutional_legal');
    const colonyInstDrift = measureCulturalDistance(colony, { A: colony.t0Snapshot }, 'institutional_legal');
    assert.ok(colonyInstDrift < parentInstDrift, 'High-lag colony preserves archaic institutional traits');
});

test('Wave 4.3: Indigenous Substrate & Absorbed-Colony convex blend', () => {
    const col = createCulturalStateVector({ id: 'col', traits: { surface_environmental: { diet_idiom: { weight: 1.0 } } } });
    const sub = createCulturalStateVector({ id: 'sub', traits: { surface_environmental: { diet_idiom: { weight: 0.0 } } } });
    const abs = createCulturalStateVector({ id: 'abs', traits: { surface_environmental: { diet_idiom: { weight: 0.5 } } } });

    blendCulturalSubstrates(col, {
        substrateState: sub,
        absorbedState: abs,
        alphaOverrides: { surface_environmental: 0.5 },
        betaOverrides: { surface_environmental: 0.2 }
    });
    // (1 - 0.5 - 0.2)*1.0 + 0.5*0.0 + 0.2*0.5 = 0.4
    assert.ok(Math.abs(col.A.surface_environmental.diet_idiom.weight - 0.4) < 1e-3);
});

test('Wave 4.4: Post-Contact Convergence, Trade-Lingua Persistence & Dissonant Gematria Rebound', () => {
    const hegemon = createCulturalStateVector({ id: 'heg', name: 'Aurelian Hegemony', pactBoon: 26, facets: { Yonder: 24, Burden: 22 } });
    const partner = createCulturalStateVector({ id: 'prt', name: 'Kestrel Freeholds', pactBoon: 13 });

    const res = applyPostContactConvergence(partner, hegemon, 0.85);
    assert.equal(partner.tradeLingua, 'heg');
    assert.ok(res.gravJ.switchingCost > res.gravI.switchingCost);

    // Hegemon fractures, yet partner retains tradeLingua
    hegemon.isFractured = true;
    applyPostContactConvergence(partner, hegemon, 0.5);
    assert.equal(partner.tradeLingua, 'heg');
});

test('Wave 4.5: Event-Driven Galactic Scaling, Hierarchical Pact Rollup & Seed+Delta Reconstruction', () => {
    const engine = new EventDrivenGalacticHistoryEngine({ rootSeed: 'gal-42' });
    engine.registerPolity({ id: 'p1', name: 'Core League', populationCount: 1000000, facets: { Craft: 18 } });
    engine.registerPolity({ id: 'p2', name: 'Rim Guild', populationCount: 500000, facets: { Craft: 15 } });
    engine.dispatchMacroEvent({ type: 'COLONY_FOUNDING', parentId: 'p1', colonyId: 'c1', colonyName: 'Outpost One', transitLagTau: 4.5, timestamp: 100 });
    engine.dispatchMacroEvent({ type: 'AGE_TRANSITION', polityId: 'p1', timestamp: 200, newSocialAge: { title: 'Age of Industry' } });

    const bloc = engine.rollupPactHierarchy(['p1', 'p2'], { id: 'bloc-alpha', name: 'Alpha Trade Bloc' });
    assert.equal(bloc.populationCount, 1500000);
    assert.ok(bloc.T.boons.Craft >= 18);

    const archive = engine.serializeSeedAndDeltas();
    const rebuilt = EventDrivenGalacticHistoryEngine.reconstructFromSeedAndDeltas(archive);
    assert.deepEqual(rebuilt.polities.get('c1').A, engine.polities.get('c1').A);
    assert.deepEqual(rebuilt.polities.get('p1').T.facetGraph, engine.polities.get('p1').T.facetGraph);
});
