import Logger from '../../core/Logger.js';
import { calculateAnnexBoon, calculateAnnexRTandGRT } from '../mechanics/T13AnnexRules.js';
import { MusicEditorUI } from '../workbench/t13ne-music-editor.js';

function clone(value) {
    if (value === null || value === undefined || typeof value !== 'object') return value;
    if (typeof structuredClone === 'function') return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
}

function isCoreRecord(entity) {
    if (!entity || typeof entity !== 'object') return false;
    return Boolean(entity.isCore || entity.sourceMetadata?.source === 't13-core');
}

function isAnnexLike(entity) {
    if (!entity || typeof entity !== 'object') return false;
    return Boolean(
        Array.isArray(entity.proficiencies)
        || Array.isArray(entity.Profs)
        || entity.annexType
        || ['Proficiency', 'Skill', 'Talent', 'Power', 'Super-Skill', 'Super-Annex', 'Super-Talent', 'Super-Power', 'Size', 'Personality', 'Pact'].includes(entity.type)
    );
}

function mergeProficiencyList(a = [], b = []) {
    const merged = [];
    const byKey = new Map();
    for (const item of [...a, ...b]) {
        if (!item) continue;
        const obj = typeof item === 'string' ? { name: item, knot: 1 } : clone(item);
        const key = String(obj.profId || obj.id || obj.name || '').trim().toLowerCase();
        if (!key) {
            merged.push(obj);
            continue;
        }
        const existing = byKey.get(key);
        if (existing) {
            if (typeof existing.knot === 'number' || typeof obj.knot === 'number') {
                existing.knot = (Number(existing.knot) || 0) | (Number(obj.knot) || 0);
            }
            if (!existing.facet && obj.facet) existing.facet = obj.facet;
            if (!existing.role && obj.role) existing.role = obj.role;
        } else {
            byKey.set(key, obj);
            merged.push(obj);
        }
    }
    return merged;
}

function inferAnnexType(profCount, baseType) {
    if (String(baseType || '').startsWith('Super')) return baseType;
    if (profCount <= 1) return 'Proficiency';
    if (profCount === 2) return 'Skill';
    if (profCount <= 5) return 'Talent';
    return 'Power';
}

function mergeArrayByIdOrName(a = [], b = []) {
    const out = [];
    const seen = new Set();
    for (const entry of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
        if (!entry) continue;
        const key = typeof entry === 'string'
            ? entry.trim().toLowerCase()
            : String(entry.id || entry.name || entry.Name || JSON.stringify(entry)).trim().toLowerCase();
        if (!seen.has(key)) {
            seen.add(key);
            out.push(clone(entry));
        }
    }
    return out;
}

/**
 * Pure non-mutating entity merge for T13 Annexes, Characters, Descendants, and Plots.
 * Always returns an authored copy without mutating Core records.
 */
