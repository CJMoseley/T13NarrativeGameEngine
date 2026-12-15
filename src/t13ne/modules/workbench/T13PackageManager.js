/**
 * @module Modules/Workbench/T13PackageManager
 * @description Schema, validator, Core-immutability guard, isolated preview session loader,
 * and portable JSON export/import manager for authored T13 setting & scenario packages.
 */

import { isSafeProficiencyId } from '../codex/ProficiencyIdentity.js';
import { validateProficiency } from '../codex/ProficiencyValidation.js';
import { getRuleComponentSourceStatus } from '../mechanics/RuleComponent.js';
import { calculateAnnexBoon, validatePatternSubAnnexes } from '../mechanics/T13AnnexRules.js';
import { validateSpeciesDescendant } from '../characters/T13SpeciesDescendant.js';
import { validateSpinnerDefinition } from '../mechanics/T13Spinners.js';
import { T13Session } from '../systems/T13Session.js';

export const T13_PACKAGE_FORMAT = 't13-content-package';
export const T13_PACKAGE_SCHEMA_VERSION = 1;
export const T13_PACKAGE_KINDS = Object.freeze([
    'setting',
    'scenario',
    'species-pack',
    'rules-module',
    'mixed'
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function clone(value) {
    if (value === null || value === undefined || typeof value !== 'object') return value;
    if (typeof structuredClone === 'function') return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
}

function stableSortValue(val) {
    if (Array.isArray(val)) return val.map(stableSortValue);
    if (val && typeof val === 'object') {
        const out = {};
        for (const k of Object.keys(val).sort()) {
            out[k] = stableSortValue(val[k]);
        }
        return out;
    }
    return val;
}

/**
 * Computes a deterministic 128-bit hex checksum over a canonical package payload (zero DOM/Node deps).
 */
export function computePackageChecksum(pkg = {}) {
    const { checksum: _ignore, ...withoutChecksum } = pkg;
    const text = JSON.stringify(stableSortValue(withoutChecksum));
    let h1 = 0xcbf29ce484222325n;
    let h2 = 0x84222325cbf29ce4n;
    const prime = 0x100000001b3n;
    const mask = 0xffffffffffffffffn;
    for (let i = 0; i < text.length; i++) {
        const ch = BigInt(text.charCodeAt(i));
        h1 ^= ch;
        h1 = (h1 * prime) & mask;
        h2 ^= (ch + BigInt(i & 0xff));
        h2 = (h2 * prime) & mask;
    }
    return `${h1.toString(16).padStart(16, '0')}${h2.toString(16).padStart(16, '0')}`;
}

function scanUnsafeKeys(obj, path = 'root', out = []) {
    if (!obj || typeof obj !== 'object') return out;
    if (Array.isArray(obj)) {
        obj.forEach((v, idx) => scanUnsafeKeys(v, `${path}[${idx}]`, out));
        return out;
    }
    for (const key of Object.keys(obj)) {
        if (FORBIDDEN_KEYS.has(key)) {
            out.push(`Forbidden prototype key '${key}' at ${path}`);
        } else {
            scanUnsafeKeys(obj[key], `${path}.${key}`, out);
        }
    }
    return out;
}

/**
 * Creates a normalized, checksummed T13 content package document.
 */
export function createContentPackage(meta = {}, contents = {}) {
    const name = String(meta.name || 'Untitled T13 Package').trim() || 'Untitled T13 Package';
    const rawId = meta.packageId || meta.id || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom-pkg';
    const now = new Date().toISOString();

    const pkg = {
        format: T13_PACKAGE_FORMAT,
        schemaVersion: T13_PACKAGE_SCHEMA_VERSION,
        packageId: String(rawId).slice(0, 128),
        name,
        version: String(meta.version || '1.0.0').trim(),
        kind: T13_PACKAGE_KINDS.includes(meta.kind) ? meta.kind : 'mixed',
        author: String(meta.author || 'Author').trim(),
        license: String(meta.license || 'All Rights Reserved').trim(),
        description: String(meta.description || '').trim(),
        dependencies: Array.isArray(meta.dependencies) ? meta.dependencies.map(String) : [],
        provenance: {
            source: meta.provenance?.source || 'workbench',
            createdAt: meta.provenance?.createdAt || now,
            updatedAt: now,
            engineSchemaVersion: T13_PACKAGE_SCHEMA_VERSION
        },
        contents: {
            proficiencies: clone(contents.proficiencies || []),
            ruleComponents: clone(contents.ruleComponents || []),
            speciesDescendants: clone(contents.speciesDescendants || []),
            characters: clone(contents.characters || []),
            descendants: clone(contents.descendants || []),
            locations: clone(contents.locations || []),
            annexes: clone(contents.annexes || []),
            plots: clone(contents.plots || []),
            spinners: clone(contents.spinners || []),
            assetRefs: clone(contents.assetRefs || [])
        }
    };

    pkg.checksum = computePackageChecksum(pkg);
    return pkg;
}

/**
 * Validates a T13 content package against Core immutability, species/annex/proficiency/rule schemas,
 * checksum integrity, and optional model/audio provenance catalogs.
 */
export function validateContentPackage(pkg, context = {}) {
    const errors = [];
    const warnings = [];

    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
        return { valid: false, errors: ['Package must be a plain object.'], warnings, stats: {} };
    }

    scanUnsafeKeys(pkg, 'package', errors);

    if (pkg.format !== T13_PACKAGE_FORMAT) {
        errors.push(`Expected format '${T13_PACKAGE_FORMAT}', received '${pkg.format}'.`);
    }
    if (!Number.isInteger(pkg.schemaVersion) || pkg.schemaVersion < 1 || pkg.schemaVersion > T13_PACKAGE_SCHEMA_VERSION) {
        errors.push(`Unsupported schemaVersion '${pkg.schemaVersion}'.`);
    }
    if (!isSafeProficiencyId(pkg.packageId)) {
        errors.push(`Invalid or unsafe packageId '${pkg.packageId}'.`);
    }
    if (typeof pkg.name !== 'string' || !pkg.name.trim()) {
        errors.push('Package requires a non-empty name.');
    }
    if (typeof pkg.version !== 'string' || !/^\d+\.\d+\.\d+(-[A-Za-z0-9.-]+)?$/.test(pkg.version.trim())) {
        errors.push(`Package version '${pkg.version}' must follow semver (e.g. 1.0.0).`);
    }
    if (!T13_PACKAGE_KINDS.includes(pkg.kind)) {
        errors.push(`Unknown package kind '${pkg.kind}'.`);
    }
    if (typeof pkg.author !== 'string' || !pkg.author.trim()) {
        warnings.push('Package author is blank.');
    }
    if (typeof pkg.license !== 'string' || !pkg.license.trim()) {
        warnings.push('Package license provenance is blank.');
    }
    if (pkg.checksum) {
        const expected = computePackageChecksum(pkg);
        if (pkg.checksum !== expected) {
            errors.push(`Checksum mismatch: expected ${expected}, received ${pkg.checksum}.`);
        }
    }

    const coreIds = context.coreProficiencyIds instanceof Set
        ? context.coreProficiencyIds
        : new Set(Array.isArray(context.coreProficiencyIds) ? context.coreProficiencyIds.map(String) : []);
    const c = pkg.contents && typeof pkg.contents === 'object' ? pkg.contents : null;
    if (!c) {
        errors.push('Package requires a contents object.');
        return { valid: false, errors, warnings, stats: {} };
    }

    // 1. Custom Proficiencies + Core Immutability
    const profs = Array.isArray(c.proficiencies) ? c.proficiencies : [];
    for (const p of profs) {
        const id = p?.id ?? p?.prof?.id;
        if (id && !isSafeProficiencyId(String(id))) {
            errors.push(`Proficiency ID '${id}' is not safe.`);
        }
        if (id && coreIds.has(String(id))) {
            errors.push(`Core immutability violation: Proficiency ID '${id}' collides with Core Codex.`);
        }
        if (p?.isCore === true || p?.sourceMetadata?.source === 't13-core') {
            errors.push(`Core immutability violation: Proficiency '${id || p?.name}' is marked Core.`);
        }
        try {
            validateProficiency(p);
        } catch (err) {
            errors.push(`Proficiency '${id || p?.name || 'unnamed'}': ${err.message}`);
        }
    }

    // 2. Rule Components (source excerpt + revision checks)
    const ruleComps = Array.isArray(c.ruleComponents) ? c.ruleComponents : [];
    for (const rc of ruleComps) {
        if (!isSafeProficiencyId(rc?.id)) {
            errors.push(`RuleComponent '${rc?.id}' requires a safe ID.`);
        }
        if (!rc?.name || !rc?.description || !rc?.requirement) {
            errors.push(`RuleComponent '${rc?.id || 'unknown'}' requires name, description, and requirement.`);
        }
        if (!Number.isInteger(rc?.revision) || rc.revision < 1) {
            errors.push(`RuleComponent '${rc?.id || 'unknown'}' requires positive integer revision.`);
        }
        if (Array.isArray(context.rulePages) && rc?.source) {
            const status = getRuleComponentSourceStatus(rc.source, context.rulePages, context.ruleSections || []);
            if (status !== 'matched') {
                errors.push(`RuleComponent '${rc.id}' source verification status is '${status}' (expected 'matched').`);
            }
        }
    }

    // 3. T13 Species Descendants
    const speciesList = Array.isArray(c.speciesDescendants) ? c.speciesDescendants : [];
    for (const sp of speciesList) {
        const check = validateSpeciesDescendant(sp);
        if (!check.valid) {
            errors.push(`SpeciesDescendant '${sp?.name || sp?.id || 'unnamed'}': ${check.errors.join('; ')}`);
        }
    }

    // 3b. Authorable Spinners
    const spinnersList = Array.isArray(c.spinners) ? c.spinners : [];
    for (const spDef of spinnersList) {
        const check = validateSpinnerDefinition(spDef);
        if (!check.valid) {
            errors.push(`Spinner '${spDef?.name || spDef?.id || 'unnamed'}': ${check.errors.join('; ')}`);
        }
    }

    // 4. Annexes
    const annexes = Array.isArray(c.annexes) ? c.annexes : [];
    for (const ax of annexes) {
        if (!ax?.name) errors.push('Package Annex requires a name.');
        const calc = calculateAnnexBoon(ax || {}, {});
        if (!Number.isFinite(calc.boon)) {
            errors.push(`Annex '${ax?.name || 'unnamed'}' produced invalid Boon.`);
        }
        if (Array.isArray(ax?.subAnnexes) && ax.subAnnexes.length > 0) {
            const pCheck = validatePatternSubAnnexes(ax, ax.subAnnexes);
            if (!pCheck.valid) errors.push(...pCheck.errors);
        }
    }

    // 5. Characters, Descendants, Locations, Plots
    const characters = Array.isArray(c.characters) ? c.characters : [];
    for (const ch of characters) {
        if (!ch?.id || !(ch?.name || ch?.Name)) {
            errors.push(`Character '${ch?.id || 'unnamed'}' requires id and name.`);
        }
    }
    const descendants = Array.isArray(c.descendants) ? c.descendants : [];
    for (const d of descendants) {
        if (!d?.id || !(d?.name || d?.Name)) {
            errors.push(`Descendant '${d?.id || 'unnamed'}' requires id and name.`);
        }
    }
    const locations = Array.isArray(c.locations) ? c.locations : [];
    for (const loc of locations) {
        if (!loc?.id || !(loc?.name || loc?.Name)) {
            errors.push(`Location '${loc?.id || 'unnamed'}' requires id and name.`);
        }
    }
    const plots = Array.isArray(c.plots) ? c.plots : [];
    for (const pl of plots) {
        if (!pl?.id || !(pl?.title || pl?.name || pl?.Name)) {
            errors.push(`Plot '${pl?.id || 'unnamed'}' requires id and title/name.`);
        }
    }

    // 6. Asset Refs Provenance Check
    const assetRefs = Array.isArray(c.assetRefs) ? c.assetRefs : [];
    const modelItems = context.modelCatalog?.items || {};
    const audioItems = context.audioCatalog?.items || {};
    for (const ref of assetRefs) {
        const refId = ref?.id || ref?.path;
        if (!refId) {
            warnings.push('Package contains an empty assetRef entry.');
            continue;
        }
        const entry = ref.kind === 'audio'
            ? (audioItems[refId] || Object.values(audioItems).find(i => i.path === refId))
            : (modelItems[refId] || Object.values(modelItems).find(i => i.path === refId));
        if ((context.modelCatalog || context.audioCatalog) && !entry) {
            warnings.push(`Asset reference '${refId}' not found in indexed catalog.`);
        } else if (entry?.provenance?.status === 'unverified-needs-review') {
            warnings.push(`Asset '${refId}' has provenance status 'unverified-needs-review'; verify license before release.`);
        }
    }

    return {
        valid: errors.length === 0,
        errors,
        warnings,
        stats: {
            proficiencies: profs.length,
            ruleComponents: ruleComps.length,
            speciesDescendants: speciesList.length,
            annexes: annexes.length,
            characters: characters.length,
            descendants: descendants.length,
            locations: locations.length,
            plots: plots.length,
            spinners: spinnersList.length,
            assetRefs: assetRefs.length
        }
    };
}

/**
 * Exports a validated package as deterministic, checksum-stamped JSON.
 */
export function exportContentPackageJSON(pkg, context = {}) {
    const normalized = createContentPackage(pkg, pkg?.contents || {});
    const validation = validateContentPackage(normalized, context);
    if (!validation.valid && !context.allowInvalid) {
        throw new Error(`Cannot export invalid T13 package: ${validation.errors.join(' | ')}`);
    }
    return JSON.stringify(normalized, null, 2);
}

/**
 * Parses and validates an imported T13 package JSON string.
 */
export function importContentPackageJSON(rawJson, context = {}) {
    let parsed;
    try {
        parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : clone(rawJson);
    } catch (err) {
        return { ok: false, package: null, errors: [`Invalid JSON: ${err.message}`], warnings: [] };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, package: null, errors: ['Package must be a plain object.'], warnings: [] };
    }
    if (typeof parsed.checksum !== 'string' || !parsed.checksum.trim()) {
        return { ok: false, package: null, errors: ['Imported package requires a checksum.'], warnings: [] };
    }
    const validation = validateContentPackage(parsed, context);
    if (!validation.valid) {
        return { ok: false, package: null, errors: validation.errors, warnings: validation.warnings, stats: validation.stats };
    }
    return { ok: true, package: parsed, errors: [], warnings: validation.warnings, stats: validation.stats };
}

