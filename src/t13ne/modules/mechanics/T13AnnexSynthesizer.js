import { FACETS } from '../codex/CodexData.js';
import AIService from '../ai/AIService.js';

/**
 * Resolve a Facet object from CodexData by index, name, or initial.
 */
export function resolveFacetForSynthesizer(facetRef) {
    if (facetRef === undefined || facetRef === null) return null;
    if (typeof facetRef === 'object' && facetRef.FacetName) return facetRef;
    const str = String(facetRef).trim();
    if (/^\d+$/.test(str)) {
        return FACETS[Number(str)] || null;
    }
    const lower = str.toLowerCase();
    return (
        FACETS.find((f) => String(f.FacetName).toLowerCase() === lower) ||
        FACETS.find((f) => String(f.FacetInitial || '').toLowerCase() === lower) ||
        null
    );
}

/**
 * Build a prompt asking an AI model to name and define a T13 Skill Annex
 * formed by combining a Root Proficiency and a Channel Proficiency.
 */
export function buildSkillSynthesisPrompt({
    rootProf,
    channelProf,
    genre = 'General',
    era = 'Contemporary',
    world = ''
}) {
    const rootName = typeof rootProf === 'string' ? rootProf : (rootProf?.name || 'Root');
    const channelName = typeof channelProf === 'string' ? channelProf : (channelProf?.name || 'Channel');
    const rootFacet = resolveFacetForSynthesizer(rootProf?.facet ?? rootProf?.facetIndex);
    const channelFacet = resolveFacetForSynthesizer(channelProf?.facet ?? channelProf?.facetIndex);

    const rootLabel = rootFacet ? `${rootFacet.FacetName} (${rootFacet.FacetInitial || rootFacet.FacetName.charAt(0)})` : 'Unknown';
    const channelLabel = channelFacet ? `${channelFacet.FacetName} (${channelFacet.FacetInitial || channelFacet.FacetName.charAt(0)})` : 'Unknown';

    const lines = [
        `Name and define the T13 Skill Annex created by combining knowledge of "${rootName}" (${rootLabel} Root Proficiency) and "${channelName}" (${channelLabel} Channel Proficiency).`,
        `Context: Genre = ${genre || 'General'}; Era = ${era || 'Contemporary'}${world ? `; World/Setting = ${world}` : ''}.`
    ];

    if (rootFacet) {
        lines.push(`Root Facet (${rootFacet.FacetName} — ${rootFacet.Annex_Root || 'Root'}): ${rootFacet.Description || ''}`);
    }
    if (channelFacet) {
        lines.push(`Channel Facet (${channelFacet.FacetName} — ${channelFacet.Annex_Channel || 'Channel'}): ${channelFacet.Description || ''}`);
    }

    lines.push(
        'Respond strictly with valid JSON in this format: {"name":"Concise Skill Name","description":"1-2 sentence definition of what the skill does in this genre/era.","exampleUse":"A brief example of using this skill in play."}'
    );

    return lines.join('\n\n');
}

function parseSynthesizerJson(rawText) {
    if (!rawText || typeof rawText !== 'string') return null;
    const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = (fenced ? fenced[1] : rawText).trim();
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start === -1 || end <= start) return null;
    try {
        return JSON.parse(candidate.slice(start, end + 1));
    } catch {
        return null;
    }
}

/**
 * Assess a candidate Proficiency word using Grace's sovereign 24-Facet JEPA (`T13FJEP1`).
 * Returns a clean offline fallback if the Grace native runtime is not running.
 */