export function mergeEntities(entity1, entity2, options = {}) {
    if (!entity1 || typeof entity1 !== 'object' || Array.isArray(entity1) ||
        !entity2 || typeof entity2 !== 'object' || Array.isArray(entity2)) {
        throw new TypeError('mergeEntities requires two entity objects.');
    }
    if (options.mutateOriginal && (isCoreRecord(entity1) || isCoreRecord(entity2))) {
        throw new Error('Core immutability violation: cannot merge Core records in place.');
    }

    const base = clone(options.prefer === 'second' ? entity2 : entity1);
    const other = clone(options.prefer === 'second' ? entity1 : entity2);
    const nameA = base.name || base.Name || base.title || base.id || 'EntityA';
    const nameB = other.name || other.Name || other.title || other.id || 'EntityB';
    const mergedName = options.name || (nameA === nameB ? nameA : `${nameA} + ${nameB}`);

    if (isAnnexLike(base) || isAnnexLike(other)) {
        const proficiencies = mergeProficiencyList(base.proficiencies || base.Profs || [], other.proficiencies || other.Profs || []);
        const type = options.type || inferAnnexType(proficiencies.length, base.type || base.annexType || other.type || other.annexType);
        const result = {
            ...other,
            ...base,
            id: options.id || `merged-${base.id || 'annex'}-${Date.now().toString(36)}`,
            name: mergedName,
            type,
            annexType: type,
            description: [base.description, other.description].filter(Boolean).join(' | '),
            proficiencies,
            isCore: false,
            mergedFrom: [entity1.id ?? nameA, entity2.id ?? nameB],
            sourceMetadata: { source: 'authored', derivedFrom: [entity1.id ?? nameA, entity2.id ?? nameB] }
        };
        const charBoons = options.charBoons || {};
        const calc = calculateAnnexBoon(result, charBoons, { scale: options.scale || 0 });
        const timing = calculateAnnexRTandGRT(result, { boon: calc.boon, size: options.size || 1 });
        result.boon = calc.boon;
        result.value = calc.value;
        result.score = calc.score;
        result.draw = calc.draw;
        result.rt = timing.rt;
        result.grt = timing.grt;
        return result;
    }

    const result = {
        ...other,
        ...base,
        id: options.id || `merged-${base.id || 'entity'}-${Date.now().toString(36)}`,
        ...(base.Name && !base.name ? { Name: mergedName } : { name: mergedName }),
        description: [base.description || base.Description, other.description || other.Description].filter(Boolean).join('\n'),
        annexes: mergeArrayByIdOrName(base.annexes || base.subAnnexes, other.annexes || other.subAnnexes),
        proficiencies: mergeProficiencyList(base.proficiencies, other.proficiencies),
        hitches: mergeArrayByIdOrName(base.hitches, other.hitches),
        descendants: mergeArrayByIdOrName(base.descendants, other.descendants),
        features: mergeArrayByIdOrName(base.features, other.features),
        quests: mergeArrayByIdOrName(base.quests, other.quests),
        tags: mergeArrayByIdOrName(base.tags, other.tags),
        isCore: false,
        mergedFrom: [entity1.id ?? nameA, entity2.id ?? nameB],
        sourceMetadata: { source: 'authored', derivedFrom: [entity1.id ?? nameA, entity2.id ?? nameB] }
    };
    return result;
}

/**
 * Pure non-mutating entity cut/split for Annexes (splitting proficiencies) and Characters/Plots.
 */
export function cutEntity(entity, splitSpec = {}) {
    if (!entity || typeof entity !== 'object' || Array.isArray(entity)) {
        throw new TypeError('cutEntity requires an entity object.');
    }
    if (splitSpec.mutateOriginal && isCoreRecord(entity)) {
        throw new Error('Core immutability violation: cannot cut Core record in place.');
    }

    const extractIds = new Set((splitSpec.extractIds || []).map(v => String(v).toLowerCase()));
    const extractNames = new Set((splitSpec.extractNames || []).map(v => String(v).toLowerCase()));
    const extractIndices = new Set(Array.isArray(splitSpec.extractIndices) ? splitSpec.extractIndices : []);

    const sourceId = entity.id || 'entity';
    const sourceName = entity.name || entity.Name || entity.title || 'Entity';

    if (isAnnexLike(entity)) {
        const list = clone(entity.proficiencies || entity.Profs || []);
        const kept = [];
        const moved = [];
        const hasExplicitSelector = extractIds.size > 0 || extractNames.size > 0 || extractIndices.size > 0;
        const splitPoint = Math.max(1, Math.ceil(list.length / 2));

        list.forEach((p, idx) => {
            const pId = String(p?.profId || p?.id || '').toLowerCase();
            const pName = String(p?.name || '').toLowerCase();
            const shouldMove = hasExplicitSelector
                ? (extractIndices.has(idx) || (pId && extractIds.has(pId)) || (pName && extractNames.has(pName)))
                : idx >= splitPoint;
            if (shouldMove) moved.push(p);
            else kept.push(p);
        });

        const buildHalf = (suffix, label, profs) => {
            const type = inferAnnexType(profs.length, entity.type || entity.annexType);
            const half = {
                ...clone(entity),
                id: `${sourceId}-${suffix}`,
                name: label,
                type,
                annexType: type,
                proficiencies: profs,
                isCore: false,
                splitFrom: sourceId,
                sourceMetadata: { source: 'authored', derivedFrom: [sourceId] }
            };
            const calc = calculateAnnexBoon(half, splitSpec.charBoons || {});
            const timing = calculateAnnexRTandGRT(half, { boon: calc.boon });
            half.boon = calc.boon;
            half.score = calc.score;
            half.draw = calc.draw;
            half.rt = timing.rt;
            half.grt = timing.grt;
            return half;
        };

        return {
            primary: buildHalf('primary', `${sourceName} (Core)`, kept),
            extracted: buildHalf('cut', splitSpec.extractedName || `${sourceName} (Extracted)`, moved)
        };
    }

    const field = splitSpec.field || (Array.isArray(entity.quests) ? 'quests' : Array.isArray(entity.descendants) ? 'descendants' : 'annexes');
    const items = clone(Array.isArray(entity[field]) ? entity[field] : []);
    const hasExplicitSelector = extractIds.size > 0 || extractNames.size > 0 || extractIndices.size > 0;
    const splitPoint = Math.max(1, Math.ceil(items.length / 2));

    const kept = [];
    const moved = [];
    items.forEach((item, idx) => {
        const id = String(item?.id || '').toLowerCase();
        const nm = String(item?.name || item?.title || '').toLowerCase();
        const shouldMove = hasExplicitSelector
            ? (extractIndices.has(idx) || (id && extractIds.has(id)) || (nm && extractNames.has(nm)))
            : idx >= splitPoint;
        if (shouldMove) moved.push(item);
        else kept.push(item);
    });

    const primary = {
        ...clone(entity),
        id: `${sourceId}-primary`,
        [field]: kept,
        isCore: false,
        splitFrom: sourceId
    };
    const extracted = {
        ...clone(entity),
        id: `${sourceId}-cut`,
        name: splitSpec.extractedName || `${sourceName} (Extracted)`,
        [field]: moved,
        isCore: false,
        splitFrom: sourceId
    };
    return { primary, extracted };
}

