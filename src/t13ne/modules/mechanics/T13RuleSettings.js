/**
 * @module Modules/Mechanics/T13RuleSettings
 * @description Configurable T13 TTRPG rule toggles and baseline presets.
 * Full T13 has all rules enabled by default ('full' preset); 'lite-dice' and 'lite-card'
 * provide streamlined baselines while allowing per-rule overrides.
 */

export const T13_RULE_DESCRIPTIONS = Object.freeze({
    diceTests: {
        label: 'Dice Tests',
        category: 'Tests',
        description: 'Enable standard Boon/Proficiency Dice Tests.'
    },
    cardTests: {
        label: 'Card Draw Tests',
        category: 'Tests',
        description: 'Enable Card Draw Tests and competitive Draw Tests.'
    },
    valueTests: {
        label: 'Value Tests',
        category: 'Tests',
        description: 'Enable direct and percentage Value comparisons.'
    },
    dicePoolMode: {
        label: 'Dice Pool Mode',
        category: 'Dice Rules',
        description: 'Allow rolling each die independently against Difficulty instead of summing.'
    },
    diceDoubles: {
        label: 'Doubles Bonus/Penalty',
        category: 'Dice Rules',
        description: 'Ending Doubles (11, 22, ..., 133) add +1 Success Level on Pass or +1 Failure Level on Fail.'
    },
    diceBorderline: {
        label: 'Dice Borderline/Stalemate',
        category: 'Dice Rules',
        description: 'Exact score match on a Dice Test yields Borderline/Stalemate.'
    },
    diceProficiencyCrisis: {
        label: 'Proficiency Crises',
        category: 'Dice Rules',
        description: 'All-1s (Snake Eyes) and all-6s (Boxcars) on Proficiency dice trigger Crisis reversals.'
    },
    numerologyGeometry: {
        label: 'Numerology Geometry (+1 SL)',
        category: 'Numerology',
        description: 'Matching Character Geometry adds +1 Success Level on Dice and Value Tests.'
    },
    numerologyCriticals: {
        label: 'Numerology Perfect Harmony Criticals',
        category: 'Numerology',
        description: 'Matching Perfect Harmonic triggers the active Facet Critical maneuver.'
    },
    numerologyFumbles: {
        label: 'Numerology Nemesis Fumbles',
        category: 'Numerology',
        description: 'Matching Nemesis Dissonant triggers the active Facet Fumble and +1 Failure Level.'
    },
    embeddedFacetConflicts: {
        label: 'Embedded Facet Conflicts Matrix',
        category: 'Numerology',
        description: 'Apply 12 Yin vs 12 Yang Embedded Facet opposition impressions with optional variance.'
    },
    cardCriticals: {
        label: 'Card Criticals',
        category: 'Card Rules',
        description: 'Drawing or playing the active/Channelling Facet Critical card triggers its Critical effect.'
    },
    cardFumbles: {
        label: 'Card Fumbles',
        category: 'Card Rules',
        description: 'Drawing or playing the active/Channelling Facet Fumble card triggers its Fumble effect.'
    },
    cardSuitAlignment: {
        label: 'Trump & Misfit Suit Alignment',
        category: 'Card Rules',
        description: 'Apply Trump (+2 Pips / +1 SL) and opposite/Misfit Suit (+1/+3 FL) modifiers.'
    },
    cardTarotBoost: {
        label: 'Wyrd Tarot & Reserve Boosts',
        category: 'Card Rules',
        description: 'Enable Wyrd Tarot Significators, Promises, Karmic Shifts, and Style Reserves.'
    },
    narrativeTricksFull: {
        label: 'Full Narrative Tricks (Runs, Flushes, Full Houses)',
        category: 'Card Rules',
        description: 'Evaluate Runs/Straights, Flushes, and Full Houses in addition to Sets and Pairs.'
    },
    ordealStages: {
        label: 'Ordeal Stages & Obstacles',
        category: 'Ordeals',
        description: 'Use multi-Stage Ordeals with Stage Difficulty ratios and Obstacles.'
    },
    ordealZeroProficiencyRule: {
        label: '0-Proficiency Phase-1 Rule',
        category: 'Ordeals',
        description: 'Participants with 0 Proficiencies draw half cards and may only act in Phase 1.'
    },
    ordealRoundDraw: {
        label: 'Between-Round Ordeal Draws',
        category: 'Ordeals',
        description: 'Draw next-round cards via Proficiency Dice when advancing Ordeal Rounds.'
    },
    ordealTideOfBattle: {
        label: 'Tide of Battle',
        category: 'Ordeals',
        description: 'Track round winners and Tide of Battle momentum across Ordeal Rounds.'
    },
    styleReserves: {
        label: '24 Facet Style Reserves',
        category: 'Ordeals',
        description: 'Prepare and spend Style Reserve cards with Facet-specific pip bonuses and limits.'
    },
    alternateOrdeals: {
        label: 'Alternate Ordeals (Snap-fire & Yarn-Tangling)',
        category: 'Ordeals',
        description: 'Enable Snap-fire POIS bidding, Snap-Failures, and Yarn-Tangling retcon Ordeals.'
    },
    hitches: {
        label: 'Hitches & Gnarls',
        category: 'Hitches & Annexes',
        description: 'Enable Hitch Triggers and Facet Gnarl mechanical effects.'
    },
    hitchCompensation: {
        label: 'Hitch Trigger Compensation',
        category: 'Hitches & Annexes',
        description: 'Award Chi / Twists / Yarn when Hitches trigger according to Character Type and Tier.'
    },
    hitchTierLimits: {
        label: 'Hitch Tier Gnarl Limits',
        category: 'Hitches & Annexes',
        description: 'Enforce maximum Gnarls by Hitch Tier (Quirk: 1, Flaw: 2, Woe: 3).'
    },
    annexCostValidation: {
        label: 'Annex Boon & Chi Cost Rules',
        category: 'Hitches & Annexes',
        description: 'Compute Annex Boons, Super-Annex Boons, RT/GRT, and Chi/Descendant creation costs.'
    },
    annexNimbedProgression: {
        label: 'Nimbed to Edge/Glow Progression',
        category: 'Hitches & Annexes',
        description: 'Convert stacked Nimbeds of the same Facet into Edges, Glows, and Auto-SLs.'
    },
    annexCritFumbleHooks: {
        label: 'Annex Crit/Fumble Hooks',
        category: 'Hitches & Annexes',
        description: 'Enable Key Nimbed max-roll Criticals, Gossamer Tangle Fumbles, and Phoenix volatility.'
    },
    descendantSizeShift: {
        label: 'Descendant & Location Size Shift',
        category: 'World & VTT',
        description: 'Apply Size Shift pip modifiers and collateral cards across differing Sizes.'
    },
    woundsSystem: {
        label: 'Wounds & Stakes Escalation',
        category: 'World & VTT',
        description: 'Summon Wounds from Stakes tables with Freshness state transitions and Chi healing.'
    },
    swayEconomy: {
        label: 'Sway, Chi, Tao & Yarn Economy',
        category: 'World & VTT',
        description: 'Track Chi, Tao (Yin/Yang), Yarn, Twists, Karma, and Renown.'
    },
    dramaCards: {
        label: 'Atmospheric Drama & Tension Pool',
        category: 'World & VTT',
        description: 'Track Stress/Strain Drama Dice and Tension Pool rolls.'
    },
    locationDescendants: {
        label: 'Location Descendants',
        category: 'World & VTT',
        description: 'Treat Locations as full Descendants with SizeAnnexes, Hitches, Wounds, and Connections.'
    },
    actionSpaceTerrain: {
        label: 'Action Space Terrain & Reach',
        category: 'World & VTT',
        description: 'Use Open/Closed/Confined terrain zones, Size Reach, and VTT tactical modifiers.'
    },
    trophyEdgeGlowProgression: {
        label: 'Trophy, Prize & Artefact Edge/Glow Progression',
        category: 'World & VTT',
        description: 'Accumulate Chi into Descendants to unlock and promote/demote Edges and Glows.'
    },
    deathAndImmortality: {
        label: 'Death, Dead Hitches & Afterlife',
        category: 'World & VTT',
        description: 'Enable Dead Hitches, Chi Negation, Quantum Dodging, Yarn-Burst Death Actions, and Afterlife cosmology.'
    },
    monsterFacetsAndPools: {
        label: 'Monster Facets & Monster Pools',
        category: 'Monsters & Hazards',
        description: 'Enable canonical 24-Facet Monster archetypes, Monster Pools, and Monstrous Edge/Glow draws.'
    },
    psychosocialStateMachines: {
        label: 'Psychosocial State Machines & Empathic Maps',
        category: 'Psychosocial & Social',
        description: 'Drive character mood, demeanor, and push/pull transitions through shared Psychosocial Action Spaces.'
    },
    psychosocialBridges: {
        label: 'Role & Mentor Psychosocial Bridge Nodes',
        category: 'Psychosocial & Social',
        description: 'Connect shared Species Spaces to specialized Role and Mentor Spaces via Bridge Nodes.'
    },
    cliqueSocialMaps: {
        label: 'Clique Impressions & Social Maps',
        category: 'Psychosocial & Social',
        description: 'Track -10..+10 Social Ordeal Impressions and Clique connection graphs.'
    },
    characterCatalysts: {
        label: 'Character Catalysts (Factor/Carrot/Peril/Bluff)',
        category: 'Narrative & Arcs',
        description: 'Evaluate dynamic Character Catalysts and catalyst collision resolution.'
    },
    characterArcCompositions: {
        label: 'Musical Character Arc Compositions',
        category: 'Narrative & Arcs',
        description: 'Track Composition beats, bars, key progressions, and Character/Story/Blue notes.'
    },
    autoGains: {
        label: 'Automatic Gain Event Reactor',
        category: 'Gains & Economy',
        description: 'Automatically evaluate Gain triggers from session events via in-session reactors.'
    },
    autoPersonaOrdealGains: {
        label: 'Persona Ordeal Gain Triggers',
        category: 'Gains & Economy',
        description: 'Award Persona Ordeal Gain Chi when matching cards/actions occur in Ordeals.'
    },
    autoMechanicalIChingGains: {
        label: 'Mechanical I-Ching Gain Triggers',
        category: 'Gains & Economy',
        description: 'Award deterministic I-Ching Hexagram and Changing Line Gains automatically.'
    },
    enforceMaxStoredChi: {
        label: 'Chi Class Max Stored Chi Cap',
        category: 'Gains & Economy',
        description: 'Enforce Chi_Class Max_Stored_Chi limits when awarding Chi Gains.'
    },
    requireRefereeGainApproval: {
        label: 'Referee Approval for Narrative Gain Claims',
        category: 'Gains & Economy',
        description: 'Require Referee approval for player-submitted narrative Gain claims (Geometry, Facade, subjective I-Ching).'
    }
});

