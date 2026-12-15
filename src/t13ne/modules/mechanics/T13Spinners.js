/**
 * @module Plugins/T13Ne/Spinners
 * @description
 * Canonical continuous/cyclic tension & chance spinners and table-weaving spinners
 * with deterministic PRNG seeding and T13Session-compatible command/state helpers.
 */

import PRNG from '../systems/t13ne-prng.js';

export const DEFAULT_SPINNER_SEGMENTS = Object.freeze([
    { id: 'calm', label: 'Calm', weight: 1, tensionDelta: -1 },
    { id: 'stir', label: 'Stir', weight: 1, tensionDelta: 0 },
    { id: 'rise', label: 'Rise', weight: 1, tensionDelta: 1 },
    { id: 'surge', label: 'Surge', weight: 1, tensionDelta: 2 },
    { id: 'snag', label: 'Snag', weight: 1, tensionDelta: 1 },
    { id: 'twist', label: 'Twist', weight: 1, tensionDelta: 2 }
]);

function normalizeAngle(deg) {
    const mod = deg % 360;
    return mod < 0 ? mod + 360 : mod;
}

function clampTension(level) {
    if (!Number.isFinite(level)) return 0;
    return Math.max(0, Math.min(11, level));
}

function normalizeSegments(segments) {
    const list = Array.isArray(segments) && segments.length > 0 ? segments : DEFAULT_SPINNER_SEGMENTS;
    let totalWeight = 0;
    const normalized = list.map((seg, index) => {
        const item = typeof seg === 'string' ? { id: seg, label: seg, weight: 1 } : { ...seg };
        const weight = Number.isFinite(item.weight) && item.weight > 0 ? item.weight : 1;
        totalWeight += weight;
        return {
            id: item.id ?? `seg-${index}`,
            label: item.label ?? String(item.id ?? `Segment ${index + 1}`),
            weight,
            tensionDelta: Number.isFinite(item.tensionDelta) ? item.tensionDelta : 0,
            value: item.value ?? null
        };
    });

    let cursor = 0;
    return normalized.map((seg) => {
        const span = (seg.weight / totalWeight) * 360;
        const startAngle = cursor;
        const endAngle = cursor + span;
        cursor = endAngle;
        return { ...seg, startAngle, endAngle };
    });
}

export class T13Spinner {
    /**
     * @param {object} [options]
     * @param {string|number|bigint} [options.seed='t13-spinner-v1']
     * @param {Array} [options.segments]
     * @param {number} [options.angle=0]
     * @param {number} [options.tension=0]
     * @param {number} [options.cycleCount=0]
     */
    constructor(options = {}) {
        this.seed = options.seed ?? 't13-spinner-v1';
        this.rng = PRNG.create(this.seed);
        this.segments = normalizeSegments(options.segments);
        this.angle = normalizeAngle(Number.isFinite(options.angle) ? options.angle : 0);
        this.tension = clampTension(options.tension ?? 0);
        this.cycleCount = Number.isFinite(options.cycleCount) ? Math.max(0, Math.floor(options.cycleCount)) : 0;
        this.history = Array.isArray(options.history) ? [...options.history] : [];
    }

    reseed(seed) {
        this.seed = seed;
        this.rng = PRNG.create(seed);
        return this.seed;
    }

    setTension(level) {
        this.tension = clampTension(level);
        return this.tension;
    }

    getSectorAt(angle = this.angle) {
        const norm = normalizeAngle(angle);
        for (let i = 0; i < this.segments.length; i++) {
            const seg = this.segments[i];
            if (norm >= seg.startAngle && (norm < seg.endAngle || i === this.segments.length - 1)) {
                return { index: i, segment: seg };
            }
        }
        return { index: 0, segment: this.segments[0] };
    }

