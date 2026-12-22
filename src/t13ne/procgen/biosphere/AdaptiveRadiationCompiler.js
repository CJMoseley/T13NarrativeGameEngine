/**
 * @module Procgen/Biosphere/AdaptiveRadiationCompiler
 * @description Part 2 (§3-4): T13 Lea/Bulmas Niche Shuffling, Adaptive Radiation,
 * Typed CSG/SDF Sockets, Sub-Grid Snapping, and Offline Bake-Time FEM Veto.
 */

import cardsData from '../../data/cards/cards.json' with { type: 'json' };
import ProcGen from '../ProcGen.js';
import { loadBulmasArchetypes } from '../../modules/mechanics/T13BulmasLea.js';
import { evaluateBiosphereCompatibility } from './BiosphereSimulation.js';

export const TYPED_MORPHOLOGY_SOCKETS = Object.freeze([
    'LOCOMOTION_FOOT',
    'LOCOMOTION_HYDROSTATIC_FOOT',
    'LOCOMOTION_FIN',
    'LOCOMOTION_WING',
    'LOCOMOTION_ELECTROSTATIC_PAD',
    'LOCOMOTION_PIEZO_FIN',
    'MANIPULATOR_HAND',
    'MANIPULATOR_TONGUE',
    'MANIPULATOR_TENTACLE',
    'ORIFICE_BEAK',
    'ORIFICE_MANDIBLE',
    'LEVER_TUSK',
    'SENSORY_BRAIN',
    'SENSORY_EM_ANTENNA',
    'RESPIRATORY_GILL_EXT',
    'RESPIRATORY_LUNG_INT',
    'RESPIRATORY_TRACHEAL',
    'CONTAINMENT_PRESSURE_DOME',
    'COUNTERBALANCE_TAIL'
]);

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
}

/**
 * Snaps typed CSG/SDF attachment sockets to integer sub-grid coordinates
 * so fine bio-voxel entities interface cleanly with macro-cube terrain/buildings.
 */
export function snapSocketToSubGrid(position = [0, 0, 0], voxelSize = 0.05) {
    const step = Math.max(0.005, Number(voxelSize) || 0.05);
    return position.map(coord => Number((Math.round((Number(coord) || 0) / step) * step).toFixed(4)));
}

function classifyLineageFromLeaCard(lea = {}) {
    const cat = String(lea.AnimalCategory || '').toLowerCase();
    const part = String(lea.Bodypart || '').toLowerCase();
    const ex = String(lea.Example || '').toLowerCase();
    if (cat.includes('mollusc') || ex.includes('slug') || ex.includes('snail') || ex.includes('octopus')) {
        return {
            lineage: 'mollusc_hydrostatic',
            kinematicClass: 'soft_body_hydrostatic',
            sockets: ['LOCOMOTION_HYDROSTATIC_FOOT', 'MANIPULATOR_TENTACLE', 'RESPIRATORY_GILL_EXT']
        };
    }
    if (cat.includes('insect') || cat.includes('arachn') || ex.includes('ant') || ex.includes('beetle') || ex.includes('spider')) {
        return {
            lineage: 'arthropod_exoskeletal',
            kinematicClass: 'articulated_rigid',
            sockets: ['LOCOMOTION_FOOT', 'ORIFICE_MANDIBLE', 'RESPIRATORY_TRACHEAL']
        };
    }
    if (ex.includes('bird') || ex.includes('bat') || part.includes('wing')) {
        return {
            lineage: 'hovering_micro_flier',
            kinematicClass: 'articulated_rigid',
            sockets: ['LOCOMOTION_WING', 'ORIFICE_BEAK', 'RESPIRATORY_LUNG_INT']
        };
    }
    if (ex.includes('fish') || ex.includes('whale') || ex.includes('shark') || part.includes('fin')) {
        return {
            lineage: 'pelagic_swimmer',
            kinematicClass: 'articulated_rigid',
            sockets: ['LOCOMOTION_FIN', 'RESPIRATORY_LUNG_INT', 'COUNTERBALANCE_TAIL']
        };
    }
    return {
        lineage: 'bipedal_theropod_humanoid',
        kinematicClass: 'articulated_rigid',
        sockets: ['LOCOMOTION_FOOT', 'MANIPULATOR_HAND', 'RESPIRATORY_LUNG_INT', 'COUNTERBALANCE_TAIL']
    };
}

/**
 * Extracts and deterministically shuffles T13 Lea niche blueprints from cards.json.
 */