/**
 * T13NE_Editor Module
 * Manages in-engine authoring, entity merge/cut editing, and visual editor modes.
 */
class T13NE_Editor {
    constructor() {
        this.initialized = false;
        this.t13ne = null;
        this.isActive = false;
        this.editorMode = 'data'; // 'data', 'scene2d', 'scene3d', 'music'
        this.musicEditor = null;
    }

    async initialize(t13ne) {
        if (this.initialized) return;
        this.t13ne = t13ne;
        this.initialized = true;
        Logger.message('T13NE_Editor: Initialized.');
    }

    toggleEditor() {
        this.isActive = !this.isActive;
        if (this.isActive) {
            this.showEditorUI();
        } else {
            this.hideEditorUI();
        }
    }

    showEditorUI() {
        if (typeof document === 'undefined') return;
        Logger.message('T13NE_Editor: Showing Editor UI.');

        let overlay = document.getElementById('t13-editor-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 't13-editor-overlay';
            Object.assign(overlay.style, {
                position: 'fixed',
                top: '10px',
                right: '10px',
                bottom: '10px',
                width: '80%',
                maxWidth: '1200px',
                background: 'linear-gradient(170deg, rgba(18, 13, 46, 0.97), rgba(7, 4, 18, 0.98))',
                color: '#f3ecd8',
                padding: '15px',
                border: '4px double rgba(216, 178, 54, 0.55)',
                borderRadius: '8px',
                zIndex: '10001',
                fontFamily: "'Jura', sans-serif",
                display: 'flex',
                flexDirection: 'column'
            });
            document.body.appendChild(overlay);
        }

        overlay.innerHTML = `
            <div style="flex: 0 0 auto; margin-bottom: 10px; border-bottom: 2px ridge rgba(216, 178, 54, 0.4); padding-bottom: 10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <h3 style="margin: 0; color:#f2cf66; font-variant:small-caps;">T13NE Author Editor</h3>
                <div style="display:flex; gap:6px; align-items:center;">
                    <button type="button" data-ed-mode="data">Data</button>
                    <button type="button" data-ed-mode="scene2d">2D Scene</button>
                    <button type="button" data-ed-mode="scene3d">3D Scene</button>
                    <button type="button" data-ed-mode="music">Music</button>
                    <button type="button" data-ed-close="true">✖</button>
                </div>
            </div>
            <div id="editor-main-content" style="flex: 1; overflow: auto; position: relative;"></div>
            <div id="editor-controls" style="flex: 0 0 auto; margin-top: 6px; font-size: 0.8em; color: #b6aac8;">
                Mode: <span id="editor-mode-label">${this.editorMode}</span>
            </div>
        `;
        overlay.querySelectorAll('[data-ed-mode]').forEach((btn) => {
            btn.addEventListener('click', () => this.setMode(btn.getAttribute('data-ed-mode')));
        });
        overlay.querySelector('[data-ed-close]')?.addEventListener('click', () => this.toggleEditor());
        overlay.style.display = 'flex';
        this.renderModeContent();
    }

