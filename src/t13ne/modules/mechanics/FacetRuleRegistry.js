function ruleKey(facet, system) {
    if (typeof facet !== 'string' || !facet.trim() || typeof system !== 'string' || !system.trim()) {
        throw new TypeError('Facet rule registration requires a Facet name and rule system.');
    }
    return `${facet.trim().toLowerCase()}\u0000${system.trim().toLowerCase()}`;
}

export function describeFacetAspect(facet, system) {
    if (!facet || typeof facet.FacetName !== 'string') {
        throw new TypeError('Facet rule resolution requires a Facet definition.');
    }
    ruleKey(facet.FacetName, system);
    const property = Object.keys(facet).find(name =>
        name.toLowerCase() === system.trim().toLowerCase());
    if (!property) throw new Error(`Facet '${facet.FacetName}' has no '${system}' rule.`);
    const value = facet[property];
    const textProperty = {
        Narrative_Moment: 'Narrative_Text',
        Resolved_Hitch: 'Resolved_Text'
    }[property] || `${property}_Text`;
    const rules = facet[textProperty] ?? value;
    if (rules === null || rules === undefined) {
        throw new Error(`Facet '${facet.FacetName}' has no description for '${property}'.`);
    }
    return {
        facet: facet.FacetName,
        system: property,
        name: typeof value === 'string' ? value : value?.Name ?? null,
        rules
    };
}

export class FacetRuleRegistry {
    #handlers = new Map();

    list(facet) {
        if (!facet || typeof facet.FacetName !== 'string') {
            throw new TypeError('Facet rule catalog requires a Facet definition.');
        }
        const structured = new Set(['Persona', 'Hitch_Rules', 'Emotion_Positive', 'Emotion_Negative', 'FacetAdjectives']);
        return Object.keys(facet)
            .filter(name => structured.has(name) || name === 'Narrative_Moment' || name === 'Resolved_Hitch' ||
                Object.hasOwn(facet, `${name}_Text`))
            .map(system => {
                const entry = this.#handlers.get(ruleKey(facet.FacetName, system));
                return {
                    ...describeFacetAspect(facet, system),
                    source: { facet: facet.FacetName, facetIndex: facet.FacetIndex, aspect: system },
                    status: entry ? 'handler-registered' : 'not-assessed',
                    inputs: entry?.inputs ? [...entry.inputs] : null,
                    dependencies: entry?.dependencies ? [...entry.dependencies] : null
                };
            });
    }

    register({ facet, system, handler, inputs = null, dependencies = null }) {
        const key = ruleKey(facet, system);
        if (typeof handler !== 'function') throw new TypeError('Facet rule handler must be a function.');
        for (const [label, values] of [['inputs', inputs], ['dependencies', dependencies]]) {
            if (values !== null && (!Array.isArray(values) ||
                values.some(value => typeof value !== 'string' || !value.trim()))) {
                throw new TypeError(`Facet rule ${label} must be an array of non-empty strings.`);
            }
        }
        if (this.#handlers.has(key)) throw new Error(`Facet rule '${facet}/${system}' is already registered.`);
        this.#handlers.set(key, {
            handler,
            inputs: inputs && [...inputs],
            dependencies: dependencies && [...dependencies]
        });
    }

    async resolve({ facet, system, context = {} }) {
        const definition = describeFacetAspect(facet, system);
        const key = ruleKey(facet.FacetName, definition.system);
        const entry = this.#handlers.get(key);
        if (!entry) {
            return { ...context, kind: 'adjudication', facet: facet.FacetName, rules: definition.rules };
        }
        const effect = await entry.handler({ facet, context, definition });
        if (!effect || typeof effect !== 'object' || Array.isArray(effect) ||
            typeof effect.kind !== 'string' || !effect.kind.trim()) {
            throw new Error(`Facet rule '${facet.FacetName}/${definition.system}' returned an invalid effect.`);
        }
        return effect;
    }
}

export function createCoreFacetRuleRegistry() {
    const registry = new FacetRuleRegistry();
    registry.register({
        facet: 'Craft',
        system: 'Gnarl',
        inputs: ['proficiencyId', 'bane', 'marks'],
        dependencies: ['Score Difficulty', 'Pip Difficulty'],
        handler: ({ context }) => ({
            kind: 'difficulty', proficiencyId: context.proficiencyId, score: context.bane, pips: context.marks
        })
    });
    registry.register({
        facet: 'Orthodox',
        system: 'Gnarl',
        inputs: ['proficiencyId', 'marks'],
        dependencies: ['Stress'],
        handler: ({ context }) => ({
            kind: 'stress', proficiencyId: context.proficiencyId, amount: context.marks
        })
    });
    registry.register({
        facet: 'Burden',
        system: 'Gnarl',
        inputs: ['proficiencyId', 'bane'],
        dependencies: ['Tao Sway'],
        handler: ({ context }) => ({
            kind: 'sway-expense', proficiencyId: context.proficiencyId, amount: context.bane, sway: 'Tao'
        })
    });
    registry.register({
        facet: 'Liberty',
        system: 'Gnarl',
        inputs: ['proficiencyId', 'bane'],
        dependencies: ['Bane Die', 'Dice Pool'],
        handler: ({ context }) => ({
            kind: 'negative-bane-die', proficiencyId: context.proficiencyId, bane: context.bane
        })
    });
    registry.register({
        facet: 'Miasma',
        system: 'Gnarl',
        inputs: ['proficiencyId', 'bane'],
        dependencies: ['Toxin Attack', 'Wounds'],
        handler: ({ context }) => ({
            kind: 'toxin-attack', proficiencyId: context.proficiencyId, basePips: context.bane / 2, unsoakable: true
        })
    });
    return registry;
}