    /**
     * Performs a continuous/cyclic spin.
     * @param {object} [options]
     * @param {number} [options.minRevolutions=1]
     * @param {number} [options.maxRevolutions=4]
     * @param {number} [options.tensionBias=0]
     * @param {boolean} [options.applyTensionDelta=true]
     */
    spin(options = {}) {
        const minRev = Number.isFinite(options.minRevolutions) ? Math.max(0, options.minRevolutions) : 1;
        const maxRev = Number.isFinite(options.maxRevolutions) ? Math.max(minRev, options.maxRevolutions) : 4;
        const tensionBias = Number.isFinite(options.tensionBias) ? options.tensionBias : 0;
        const applyTensionDelta = options.applyTensionDelta !== false;

        const previousAngle = this.angle;
        const revSpan = maxRev - minRev;
        const revolutionsFloat = minRev + this.rng.nextDouble() * revSpan;
        const biasDegrees = tensionBias * 15;
        const deltaAngle = revolutionsFloat * 360 + biasDegrees;

        const rawNewAngle = previousAngle + deltaAngle;
        const completedCycles = Math.floor(rawNewAngle / 360);
        this.cycleCount += Math.max(0, completedCycles);
        this.angle = normalizeAngle(rawNewAngle);

        const { index, segment } = this.getSectorAt(this.angle);
        if (applyTensionDelta && segment.tensionDelta) {
            this.tension = clampTension(this.tension + segment.tensionDelta);
        }

        const result = {
            previousAngle,
            angle: this.angle,
            deltaAngle,
            completedCycles: Math.max(0, completedCycles),
            cycleCount: this.cycleCount,
            segmentIndex: index,
            segment,
            tension: this.tension
        };

        this.history.push({
            angle: result.angle,
            segmentId: segment.id,
            tension: this.tension,
            cycleCount: this.cycleCount
        });
        if (this.history.length > 100) this.history.shift();

        return result;
    }

    toJSON() {
        return {
            seed: this.seed,
            angle: this.angle,
            tension: this.tension,
            cycleCount: this.cycleCount,
            segments: this.segments.map(({ id, label, weight, tensionDelta, value }) => ({
                id,
                label,
                weight,
                tensionDelta,
                value
            })),
            history: [...this.history]
        };
    }

    static fromJSON(snapshot) {
        return new T13Spinner(snapshot || {});
    }
}

export class T13TableWeaver {
    /**
     * @param {Array} table
     * @param {object} [options]
     * @param {string|number|bigint} [options.seed='t13-table-weaver-v1']
     */
    constructor(table = [], options = {}) {
        this.spinner = new T13Spinner({
            seed: options.seed ?? 't13-table-weaver-v1',
            segments: table,
            tension: options.tension ?? 0
        });
    }

    weave(count = 1, options = {}) {
        const n = Math.max(1, Math.floor(count));
        const results = [];
        for (let i = 0; i < n; i++) {
            const spinResult = this.spinner.spin({
                applyTensionDelta: options.applyTensionDelta ?? false,
                tensionBias: options.tensionBias ?? 0
            });
            results.push({
                rollIndex: i,
                angle: spinResult.angle,
                entry: spinResult.segment,
                cycleCount: spinResult.cycleCount
            });
        }
        return results;
    }
}

export function createTableSpinner(table, options = {}) {
    return new T13TableWeaver(table, options);
}

/**
 * T13Session-compatible state factory.
 */
export function createSpinnerState(options = {}) {
    return new T13Spinner(options).toJSON();
}

/**
 * T13Session-compatible command reducer.
 */
export function applySpinnerCommand(state, command = {}) {
    const spinner = T13Spinner.fromJSON(state);
    const type = String(command.type || '').toUpperCase();
    const payload = command.payload || {};

    switch (type) {
        case 'SPIN': {
            const outcome = spinner.spin(payload);
            return { state: spinner.toJSON(), outcome };
        }
        case 'SET_TENSION': {
            const tension = spinner.setTension(payload.tension);
            return { state: spinner.toJSON(), outcome: { tension } };
        }
        case 'RESEED': {
            const seed = spinner.reseed(payload.seed);
            return { state: spinner.toJSON(), outcome: { seed } };
        }
        case 'RESET': {
            const fresh = new T13Spinner({
                seed: payload.seed ?? state?.seed ?? 't13-spinner-v1',
                segments: state?.segments
            });
            return { state: fresh.toJSON(), outcome: { reset: true } };
        }
        default:
            throw new Error(`Unknown spinner command '${command.type}'.`);
    }
}

export function getSpinnerSummary(state) {
    const spinner = T13Spinner.fromJSON(state);
    const current = spinner.getSectorAt(spinner.angle);
    return {
        angle: spinner.angle,
        tension: spinner.tension,
        cycleCount: spinner.cycleCount,
        currentSegment: current.segment,
        historyLength: spinner.history.length
    };
}