/**
 * Loads an authored package into an isolated ephemeral T13Session for live testing/preview
 * without mutating any live session state or Core Codex records.
 */
export function previewPackageInIsolatedSession(pkg, options = {}) {
    const validation = validateContentPackage(pkg, options);
    if (!validation.valid) {
        return {
            ok: false,
            session: null,
            projection: null,
            loadedCounts: {},
            errors: validation.errors,
            warnings: validation.warnings
        };
    }

    const sessionId = options.sessionId || `preview-${pkg.packageId}-${Date.now().toString(36)}`;
    const refereeId = options.refereeId || 'preview-referee';
    const session = new T13Session({
        sessionId,
        seed: options.seed || `${pkg.packageId}-preview`,
        refereeId
    });

    const c = pkg.contents || {};
    let cmdSeq = 0;
    const errors = [];
    const loadedCounts = {
        species: 0,
        characters: 0,
        descendants: 0,
        locations: 0,
        proficiencies: 0,
        ruleComponents: 0,
        annexes: 0,
        plots: 0
    };

    const run = (type, payload) => {
        const res = session.dispatch({
            id: `preview-${++cmdSeq}`,
            sessionId,
            actorId: refereeId,
            type,
            payload
        });
        if (!res.ok) errors.push(`${type}: ${res.message || res.error}`);
        return res;
    };

    for (const sp of (c.speciesDescendants || [])) {
        if (run('Species:Register', { species: sp }).ok) loadedCounts.species++;
    }
    for (const ch of (c.characters || [])) {
        if (run('Character:Register', { character: ch }).ok) loadedCounts.characters++;
    }
    for (const d of (c.descendants || [])) {
        if (run('Descendant:Register', { descendant: d }).ok) loadedCounts.descendants++;
    }
    let firstLocationId = null;
    for (const loc of (c.locations || [])) {
        const res = run('Location:Register', { location: loc });
        if (res.ok) {
            loadedCounts.locations++;
            if (!firstLocationId) firstLocationId = loc.id;
        }
    }
    if (firstLocationId) {
        run('Location:SetActive', { locationId: firstLocationId });
    }

    const previewContent = {
        proficiencies: clone(c.proficiencies || []),
        ruleComponents: clone(c.ruleComponents || []),
        annexes: clone(c.annexes || []),
        plots: clone(c.plots || [])
    };
    session.previewContent = previewContent;
    loadedCounts.proficiencies = previewContent.proficiencies.length;
    loadedCounts.ruleComponents = previewContent.ruleComponents.length;
    loadedCounts.annexes = previewContent.annexes.length;
    loadedCounts.plots = previewContent.plots.length;

    return {
        ok: errors.length === 0,
        session,
        projection: session.getProjection(refereeId),
        loadedCounts,
        errors,
        warnings: validation.warnings
    };
}