export const coreFacetRuleRegistry = createCoreFacetRuleRegistry();

const EXTRA_GNARL_SPECS = Object.freeze({
    Inertia: {
        inputs: ['proficiencyId', 'bane', 'marks', 'ruins'],
        dependencies: ['RT', 'GRT'],
        handler: ({ context }) => ({
            kind: 'rt-grt-delay',
            proficiencyId: context.proficiencyId ?? null,
            rtDelta: context.marks ?? 1,
            grtDelta: 1,
            blackoutDurationChi: context.bane ?? 1
        })
    },
    Yonder: {
        inputs: ['proficiencyId', 'bane', 'marks'],
        dependencies: ['Position', 'Size'],
        handler: ({ context }) => ({
            kind: 'displacement',
            proficiencyId: context.proficiencyId ?? null,
            distanceMetres: context.marks ?? 1,
            sizePenalty: 1,
            bane: context.bane ?? 1
        })
    },
    Key: {
        inputs: ['proficiencyId', 'marks'],
        dependencies: ['Stealth', 'Reveal'],
        handler: ({ context }) => ({
            kind: 'exposed',
            proficiencyId: context.proficiencyId ?? null,
            stealthPenalty: context.marks ?? 1,
            revealHidden: true
        })
    },
    Rook: {
        inputs: ['proficiencyId', 'marks', 'ruins'],
        dependencies: ['Proficiencies', 'ActionSpace'],
        handler: ({ context }) => ({
            kind: 'blockage',
            proficiencyId: context.proficiencyId ?? null,
            blockedProficiencies: Math.max(1, context.ruins ?? 1),
            difficultyScore: context.marks ?? 1
        })
    },
    Dominion: {
        inputs: ['proficiencyId', 'bane', 'marks', 'ruins'],
        dependencies: ['Pips', 'Range'],
        handler: ({ context }) => ({
            kind: 'limit',
            proficiencyId: context.proficiencyId ?? null,
            maxScore: context.marks ?? 1,
            maxCards: Math.max(1, context.ruins ?? 1),
            bane: context.bane ?? 1
        })
    },
    Sin: {
        inputs: ['proficiencyId', 'bane', 'ruins'],
        dependencies: ['Wounds', 'Attack'],
        handler: ({ context }) => ({
            kind: 'harm-attack',
            proficiencyId: context.proficiencyId ?? null,
            attackCards: Math.max(1, context.ruins ?? 1),
            bane: context.bane ?? 1
        })
    },
    Awe: {
        inputs: ['proficiencyId', 'ruins', 'marks'],
        dependencies: ['Emotional Attack'],
        handler: ({ context }) => ({
            kind: 'psych-emotion',
            suit: 'Diamonds',
            proficiencyId: context.proficiencyId ?? null,
            effectCards: Math.max(1, context.ruins ?? 1),
            pips: context.marks ?? 1
        })
    },
    Jeer: {
        inputs: ['proficiencyId', 'ruins', 'marks'],
        dependencies: ['Emotional Attack'],
        handler: ({ context }) => ({
            kind: 'psych-emotion',
            suit: 'Clubs',
            proficiencyId: context.proficiencyId ?? null,
            effectCards: Math.max(1, context.ruins ?? 1),
            pips: context.marks ?? 1
        })
    },
    Quiet: {
        inputs: ['proficiencyId', 'ruins'],
        dependencies: ['Success Levels'],
        handler: ({ context }) => ({
            kind: 'suppression',
            proficiencyId: context.proficiencyId ?? null,
            negatedSuccessLevels: Math.max(1, context.ruins ?? 1)
        })
    },
    Phoenix: {
        inputs: ['proficiencyId', 'marks', 'bane'],
        dependencies: ['Boon Reduction'],
        handler: ({ context }) => ({
            kind: 'burning-drain',
            proficiencyId: context.proficiencyId ?? null,
            boonDelta: -(context.marks ?? 1),
            durationChi: context.bane ?? 1
        })
    },
    Fury: {
        inputs: ['proficiencyId', 'ruins'],
        dependencies: ['Ordeal Action', 'Attack'],
        handler: ({ context }) => ({
            kind: 'berserk',
            proficiencyId: context.proficiencyId ?? null,
            extraAttackCards: Math.max(1, context.ruins ?? 1),
            defensePenaltyCards: 1
        })
    },
    Virtue: {
        inputs: ['proficiencyId', 'bane'],
        dependencies: ['Ordeal Action'],
        handler: ({ context }) => ({
            kind: 'prudence-prepare',
            proficiencyId: context.proficiencyId ?? null,
            requiredPrepareActions: 1,
            difficulty: context.bane ?? 1
        })
    },
    Trial: {
        inputs: ['proficiencyId', 'bane'],
        dependencies: ['Tests'],
        handler: ({ context }) => ({
            kind: 'forced-test',
            proficiencyId: context.proficiencyId ?? null,
            difficulty: context.bane ?? 1
        })
    },
    Nature: {
        inputs: ['proficiencyId', 'bane'],
        dependencies: ['Tests', 'Behavior'],
        handler: ({ context }) => ({
            kind: 'instinct-compulsion',
            proficiencyId: context.proficiencyId ?? null,
            resistDifficulty: context.bane ?? 1
        })
    },
    Enigma: {
        inputs: ['proficiencyId', 'marks'],
        dependencies: ['Tests', 'Umbral'],
        handler: ({ context }) => ({
            kind: 'umbral-shadows',
            proficiencyId: context.proficiencyId ?? null,
            perceptionPenalty: context.marks ?? 1,
            suppressQuestionsSL: 1
        })
    },
    Gossamer: {
        inputs: ['proficiencyId', 'marks'],
        dependencies: ['Fumbles', 'Movement'],
        handler: ({ context }) => ({
            kind: 'tangling',
            proficiencyId: context.proficiencyId ?? null,
            fumbleOnMin: true,
            movementPenalty: context.marks ?? 1
        })
    },
    Heresy: {
        inputs: ['proficiencyId', 'marks'],
        dependencies: ['Tests', 'Alignment'],
        handler: ({ context }) => ({
            kind: 'distorted-alignment',
            proficiencyId: context.proficiencyId ?? null,
            scorePenalty: context.marks ?? 1,
            invertAlignment: true
        })
    },
    Wyrd: {
        inputs: ['proficiencyId', 'bane'],
        dependencies: ['Twists', 'Plot'],
        handler: ({ context }) => ({
            kind: 'fate-ruling',
            proficiencyId: context.proficiencyId ?? null,
            twistGrantedToReferee: 1,
            bane: context.bane ?? 1
        })
    },
    Zeal: {
        inputs: ['proficiencyId', 'marks'],
        dependencies: ['Stress', 'Movement'],
        handler: ({ context }) => ({
            kind: 'over-intensity',
            proficiencyId: context.proficiencyId ?? null,
            stressDelta: Math.max(1, Math.trunc((context.marks ?? 1) / 2))
        })
    }
});

