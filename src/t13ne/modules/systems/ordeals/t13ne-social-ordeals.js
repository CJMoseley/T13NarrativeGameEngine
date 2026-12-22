import CodexLoader from "../../codex/CodexLoader.js";
import Logger from "../../../core/Logger.js";
import T13NE from '../../../T13NE.js';
import { calculateCanonicalImpression } from '../../mechanics/T13GeometryRuntime.js';
import socialOrdealLevelsData from '../../../data/json/ordeals/socialordeals/socialOrdealLevels.json' with { type: 'json' };

let _socialOrdealSeq = 0;

export function evaluateSocialLevelResponse(level = 0) {
    const clamped = Math.max(-10, Math.min(10, Math.round(Number(level) || 0)));
    const entry = socialOrdealLevelsData.find(l => Number(l.Level) === clamped)
        || socialOrdealLevelsData.find(l => Number(l.Level) === 0);
    return {
        level: clamped,
        type: entry?.Type || 'Neutral',
        impression: entry?.Impression || '😐',
        description: entry?.Description || '',
        response: entry?.Response || ''
    };
}

export function resolveBystanderSocialAction(bystander, target, actionType = 'Boo', testResult = {}) {
    const actionMap = {
        'Boo': { Suggested_Facets: 'Awe, Dominion', Impression_Gain: -1, Impression_Loss: 1, Reaction_Gain: -1, Reaction_Loss: 0 },
        'Cheer-on': { Suggested_Facets: 'Zeal, Grace', Impression_Gain: 1, Impression_Loss: 0, Reaction_Gain: 1, Reaction_Loss: 0 },
        'Humiliate': { Suggested_Facets: 'Dominion, Cunning', Impression_Gain: -2, Impression_Loss: 2, Reaction_Gain: -2, Reaction_Loss: 1 },
        'Insult': { Suggested_Facets: 'Fury, Cunning', Impression_Gain: -1, Impression_Loss: 2, Reaction_Gain: -1, Reaction_Loss: 1 }
    };
    const spec = actionMap[actionType] || actionMap['Boo'];
    const base = resolveSocialAction(bystander, target, spec, testResult);
    return {
        ...base,
        bystanderAction: actionType
    };
}

export function parseSuggestedFacets(rawFacets) {
    if (Array.isArray(rawFacets)) {
        return rawFacets.map(s => String(s).trim()).filter(Boolean);
    }
    if (typeof rawFacets === 'string') {
        return rawFacets.split(',').map(s => s.trim()).filter(Boolean);
    }
    return [];
}

function parseRangeDelta(spec, success) {
    if (typeof spec === 'number' && Number.isFinite(spec)) return spec;
    const str = String(spec || '').trim();
    const rangeMatch = str.match(/^([+-]?\d+)\s*to\s*([+-]?\d+)$/i);
    if (rangeMatch) {
        const low = parseInt(rangeMatch[1], 10);
        const high = parseInt(rangeMatch[2], 10);
        return success ? high : low;
    }
    const single = parseInt(str, 10);
    if (Number.isFinite(single)) {
        return success ? single : (single > 0 ? -1 : single);
    }
    return success ? 1 : -1;
}