export async function assessProficiencyWithGrace(word, { aiService = AIService, timeout = 3000 } = {}) {
    const clean = String(word || '').trim();
    if (!clean) {
        return { word: '', topFacets: [], atomicProb: 0, isCompound: false, warning: null, source: 'empty' };
    }
    if (aiService && typeof aiService.assessProficiencyWord === 'function') {
        try {
            const res = await aiService.assessProficiencyWord(clean, { timeout });
            if (res && res.ok) {
                const isCompound = Boolean(res.isCompound);
                return {
                    word: clean,
                    topFacets: Array.isArray(res.topFacets) ? res.topFacets : [],
                    atomicProb: Number(res.atomicProb ?? 0),
                    isCompound,
                    suggestedRole: res.suggestedRole || null,
                    warning: isCompound
                        ? `"${clean}" appears to be a compound concept rather than an atomic T13 Proficiency. Consider splitting it into two separate Proficiencies that form a Skill Annex.`
                        : null,
                    source: 'grace_facet_jepa'
                };
            }
        } catch {
            // Fall through to offline response
        }
    }
    return { word: clean, topFacets: [], atomicProb: null, isCompound: false, warning: null, source: 'offline' };
}

/**
 * Synthesize a Skill Annex name and definition using AI (with deterministic fallback).
 */
export async function synthesizeSkillAnnex({
    rootProf,
    channelProf,
    genre = 'General',
    era = 'Contemporary',
    world = '',
    aiService = AIService,
    timeout = 30000,
    useGraceFacetJepa = false
} = {}) {
    const rootName = typeof rootProf === 'string' ? rootProf : (rootProf?.name || 'Root');
    const channelName = typeof channelProf === 'string' ? channelProf : (channelProf?.name || 'Channel');
    const rootFacet = resolveFacetForSynthesizer(rootProf?.facet ?? rootProf?.facetIndex);
    const channelFacet = resolveFacetForSynthesizer(channelProf?.facet ?? channelProf?.facetIndex);

    const rootInit = rootFacet?.FacetInitial || rootFacet?.FacetName?.charAt(0) || '?';
    const channelInit = channelFacet?.FacetInitial || channelFacet?.FacetName?.charAt(0) || '?';

    const prompt = buildSkillSynthesisPrompt({ rootProf, channelProf, genre, era, world });

    if (typeof localStorage !== 'undefined' && aiService && typeof aiService.configure === 'function') {
        try {
            const savedAi = JSON.parse(localStorage.getItem('T13NE_CONFIG') || '{}').ai;
            if (savedAi) aiService.configure(savedAi);
        } catch {
            // ignore storage errors
        }
    }

    let parsed = null;
    if (aiService && typeof aiService.generateText === 'function') {
        try {
            const raw = await aiService.generateText(prompt, { retries: 0, timeout });
            if (raw && !String(raw).startsWith('[AI Error:')) {
                parsed = parseSynthesizerJson(raw);
            }
        } catch {
            parsed = null;
        }
    }

    const fallbackName = `${rootName}-${channelName} Craft`;
    const name = String(parsed?.name || fallbackName).trim();
    const description = String(
        parsed?.description ||
        `Combines ${rootName} (${rootFacet?.FacetName || 'Root'}) with ${channelName} (${channelFacet?.FacetName || 'Channel'}) for ${genre} (${era}) play.`
    ).trim();
    let exampleUse = String(parsed?.exampleUse || '').trim();

    let graceAssessment = null;
    if ((useGraceFacetJepa || aiService?.config?.provider === 'grace') && aiService && typeof aiService.assessAnnexKnot === 'function') {
        try {
            graceAssessment = await aiService.assessAnnexKnot(rootName, channelName, { timeout: 2500 });
        } catch {
            graceAssessment = null;
        }
    }

    return {
        name,
        displayName: `${name} ("${rootName}" (${rootInit}), "${channelName}" (${channelInit}))`,
        description,
        exampleUse,
        proficiencies: [
            {
                name: rootName,
                facet: rootFacet?.FacetName || null,
                initial: rootInit,
                role: 'Root'
            },
            {
                name: channelName,
                facet: channelFacet?.FacetName || null,
                initial: channelInit,
                role: 'Channel'
            }
        ],
        genre,
        era,
        source: parsed ? 'ai' : 'fallback',
        graceAssessment,
        prompt
    };
}

export default {
    resolveFacetForSynthesizer,
    buildSkillSynthesisPrompt,
    assessProficiencyWithGrace,
    synthesizeSkillAnnex
};
