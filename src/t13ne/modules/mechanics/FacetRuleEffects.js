export function getDifficultyModifiers(effects) {
    if (!Array.isArray(effects)) throw new TypeError('Difficulty effects must be an array.');
    return effects.reduce((total, effect) => {
        if (!effect || effect.kind !== 'difficulty' ||
            !Number.isFinite(effect.score) || effect.score < 0 ||
            !Number.isFinite(effect.pips) || effect.pips < 0) {
            throw new TypeError('Invalid difficulty effect; other effects require separate resolution.');
        }
        return { score: total.score + effect.score, pips: total.pips + effect.pips };
    }, { score: 0, pips: 0 });
}

function asDelta(effect, fallback = 1) {
    return Number.isFinite(effect?.value) ? effect.value : fallback;
}

export function applyFacetTangle(state = {}, effect = {}) {
    const tangles = Array.isArray(state.tangles) ? [...state.tangles] : [];
    tangles.push({ facet: effect.facet || null, reason: effect.reason || 'tangle', value: asDelta(effect, 1) });
    return { ...state, tangles, tangleCount: tangles.length };
}

export function applyFacetUmbral(state = {}, effect = {}) {
    const umbrals = Array.isArray(state.umbrals) ? [...state.umbrals] : [];
    umbrals.push({ facet: effect.facet || null, reason: effect.reason || 'umbral', value: asDelta(effect, 1) });
    return { ...state, umbrals, umbralCount: umbrals.length };
}

export function applyFacetNimbed(state = {}, effect = {}) {
    const nimbeds = Array.isArray(state.nimbeds) ? [...state.nimbeds] : [];
    nimbeds.push({ facet: effect.facet || null, reason: effect.reason || 'nimbed', value: asDelta(effect, 1) });
    return { ...state, nimbeds, nimbedCount: nimbeds.length };
}

export function applyFacetEdge(state = {}, effect = {}) {
    const delta = asDelta(effect, 1);
    return { ...state, facetEdges: (Number(state.facetEdges) || 0) + delta };
}

export function applyFacetGlow(state = {}, effect = {}) {
    const delta = asDelta(effect, 1);
    return { ...state, facetGlows: (Number(state.facetGlows) || 0) + delta };
}

export function applyFacetSL(state = {}, effect = {}) {
    const delta = asDelta(effect, 1);
    return { ...state, successLevel: (Number(state.successLevel) || 0) + delta };
}

export function applyFacetFL(state = {}, effect = {}) {
    const delta = asDelta(effect, 1);
    return { ...state, failureLevel: (Number(state.failureLevel) || 0) + delta };
}

export function applyDescendantEdge(state = {}, effect = {}) {
    const delta = asDelta(effect, 1);
    return { ...state, descendantEdges: (Number(state.descendantEdges) || 0) + delta };
}

export function applyDescendantGlow(state = {}, effect = {}) {
    const delta = asDelta(effect, 1);
    return { ...state, descendantGlows: (Number(state.descendantGlows) || 0) + delta };
}

export const FACET_RULE_EFFECT_HANDLERS = Object.freeze({
    'facet:tangle': applyFacetTangle,
    'facet:umbral': applyFacetUmbral,
    'facet:nimbed': applyFacetNimbed,
    'facet:edge': applyFacetEdge,
    'facet:glow': applyFacetGlow,
    'facet:sl': applyFacetSL,
    'facet:fl': applyFacetFL,
    'descendant:edge': applyDescendantEdge,
    'descendant:glow': applyDescendantGlow
});

export function executeFacetRuleEffect(state = {}, effect = {}) {
    const kind = String(effect?.kind || '').toLowerCase();
    const handler = FACET_RULE_EFFECT_HANDLERS[kind];
    if (!handler) {
        throw new TypeError(`Unsupported facet rule effect kind '${effect?.kind}'.`);
    }
    return handler(state, effect);
}
