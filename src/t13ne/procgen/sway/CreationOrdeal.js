/**
 * @module Procgen/Sway/CreationOrdeal
 * @description Pure builder for T13 Descendant Creation Ordeals (Sway.md, Ordeal-Stages.md).
 * Emits payloads directly dispatchable to `T13Session` (`Ordeal:Start`) with:
 *   - Whole-Ordeal Difficulty derived from `costDescendant` (Sway Table / Potency column), divided across Stages
 *     without Boon pooling (`boonsPooled: false`).
 *   - 4 canonical Stage shapes (`scientific-method`, `construction`, `creative-process`, `ritual`).
 *   - 3 Stage layouts (`Railroad`, `Forking`, `Pyramid`) per Ordeal-Stages.md.
 *   - Craft Sway (`Knacks`) cost/difficulty offset support.
 *   - Facet Critical Fumble & Failure outcomes (`getFacetMeta` -> e.g. Craft's `Junk 3♦`).
 *   - Separate `poolCollectiveBoons()` helper using `T13Boons.addBoons` where collective Values are needed elsewhere.
 */

import T13Boons from '../../modules/mechanics/t13ne-boon.js';
import { getFacetMeta } from '../../modules/mechanics/T13TestRules.js';
import { costDescendant } from './SwayCosting.js';

export const CREATION_ORDEAL_SHAPES = Object.freeze({
    'scientific-method': Object.freeze([
        'Define problem',
        'Research',
        'Specify requirements',
        'Develop alternatives',
        'Choose approach',
        'Development work',
        'Build prototype',
        'Test prototype',
        'Communicate results'
    ]),
    construction: Object.freeze([
        'Prepare',
        'Gather materials/resources/skills',
        'Begin components',
        'Assemble',
        'Test/adjust/tweak'
    ]),
    'creative-process': Object.freeze([
        'Preparation',
        'Incubation',
        'Illumination',
        'Evaluation',
        'Implementation'
    ]),
    ritual: Object.freeze([
        'Form circle',
        'Open gate',
        'Invoke power',
        'Statement of intent',
        'Payment/sacrifice',
        'High place',
        'Dismiss power',
        'Close gate',
        'Break circle'
    ])
});

export const CREATION_ORDEAL_LAYOUTS = Object.freeze(['Railroad', 'Forking', 'Pyramid']);

const KNACK_VALUE_BY_POTENCY = Object.freeze({
    Banal: 1,
    Intrepid: 1,
    Bold: 2,
    Monstrous: 5,
    Twisted: 10
});

const stripHtml = (s) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/&diams;/gi, '♦').replace(/&spades;/gi, '♠').replace(/&hearts;/gi, '♥').replace(/&clubs;/gi, '♣').trim();

/**
 * Pools collective Values where needed outside Creation Ordeal Difficulty using `T13Boons.addBoons`
 * (e.g. 2 x Boon 13 = Boon 21).
 */
export function poolCollectiveBoons(boons = []) {
    const list = (Array.isArray(boons) ? boons : [boons])
        .map(Number)
        .filter(n => Number.isFinite(n) && n > 0);
    if (!list.length) return 0;
    return list.slice(1).reduce((acc, b) => T13Boons.addBoons(acc, b), list[0]);
}

/**
 * Divides a whole-Ordeal Difficulty across Stages (Ordeal-Stages.md: 2-45 per stage by default).
 * Never pools participant Boons.
 */
export function distributeOrdealDifficulty(totalDifficulty, stageCount, { minPerStage = 2, maxPerStage = 45 } = {}) {
    const baseCount = Math.max(1, Math.trunc(stageCount || 1));
    const safeTotal = Math.max(baseCount * minPerStage, Math.ceil(Number(totalDifficulty) || 0));
    const neededStages = maxPerStage > 0
        ? Math.max(baseCount, Math.ceil(safeTotal / maxPerStage))
        : baseCount;

    const perStage = new Array(neededStages).fill(0);
    const floorVal = Math.floor(safeTotal / neededStages);
    let remainder = safeTotal - (floorVal * neededStages);

    // Put slightly higher remainder on central/execution stages rather than the very first prep stage.
    const midpoint = Math.floor(neededStages / 2);
    for (let i = 0; i < neededStages; i++) {
        perStage[i] = floorVal;
    }
    let offset = 0;
    while (remainder > 0) {
        const idx = (midpoint + offset) % neededStages;
        perStage[idx] += 1;
        remainder -= 1;
        offset += 1;
    }

    return {
        totalDifficulty: safeTotal,
        requestedStages: baseCount,
        stageCount: neededStages,
        perStage,
        minPerStage,
        maxPerStage,
        expandedStages: neededStages > baseCount
    };
}