export const T13_RULE_KEYS = Object.freeze(Object.keys(T13_RULE_DESCRIPTIONS));

const ALL_TRUE = Object.freeze(
    Object.fromEntries(T13_RULE_KEYS.map(key => [key, true]))
);

const ADVANCED_OPTIONAL_OFF = Object.freeze({
    embeddedFacetConflicts: false,
    narrativeTricksFull: false,
    styleReserves: false,
    alternateOrdeals: false,
    trophyEdgeGlowProgression: false,
    deathAndImmortality: false,
    monsterFacetsAndPools: false,
    psychosocialStateMachines: false,
    psychosocialBridges: false,
    cliqueSocialMaps: false,
    characterCatalysts: false,
    characterArcCompositions: false
});

export const T13_RULE_PRESETS = Object.freeze({
    full: Object.freeze({
        preset: 'full',
        ...ALL_TRUE
    }),
    'lite-dice': Object.freeze({
        preset: 'lite-dice',
        ...ALL_TRUE,
        ...ADVANCED_OPTIONAL_OFF,
        cardTests: false,
        dicePoolMode: false,
        diceProficiencyCrisis: false,
        numerologyGeometry: false,
        numerologyCriticals: false,
        numerologyFumbles: false,
        cardCriticals: false,
        cardFumbles: false,
        cardSuitAlignment: false,
        cardTarotBoost: false,
        ordealStages: false,
        ordealZeroProficiencyRule: false,
        ordealRoundDraw: false,
        ordealTideOfBattle: false,
        hitchCompensation: false,
        hitchTierLimits: false,
        annexNimbedProgression: false,
        annexCritFumbleHooks: false,
        swayEconomy: false,
        dramaCards: false,
        autoGains: false,
        autoPersonaOrdealGains: false,
        autoMechanicalIChingGains: false,
        enforceMaxStoredChi: false
    }),
    'lite-card': Object.freeze({
        preset: 'lite-card',
        ...ALL_TRUE,
        ...ADVANCED_OPTIONAL_OFF,
        diceTests: false,
        valueTests: false,
        dicePoolMode: false,
        diceDoubles: false,
        diceBorderline: false,
        diceProficiencyCrisis: false,
        numerologyGeometry: false,
        numerologyCriticals: false,
        numerologyFumbles: false,
        cardTarotBoost: false,
        ordealZeroProficiencyRule: false,
        ordealRoundDraw: false,
        ordealTideOfBattle: false,
        hitchCompensation: false,
        hitchTierLimits: false,
        annexNimbedProgression: false,
        annexCritFumbleHooks: false,
        swayEconomy: false,
        dramaCards: false,
        autoGains: false,
        autoPersonaOrdealGains: false,
        autoMechanicalIChingGains: false,
        enforceMaxStoredChi: false
    })
});

