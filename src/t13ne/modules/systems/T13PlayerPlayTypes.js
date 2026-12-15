/**
 * T13PlayerPlayTypes
 * Manages the 29 Player Play Types, Session Zero childhood-to-adulthood wizard,
 * harmonic Embedded-Facet-Conflicts resolver, and 4 gameAxes mechanical enforcement.
 */

export const GAME_AXES = ['narrative', 'simulationist', 'tactical', 'creative'];

export const PLAYER_PLAY_TYPES = [
    { id: 1, name: 'Actor', primaryAxis: 'narrative', tags: ['roleplay', 'character', 'emotion'] },
    { id: 2, name: 'Explorer', primaryAxis: 'simulationist', tags: ['discovery', 'world', 'travel'] },
    { id: 3, name: 'Instigator', primaryAxis: 'narrative', tags: ['action', 'chaos', 'momentum'] },
    { id: 4, name: 'Power Gamer', primaryAxis: 'tactical', tags: ['optimization', 'mechanics', 'builds'] },
    { id: 5, name: 'Tactician', primaryAxis: 'tactical', tags: ['positioning', 'strategy', 'combat'] },
    { id: 6, name: 'Storyteller', primaryAxis: 'narrative', tags: ['arc', 'theme', 'drama'] },
    { id: 7, name: 'Specialist', primaryAxis: 'tactical', tags: ['niche', 'mastery', 'focus'] },
    { id: 8, name: 'Casual', primaryAxis: 'narrative', tags: ['social', 'relaxed', 'accessible'] },
    { id: 9, name: 'Method Actor', primaryAxis: 'narrative', tags: ['immersion', 'voice', 'interiority'] },
    { id: 10, name: 'Worldbuilder', primaryAxis: 'creative', tags: ['lore', 'setting', 'culture'] },
    { id: 11, name: 'Puzzle Solver', primaryAxis: 'simulationist', tags: ['deduction', 'logic', 'mysteries'] },
    { id: 12, name: 'Completionist', primaryAxis: 'simulationist', tags: ['quests', 'collection', 'thorough'] },
    { id: 13, name: 'Min-Maxer', primaryAxis: 'tactical', tags: ['efficiency', 'math', 'synergy'] },
    { id: 14, name: 'Support', primaryAxis: 'tactical', tags: ['teamwork', 'buffs', 'enabler'] },
    { id: 15, name: 'Leader', primaryAxis: 'narrative', tags: ['command', 'coordination', 'rally'] },
    { id: 16, name: 'Lone Wolf', primaryAxis: 'simulationist', tags: ['independence', 'stealth', 'self-reliant'] },
    { id: 17, name: 'Trickster', primaryAxis: 'creative', tags: ['subversion', 'wit', 'improvisation'] },
    { id: 18, name: 'Lorekeeper', primaryAxis: 'simulationist', tags: ['history', 'canon', 'records'] },
    { id: 19, name: 'Crafter', primaryAxis: 'creative', tags: ['invention', 'items', 'systems'] },
    { id: 20, name: 'Diplomat', primaryAxis: 'narrative', tags: ['negotiation', 'factions', 'peace'] },
    { id: 21, name: 'Daredevil', primaryAxis: 'creative', tags: ['stunts', 'risk', 'spectacle'] },
    { id: 22, name: 'Investigator', primaryAxis: 'simulationist', tags: ['clues', 'forensics', 'truth'] },
    { id: 23, name: 'Chronicler', primaryAxis: 'narrative', tags: ['notes', 'recap', 'legacy'] },
    { id: 24, name: 'Sandboxer', primaryAxis: 'simulationist', tags: ['agency', 'emergent', 'open'] },
    { id: 25, name: 'Director', primaryAxis: 'creative', tags: ['framing', 'pacing', 'cinema'] },
    { id: 26, name: 'Improviser', primaryAxis: 'creative', tags: ['spontaneous', 'yes-and', 'adaptable'] },
    { id: 27, name: 'Strategist', primaryAxis: 'tactical', tags: ['planning', 'logistics', 'foresight'] },
    { id: 28, name: 'Empath', primaryAxis: 'narrative', tags: ['bonds', 'healing', 'relationships'] },
    { id: 29, name: 'Architect', primaryAxis: 'creative', tags: ['structure', 'design', 'patterns'] }
];

export function getAllPlayTypes() {
    return PLAYER_PLAY_TYPES;
}

export function getPlayType(name) {
    return PLAYER_PLAY_TYPES.find(
        pt => pt.name.toLowerCase() === String(name).toLowerCase()
    ) || null;
}

/**
 * Tags a player/character with one or more of the 29 Player Play Types.
 * @param {object} player
 * @param {Array<string>} typeNames
 * @returns {object} Updated player with `playTypes` and `playTypeTags`.
 */
export function tagPlayerPlayTypes(player, typeNames = []) {
    const matched = typeNames.map(getPlayType).filter(Boolean);
    player.playTypes = matched.map(m => m.name);
    player.playTypeTags = [...new Set(matched.flatMap(m => m.tags))];
    return player;
}

const SESSION_ZERO_STAGES = ['childhood', 'adolescence', 'comingOfAge', 'adulthood'];

/**
 * Creates a Session Zero childhood-to-adulthood wizard.
 * @param {string} characterName
 * @returns {object}
 */