/**
 * Builds Railroad, Forking, or Pyramid stage transition graphs per `docs/rules/Ordeal-Stages.md`.
 */
export function buildStageLayoutGraph(stageDefs, layout = 'Railroad') {
    const normalizedLayout = CREATION_ORDEAL_LAYOUTS.find(
        l => l.toLowerCase() === String(layout ?? 'Railroad').trim().toLowerCase()
    ) || 'Railroad';

    const count = stageDefs.length;
    if (normalizedLayout === 'Railroad') {
        const nodes = stageDefs.map((stage, index) => ({
            index,
            name: stage.name,
            difficulty: stage.difficulty,
            row: index,
            col: 0,
            onSuccess: index + 1 < count ? index + 1 : null,
            onFailure: null,
            failurePolicy: 'halt-or-retry'
        }));
        return { layout: 'Railroad', entryIndex: 0, nodes };
    }

    if (normalizedLayout === 'Forking') {
        const nodes = stageDefs.map((stage, index) => {
            const hasFork = index > 0 && index < count - 1 && (index % 2 === 1);
            const nextMain = index + 1 < count ? index + 1 : null;
            const altTarget = index + 2 < count ? index + 2 : nextMain;
            return {
                index,
                name: stage.name,
                difficulty: stage.difficulty,
                row: index,
                col: 0,
                onSuccess: nextMain,
                onFailure: index,
                failurePolicy: 're-attempt-or-detour',
                branches: hasFork && nextMain !== null
                    ? [
                        { label: 'Standard route', targetIndex: nextMain, difficultyDelta: 0 },
                        { label: 'Expedited shortcut', targetIndex: altTarget, difficultyDelta: Math.max(2, Math.round(stage.difficulty * 0.25)) }
                    ]
                    : []
            };
        });
        return { layout: 'Forking', entryIndex: 0, nodes };
    }

    // Pyramid: row 0 has 1 node, row 1 has 2 nodes, row 2 has 3 nodes, etc.
    // Success proceeds down-right; Failure shifts left to an extra complication rather than terminating.
    const coords = [];
    let row = 0;
    let col = 0;
    for (let i = 0; i < count; i++) {
        coords.push({ row, col });
        col += 1;
        if (col > row) {
            row += 1;
            col = 0;
        }
    }
    const indexByCoord = new Map(coords.map((c, i) => [`${c.row}:${c.col}`, i]));
    const nodes = stageDefs.map((stage, index) => {
        const { row: r, col: c } = coords[index];
        const downRight = indexByCoord.get(`${r + 1}:${c + 1}`) ?? (index + 1 < count ? index + 1 : null);
        const downLeft = indexByCoord.get(`${r + 1}:${c}`) ?? (c > 0 ? indexByCoord.get(`${r}:${c - 1}`) : null);
        return {
            index,
            name: stage.name,
            difficulty: stage.difficulty,
            row: r,
            col: c,
            onSuccess: downRight,
            onFailure: downLeft ?? index,
            failurePolicy: 'complication-shift'
        };
    });
    return { layout: 'Pyramid', entryIndex: 0, nodes };
}

/**
 * Maps Facet Critical Fumble and Failure text to concrete Creation Ordeal failure outcomes.
 */
export function buildCreationFailureOutcome({
    facet = 'Craft',
    isFumble = false,
    stageIndex = 0,
    stageName = '',
    failureLevels = 1
} = {}) {
    const meta = getFacetMeta(facet) || getFacetMeta('Craft');
    const resolvedFacet = meta?.FacetName || 'Craft';

    if (isFumble) {
        return {
            kind: 'fumble',
            facet: resolvedFacet,
            title: stripHtml(meta?.Fumble || 'Junk 3♦'),
            text: stripHtml(meta?.Fumble_Text || 'Descendant under creation takes a Wound or loses quality without lowering creation cost.'),
            woundApplied: true,
            qualityDegraded: true,
            costReduced: false,
            stageIndex,
            stageName
        };
    }

    return {
        kind: 'failure',
        facet: resolvedFacet,
        title: stripHtml(meta?.Failure || 'Extra Work'),
        text: stripHtml(meta?.Failure_Text || 'Incurs extra work, difficulties, or stages.'),
        woundApplied: false,
        extraDifficulty: Math.max(1, Math.trunc(failureLevels)) * 2,
        stageIndex,
        stageName
    };
}