export function resolveSocialAction(actor, target, actionDef = {}, testResult = {}) {
    const suggestedFacets = parseSuggestedFacets(actionDef?.Suggested_Facets || 'Awe, Dominion');
    const primaryFacet = suggestedFacets[0] || 'Awe';
    const success = Boolean(testResult?.success);
    const impDelta = actionDef?.Impression_Gain !== undefined || actionDef?.Impression_Loss !== undefined
        ? (success ? Number(actionDef.Impression_Gain || 1) : -Number(actionDef.Impression_Loss || 1))
        : parseRangeDelta(actionDef?.Impression, success);
    const reactDelta = actionDef?.Reaction_Gain !== undefined || actionDef?.Reaction_Loss !== undefined
        ? (success ? Number(actionDef.Reaction_Gain || 0) : -Number(actionDef.Reaction_Loss || 0))
        : parseRangeDelta(actionDef?.Reaction ?? '0', success);

    const actorId = actor?.id || actor?.name || 'actor';
    const targetId = target?.id || target?.name || 'target';

    if (target) {
        if (!target.impressions) target.impressions = {};
        if (typeof target.impressions[actorId] === 'number') {
            const val = target.impressions[actorId];
            target.impressions[actorId] = { current: val, first: val, history: [] };
        } else if (!target.impressions[actorId]) {
            target.impressions[actorId] = { current: 0, first: 0, history: [] };
        }
        const rec = target.impressions[actorId];
        rec.current = Math.max(-10, Math.min(10, Number(rec.current || 0) + impDelta));

        if (!target.impressionHistory) target.impressionHistory = {};
        const hist = target.impressionHistory[actorId] || { count: 0, sustainedDelta: 0 };
        if (Math.abs(impDelta) >= 2) {
            hist.count += 1;
            hist.sustainedDelta += impDelta;
        } else {
            hist.count = 0;
            hist.sustainedDelta = 0;
        }
        if (hist.count >= 3) {
            rec.first = rec.current;
            target.firstImpressions = target.firstImpressions || {};
            target.firstImpressions[actorId] = rec.current;
        }
        target.impressionHistory[actorId] = hist;
    }

    if (actor) {
        if (!actor.reactions) actor.reactions = {};
        actor.reactions[targetId] = Math.max(-10, Math.min(10, Number(actor.reactions[targetId] || 0) + reactDelta));
    }

    const currentImpression = target?.impressions?.[actorId]?.current ?? 0;
    return {
        primaryFacet,
        suggestedFacets,
        impDelta,
        reactDelta,
        currentImpression,
        currentReaction: actor?.reactions?.[targetId] ?? 0,
        levelResponse: evaluateSocialLevelResponse(currentImpression)
    };
}

export function applyTopologicalPsychDefence(character, space, defenceType, attack = {}) {
    if (!space || !Array.isArray(space.nodes)) return { mutated: false };
    const targetFacet = attack.targetFacet || 'Awe';
    if (defenceType === 'Denial') {
        space.nodes.forEach(node => {
            if (node.facet === targetFacet) {
                node.hasDenialVeil = true;
                node.perceptionDifficulty = (node.perceptionDifficulty || 0) + 10;
            }
        });
        return { mutated: true, effect: 'DenialVeil' };
    }
    if (defenceType === 'Displacement') {
        _socialOrdealSeq += 1;
        const portal = {
            id: `portal_${_socialOrdealSeq}`,
            sourceFacet: targetFacet,
            targetFacet: attack.redirectFacet || 'Burden'
        };
        space.conceptPortals = space.conceptPortals || [];
        space.conceptPortals.push(portal);
        return { mutated: true, effect: 'ConceptPortal', portal };
    }
    if (defenceType === 'Dissociation') {
        const targetNode = space.nodes.find(n => n.facet === targetFacet);
        if (targetNode) {
            targetNode.isLockedOut = true;
            targetNode.lockoutObstacleCard = attack.card || { pip: 10, suit: 'Spades' };
        }
        return { mutated: true, effect: 'NodeLockout' };
    }
    if (defenceType === 'Repression') {
        character.repressedMemories = character.repressedMemories || [];
        character.repressedMemories.push({
            card: attack.card || null,
            facet: targetFacet,
            dailyStressTick: 1
        });
        return { mutated: true, effect: 'RepressedMemory' };
    }
    if (defenceType === 'Reaction Formation') {
        space.fortresses = space.fortresses || [];
        space.fortresses.push({ facet: targetFacet, inverted: true });
        return { mutated: true, effect: 'ReactionFortress' };
    }
    return { mutated: false };
}

/**
 * Module for handling T13NE Social Ordeals.
 * Manages Impressions, Social Actions, and Psychosocial interactions.
 */
class T13NE_SocialOrdeals {
    constructor() {
        this.actions = [];
        this.levels = [];
        this.interactionTypes = [];
        this.initialized = false;
    }