export function extractLeaNicheDeck(seed = 'lea-deck') {
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(String(seed), 'lea-niche-deck'));
    const bulmas = loadBulmasArchetypes();
    const raw = (cardsData || []).filter(c => c && c.Lea && (c.Lea.Bodypart || c.Lea.AnimalCategory));

    const deck = raw.map((card, idx) => {
        const meta = classifyLineageFromLeaCard(card.Lea);
        const bulmaMatch = bulmas[idx % Math.max(1, bulmas.length)]?.Type || 'Antelope';
        return {
            cardKey: `${card.Card_Corner || idx}${card.IconSuit || ''}`,
            pathColour: card.Lea.PathColour || 'Emerald',
            bulmas: card.Lea.Bulmas || bulmaMatch,
            animalCategory: card.Lea.AnimalCategory || 'Megafauna',
            bodypart: card.Lea.Bodypart || 'Limb',
            example: card.Lea.Example || 'Adaptable',
            lineage: meta.lineage,
            kinematicClass: meta.kinematicClass,
            sockets: [...meta.sockets],
            homologies: [meta.lineage],
            vestigialTraits: [],
            scaleMultiplier: 1.0,
            limbThicknessMultiplier: 1.0
        };
    });

    for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(prng.nextDouble() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
}

/**
 * Offline / Bake-Time FEM Stress & Buckling Oracle.
 */
export function evaluateOfflineFEM(candidate, requirementVector = null) {
    const g = Number(requirementVector?.surface_gravity_g) || 1.0;
    const pressure = Number(requirementVector?.pressure_and_oxidizer?.pressure_atm ?? 1.0);
    const scale = Number(candidate?.scaleMultiplier) || 1.0;
    const thickness = Number(candidate?.limbThicknessMultiplier) || 1.0;
    const lineage = candidate?.lineage || 'endoskeletal_tetrapod';

    const vetoReasons = [];
    // Square-cube mass scaling vs limb cross-sectional area
    const loadStress = (g * Math.pow(scale, 3)) / Math.max(0.05, Math.pow(thickness, 2));
    const bucklingThreshold = lineage === 'arthropod_exoskeletal' ? 2.4 : 3.2;

    if (loadStress > bucklingThreshold) {
        vetoReasons.push(`structural_buckling_stress_${loadStress.toFixed(2)}_exceeds_${bucklingThreshold}`);
    }

    if (lineage === 'bipedal_theropod_humanoid' && g > 2.2 && !(candidate.sockets || []).includes('COUNTERBALANCE_TAIL')) {
        vetoReasons.push('bipedal_com_instability_high_g');
    }

    if (pressure < 0.05 && !(candidate.sockets || []).includes('CONTAINMENT_PRESSURE_DOME') && lineage === 'mollusc_hydrostatic') {
        vetoReasons.push('hydrostatic_ebullism_vacuum_risk');
    }

    const poissonRatio = lineage === 'mollusc_hydrostatic' ? 0.495 : 0.34;
    const ecdysisVulnerability = lineage === 'arthropod_exoskeletal'
        ? Number(clamp(0.25 * g * scale, 0.1, 0.95).toFixed(3))
        : 0;

    return {
        passed: vetoReasons.length === 0,
        vetoReasons,
        stiffnessWeights: {
            axial: Number(clamp(1.0 / Math.max(0.2, loadStress), 0.1, 1.0).toFixed(3)),
            hingeCompliance: lineage === 'arthropod_exoskeletal' ? 0.85 : 0.45
        },
        limbThicknessMultiplier: thickness,
        scaleMultiplier: scale,
        fractureThresholds: {
            yieldStressMPa: lineage === 'arthropod_exoskeletal' ? 85 : 120,
            bucklingLimit: bucklingThreshold
        },
        blendshapeMasks: {
            muscularLoad: Number(clamp(g * 0.4, 0, 1).toFixed(3)),
            hydrostaticBulge: lineage === 'mollusc_hydrostatic' ? 0.65 : 0
        },
        poissonRatio,
        ecdysisVulnerability,
        kinematicClass: candidate?.kinematicClass || 'articulated_rigid'
    };
}

/**
 * Mutates a candidate toward FEM compliance (thicker limbs, smaller scale, pressure dome, or counterbalance tail).
 */