/**
 * Pure builder emitting a `T13Session` `Ordeal:Start` command payload for Descendant creation.
 */
export function buildCreationOrdeal(spec = {}) {
    const descendant = spec.descendant || {};
    const prototype = Boolean(spec.prototype ?? descendant.prototype);
    const cost = spec.cost || costDescendant({
        ...descendant,
        culture: spec.culture,
        prototype
    });

    const requestedShape = String(spec.shape ?? (prototype ? 'scientific-method' : 'construction')).toLowerCase();
    const shape = Object.hasOwn(CREATION_ORDEAL_SHAPES, requestedShape) ? requestedShape : 'construction';
    const baseStageNames = Array.isArray(spec.stageNames) && spec.stageNames.length
        ? spec.stageNames
        : [...CREATION_ORDEAL_SHAPES[shape]];

    const knackPotency = spec.knackPotency ?? spec.culture?.potency?.Craft ?? 'Intrepid';
    const knacksSpent = Math.max(0, Number(spec.knacksSpent) || 0);
    const knackMultiplier = KNACK_VALUE_BY_POTENCY[knackPotency] ?? 1;
    const knackReduction = knacksSpent * knackMultiplier;

    const wholeDifficulty = Math.max(2, Number(cost.difficulty?.value ?? cost.chi) || cost.chi);
    const effectiveDifficulty = Math.max(2, wholeDifficulty - knackReduction);

    const distribution = distributeOrdealDifficulty(effectiveDifficulty, baseStageNames.length, {
        minPerStage: spec.minPerStage ?? 2,
        maxPerStage: spec.maxPerStage ?? 45
    });

    const stageNames = [...baseStageNames];
    while (stageNames.length < distribution.stageCount) {
        const refIdx = stageNames.length - baseStageNames.length;
        const baseStep = baseStageNames[refIdx % baseStageNames.length];
        stageNames.push(`${baseStep} (Phase ${Math.floor(refIdx / baseStageNames.length) + 2})`);
    }

    const stages = stageNames.map((name, index) => ({
        index,
        name,
        difficulty: distribution.perStage[index]
    }));

    const stageGraph = buildStageLayoutGraph(stages, spec.layout || 'Railroad');

    const participants = Array.isArray(spec.participants) && spec.participants.length
        ? spec.participants.map(String)
        : ['player-1'];

    const primaryFacet = spec.facet || cost.incarna || 'Craft';
    const failureOutcomes = {
        onFailure: buildCreationFailureOutcome({ facet: primaryFacet, isFumble: false }),
        onFumble: buildCreationFailureOutcome({ facet: primaryFacet, isFumble: true })
    };

    const ordealId = String(spec.id ?? `creation-ordeal-${descendant.id || descendant.name || 'descendant'}`
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-'));

    const payload = {
        id: ordealId,
        type: 'Descendant Creation',
        stakes: spec.stakes || (prototype ? 'High' : 'Low'),
        terrain: spec.terrain || 'Closed',
        numStages: stages.length,
        stageTypes: stages.map(s => s.name),
        participants,
        ...(spec.proficiencies ? { proficiencies: spec.proficiencies } : {}),
        ...(spec.sides ? { sides: spec.sides } : {}),
        creationMeta: {
            descendantName: spec.name || descendant.name || cost.type,
            descendantType: cost.type,
            incarna: cost.incarna,
            prototype,
            shape,
            layout: stageGraph.layout,
            wholeDifficulty,
            effectiveDifficulty,
            knacks: {
                spent: knacksSpent,
                potency: knackPotency,
                multiplier: knackMultiplier,
                reduction: knackReduction
            },
            boonsPooled: false,
            stageDifficulties: stages.map(s => s.difficulty),
            stageGraph
        }
    };

    return {
        command: 'Ordeal:Start',
        payload,
        cost,
        shape,
        layout: stageGraph.layout,
        wholeDifficulty,
        effectiveDifficulty,
        boonsPooled: false,
        knacks: payload.creationMeta.knacks,
        stages,
        stageGraph,
        failureOutcomes
    };
}