export function createExtendedFacetRuleRegistry() {
    const registry = createCoreFacetRuleRegistry();
    for (const [facet, spec] of Object.entries(EXTRA_GNARL_SPECS)) {
        registry.register({
            facet,
            system: 'Gnarl',
            inputs: spec.inputs,
            dependencies: spec.dependencies,
            handler: spec.handler
        });
    }
    return registry;
}

export const extendedFacetRuleRegistry = createExtendedFacetRuleRegistry();

const CORE_GNARL_HANDLERS = Object.freeze({
    Craft: ({ context }) => ({
        kind: 'difficulty', proficiencyId: context.proficiencyId ?? null, score: context.bane, pips: context.marks
    }),
    Orthodox: ({ context }) => ({
        kind: 'stress', proficiencyId: context.proficiencyId ?? null, amount: context.marks
    }),
    Burden: ({ context }) => ({
        kind: 'sway-expense', proficiencyId: context.proficiencyId ?? null, amount: context.bane, sway: 'Tao'
    }),
    Liberty: ({ context }) => ({
        kind: 'negative-bane-die', proficiencyId: context.proficiencyId ?? null, bane: context.bane
    }),
    Miasma: ({ context }) => ({
        kind: 'toxin-attack', proficiencyId: context.proficiencyId ?? null, basePips: context.bane / 2, unsoakable: true
    })
});

/**
 * Synchronously resolves any of the 24 Facet Gnarls into a structured rule effect.
 */
export function resolveFacetGnarlSync(facet, context = {}, { extended = true } = {}) {
    const def = describeFacetAspect(facet, 'Gnarl');
    const coreHandler = CORE_GNARL_HANDLERS[facet.FacetName];
    if (coreHandler) {
        return coreHandler({ facet, context, definition: def });
    }
    if (extended && EXTRA_GNARL_SPECS[facet.FacetName]) {
        return EXTRA_GNARL_SPECS[facet.FacetName].handler({ facet, context, definition: def });
    }
    return { ...context, kind: 'adjudication', facet: facet.FacetName, name: def.name, rules: def.rules };
}