export function mutateTowardFEMCompliance(candidate, requirementVector = null) {
    const mutated = {
        ...candidate,
        sockets: [...(candidate.sockets || [])]
    };
    const g = Number(requirementVector?.surface_gravity_g) || 1.0;
    const pressure = Number(requirementVector?.pressure_and_oxidizer?.pressure_atm ?? 1.0);

    if (g > 1.3) {
        mutated.limbThicknessMultiplier = Number(Math.min(2.6, (mutated.limbThicknessMultiplier || 1.0) * Math.sqrt(g)).toFixed(3));
        mutated.scaleMultiplier = Number(Math.max(0.45, (mutated.scaleMultiplier || 1.0) / Math.pow(g, 0.35)).toFixed(3));
    }
    if (mutated.lineage === 'bipedal_theropod_humanoid' && !mutated.sockets.includes('COUNTERBALANCE_TAIL')) {
        mutated.sockets.push('COUNTERBALANCE_TAIL');
    }
    if (pressure < 0.05 && !mutated.sockets.includes('CONTAINMENT_PRESSURE_DOME')) {
        mutated.sockets.push('CONTAINMENT_PRESSURE_DOME');
    }

    const fem = evaluateOfflineFEM(mutated, requirementVector);
    return { candidate: mutated, fem };
}

/**
 * Runs the 4-step T13 Lea/Bulmas Adaptive Radiation pass with epochal bottlenecks and FEM veto.
 */
export function runAdaptiveRadiation({
    requirementVector = null,
    seed = 'radiation-0',
    initialCladeCount = 8,
    splicingProbability = 0.25
} = {}) {
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(String(seed), 'adaptive-radiation'));
    const deck = extractLeaNicheDeck(seed);
    const compat = evaluateBiosphereCompatibility(requirementVector);

    // 1. Seed Clades
    let activeClades = deck.slice(0, Math.min(initialCladeCount, deck.length)).map((card, i) => ({
        id: `clade-${i + 1}`,
        ...card,
        snappedSockets: card.sockets.map((s, idx) => ({
            socket: s,
            pos: snapSocketToSubGrid([idx * 0.12, 0.25, 0], 0.05)
        }))
    }));

    const extinctClades = [];
    const extinctionLog = [];
    const events = requirementVector?.epochal_events || [];

    // 2. Epochal Catastrophe Bottlenecks
    for (const ev of events) {
        if (activeClades.length <= 2) break;
        const pruneCount = Math.min(activeClades.length - 2, Math.max(1, Math.floor(activeClades.length * ev.severity * 0.45)));
        for (let p = 0; p < pruneCount; p++) {
            const idx = Math.floor(prng.nextDouble() * activeClades.length);
            const [removed] = activeClades.splice(idx, 1);
            extinctClades.push(removed);
            extinctionLog.push({ eventId: ev.id, eventType: ev.type, lostCladeId: removed.id, lineage: removed.lineage });
        }

        // 3. Divergence & Homology into vacated niches
        const survivors = [...activeClades];
        for (let r = 0; r < pruneCount; r++) {
            const parent = survivors[r % survivors.length];
            const daughter = {
                ...parent,
                id: `${parent.id}-rad-${r + 1}`,
                sockets: [...parent.sockets],
                homologies: [...parent.homologies, parent.lineage],
                vestigialTraits: [...parent.vestigialTraits, `vestigial_${parent.bodypart.toLowerCase()}`]
            };
            activeClades.push(daughter);
        }
    }

    // 4. Controlled Broccen / Chimerical Splicing + Offline FEM Veto
    let chimerasCreated = 0;
    let femVetoesTriggered = 0;
    let femMutationsApplied = 0;

    const finalClades = activeClades.map((clade, idx) => {
        let current = { ...clade, sockets: [...clade.sockets] };
        if (activeClades.length >= 2 && prng.nextDouble() < splicingProbability) {
            const donor = activeClades[(idx + 1) % activeClades.length];
            const donorSocket = donor.sockets.find(s => !current.sockets.includes(s));
            if (donorSocket) {
                current.sockets.push(donorSocket);
                current.isChimera = true;
                chimerasCreated++;
            }
        }

        let fem = evaluateOfflineFEM(current, requirementVector);
        if (!fem.passed) {
            femVetoesTriggered++;
            const repaired = mutateTowardFEMCompliance(current, requirementVector);
            current = repaired.candidate;
            fem = repaired.fem;
            femMutationsApplied++;
        }

        return {
            ...current,
            regimeId: compat.primaryRegime?.id || 'hydro_terrestrial',
            femResult: fem
        };
    });

    return {
        seed: String(seed),
        clades: finalClades,
        extinctClades,
        extinctionLog,
        chimerasCreated,
        femVetoesTriggered,
        femMutationsApplied
    };
}

export default {
    TYPED_MORPHOLOGY_SOCKETS,
    snapSocketToSubGrid,
    extractLeaNicheDeck,
    evaluateOfflineFEM,
    mutateTowardFEMCompliance,
    runAdaptiveRadiation
};
