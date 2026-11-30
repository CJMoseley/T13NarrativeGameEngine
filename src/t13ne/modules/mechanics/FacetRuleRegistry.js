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
        inputs: ['proficiencyId', 'bane', 'marks', 'ruins', 'gnarlCount'],
        dependencies: ['RT', 'GRT', 'Extend Duration'],
        handler: ({ context }) => {
            const count = Math.max(1, context.gnarlCount ?? 1);
            return {
                kind: 'rt-grt-delay',
                proficiencyId: context.proficiencyId ?? null,
                rtDelta: context.marks ?? 1,
                grtDelta: count >= 2 ? (context.ruins ?? 1) : 0,
                blackoutDurationSway: count >= 3 ? (context.bane ?? 1) : 0
            };
        }
    },
    Yonder: {
        inputs: ['proficiencyId', 'bane'],
        dependencies: ['Movement', 'Size', 'Potency'],
        handler: ({ context }) => ({
            kind: 'displacement',
            proficiencyId: context.proficiencyId ?? null,
            movementScore: context.bane ?? 1,
            orSizeShift: true,
            scalesByPotency: true
        })
    },
    Key: {
        inputs: ['proficiencyId', 'bane', 'marks'],
        dependencies: ['Group Size', 'Location Size', 'Difficulty'],
        handler: ({ context }) => ({
            kind: 'exposed',
            proficiencyId: context.proficiencyId ?? null,
            hideGroupOrLocationSway: context.bane ?? 1,
            hideDifficultyScore: context.bane ?? 1,
            hideDifficultyPips: context.marks ?? 1
        })
    },
    Rook: {
        inputs: ['proficiencyId', 'marks'],
        dependencies: ['Proficiencies'],
        handler: ({ context }) => ({
            kind: 'blockage',
            proficiencyId: context.proficiencyId ?? null,
            blockedProficiencies: context.marks ?? 1
        })
    },
    Dominion: {
        inputs: ['proficiencyId', 'bane', 'marks', 'ruins'],
        dependencies: ['Score', 'Pips', 'Ordeal Cards'],
        handler: ({ context }) => ({
            kind: 'limit',
            proficiencyId: context.proficiencyId ?? null,
            maxRangeScore: Math.max(0, 52 - (context.bane ?? 1)),
            maxCardPips: Math.max(0, 16 - (context.marks ?? 1)),
            maxCards: Math.max(0, 4 - (context.ruins ?? 1))
        })
    },
    Sin: {
        inputs: ['proficiencyId', 'bane', 'ruins'],
        dependencies: ['Wounds', 'Attack', 'Stakes'],
        handler: ({ context }) => ({
            kind: 'harm-attack',
            proficiencyId: context.proficiencyId ?? null,
            attackCards: Math.max(1, context.ruins ?? 1),
            soakable: true,
            stakes: 'current',
            bane: context.bane ?? 1
        })
    },
    Awe: {
        inputs: ['proficiencyId', 'bane', 'gnarlCount'],
        dependencies: ['Psych Attack', 'Emotions', 'Stakes'],
        handler: ({ context }) => ({
            kind: 'psych-emotion',
            suit: 'Diamonds',
            proficiencyId: context.proficiencyId ?? null,
            cards: Math.max(1, context.gnarlCount ?? 1),
            pips: (context.bane ?? 1) / 2,
            stakes: 'current'
        })
    },
    Jeer: {
        inputs: ['proficiencyId', 'marks', 'gnarlCount'],
        dependencies: ['Psych Attack', 'Emotions', 'Stakes'],
        handler: ({ context }) => ({
            kind: 'psych-emotion',
            suit: 'Clubs',
            proficiencyId: context.proficiencyId ?? null,
            cards: Math.max(1, context.gnarlCount ?? 1),
            bonusPips: context.marks ?? 1,
            target: 'observers',
            stakes: 'current'
        })
    },
    Quiet: {
        inputs: ['proficiencyId', 'marks'],
        dependencies: ['Success Levels', 'Unheard Successes'],
        handler: ({ context }) => ({
            kind: 'suppression',
            proficiencyId: context.proficiencyId ?? null,
            negatedSuccessLevels: context.marks ?? 1,
            everySecondSL: true,
            leftoverConvertedTo: 'Unheard'
        })
    },
    Phoenix: {
        inputs: ['proficiencyId', 'marks', 'ruins'],
        dependencies: ['Boon Reduction', 'Anti-Facet Link'],
        handler: ({ context }) => ({
            kind: 'burning-drain',
            proficiencyId: context.proficiencyId ?? null,
            totalBoonLoss: context.marks ?? 1,
            maxPerAnnexLoss: context.ruins ?? 1,
            characterFacetBoonLoss: context.ruins ?? 1,
            unlinksAffectedFacets: true
        })
    },
    Fury: {
        inputs: ['proficiencyId', 'ruins'],
        dependencies: ['Annex Activation', 'RT'],
        handler: ({ context }) => ({
            kind: 'berserk',
            proficiencyId: context.proficiencyId ?? null,
            activatesStrongestReadyAnnex: true,
            overrideAnnexRT: context.ruins ?? 1,
            randomTargetInLocation: true
        })
    },
    Virtue: {
        inputs: ['proficiencyId', 'marks', 'ruins'],
        dependencies: ['Ordeal Prepare'],
        handler: ({ context }) => ({
            kind: 'prudence-prepare',
            proficiencyId: context.proficiencyId ?? null,
            totalPrepareCards: context.marks ?? 1,
            preparePerActionCards: context.ruins ?? 1
        })
    },
    Trial: {
        inputs: ['proficiencyId', 'marks'],
        dependencies: ['Tests', 'Potency'],
        handler: ({ context }) => ({
            kind: 'forced-test',
            proficiencyId: context.proficiencyId ?? null,
            difficultyMarks: context.marks ?? 1,
            scalesByPotency: true
        })
    },
    Nature: {
        inputs: ['proficiencyId', 'bane', 'marks'],
        dependencies: ['Action', 'Score', 'Pips'],
        handler: ({ context }) => ({
            kind: 'instinct-action',
            proficiencyId: context.proficiencyId ?? null,
            score: context.bane ?? 1,
            pips: context.marks ?? 1
        })
    },
    Enigma: {
        inputs: ['proficiencyId', 'bane', 'gnarlCount'],
        dependencies: ['Umbral'],
        handler: ({ context }) => ({
            kind: 'shadow-umbral',
            proficiencyId: context.proficiencyId ?? null,
            umbralBoon: context.bane ?? 1,
            count: Math.max(1, context.gnarlCount ?? 1)
        })
    },
    Gossamer: {
        inputs: ['proficiencyId', 'ruins'],
        dependencies: ['Tangle', 'Umbral'],
        handler: ({ context }) => ({
            kind: 'tangling',
            proficiencyId: context.proficiencyId ?? null,
            tangleUmbralCount: Math.max(1, context.ruins ?? 1),
            appliesToAllActions: true
        })
    },
    Heresy: {
        inputs: ['proficiencyId', 'bane', 'marks', 'ruins'],
        dependencies: ['Communication'],
        handler: ({ context }) => ({
            kind: 'distorted-communication',
            proficiencyId: context.proficiencyId ?? null,
            removeLetters: context.bane ?? 1,
            alterWords: context.marks ?? 1,
            addWords: context.ruins ?? 1
        })
    },
    Wyrd: {
        inputs: ['proficiencyId', 'bane'],
        dependencies: ['Sway', 'Potency', 'Plot'],
        handler: ({ context }) => ({
            kind: 'fate-ruling',
            proficiencyId: context.proficiencyId ?? null,
            rulingSway: context.bane ?? 1,
            scalesByPotency: true
        })
    },
    Zeal: {
        inputs: ['proficiencyId', 'bane', 'marks', 'ruins'],
        dependencies: ['Nimbed', 'Opposing Annexes'],
        handler: ({ context }) => ({
            kind: 'intensity-opposing-nimbeds',
            proficiencyId: context.proficiencyId ?? null,
            opposingAnnexCount: context.marks ?? 1,
            nimbedsPerAnnex: context.ruins ?? 1,
            nimbedBoon: context.bane ?? 1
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