function normalizeWeaverRow(row, index) {
    if (typeof row === 'string') {
        return {
            id: `row-${index}`,
            label: row,
            text: row,
            weight: 1,
            tags: [],
            facets: {},
            nextTable: null,
            meta: {}
        };
    }
    const item = row && typeof row === 'object' ? row : {};
    const weight = Number.isFinite(item.weight) && item.weight > 0 ? item.weight : 1;
    const label = item.label ?? item.text ?? item.name ?? item.id ?? `Row ${index + 1}`;
    const text = item.text ?? item.label ?? String(label);
    return {
        id: item.id ?? `row-${index}`,
        label: String(label),
        text: String(text),
        weight,
        tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
        facets: item.facets && typeof item.facets === 'object' ? { ...item.facets } : {},
        nextTable: item.nextTable ? String(item.nextTable) : null,
        meta: item.meta && typeof item.meta === 'object' ? { ...item.meta } : {}
    };
}

function normalizeWeaverTables(tablesInput = {}) {
    const tables = {};
    if (!tablesInput || typeof tablesInput !== 'object') return tables;
    for (const [tableName, rawTable] of Object.entries(tablesInput)) {
        const rawRows = Array.isArray(rawTable)
            ? rawTable
            : (Array.isArray(rawTable?.rows) ? rawTable.rows : []);
        tables[tableName] = {
            name: tableName,
            label: (!Array.isArray(rawTable) && rawTable?.label) ? String(rawTable.label) : tableName,
            rows: rawRows.map((row, idx) => normalizeWeaverRow(row, idx))
        };
    }
    return tables;
}

/**
 * Validates an authorable multi-table spinner definition.
 * @param {object} definition
 * @returns {{ valid: boolean, errors: string[], warnings: string[] }}
 */
export function validateSpinnerDefinition(definition) {
    const errors = [];
    const warnings = [];

    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
        return { valid: false, errors: ['Spinner definition must be a non-null object.'], warnings };
    }

    const tablesInput = definition.tables;
    if (!tablesInput || typeof tablesInput !== 'object' || Array.isArray(tablesInput)) {
        errors.push('Spinner definition must include a "tables" object.');
        return { valid: false, errors, warnings };
    }

    const tableNames = Object.keys(tablesInput);
    if (tableNames.length === 0) {
        errors.push('Spinner definition must define at least one table.');
    }

    if (definition.entryTable && !Object.prototype.hasOwnProperty.call(tablesInput, definition.entryTable)) {
        errors.push(`entryTable '${definition.entryTable}' does not exist in tables.`);
    }

    for (const [tableName, rawTable] of Object.entries(tablesInput)) {
        const rawRows = Array.isArray(rawTable)
            ? rawTable
            : (Array.isArray(rawTable?.rows) ? rawTable.rows : null);
        if (!rawRows) {
            errors.push(`Table '${tableName}' must be an array of rows or an object with a "rows" array.`);
            continue;
        }
        if (rawRows.length === 0) {
            errors.push(`Table '${tableName}' must contain at least one row.`);
            continue;
        }
        rawRows.forEach((row, idx) => {
            if (row && typeof row === 'object') {
                if (row.weight !== undefined && (!Number.isFinite(row.weight) || row.weight <= 0)) {
                    errors.push(`Table '${tableName}' row ${idx} has invalid weight '${row.weight}'.`);
                }
                if (row.nextTable && !Object.prototype.hasOwnProperty.call(tablesInput, row.nextTable)) {
                    errors.push(`Table '${tableName}' row ${idx} references missing nextTable '${row.nextTable}'.`);
                }
            }
        });
    }

    return { valid: errors.length === 0, errors, warnings };
}

/**
 * Compiles a template string with `{{table_name}}` or `{{context_key}}` interpolation.
 * Supports nested/chained interpolation up to `maxDepth`.
 */
