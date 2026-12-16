/**
 * Canonical T13 Ship Component Wounds, Freshness & Annex Die Stress/Shock.
 * Replaces raw numeric hp/maxHp/repairAmount with WOUND_LEVELS, Freshness states,
 * and Annex Die strains/shocks.
 */

export const COMPONENT_WOUND_PENALTY = {
    Unwounded: 0,
    Distract: 0.05,
    Flesh: 0.15,
    Maiming: 0.30,
    Crippling: 0.55,
    Mortal: 0.80,
    Carnage: 1.0,
    'Carnage+': 1.0
};

export const FRESHNESS_MULTIPLIER = {
    Fresh: 1.0,
    Untreated: 1.0,
    Reopened: 1.0,
    Festering: 1.15,
    Stabilized: 0.5,
    Treated: 0.25,
    Healed: 0.0
};

export function ensureComponentWoundState(comp) {
    if (!comp || typeof comp !== 'object') return null;
    if (!Array.isArray(comp.wounds)) comp.wounds = [];
    if (!comp.stressState || typeof comp.stressState !== 'object') {
        comp.stressState = { stress: 0, strains: 0, shocks: 0 };
    }
    return comp;
}

export function getComponentOperationalRatio(comp) {
    if (!comp) return 0;
    const wounds = Array.isArray(comp.wounds) ? comp.wounds : [];
    let penalty = 0;
    for (const w of wounds) {
        const lvl = COMPONENT_WOUND_PENALTY[w?.level] ?? 0.15;
        const fresh = FRESHNESS_MULTIPLIER[w?.freshness || 'Fresh'] ?? 1.0;
        penalty += lvl * fresh;
    }
    const strains = Number(comp.stressState?.strains || 0);
    const shocks = Number(comp.stressState?.shocks || 0);
    penalty += strains * 0.04 + shocks * 0.12;
    return Math.max(0, Math.min(1, Number((1 - penalty).toFixed(4))));
}

export function applyComponentWound(comp, {
    level = 'Flesh',
    pips = 5,
    suit = 'Spades',
    freshness = 'Fresh',
    strainDelta = 0,
    shockDelta = 0
} = {}) {
    if (!ensureComponentWoundState(comp)) {
        return { operationalRatio: 0, wounds: [], destroyed: true };
    }
    comp.wounds.push({
        id: `cw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        level,
        pips,
        suit,
        freshness
    });
    if (strainDelta) comp.stressState.strains = Math.max(0, (comp.stressState.strains || 0) + strainDelta);
    if (shockDelta) comp.stressState.shocks = Math.max(0, (comp.stressState.shocks || 0) + shockDelta);
    const operationalRatio = getComponentOperationalRatio(comp);
    return {
        operationalRatio,
        wounds: comp.wounds,
        destroyed: operationalRatio <= 0
    };
}

export function treatComponentWounds(comp, { steps = 1 } = {}) {
    if (!ensureComponentWoundState(comp)) {
        return { treatedCount: 0, operationalRatio: 0, wounds: [] };
    }
    const order = ['Fresh', 'Untreated', 'Reopened', 'Festering', 'Stabilized', 'Treated', 'Healed'];
    let treatedCount = 0;
    for (const w of comp.wounds) {
        if (w.freshness === 'Healed') continue;
        const idx = order.indexOf(w.freshness || 'Fresh');
        if (idx === -1 || idx < 4) {
            w.freshness = steps >= 2 ? 'Treated' : 'Stabilized';
        } else if (idx === 4) {
            w.freshness = steps >= 2 ? 'Healed' : 'Treated';
        } else if (idx === 5) {
            w.freshness = 'Healed';
        }
        treatedCount++;
        if (treatedCount >= steps) break;
    }
    if (comp.stressState.strains > 0) {
        comp.stressState.strains = Math.max(0, comp.stressState.strains - 1);
    }
    const operationalRatio = getComponentOperationalRatio(comp);
    return {
        treatedCount,
        operationalRatio,
        wounds: comp.wounds
    };
}
