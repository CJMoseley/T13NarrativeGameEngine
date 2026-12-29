/**
 * T13ChronicleFormatter — Cross-compatible Chronicle output modes for T13NGE.
 *
 * Modes:
 *  - `script`       : structured game-engine cue sheet referencing Pattern `t13ngeId`s
 *  - `screenplay`   : Fountain-compatible cutscene / screenplay format
 *  - `novelization` : pure prose chapters (no OOC/engine tokens)
 *  - `diegetic`     : in-character retelling from a narrator Pattern
 *  - `summary`      : concise Act-by-Act plot recap
 *
 * Zero static `node:*` imports. Zero `Math.random()`.
 */

export const CHRONICLE_OUTPUT_MODES = Object.freeze([
    'script',
    'screenplay',
    'novelization',
    'diegetic',
    'summary',
    'newsstory'
]);

function normalizeMode(mode) {
    const m = String(mode || 'novelization').trim().toLowerCase();
    return CHRONICLE_OUTPUT_MODES.includes(m) ? m : 'novelization';
}

function slugify(value) {
    return String(value ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'unnamed';
}

/**
 * Build a clean mode-specific prompt for Grace or Ollama.
 * Keeps `novelization` and `diegetic` prompts strictly free of meta-engine triggers.
 */
export function buildModePrompt(mode, story = {}, scene = {}, options = {}) {
    const m = normalizeMode(mode);
    const title = story.title || 'Untitled Chronicle';
    const sceneTitle = scene.title || 'Untitled Scene';
    const summary = scene.summary || '';
    const narrator = options.narratorName || story.characters?.[0]?.name || 'the witness';

    switch (m) {
        case 'script':
            return `SCENE: ${sceneTitle} | EVENT: ${summary} | OUTPUT: concise game dialogue cue.`;
        case 'screenplay':
            return `INT. ${sceneTitle.toUpperCase()} - NIGHT\n${summary}\n`;
        case 'diegetic':
            return `${narrator} recalls "${sceneTitle}": ${summary}`;
        case 'summary':
            return `Brief summary of ${sceneTitle}: ${summary}`;
        case 'newsstory':
            return `Press report on "${sceneTitle}": ${summary}`;
        case 'novelization':
        default:
            return `${title} — ${sceneTitle}: ${summary}`;
    }
}

/**
 * Deterministically format a story and its generated scene texts into one of the
 * 5 cross-compatible Chronicle output modes.
 */
export function formatChronicleOutput(mode, story = {}, sceneTexts = [], options = {}) {
    const m = normalizeMode(mode);
    const title = story.title || 'Untitled Chronicle';
    const tapestry = slugify(story.tapestry || title);
    const scenes = Array.isArray(story.scenes) ? story.scenes : [];
    const chars = Array.isArray(story.characters) ? story.characters : [];
    const narrator = options.narratorName || chars[0]?.name || 'The Narrator';

    if (m === 'script') {
        const lines = [`// T13NGE CHRONICLE SCRIPT: ${title}`, `tapestry: ${tapestry}`];
        for (let i = 0; i < Math.max(scenes.length, sceneTexts.length); i++) {
            const s = scenes[i] || { act: 'Act I', title: `Scene ${i + 1}`, summary: '' };
            const lead = chars[i % Math.max(1, chars.length)];
            const patternId = lead
                ? `t13:npc:${tapestry}:${slugify(lead.name)}`
                : `t13:system:${tapestry}:narrator`;
            const body = String(sceneTexts[i] ?? s.summary ?? '').trim();
            lines.push(
                `[CUE ${i + 1}] act="${s.act || 'Act I'}" scene="${s.title}" speaker="${patternId}"`,
                `SAY: ${body}`
            );
        }
        return lines.join('\n');
    }

    if (m === 'screenplay') {
        const lines = [`Title: ${title}`, ''];
        for (let i = 0; i < Math.max(scenes.length, sceneTexts.length); i++) {
            const s = scenes[i] || { act: 'Act I', title: `Scene ${i + 1}`, summary: '' };
            const lead = chars[i % Math.max(1, chars.length)];
            const body = String(sceneTexts[i] ?? s.summary ?? '').trim();
            lines.push(
                `INT. ${String(s.title || `SCENE ${i + 1}`).toUpperCase()} - NIGHT`,
                '',
                s.summary ? `${s.summary}` : '',
                '',
                lead ? `${String(lead.name).toUpperCase()}` : 'NARRATOR',
                body,
                ''
            );
        }
        return lines.join('\n').trim();
    }

    if (m === 'diegetic') {
        const lines = [`As told by ${narrator}:`, ''];
        for (let i = 0; i < Math.max(scenes.length, sceneTexts.length); i++) {
            const s = scenes[i] || { act: 'Act I', title: `Scene ${i + 1}`, summary: '' };
            const body = String(sceneTexts[i] ?? s.summary ?? '').trim();
            lines.push(`"${body}"`);
            if (i + 1 < Math.max(scenes.length, sceneTexts.length)) lines.push('');
        }
        return lines.join('\n');
    }

    if (m === 'summary') {
        const lines = [`Summary — ${title}:`];
        for (let i = 0; i < Math.max(scenes.length, sceneTexts.length); i++) {
            const s = scenes[i] || { act: 'Act I', title: `Scene ${i + 1}`, summary: '' };
            const raw = String(sceneTexts[i] ?? s.summary ?? '').trim().replace(/\s+/g, ' ');
            const clipped = raw.length > 140 ? `${raw.slice(0, 137)}...` : raw;
            lines.push(`- [${s.act || 'Act I'}] ${s.title}: ${clipped}`);
        }
        return lines.join('\n');
    }

    if (m === 'newsstory') {
        const headline = String(title).toUpperCase();
        const reporter = options.reporterName || 'Staff Correspondent';
        const dateline = `${String(story.world || story.tapestry || 'CITY DESK').toUpperCase()} — By ${reporter}`;
        const paras = [headline, dateline, ''];
        for (let i = 0; i < Math.max(scenes.length, sceneTexts.length); i++) {
            const s = scenes[i] || { act: 'Act I', title: `Scene ${i + 1}`, summary: '' };
            const body = String(sceneTexts[i] ?? s.summary ?? '').trim();
            paras.push(body);
        }
        return paras.join('\n\n').trim();
    }

    // Default: novelization
    const chapters = [];
    for (let i = 0; i < Math.max(scenes.length, sceneTexts.length); i++) {
        const s = scenes[i] || { act: 'Act I', title: `Scene ${i + 1}`, summary: '' };
        const body = String(sceneTexts[i] ?? s.summary ?? '').trim();
        chapters.push(`${s.title}\n\n${body}`);
    }
    return `${title}\n\n${chapters.join('\n\n')}`;
}

/**
 * Deterministic structural pass/fail validator for each Chronicle output mode.
 */
export function validateChronicleModeOutput(mode, text) {
    const m = normalizeMode(mode);
    const s = String(text ?? '').trim();
    if (!s) return { pass: false, mode: m, reason: 'empty_output' };

    if (m === 'script') {
        const ok = s.includes('[CUE ') && s.includes('speaker="t13:') && s.includes('SAY:');
        return { pass: ok, mode: m, reason: ok ? 'ok' : 'missing_script_cue_or_pattern_id' };
    }
    if (m === 'screenplay') {
        const ok = /^(?:INT\.|EXT\.)/m.test(s);
        return { pass: ok, mode: m, reason: ok ? 'ok' : 'missing_fountain_slugline' };
    }
    if (m === 'diegetic') {
        const leaked = /\b(t13|t13nge|hp|xp|mcp)\b/i.test(s);
        return { pass: !leaked && s.length >= 10, mode: m, reason: leaked ? 'meta_leak' : 'ok' };
    }
    if (m === 'summary') {
        const ok = s.includes('Summary') && s.includes('- [');
        return { pass: ok, mode: m, reason: ok ? 'ok' : 'missing_summary_bullets' };
    }
    if (m === 'newsstory') {
        const leaked = /\b(t13|t13nge|hp|xp|mcp)\b/i.test(s);
        const hasDateline = s.includes('— By ');
        return {
            pass: !leaked && hasDateline && s.length >= 20,
            mode: m,
            reason: leaked ? 'meta_leak' : (!hasDateline ? 'missing_dateline' : 'ok')
        };
    }
    // novelization
    const leaked = /\b(t13|t13nge|hp|xp|mcp)\b/i.test(s) || /^#{1,3}\s|\|\s*\*\*/m.test(s);
    return { pass: !leaked && s.length >= 10, mode: m, reason: leaked ? 'meta_or_markdown_leak' : 'ok' };
}

export default {
    CHRONICLE_OUTPUT_MODES,
    buildModePrompt,
    formatChronicleOutput,
    validateChronicleModeOutput
};