export function compileSpinnerTemplate(template, resolverFn, options = {}) {
    if (typeof template !== 'string') return '';
    const maxDepth = Number.isFinite(options.maxDepth) ? Math.max(1, Math.floor(options.maxDepth)) : 8;
    const context = options.context && typeof options.context === 'object' ? options.context : {};

    let current = template;
    for (let depth = 0; depth < maxDepth; depth++) {
        let replaced = false;
        const next = current.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, key) => {
            if (Object.prototype.hasOwnProperty.call(context, key) && context[key] !== undefined && context[key] !== null) {
                replaced = true;
                return String(context[key]);
            }
            if (typeof resolverFn === 'function') {
                const resolved = resolverFn(key, depth);
                if (resolved !== undefined && resolved !== null) {
                    replaced = true;
                    return String(resolved);
                }
            }
            return match;
        });
        current = next;
        if (!replaced) break;
    }
    return current;
}

function rowMatchesFilter(row, filter = {}) {
    const includeTags = Array.isArray(filter.includeTags)
        ? filter.includeTags
        : (Array.isArray(filter.tags) ? filter.tags : []);
    const excludeTags = Array.isArray(filter.excludeTags) ? filter.excludeTags : [];
    const facets = filter.facets && typeof filter.facets === 'object' ? filter.facets : null;

    if (includeTags.length > 0) {
        const hasAny = includeTags.some((t) => row.tags.includes(t));
        if (!hasAny) return false;
    }
    if (excludeTags.length > 0) {
        const hasExcluded = excludeTags.some((t) => row.tags.includes(t));
        if (hasExcluded) return false;
    }
    if (facets) {
        for (const [k, v] of Object.entries(facets)) {
            if (row.facets[k] !== v) return false;
        }
    }
    return true;
}

export class T13WeaverSpinner {
    /**
     * @param {object} definition
     * @param {object} [options]
     */
    constructor(definition, options = {}) {
        const check = validateSpinnerDefinition(definition);
        if (!check.valid) {
            throw new Error(`Invalid spinner definition: ${check.errors.join('; ')}`);
        }
        this.id = definition.id || options.id || 't13-weaver-spinner';
        this.name = definition.name || this.id;
        this.seed = options.seed ?? definition.seed ?? 't13-weaver-spinner-v1';
        this.rng = PRNG.create(this.seed);
        this.tables = normalizeWeaverTables(definition.tables);
        const tableNames = Object.keys(this.tables);
        this.entryTable = definition.entryTable || tableNames[0];
        this.template = typeof definition.template === 'string' ? definition.template : null;
        this.outputSchema = definition.outputSchema && typeof definition.outputSchema === 'object'
            ? { ...definition.outputSchema }
            : null;
        this.definition = definition;
    }

    reseed(seed) {
        this.seed = seed;
        this.rng = PRNG.create(seed);
        return this.seed;
    }

    _pickRow(tableName, filter = {}, strictFilter = false) {
        const table = this.tables[tableName];
        if (!table) {
            throw new Error(`Spinner '${this.id}': table '${tableName}' not found.`);
        }
        let candidates = table.rows.filter((r) => rowMatchesFilter(r, filter));
        if (candidates.length === 0) {
            if (strictFilter) {
                throw new Error(`Spinner '${this.id}': no rows in '${tableName}' match filter.`);
            }
            candidates = table.rows;
        }
        const totalWeight = candidates.reduce((sum, r) => sum + r.weight, 0);
        let roll = this.rng.nextDouble() * totalWeight;
        for (const row of candidates) {
            roll -= row.weight;
            if (roll <= 0) return row;
        }
        return candidates[candidates.length - 1];
    }

