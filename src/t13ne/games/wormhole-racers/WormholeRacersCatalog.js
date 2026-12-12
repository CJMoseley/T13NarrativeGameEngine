/**
 * @module Games/WormholeRacers/WormholeRacersCatalog
 * @description Canonical, zero-DOM runtime loader and query API for the validated
 * Wormhole Racers Proficiencies, Name-based Annexes (Skills/Talents/Powers/Super-Powers),
 * dual-parent-Facet Skill Proficiencies, 7-branch Tech Tree DAG, and Generic Core Sci-Fi Backlog.
 */

import catalogPkg from '../../../../games/wormhole-racers/data/wormhole-racers-catalog.package.json' with { type: 'json' };
import techTreeDoc from '../../../../games/wormhole-racers/data/wormhole-racers-tech-tree.json' with { type: 'json' };
import coreBacklogDoc from '../../../../games/wormhole-racers/data/core-scifi-tropes-backlog.json' with { type: 'json' };
import { matchesT13TagFilter } from '../../modules/codex/T13TagTaxonomy.js';
import { computePackageChecksum, validateContentPackage } from '../../modules/workbench/T13PackageManager.js';

export const WORMHOLE_RACERS_PACKAGE = catalogPkg;
export const WORMHOLE_RACERS_TECH_TREE = techTreeDoc;
export const CORE_SCIFI_TROPES_BACKLOG = coreBacklogDoc;

const PROFICIENCIES_BY_ID = new Map();
const PROFICIENCIES_BY_NAME = new Map();
for (const p of (catalogPkg.contents?.proficiencies || [])) {
    if (p.id) PROFICIENCIES_BY_ID.set(String(p.id), p);
    const rawName = p.prof?.Name;
    const primary = Array.isArray(rawName) ? rawName[0] : rawName;
    if (primary) PROFICIENCIES_BY_NAME.set(String(primary).trim().toLowerCase(), p);
}

const ANNEXES_BY_NAME = new Map(
    (catalogPkg.contents?.annexes || []).map(a => [String(a.name).trim().toLowerCase(), a])
);

export function getWormholeProficiency(nameOrId) {
    const key = String(nameOrId ?? '').trim();
    if (!key) return null;
    return PROFICIENCIES_BY_NAME.get(key.toLowerCase()) || PROFICIENCIES_BY_ID.get(key) || null;
}

export function listWormholeProficiencies(filters = {}) {
    const all = catalogPkg.contents?.proficiencies || [];
    return all.filter(p => {
        if (filters.derivedOnly && p.category !== 'derived-skill') return false;
        if (filters.baseOnly && p.category === 'derived-skill') return false;
        if (filters.category && p.category !== filters.category) return false;
        if (filters.techLevel && p.techLevel !== filters.techLevel) return false;
        return matchesT13TagFilter(p, filters);
    });
}

export function getWormholeAnnex(name) {
    const key = String(name ?? '').trim().toLowerCase();
    return key ? (ANNEXES_BY_NAME.get(key) || null) : null;
}

export function listWormholeAnnexes(filters = {}) {
    const all = catalogPkg.contents?.annexes || [];
    return all.filter(a => {
        if (filters.annexType && a.annexType !== filters.annexType) return false;
        if (filters.branch && a.techTree?.branch !== filters.branch) return false;
        if (filters.tier !== undefined && a.techTree?.tier !== filters.tier) return false;
        return matchesT13TagFilter(a, filters);
    });
}

export function getSkillDerivedProficiencies(annexName = null) {
    const derived = (catalogPkg.contents?.proficiencies || []).filter(p => p.category === 'derived-skill');
    if (!annexName) return derived;
    const key = String(annexName).trim().toLowerCase();
    return derived.filter(p => String(p.derivedFromAnnex || '').trim().toLowerCase() === key);
}

export function getTechTreeBranch(branchId) {
    const branch = (techTreeDoc.branches || []).find(b => b.id === branchId) || null;
    if (!branch) return null;
    const nodes = (techTreeDoc.nodes || []).filter(n => n.branch === branchId);
    return { ...branch, nodes };
}

export function getUnlockableAnnexes(ownedProfNames = [], ownedAnnexNames = []) {
    const profSet = new Set(Array.from(ownedProfNames, n => String(n).trim().toLowerCase()));
    const annexSet = new Set(Array.from(ownedAnnexNames, n => String(n).trim().toLowerCase()));
    return (catalogPkg.contents?.annexes || []).filter(a => {
        if (annexSet.has(String(a.name).trim().toLowerCase())) return false;
        const reqProfs = a.techTree?.requiresProficiencies || [];
        const reqAnnexes = a.techTree?.requiresAnnexes || [];
        return reqProfs.every(n => profSet.has(String(n).trim().toLowerCase())) &&
            reqAnnexes.every(n => annexSet.has(String(n).trim().toLowerCase()));
    });
}

export function getPrerequisiteChain(annexName, visited = new Set()) {
    const annex = getWormholeAnnex(annexName);
    if (!annex || visited.has(annex.name)) return [];
    visited.add(annex.name);
    const deps = [];
    for (const reqName of (annex.techTree?.requiresAnnexes || [])) {
        deps.push(...getPrerequisiteChain(reqName, visited));
        const req = getWormholeAnnex(reqName);
        if (req) deps.push(req);
    }
    return deps;
}

export function verifyWormholeCatalogIntegrity(coreProficiencyIds = []) {
    const validation = validateContentPackage(catalogPkg, { coreProficiencyIds });
    const expectedChecksum = computePackageChecksum(catalogPkg);
    const checksumOk = catalogPkg.checksum === expectedChecksum;
    return {
        valid: validation.valid && checksumOk,
        checksumOk,
        expectedChecksum,
        ...validation
    };
}

export default {
    WORMHOLE_RACERS_PACKAGE,
    WORMHOLE_RACERS_TECH_TREE,
    CORE_SCIFI_TROPES_BACKLOG,
    getWormholeProficiency,
    listWormholeProficiencies,
    getWormholeAnnex,
    listWormholeAnnexes,
    getSkillDerivedProficiencies,
    getTechTreeBranch,
    getUnlockableAnnexes,
    getPrerequisiteChain,
    verifyWormholeCatalogIntegrity
};