export function createSessionZeroWizard(characterName) {
    const selections = {};
    let stageIndex = 0;

    return {
        characterName,
        stages: [...SESSION_ZERO_STAGES],
        getCurrentStage() {
            return stageIndex < SESSION_ZERO_STAGES.length
                ? SESSION_ZERO_STAGES[stageIndex]
                : null;
        },
        advanceStage(choice) {
            const stage = this.getCurrentStage();
            if (!stage) {
                throw new Error('Session Zero wizard is already complete.');
            }
            selections[stage] = choice;
            stageIndex += 1;
            return {
                completedStage: stage,
                nextStage: this.getCurrentStage(),
                isComplete: this.isComplete()
            };
        },
        isComplete() {
            return stageIndex >= SESSION_ZERO_STAGES.length;
        },
        finalize() {
            if (!this.isComplete()) {
                throw new Error('Cannot finalize Session Zero wizard before all stages are complete.');
            }
            return {
                characterName,
                lifepath: { ...selections },
                completedAt: Date.now()
            };
        }
    };
}

/**
 * Harmonic Embedded-Facet-Conflicts resolver.
 * Evaluates pairs of facets for harmonic alignment vs. conflict.
 * @param {Array<object>} facets - Each { name, axis?, polarity? }
 * @returns {object} { harmonicPairs, conflicts, harmonyScore, resolution }
 */
export function resolveEmbeddedFacetConflicts(facets = []) {
    const harmonicPairs = [];
    const conflicts = [];

    for (let i = 0; i < facets.length; i++) {
        for (let j = i + 1; j < facets.length; j++) {
            const a = facets[i];
            const b = facets[j];
            const sameAxis = a.axis && b.axis && a.axis === b.axis;
            const oppositePolarity =
                a.polarity !== undefined &&
                b.polarity !== undefined &&
                a.polarity !== b.polarity;

            if (sameAxis && oppositePolarity) {
                conflicts.push({
                    facets: [a.name, b.name],
                    axis: a.axis,
                    type: 'EmbeddedFacetConflict',
                    mitigation: `Synthesize ${a.name} and ${b.name} into a dual-aspect tension.`
                });
            } else if (sameAxis || a.axis !== b.axis) {
                harmonicPairs.push({
                    facets: [a.name, b.name],
                    resonance: sameAxis ? 'Unison' : 'Complementary'
                });
            }
        }
    }

    const totalPairs = harmonicPairs.length + conflicts.length;
    const harmonyScore = totalPairs === 0 ? 1 : Number((harmonicPairs.length / totalPairs).toFixed(2));

    return {
        harmonicPairs,
        conflicts,
        harmonyScore,
        resolution: conflicts.length === 0 ? 'Harmonic' : 'RequiresSynthesis'
    };
}

/**
 * Normalizes weights across the 4 gameAxes.
 * @param {object} weights
 * @returns {object}
 */
export function normalizeGameAxes(weights = {}) {
    const raw = {};
    let sum = 0;
    for (const axis of GAME_AXES) {
        const val = Math.max(0, Number(weights[axis] ?? 0));
        raw[axis] = val;
        sum += val;
    }
    const normalized = {};
    for (const axis of GAME_AXES) {
        normalized[axis] = sum > 0 ? Number((raw[axis] / sum).toFixed(3)) : 0.25;
    }
    return normalized;
}

/**
 * Mechanical enforcement helper for the 4 gameAxes.
 * @param {string} axis - 'narrative' | 'simulationist' | 'tactical' | 'creative'
 * @param {object} [context={}]
 * @returns {object} { axis, valid, modifier, rule }
 */
export function enforceGameAxis(axis, context = {}) {
    if (!GAME_AXES.includes(axis)) {
        return { axis, valid: false, modifier: 0, rule: `Unknown gameAxis: ${axis}` };
    }

    switch (axis) {
        case 'narrative': {
            const hasStakes = Boolean(context.hasStakes || context.yarnSpent > 0);
            return {
                axis,
                valid: hasStakes,
                modifier: hasStakes ? 1 : 0,
                rule: 'Narrative axis requires dramatic stakes or Yarn investment.'
            };
        }
        case 'simulationist': {
            const grounded = context.resourcesAvailable !== false && context.plausible !== false;
            return {
                axis,
                valid: grounded,
                modifier: grounded ? 1 : -1,
                rule: 'Simulationist axis enforces resource and physical plausibility.'
            };
        }
        case 'tactical': {
            const hasPlan = Boolean(context.positioning || context.actionCostValid !== false);
            return {
                axis,
                valid: hasPlan,
                modifier: hasPlan ? 1 : -1,
                rule: 'Tactical axis enforces positioning and action-economy.'
            };
        }
        case 'creative': {
            const isNovel = Boolean(context.novelApproach || context.improvised);
            return {
                axis,
                valid: true,
                modifier: isNovel ? 2 : 0,
                rule: 'Creative axis rewards novel or improvised solutions.'
            };
        }
        default:
            return { axis, valid: false, modifier: 0, rule: 'Unhandled axis.' };
    }
}

export default {
    GAME_AXES,
    PLAYER_PLAY_TYPES,
    getAllPlayTypes,
    getPlayType,
    tagPlayerPlayTypes,
    createSessionZeroWizard,
    resolveEmbeddedFacetConflicts,
    normalizeGameAxes,
    enforceGameAxis
};