function detectPresetName(settings) {
    for (const [presetName, base] of Object.entries(T13_RULE_PRESETS)) {
        if (T13_RULE_KEYS.every(key => settings[key] === base[key])) {
            return presetName;
        }
    }
    return 'custom';
}

/**
 * Creates a normalized T13 rule settings object.
 * @param {string|object} [presetOrOverrides='full']
 * @returns {object}
 */
export function createRuleSettings(presetOrOverrides = 'full') {
    if (typeof presetOrOverrides === 'string') {
        const base = T13_RULE_PRESETS[presetOrOverrides] || T13_RULE_PRESETS.full;
        return { ...base };
    }
    if (!presetOrOverrides || typeof presetOrOverrides !== 'object') {
        return { ...T13_RULE_PRESETS.full };
    }
    const requestedPreset = typeof presetOrOverrides.preset === 'string' && T13_RULE_PRESETS[presetOrOverrides.preset]
        ? presetOrOverrides.preset
        : 'full';
    const next = { ...T13_RULE_PRESETS[requestedPreset] };
    for (const key of T13_RULE_KEYS) {
        if (typeof presetOrOverrides[key] === 'boolean') {
            next[key] = presetOrOverrides[key];
        }
    }
    if (presetOrOverrides.facetConfig && typeof presetOrOverrides.facetConfig === 'object') {
        next.facetConfig = presetOrOverrides.facetConfig;
    }
    if (presetOrOverrides.gameAxes && typeof presetOrOverrides.gameAxes === 'object') {
        next.gameAxes = { ...presetOrOverrides.gameAxes };
    }
    if (typeof presetOrOverrides.afterlifeType === 'string') {
        next.afterlifeType = presetOrOverrides.afterlifeType;
    }
    next.preset = detectPresetName(next);
    return next;
}

