import Logger from "../../core/Logger.js";
import AIService from "./AIService.js";

export const TAPESTRY_PROFILES = Object.freeze({
    Default: Object.freeze({}),
    Action: Object.freeze({ Glorious: 5.0, Tensioned: 3.5 }),
    Heroic: Object.freeze({ Glorious: 5.0, Entertaining: 5.0 }),
    Comedy: Object.freeze({ Comedic: 5.0, Believable: 1.5, Logical: 1.5 }),
    Horror: Object.freeze({ Tonal: 5.0, Tensioned: 4.5, Glorious: 1.5 }),
    Noir: Object.freeze({ Tonal: 5.0, Tensioned: 4.0, Glorious: 1.5 })
});

const CANONICAL_NARRATIVE_PRINCIPLES = Object.freeze([
    // Tier 1: Override Looms (Weight 4.0–5.0)
    { key: "Entertaining", name: "The Entertaining Loom", tier: 1, baseWeight: 5.0, description: "Rule of Fun: Prioritize player enjoyment and engaging outcomes." },
    { key: "Glorious", name: "The Glorious Loom", tier: 1, baseWeight: 4.5, description: "Rule of Cool: Spectacular or heroic moments may override strict realism." },
    { key: "Comedic", name: "The Comedic Loom", tier: 1, baseWeight: 4.2, description: "Rule of Funny: Comedic timing and absurdity may override strict logic." },
    { key: "Tonal", name: "The Tonal Loom", tier: 1, baseWeight: 4.0, description: "Genre Consistency: Preserve the active Tapestry's tone and genre conventions." },
    // Tier 2: Primary Dynamic Looms (Weight 3.0)
    { key: "Collaborative", name: "The Collaborative Loom", tier: 2, baseWeight: 3.0, description: "Cooperation: Protect player agency and collaborative storytelling." },
    { key: "Tensioned", name: "The Tensioned Loom", tier: 2, baseWeight: 3.0, description: "Respect Tension / Suspense Levels: Pace stakes to match scene and plot tension." },
    { key: "Surprise", name: "The Surprise Loom", tier: 2, baseWeight: 3.0, description: "Subverted Expectations: Introduce earned twists without breaking setup." },
    { key: "Dramatic", name: "The Dramatic Loom", tier: 2, baseWeight: 3.0, description: "Dramatic Focus: Highlight character stakes, choices, and emotional turns." },
    // Tier 3: Structural Baseline Looms (Weight 2.0)
    { key: "Believable", name: "The Believable Loom", tier: 3, baseWeight: 2.0, description: "Suspension of Disbelief: Keep world reactions grounded unless overridden." },
    { key: "Logical", name: "The Logical Loom", tier: 3, baseWeight: 2.0, description: "Narrative Logic: Maintain cause-and-effect continuity." },
    { key: "Consistent", name: "The Consistent Loom", tier: 3, baseWeight: 2.0, description: "Internal Consistency: Respect established facts, rules, and commitments." },
    { key: "Automatic", name: "The Automatic Loom", tier: 3, baseWeight: 2.0, description: "Flow: Keep scenes moving without unnecessary mechanical friction." },
    { key: "Wyrd", name: "The Wyrd Loom", tier: 3, baseWeight: 2.0, description: "Fate/Prophecy: Honor omens, I-Ching lines, and Wyrd Tarot threads." },
    { key: "Numeric", name: "The Numeric Loom", tier: 3, baseWeight: 2.0, description: "Respect the Dice: Honor dice outcomes and Boon/Value math." },
    { key: "Doomed", name: "The Doomed Loom", tier: 3, baseWeight: 2.0, description: "Respect the Cards: Honor card draws, trumps, and suit consequences." },
    // Tier 4: Pacing & Continuity Looms (Weight 1.0)
    { key: "Harmonious", name: "The Harmonious Loom", tier: 4, baseWeight: 1.0, description: "Thematic Harmony: Weave subplots and character arcs into a unified whole." },
    { key: "Resonant", name: "The Resonant Loom", tier: 4, baseWeight: 1.0, description: "Long-Term Resonance: Echo earlier motifs and choices in later payoffs." }
]);

export function buildLiveCastPsychosocialBlock(psychosocialStateMachine, castIds = []) {
    if (!psychosocialStateMachine || !Array.isArray(castIds) || castIds.length === 0) {
        return '';
    }
    const lines = [];
    for (const entry of castIds) {
        const id = typeof entry === 'string' ? entry : (entry?.id || entry?.name);
        if (!id) continue;
        const state = psychosocialStateMachine.characterBindings?.get(id)
            || (typeof psychosocialStateMachine.getCharacterState === 'function'
                ? psychosocialStateMachine.getCharacterState(id)
                : null);
        if (state) {
            lines.push(`- ${id}: space=${state.currentSpaceId || state.spaceId || 'unknown'}, node=${state.currentNodeId || state.nodeId || 'unknown'}`);
        }
    }
    if (lines.length === 0) return '';
    return `[LIVE CAST PSYCHOSOCIAL STATE]\n${lines.join('\n')}`;
}

/**
 * T13NE Reasoning Module ("The Loom Logic")
 * Evaluates narrative states and proposed events against the 4-Tier "Rules of the Loom".
 */
export class T13NE_Reasoning {
    constructor() {
        this.narrativePrinciples = CANONICAL_NARRATIVE_PRINCIPLES.map(p => ({ ...p }));
    }