    /**
     * Spins the weaver starting at `options.table` (or `this.entryTable`),
     * resolving nested `{{table}}` interpolations, `nextTable` chains, and `outputSchema`.
     */
    spin(options = {}) {
        const startTable = options.table || this.entryTable;
        const maxDepth = Number.isFinite(options.maxDepth) ? Math.max(1, Math.floor(options.maxDepth)) : 8;
        const filter = {
            tags: options.tags,
            includeTags: options.includeTags,
            excludeTags: options.excludeTags,
            facets: options.facets
        };
        const propagateFilter = options.propagateFilter !== false;
        const strictFilter = options.strictFilter === true;
        const context = options.context && typeof options.context === 'object' ? { ...options.context } : {};
        const trace = [];
        const collectedTags = new Set();
        const collectedFacets = {};

        const resolveTable = (tableName, depth = 0) => {
            if (depth >= maxDepth || !this.tables[tableName]) return undefined;
            const activeFilter = (depth === 0 || propagateFilter) ? filter : {};
            const row = this._pickRow(tableName, activeFilter, strictFilter);
            row.tags.forEach((t) => collectedTags.add(t));
            Object.assign(collectedFacets, row.facets);
            trace.push({ table: tableName, rowId: row.id, label: row.label, depth });

            const compiledText = compileSpinnerTemplate(
                row.text,
                (key, d) => resolveTable(key, depth + d + 1),
                { maxDepth: maxDepth - depth, context }
            );

            if (row.nextTable && this.tables[row.nextTable] && depth + 1 < maxDepth) {
                const nextText = resolveTable(row.nextTable, depth + 1);
                return nextText ? `${compiledText} — ${nextText}` : compiledText;
            }
            return compiledText;
        };

        const primaryRow = this._pickRow(startTable, filter, strictFilter);
        primaryRow.tags.forEach((t) => collectedTags.add(t));
        Object.assign(collectedFacets, primaryRow.facets);
        trace.push({ table: startTable, rowId: primaryRow.id, label: primaryRow.label, depth: 0 });

        let text = compileSpinnerTemplate(
            primaryRow.text,
            (key, d) => resolveTable(key, d + 1),
            { maxDepth, context }
        );

        const chained = [];
        let cursor = primaryRow;
        let chainDepth = 0;
        while (cursor.nextTable && this.tables[cursor.nextTable] && chainDepth < maxDepth) {
            chainDepth++;
            const nextRow = this._pickRow(cursor.nextTable, propagateFilter ? filter : {}, strictFilter);
            nextRow.tags.forEach((t) => collectedTags.add(t));
            Object.assign(collectedFacets, nextRow.facets);
            trace.push({ table: cursor.nextTable, rowId: nextRow.id, label: nextRow.label, depth: chainDepth });
            const nextText = compileSpinnerTemplate(
                nextRow.text,
                (key, d) => resolveTable(key, chainDepth + d + 1),
                { maxDepth: maxDepth - chainDepth, context }
            );
            chained.push({ table: cursor.nextTable, row: nextRow, text: nextText });
            cursor = nextRow;
        }

        if (this.template) {
            text = compileSpinnerTemplate(
                this.template,
                (key, d) => {
                    if (key === startTable) return text;
                    return resolveTable(key, d + 1);
                },
                { maxDepth, context: { ...context, result: text } }
            );
        }

        const tags = Array.from(collectedTags);
        let output = null;
        if (this.outputSchema) {
            const schemaType = this.outputSchema.type || 'pattern';
            const fields = {};
            if (this.outputSchema.fields && typeof this.outputSchema.fields === 'object') {
                for (const [fk, fv] of Object.entries(this.outputSchema.fields)) {
                    fields[fk] = typeof fv === 'string'
                        ? compileSpinnerTemplate(fv, (key, d) => resolveTable(key, d + 1), {
                            maxDepth,
                            context: { ...context, result: text }
                        })
                        : fv;
                }
            }
            if (schemaType === 'descendant') {
                output = {
                    schemaType: 'descendant',
                    id: `${this.id}:${primaryRow.id}`,
                    name: fields.name || primaryRow.label,
                    description: fields.description || text,
                    traits: Array.isArray(fields.traits) ? fields.traits : tags,
                    tags,
                    facets: collectedFacets,
                    fields
                };
            } else {
                output = {
                    schemaType: 'pattern',
                    id: `${this.id}:${primaryRow.id}`,
                    name: fields.name || primaryRow.label,
                    text,
                    tags,
                    facets: collectedFacets,
                    fields
                };
            }
        }

        return {
            spinnerId: this.id,
            table: startTable,
            row: primaryRow,
            text,
            tags,
            facets: collectedFacets,
            chained,
            trace,
            output
        };
    }

    weave(count = 1, options = {}) {
        const n = Math.max(1, Math.floor(count));
        const results = [];
        for (let i = 0; i < n; i++) {
            results.push(this.spin(options));
        }
        return results;
    }

    toJSON() {
        return {
            id: this.id,
            name: this.name,
            seed: this.seed,
            entryTable: this.entryTable,
            template: this.template,
            outputSchema: this.outputSchema,
            tables: this.tables
        };
    }

    static fromJSON(snapshot, options = {}) {
        return new T13WeaverSpinner(snapshot, options);
    }
}

export function createAuthorableSpinner(definition, options = {}) {
    return new T13WeaverSpinner(definition, options);
}