    /**
     * Initializes the Social Ordeals module by loading data from the codex.
     */
    async initialize() {
        if (this.initialized) return;
        try {
            this.actions = await CodexLoader.getData('ordeals', 'socialordeals/socialOrdealActions.json') || [];
            this.levels = await CodexLoader.getData('ordeals', 'socialordeals/socialOrdealLevels.json') || [];
            this.interactionTypes = await CodexLoader.getData('ordeals', 'socialordeals/interactionTypes.json') || [];
            this.initialized = true;
            Logger.message('T13NE_SocialOrdeals: Initialized successfully.');
        } catch (error) {
            Logger.error(`T13NE_SocialOrdeals: Initialization failed: ${error}`);
        }
    }

    /**
     * Calculates the Zeroth Impression between two characters based on Geometry.
     * @param {object} observer - The character forming the impression.
     * @param {object} subject - The character being observed.
     * @returns {object} Impression data { level: number, description: string }
     */
    calculateZerothImpression(observer, subject) {
        let impressionLevel = 0;
        let description = "Neutral";

        if (observer.geometry && subject.geometry) {
            const subGeoNum = subject.geometry.Geo ? subject.geometry.Geo.Number : null;
            const harmonics = observer.geometry.GeoHarmonics;

            if (subGeoNum && harmonics) {
                const canon = calculateCanonicalImpression(harmonics, subGeoNum);
                impressionLevel += canon.impression;
            }
        }

        // Map level to Social Ordeal Levels
        const levelData = this.getSocialLevel(impressionLevel);
        if (levelData) {
            description = levelData.Impression || description;
        }

        return { level: impressionLevel, description };
    }

    /**
     * Calculates Social Modifiers (Success/Failure Levels) based on Geometry.
     * @param {object} actor 
     * @param {object} target 
     */
    getSocialModifiers(actor, target) {
        let successLevels = 0;
        let failureLevels = 0;
        const details = [];

        if (actor.geometry && target.geometry) {
            const targetGeoNum = target.geometry.Geo ? target.geometry.Geo.Number : null;

            // Soul Geometry Attraction
            if (actor.geometry.Soul === targetGeoNum) {
                successLevels++;
                details.push("Soul Geometry Attraction (+1 Success Level)");
            }

            // Facade / Masking
            if (actor.geometry.Facade !== actor.geometry.GeometryNumber) {
                failureLevels++;
                details.push("Geometry Masking Discomfort (+1 Failure Level)");
            }

            // Harmonics
            const harmonics = actor.geometry.GeoHarmonics;
            if (harmonics) {
                if (harmonics.Perfect === targetGeoNum) {
                    successLevels++;
                    details.push("Perfect Harmony (+1 Success Level)");
                }
                if (harmonics.Nemesis === targetGeoNum) {
                    failureLevels++;
                    details.push("Nemesis Dissonance (+1 Failure Level)");
                }
            }
        }

        return { successLevels, failureLevels, details };
    }

    /**
     * Retrieves the Social Level definition for a given numeric level.
     * @param {number} levelIndex 
     * @returns {object|null}
     */
    getSocialLevel(levelIndex) {
        // Assuming levels are sorted or we find the closest match
        return this.levels.find(l => l.Level == levelIndex) || null;
    }

    /**
     * Performs a Social Action.
     * @param {object} actor - The character performing the action.
     * @param {object} target - The target character.
     * @param {string} actionName - The name of the social action (e.g., 'Charm').
     * @param {object} options - Additional options for the test.
     */
    async performSocialAction(actor, target, actionName, options = {}) {
        const actionData = this.actions.find(a => a.Type === actionName || a.Name === actionName);

        const Tests = T13NE.getModule('Tests');
        if (!Tests) return { success: false, message: "Tests module not loaded." };

        // Determine Facet from actionData or options, default to Dominion
        const parsedFacets = parseSuggestedFacets(actionData?.Suggested_Facets);
        const facet = options.facet || parsedFacets[0] || actionData?.Facet || 'Dominion';

        // Difficulty might be based on Target's Social Defence or Impression
        // Default difficulty 10 if not specified
        let difficulty = options.difficulty || 10;

        // Apply Social Modifiers
        const modifiers = this.getSocialModifiers(actor, target);

        // Perform Test
        const result = await Tests.performTest('Dice', actor, {
            facet: facet,
            difficulty: difficulty,
            successLevels: (options.successLevels || 0) + modifiers.successLevels,
            failureLevels: (options.failureLevels || 0) + modifiers.failureLevels,
            ...options
        });

        // Update Impressions and Reactions based on result
        const socialResolution = resolveSocialAction(actor, target, actionData || {}, result);
        result.socialResolution = socialResolution;

        // Append modifier details to result
        if (modifiers.details.length > 0) result.details.push(...modifiers.details);

        return result;
    }