    setMode(mode) {
        if (!['data', 'scene2d', 'scene3d', 'music'].includes(mode)) return;
        this.editorMode = mode;
        if (typeof document !== 'undefined') {
            const label = document.getElementById('editor-mode-label');
            if (label) label.textContent = mode;
        }
        Logger.message(`T13NE_Editor: Mode set to ${mode}`);
        this.renderModeContent();
    }

    async renderModeContent() {
        if (typeof document === 'undefined') return;
        const container = document.getElementById('editor-main-content');
        if (!container) return;
        container.innerHTML = '';

        if (this.editorMode === 'music') {
            if (!this.musicEditor) {
                this.musicEditor = new MusicEditorUI('editor-main-content');
            }
            await this.musicEditor.initialize();
            return;
        }

        if (this.editorMode === 'data') {
            container.innerHTML = `
                <div style="padding: 16px; display:flex; flex-direction:column; gap:10px;">
                    <h4 style="color:#f2cf66; margin:0;">Entity &amp; Knot Merge / Cut Workspace</h4>
                    <p style="color:#dcdcf4; font-size:0.9rem; margin:0;">
                        Paste two entity JSON objects below to merge proficiencies and recalculate Annex Boons, or cut an entity into primary and extracted halves. Core records remain immutable.
                    </p>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
                        <textarea id="ed-json-a" rows="7" style="background:#080516; color:#f3ecd8; border:1px solid rgba(216,178,54,0.4); padding:8px;"></textarea>
                        <textarea id="ed-json-b" rows="7" style="background:#080516; color:#f3ecd8; border:1px solid rgba(216,178,54,0.4); padding:8px;"></textarea>
                    </div>
                    <div style="display:flex; gap:8px;">
                        <button type="button" id="ed-btn-merge">Merge A + B</button>
                        <button type="button" id="ed-btn-cut">Cut A</button>
                    </div>
                    <pre id="ed-json-out" style="background:#05030e; color:#dcf5e9; padding:10px; border:1px solid rgba(56,232,255,0.35); max-height:220px; overflow:auto;"></pre>
                </div>
            `;
            const outEl = container.querySelector('#ed-json-out');
            container.querySelector('#ed-btn-merge')?.addEventListener('click', () => {
                try {
                    const a = JSON.parse(container.querySelector('#ed-json-a').value || '{}');
                    const b = JSON.parse(container.querySelector('#ed-json-b').value || '{}');
                    outEl.textContent = JSON.stringify(this.mergeEntities(a, b), null, 2);
                } catch (err) {
                    outEl.textContent = `Merge Error: ${err.message}`;
                }
            });
            container.querySelector('#ed-btn-cut')?.addEventListener('click', () => {
                try {
                    const a = JSON.parse(container.querySelector('#ed-json-a').value || '{}');
                    outEl.textContent = JSON.stringify(this.cutEntity(a), null, 2);
                } catch (err) {
                    outEl.textContent = `Cut Error: ${err.message}`;
                }
            });
            return;
        }

        const desc = this.editorMode === 'scene2d'
            ? '2D Tactical Action Space & Backdrop Inspector (use the VTT 2D Top-Down toggle and Scene & Map popover for live placement).'
            : '3D Tabletop Scene & UHPP Prop Configurator (use VTT 3D Orbit and Scene & Map presets for live perimeter architecture).';
        container.innerHTML = `<div style="padding: 16px; color:#dcdcf4;">${desc}</div>`;
    }

    hideEditorUI() {
        if (typeof document !== 'undefined') {
            const overlay = document.getElementById('t13-editor-overlay');
            if (overlay) overlay.style.display = 'none';
        }
        Logger.message('T13NE_Editor: Hiding Editor UI.');
    }

    mergeEntities(entity1, entity2, options = {}) {
        const merged = mergeEntities(entity1, entity2, options);
        Logger.message(`T13NE_Editor: Merged ${entity1?.id || 'A'} + ${entity2?.id || 'B'} -> ${merged.id}`);
        return merged;
    }

    cutEntity(entity, splitSpec = {}) {
        const cut = cutEntity(entity, splitSpec);
        Logger.message(`T13NE_Editor: Cut ${entity?.id || 'entity'} -> ${cut.primary.id}, ${cut.extracted.id}`);
        return cut;
    }
}

export default new T13NE_Editor();