/**
 * Persists a validated package into CodexDB (`packages/<packageId>`).
 */
export async function savePackageToCodex(pkg, codexDB, context = {}) {
    if (!codexDB?.saveFile) throw new Error('CodexDB.saveFile is required.');
    const preValidation = validateContentPackage(pkg, context);
    if (!preValidation.valid) {
        throw new Error(`Invalid package: ${preValidation.errors.join(' | ')}`);
    }
    const normalized = createContentPackage(pkg, pkg?.contents || {});
    const validation = validateContentPackage(normalized, context);
    if (!validation.valid) {
        throw new Error(`Invalid package: ${validation.errors.join(' | ')}`);
    }
    await codexDB.saveFile(`packages/${normalized.packageId}`, normalized);
    return normalized;
}

/**
 * Loads and validates a package from CodexDB (`packages/<packageId>`).
 */
export async function loadPackageFromCodex(packageId, codexDB, context = {}) {
    if (!codexDB?.getFile) throw new Error('CodexDB.getFile is required.');
    if (!isSafeProficiencyId(packageId)) {
        throw new Error(`Invalid or unsafe packageId '${packageId}'.`);
    }
    const pkg = await codexDB.getFile(`packages/${packageId}`);
    if (!pkg) return null;
    const validation = validateContentPackage(pkg, context);
    if (!validation.valid) {
        throw new Error(`Invalid stored package '${packageId}': ${validation.errors.join(' | ')}`);
    }
    return pkg;
}

/**
 * Lists packages stored in CodexDB under `packages/`.
 */
export async function listPackagesFromCodex(codexDB) {
    if (!codexDB) throw new Error('CodexDB is required.');
    if (typeof codexDB.listFiles === 'function') {
        const files = await codexDB.listFiles('packages/');
        return Array.isArray(files) ? files : [];
    }
    if (typeof codexDB.getAllFiles === 'function') {
        const all = await codexDB.getAllFiles();
        if (Array.isArray(all)) {
            return all.filter(f => String(f?.path || '').startsWith('packages/')).map(f => f.data ?? f);
        }
        if (all && typeof all === 'object') {
            return Object.entries(all)
                .filter(([k]) => k.startsWith('packages/'))
                .map(([, v]) => v);
        }
    }
    return [];
}