    updateImpression(observer, subject, change) {
        if (!observer.impressions) observer.impressions = {};
        const subjectId = subject.id || subject.name;

        if (observer.impressions[subjectId] === undefined) {
            const zeroth = this.calculateZerothImpression(observer, subject);
            observer.impressions[subjectId] = {
                current: zeroth.level,
                first: zeroth.level,
                history: []
            };
        }

        // Handle legacy format if it exists (just a number)
        if (typeof observer.impressions[subjectId] === 'number') {
            const val = observer.impressions[subjectId];
            observer.impressions[subjectId] = { current: val, first: val, history: [] };
        }

        const record = observer.impressions[subjectId];
        record.current += change;
        // Clamp between -10 and 10
        record.current = Math.max(-10, Math.min(10, record.current));

        Logger.message(`T13NE_SocialOrdeals: ${observer.name}'s impression of ${subject.name} is now ${record.current}.`);
    }

    /**
     * Transfers stress from a Histrionic character to another.
     * @param {object} actor - The Histrionic character.
     * @param {object} target - The target character.
     */
    async transferStress(actor, target, targetFacet = null) {
        const Stress = T13NE.getModule('Stress');
        if (!Stress) return;

        // Check if actor is Histrionic (has Overstressed or Fully Strained die)
        let isHistrionic = false;
        let overstressedCount = 0;
        if (actor.stressState) {
            for (const dieId in actor.stressState) {
                const state = actor.stressState[dieId];
                if (state.stress >= state.maxStress || state.strains >= state.stressStrainLimit) {
                    isHistrionic = true;
                    if (state.stress >= state.maxStress) overstressedCount++;
                }
            }
        }

        if (isHistrionic) {
            const reliefAmount = overstressedCount + 1;

            // Relieve actor
            if (actor.stressState) {
                let remaining = reliefAmount;
                for (const dieId in actor.stressState) {
                    if (remaining <= 0) break;
                    const currentStress = actor.stressState[dieId]?.stress || 0;
                    if (currentStress <= 0) continue;
                    const toRelieve = Math.min(remaining, currentStress);
                    await Stress.relieveStress(actor, dieId, toRelieve);
                    remaining -= toRelieve;
                }
            }

            // Derive target's actual Facet and Boon from facetweb rather than hardcoding 'Generic' / 13
            let resolvedDieId = targetFacet ? `Facet:${targetFacet}` : 'Facet:Awe';
            let resolvedBoon = 13;
            const firstStat = target?.facetweb?.Stats?.[0];
            if (targetFacet && target?.facetweb?.Stats) {
                const match = target.facetweb.Stats.find(s => s.Facet === targetFacet || s.Antifacet === targetFacet);
                if (match) {
                    resolvedBoon = match.Facet === targetFacet ? (match.Facet_Boon ?? 13) : (match.Antifacet_Boon ?? 13);
                }
            } else if (firstStat) {
                resolvedDieId = `Facet:${firstStat.Facet || 'Awe'}`;
                resolvedBoon = firstStat.Facet_Boon ?? 13;
            }
            resolvedBoon += (target?.scaleModifier || 0);

            await Stress.addStress(target, resolvedDieId, reliefAmount + 1, resolvedBoon);
            Logger.message(`T13NE_SocialOrdeals: ${actor.name} transferred stress to ${target.name} (${resolvedDieId}, Boon ${resolvedBoon}).`);
        }
    }

