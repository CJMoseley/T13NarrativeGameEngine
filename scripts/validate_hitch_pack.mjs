#!/usr/bin/env node
/**
 * Workstream C Hitch Pack Validator
 * Enforces Knot-schema validity, valid Facet/Gnarl/Trigger references, and zero duplicate names.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const CANONICAL_FACETS = Object.freeze([
    'Awe', 'Burden', 'Chaos', 'Craft', 'Dominion', 'Enigma',
    'Fury', 'Gossamer', 'Harmony', 'Inertia', 'Liberty', 'Malice',
    'Nature', 'Orthodox', 'Phoenix', 'Quiet', 'Rook', 'Shroud',
    'Trial', 'Unction', 'Valour', 'Wyrd', 'Yonder', 'Zeal'
]);
export const CANONICAL_GNARLS = Object.freeze(['Fracture', 'Echo', 'Drift', 'Static', 'Debt']);
export const CANONICAL_TRIGGERS = Object.freeze([
    'OnRoll',
    'OnWound',
    'OnThreshold',
    'OnAtmosphereShift',
    'OnDrama',
    'OnShock',
    'OnDetach'
]);

function isValidKnot(knot) {
    if (!knot) return false;
    if (typeof knot === 'string') return knot.trim().length > 0;
    if (Array.isArray(knot)) return knot.length > 0;
    if (typeof knot === 'object') {
        const hasTypeOrId = Boolean(knot.id || knot.type);
        const hasBody = Boolean(knot.effect || knot.steps || knot.condition || knot.branches);
        return hasTypeOrId && hasBody;
    }
    return false;
}

export function validateHitchPack(pack, options = {}) {
    const allowedFacets = new Set(options.facets || CANONICAL_FACETS);
    const allowedGnarls = new Set(options.gnarls || CANONICAL_GNARLS);
    const allowedTriggers = new Set(options.triggers || CANONICAL_TRIGGERS);

    const errors = [];
    const warnings = [];

    if (!pack || typeof pack !== 'object') {
        return {
            valid: false,
            errors: ['Hitch pack must be a non-null object or array.'],
            warnings,
            stats: { total: 0, validCount: 0 }
        };
    }

    const hitches = Array.isArray(pack) ? pack : (Array.isArray(pack.hitches) ? pack.hitches : null);
    if (!hitches) {
        return {
            valid: false,
            errors: ['Hitch pack must contain a "hitches" array.'],
            warnings,
            stats: { total: 0, validCount: 0 }
        };
    }

    const seenNames = new Set();
    const seenIds = new Set();
    let validCount = 0;

    for (let i = 0; i < hitches.length; i++) {
        const h = hitches[i];
        const prefix = `hitches[${i}]`;
        let itemValid = true;

        if (!h || typeof h !== 'object') {
            errors.push(`${prefix}: must be an object.`);
            continue;
        }

        const isKnotSchema = Boolean(h.data && typeof h.data === 'object' && Array.isArray(h.data.Proficiencies));
        const rawName = isKnotSchema
            ? (Array.isArray(h.data.Name) ? h.data.Name[0] : h.data.Name)
            : h.name;
        const name = typeof rawName === 'string' ? rawName.trim() : '';
        const id = typeof h.id === 'string' ? h.id.trim() : '';

        if (!name) {
            errors.push(`${prefix}: missing non-empty "name".`);
            itemValid = false;
        } else {
            const normName = name.toLowerCase();
            if (seenNames.has(normName)) {
                errors.push(`${prefix}: duplicate hitch name "${name}".`);
                itemValid = false;
            }
            seenNames.add(normName);
        }

        if (id) {
            if (seenIds.has(id)) {
                errors.push(`${prefix}: duplicate hitch id "${id}".`);
                itemValid = false;
            }
            seenIds.add(id);
        } else {
            warnings.push(`${prefix}: missing "id" (recommended for deterministic referencing).`);
        }

        if (isKnotSchema) {
            const profs = h.data.Proficiencies;
            const hasHitchType = profs.some((p) => p?.Type === 'HitchType' && p?.Prof?.Name);
            const hasGnarl = profs.some((p) => p?.Type === 'Gnarl' && p?.Prof?.Name);
            const hasTrigger = profs.some((p) => p?.Type === 'Trigger' && p?.Prof?.Name);
            if (!hasHitchType || !hasGnarl || !hasTrigger) {
                errors.push(`${prefix}: Knot-schema Hitch must include HitchType, Gnarl, and Trigger Proficiencies.`);
                itemValid = false;
            }
            const facetVal = h.facet || profs.find((p) => p?.Prof?.Facet)?.Prof?.Facet;
            if (!facetVal || !allowedFacets.has(facetVal)) {
                errors.push(`${prefix}: invalid or missing canonical Facet "${facetVal}".`);
                itemValid = false;
            }
            if (itemValid) validCount++;
            continue;
        }

        if (!h.facet || !allowedFacets.has(String(h.facet))) {
            errors.push(`${prefix}: invalid or missing facet "${h.facet}".`);
            itemValid = false;
        }

        if (!h.gnarl || !allowedGnarls.has(String(h.gnarl))) {
            errors.push(`${prefix}: invalid or missing gnarl "${h.gnarl}".`);
            itemValid = false;
        }

        if (!h.trigger || !allowedTriggers.has(String(h.trigger))) {
            errors.push(`${prefix}: invalid or missing trigger "${h.trigger}".`);
            itemValid = false;
        }

        if (!isValidKnot(h.knot)) {
            errors.push(`${prefix}: invalid or missing "knot" schema.`);
            itemValid = false;
        }

        if (itemValid) validCount += 1;
    }

    return {
        valid: errors.length === 0,
        errors,
        warnings,
        stats: {
            total: hitches.length,
            validCount
        }
    };
}

function main() {
    const target = process.argv[2];
    if (!target) {
        console.error('Usage: node scripts/validate_hitch_pack.mjs <hitch-pack.json>');
        process.exit(2);
    }
    const resolved = path.resolve(process.cwd(), target);
    const raw = fs.readFileSync(resolved, 'utf8');
    const pack = JSON.parse(raw);
    const result = validateHitchPack(pack);
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.valid ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main();
}