    /**
     * Backward-compatible read-only view of narrative principles.
     * Note: Structural weaving invariants live in t13ne-narrative-weaving.js.
     */
    get loomRules() {
        return this.narrativePrinciples.map(p => `${p.name} (${p.description.split(':')[0]})`);
    }

    /**
     * Resolves dynamic rule weights for a given Tapestry profile and optional override keys.
     * @param {string} tapestryProfile
     * @param {Array<string>} validOverrides
     * @returns {Array<object>} Sorted rules (highest weight first)
     */
    resolveRuleWeights(tapestryProfile = 'Default', validOverrides = []) {
        const profileWeights = TAPESTRY_PROFILES[tapestryProfile] || TAPESTRY_PROFILES.Default;
        const knownKeys = new Set(this.narrativePrinciples.map(p => p.key));
        const overrideSet = new Set(
            (Array.isArray(validOverrides) ? validOverrides : []).filter(k => knownKeys.has(k))
        );

        return this.narrativePrinciples
            .map(rule => {
                let weight = profileWeights[rule.key] !== undefined ? profileWeights[rule.key] : rule.baseWeight;
                if (overrideSet.has(rule.key)) {
                    weight = Math.max(weight, 5.0);
                }
                return { ...rule, weight };
            })
            .sort((a, b) => b.weight - a.weight || a.tier - b.tier);
    }

    /**
     * Evaluates a proposed narrative event against the Rules of the Loom.
     * @param {object} context - Current game state (Plot, Tension, recent events, tapestryProfile).
     * @param {string} proposedEvent - The event to evaluate.
     * @returns {Promise<object>} Evaluation result with score and feedback.
     */
    async evaluateNarrative(context = {}, proposedEvent = '') {
        const profile = context.tapestryProfile || context.genre || 'Default';
        const weightedRules = this.resolveRuleWeights(profile, context.activeOverrides || []);
        const rulesBlock = weightedRules
            .map(r => `- ${r.name} (Tier ${r.tier}, Weight: ${r.weight}): ${r.description}`)
            .join('\n');

        const castBlock = buildLiveCastPsychosocialBlock(
            context.psychosocialStateMachine,
            context.castIds || context.plot?.characters || []
        );

        const prompt = `Evaluate the following proposed narrative event for a T13NE game against the "Rules of the Loom".
        
        Context:
        Plot: ${context.plotName || 'Unknown'}
        Tension Level: ${context.tensionLevel ?? 'Unknown'}
        Recent Events: ${context.recentEvents || 'None'}
        Genre / Tapestry Profile: ${profile}
        ${castBlock ? `\n${castBlock}\n` : ''}
        Proposed Event: "${proposedEvent || ''}"

        Rules of the Loom:
        ${rulesBlock}

        Analyze how well this event fits. 
        1. Identify the primary Rule it supports (e.g., The Glorious Loom, The Logical Loom).
        2. Identify any Rules it might break (e.g., The Believable Loom).
        3. Give a score (1-10) on suitability.

        Respond with JSON: { "primaryRule": "", "conflicts": [], "score": 0, "feedback": "" }`;

        try {
            const response = await AIService.generateText(prompt);
            const jsonMatch = response && response.match(/\{[\s\S]*}/);
            if (jsonMatch) {
                return JSON.parse(jsonMatch[0]);
            }
        } catch (e) {
            Logger.error("T13NE_Reasoning: Evaluation failed", e);
        }
        return { score: 5, feedback: "AI Evaluation failed." };
    }

    /**
     * Suggests the next narrative beat based on beat type (Weft vs Warp), tension, and Tapestry profile.
     * @param {object} context
     * @returns {Promise<string>} Suggested beat.
     */
    async suggestNextBeat(context = {}) {
        const profile = context.tapestryProfile || context.genre || 'Default';
        const tension = Number(context.tensionLevel ?? 2);
        const beatType = String(context.beatType || context.act || 'Loom');
        const isHighTension = tension >= 7 || String(context.previousBeat || '').toLowerCase() === 'warp';
        const recommendedBeat = (beatType.toLowerCase() === 'weft' || isHighTension) ? 'Weft' : 'Warp';

        const topRules = this.resolveRuleWeights(profile, context.activeOverrides || []).slice(0, 5);
        const guidance = recommendedBeat === 'Weft'
            ? 'Promote a Weft beat (recovery, tension release, character moments, and thematic resonance) while respecting player agency (The Collaborative Loom).'
            : 'Promote a Warp beat (forward momentum, complication, or earned conflict) aligned with the active Tapestry tone.';

        const castBlock = buildLiveCastPsychosocialBlock(
            context.psychosocialStateMachine,
            context.castIds || context.plot?.characters || []
        );

        const prompt = `You are the Weaver. Suggest the next narrative beat for this T13NE game.
        
        Context:
        Plot: ${context.plotName || 'Unknown'}
        Current Act / Beat: ${beatType} (Recommended Next: ${recommendedBeat})
        Tension: ${tension}
        Tapestry Profile: ${profile}
        Top Active Rules: ${topRules.map(r => `${r.name} (${r.weight})`).join(', ')}
        ${castBlock ? `\n${castBlock}\n` : ''}
        Guidance: ${guidance}
        
        Suggestion:`;

        return await AIService.generateText(prompt);
    }
}

export default new T13NE_Reasoning();