    /**
     * Applies a Psychological Defence to an incoming emotional attack.
     * @param {object} character - The defending character.
     * @param {string} defenceType - The type of defence (e.g., 'Denial', 'Projection').
     * @param {object} attack - The incoming attack data (cards, pips, emotion).
     */
    applyPsychologicalDefence(character, defenceType, attack = {}, space = null) {
        Logger.message(`T13NE_SocialOrdeals: ${character.name} uses ${defenceType} against ${attack.emotion || 'Attack'}.`);

        let result = { defenceType, mitigated: false, stressCost: 0, narrative: '', topology: null };

        switch (defenceType) {
            case 'Denial':
                result.mitigated = true;
                result.narrative = `${character.name} refuses to accept the reality of the situation.`;
                break;
            case 'Avoidance':
                result.narrative = `${character.name} tries to avoid the source of the emotion.`;
                break;
            case 'Projection':
                result.mitigated = true;
                result.narrative = `${character.name} projects their feelings onto ${attack.source || 'others'}.`;
                break;
            case 'Rationalization':
                result.mitigated = true;
                result.narrative = `${character.name} explains away the event logically.`;
                break;
            case 'Repression':
                result.mitigated = true;
                result.narrative = `${character.name} buries the feeling deep inside.`;
                if (!character.repressedEmotions) character.repressedEmotions = [];
                _socialOrdealSeq += 1;
                character.repressedEmotions.push({ ...attack, sequence: _socialOrdealSeq });
                break;
            case 'Acting out':
            case 'Displacement':
            case 'Dissociation':
            case 'Distortion':
            case 'Frenzy':
            case 'Hysteria':
            case 'Monstrous':
            case 'Passive-Aggression':
            case 'Posturing':
            case 'Reaction Formation':
            case 'Reflection':
            case 'Regression':
            case 'Sublimation':
            case 'Suppression':
            case 'Working Through':
                result.mitigated = true;
                result.narrative = `${character.name} channels ${defenceType} to absorb or redirect the emotional impact.`;
                break;
            default:
                result.narrative = `${character.name} attempts ${defenceType}.`;
        }

        if (space) {
            result.topology = applyTopologicalPsychDefence(character, space, defenceType, attack);
        }

        return result;
    }

    // --- Psychosocial Space Factories ---

    createTriangularMap(character) {
        return {
            name: `${character.name}'s Empathic Map`,
            type: 'Triangular',
            owner: character.id,
            currentState: 'Thoughts and Feelings',
            states: [
                { id: 'Thoughts and Feelings', name: 'Thoughts and Feelings', description: 'Internal state, unaware of surroundings.' },
                { id: 'Intentions and Reactions', name: 'Intentions and Reactions', description: 'Acting, reacting, moving towards goals.' },
                { id: 'Beliefs and Education', name: 'Beliefs and Education', description: 'Communicating beliefs, learning, arguing.' }
            ],
            moveToState: (char, stateId) => { char.psychosocialSpace.currentState = stateId; }
        };
    }

    createHexagonalMap(character) {
        return {
            name: `${character.name}'s Empathic Map`,
            type: 'Hexagonal',
            owner: character.id,
            currentState: 'Socializing',
            states: [
                { id: 'Socializing', name: 'Socializing', description: 'Making friends, chatting.' },
                { id: 'Mood', name: 'Mood', description: 'Experiencing specific emotion or mood.' },
                { id: 'Considering', name: 'Considering', description: 'Thinking, weighing consequences.' },
                { id: 'Aware', name: 'Aware', description: 'Sensing and aware of something.' },
                { id: 'Focused', name: 'Focused', description: 'Focused on task at hand.' },
                { id: 'Yearning', name: 'Yearning', description: 'Driven by motivation, goal or desire.' }
            ],
            moveToState: (char, stateId) => { char.psychosocialSpace.currentState = stateId; }
        };
    }
}

export default new T13NE_SocialOrdeals();