/**
 * Merges a preset switch or partial rule toggle patch into existing settings.
 * @param {object} current
 * @param {object} patch
 * @returns {object}
 */
export function mergeRuleSettings(current = null, patch = {}) {
    const normalizedCurrent = createRuleSettings(current || 'full');
    if (!patch || typeof patch !== 'object') return normalizedCurrent;

    let base = normalizedCurrent;
    if (typeof patch.preset === 'string' && T13_RULE_PRESETS[patch.preset] && patch.preset !== normalizedCurrent.preset) {
        base = { ...T13_RULE_PRESETS[patch.preset] };
    }

    const next = { ...base };
    const overrides = patch.rules && typeof patch.rules === 'object' ? { ...patch, ...patch.rules } : patch;
    for (const key of T13_RULE_KEYS) {
        if (typeof overrides[key] === 'boolean') {
            next[key] = overrides[key];
        }
    }
    if (overrides.facetConfig !== undefined) {
        if (overrides.facetConfig && typeof overrides.facetConfig === 'object') {
            next.facetConfig = overrides.facetConfig;
        } else {
            delete next.facetConfig;
        }
    } else if (normalizedCurrent.facetConfig) {
        next.facetConfig = normalizedCurrent.facetConfig;
    }

    if (overrides.gameAxes && typeof overrides.gameAxes === 'object') {
        next.gameAxes = { ...(normalizedCurrent.gameAxes || {}), ...overrides.gameAxes };
    } else if (normalizedCurrent.gameAxes) {
        next.gameAxes = { ...normalizedCurrent.gameAxes };
    }

    if (typeof overrides.afterlifeType === 'string') {
        next.afterlifeType = overrides.afterlifeType;
    } else if (normalizedCurrent.afterlifeType) {
        next.afterlifeType = normalizedCurrent.afterlifeType;
    }

    next.preset = detectPresetName(next);
    return next;
}

/**
 * Checks whether a specific T13 rule is enabled (defaults to true when settings omitted).
 * @param {object|null|undefined} settings
 * @param {string} ruleKey
 * @returns {boolean}
 */
export function isRuleEnabled(settings, ruleKey) {
    if (!settings || typeof settings !== 'object') return true;
    if (settings[ruleKey] === undefined) return true;
    return Boolean(settings[ruleKey]);
}

export default {
    T13_RULE_DESCRIPTIONS,
    T13_RULE_KEYS,
    T13_RULE_PRESETS,
    createRuleSettings,
    mergeRuleSettings,
    isRuleEnabled
};
