/**
 * @module Modules/Mechanics/T13AnnexRules
 * @description Pure, deterministic rulebook calculators for Annexes, Super-Annexes,
 * Nimbed/Edge/Glow progression, Pattern hierarchy, Descendant costs, Size Shift,
 * and Location Size Tiers (docs/rules/Annexes.md, Patterns-Extras-Descendants.md,
 * Action-Spaces.md, Wounds.md).
 */

import T13Boons from './t13ne-boon.js';
import { getFacetMeta } from './T13TestRules.js';

export const ANNEX_TIE_MASKS = Object.freeze({
    ROOT: 1 << 4,    // 16
    CHANNEL: 1 << 5, // 32
    VALUE: 1 << 6,   // 64
    BOON: 1 << 7,    // 128
    BANE: 1 << 8,    // 256
    GNARL: 1 << 9,   // 512
    TANGLE: 1 << 10, // 1024
    UMBRAL: 1 << 11, // 2048
    NIMBED: 1 << 12  // 4096
});

export const ANNEX_BASE_CHI = Object.freeze({
    Proficiency: 1,
    Skill: 2,
    Talent: 4,
    Power: 6,
    'Super-Skill': 8,
    'Super-Annex': 8,
    'Super-Talent': 8,
    'Super-Power': 8,
    Personality: 0,
    Size: 0,
    Pact: 0
});

export const ANNEX_GRT_BONUS = Object.freeze({
    Proficiency: 0,
    Skill: 0,
    Talent: 1,
    Power: 2,
    'Super-Skill': 3,
    'Super-Annex': 4,
    'Super-Talent': 4,
    'Super-Power': 4
});

export const DESCENDANT_LOCATION_TIERS = Object.freeze({
    Location: 12,
    Seat: 13,
    'Real Estate': 16,
    Province: 21
});

export const DESCENDANT_BASE_CHI = Object.freeze({
    Item: 6,
    Weapon: 6,
    Armour: 6,
    Tool: 6,
    Vehicle: 10,
    Connection: 10,
    Pact: 10,
    Phenomenon: 8,
    Trait: 4,
    Location: 12
});

export const DESCENDANT_SIZE_TABLE = Object.freeze([
    { type: 'Tiny', maxSize: 0, minRT: 0, suggestedRT: 1, suggestedGRT: 0, reach: 0 },
    { type: 'Quick', maxSize: 0, minRT: 0, suggestedRT: 2, suggestedGRT: 0, reach: 0 },
    { type: 'Small', maxSize: 0, minRT: 0, suggestedRT: 3, suggestedGRT: 0, reach: 0 },
    { type: 'Responsive', maxSize: 1, minRT: 0, suggestedRT: 4, suggestedGRT: 0, reach: 1 },
    { type: 'Hand-held', maxSize: 1, minRT: 1, suggestedRT: 5, suggestedGRT: 1, reach: 1 },
    { type: 'Handful', maxSize: 1, minRT: 1, suggestedRT: 6, suggestedGRT: 1, reach: 1 },
    { type: 'Heavy', maxSize: 1, minRT: 1, suggestedRT: 7, suggestedGRT: 1, reach: 2 },
    { type: 'Two-handed', maxSize: 2, minRT: 2, suggestedRT: 8, suggestedGRT: 1, reach: 3 },
    { type: 'Long', maxSize: 2, minRT: 3, suggestedRT: 10, suggestedGRT: 2, reach: 3 },
    { type: 'Heavy Two-handed', maxSize: 2, minRT: 2, suggestedRT: 10, suggestedGRT: 2, reach: 3 },
    { type: 'Shoulder-mounted', maxSize: 2, minRT: 2, suggestedRT: 11, suggestedGRT: 2, reach: 4 },
    { type: 'Extra-Long', maxSize: 2, minRT: 4, suggestedRT: 12, suggestedGRT: 2, reach: 5 },
    { type: 'Cumbersome', maxSize: 2, minRT: 4, suggestedRT: 13, suggestedGRT: 2, reach: 2 },
    { type: 'Very Heavy', maxSize: 3, minRT: 4, suggestedRT: 14, suggestedGRT: 2, reach: 6 },
    { type: 'Large', maxSize: 3, minRT: 4, suggestedRT: 16, suggestedGRT: 3, reach: 7 },
    { type: 'Huge', maxSize: 5, minRT: 5, suggestedRT: 21, suggestedGRT: 3, reach: 8 },
    { type: 'Enormous', maxSize: 12, minRT: 6, suggestedRT: 26, suggestedGRT: 4, reach: 9 }
]);

const LOCATION_SIZE_LABELS = Object.freeze({
    0: 'A single smaller individual or point target.',
    1: 'Human-sized volume (Incarna Value Litres)',
    2: 'Large piece of furniture (Wardrobe)',
    3: 'Small vehicle (Car)',
    4: 'A corridor / narrow hall',
    5: 'A room / Vehicle (Truck/Van)',
    6: 'A large room / Vehicle (Helicopter)',
    7: 'A couple of rooms / Vehicle (Bus / HGV)',
    8: 'A floor of a building / Vehicle (Yacht)',
    9: 'A floor of a large building / Vehicle (Jet)',
    10: 'Half a building / Vehicle (Sub-way train)',
    11: 'Most of a building / Vehicle (Train)',
    12: 'A building (Townhouse) / Vehicle (Airliner)',
    13: 'A large building (Farmhouse) / Vehicle (Cargo ship)',
    14: 'A large public building (Museum) / Vehicle (Car Ferry)',
    15: 'Very Large building (Office block) / Vehicle (Liner)',
    16: 'A Skyscraper / Vehicle (Corvette)',
    17: 'A Shopping Mall / Vehicle (Frigate)',
    18: 'A Stadium / Vehicle (Destroyer)',
    19: 'A Building Complex / Vehicle (Cruiser)'
});

const PATTERN_TYPE_RANK = Object.freeze({
    Proficiency: 0,
    Skill: 1,
    Talent: 2,
    Power: 3,
    'Super-Skill': 4,
    'Super-Talent': 4,
    'Super-Annex': 5,
    'Super-Power': 5,
    Size: 1,
    Personality: 3,
    Pact: 3
});

function resolveFacetBoonValue(charBoons = {}, facetName, { scale = 0, monsterFacets = [] } = {}) {
    if (!facetName) return 13 + scale;
    const meta = getFacetMeta(facetName);
    const key = meta?.FacetName || String(facetName);
    let boon = 13;
    if (charBoons && typeof charBoons === 'object') {
        if (charBoons[key]?.Boon !== undefined) boon = Number(charBoons[key].Boon);
        else if (typeof charBoons[key] === 'number') boon = charBoons[key];
        else if (meta && typeof charBoons[meta.FacetIndex] === 'number') boon = charBoons[meta.FacetIndex];
    }
    return boon + (Number(scale) || 0);
}

function getEffectiveFacetValue(charBoons, facetName, { scale = 0, monsterFacets = [] } = {}) {
    const effBoon = resolveFacetBoonValue(charBoons, facetName, { scale });
    const baseVal = Number(T13Boons.getBoonValue(effBoon)) || 0;
    const mList = Array.isArray(monsterFacets) ? monsterFacets.map(f => getFacetMeta(f)?.FacetName || f) : [];
    const targetName = getFacetMeta(facetName)?.FacetName || facetName;
    if (mList.length > 0 && mList.includes(targetName)) {
        return baseVal * (1 + mList.length);
    }
    return baseVal;
}

export function extractAnnexRoleFacets(annex = {}) {
    const profs = Array.isArray(annex.proficiencies) ? annex.proficiencies
        : (Array.isArray(annex.Profs) ? annex.Profs : []);

    let rootFacet = annex.rootFacet || annex.RootFacet || null;
    let channelFacet = annex.channelFacet || annex.ChannelFacet || null;
    let tangleFacet = annex.tangleFacet || annex.TangleFacet || annex.tangle || null;
    const hasExplicitProfs = profs.length > 0;
    const umbralFacets = !hasExplicitProfs && Array.isArray(annex.umbralFacets) ? [...annex.umbralFacets] : [];
    const nimbedFacets = !hasExplicitProfs && Array.isArray(annex.nimbedFacets) ? [...annex.nimbedFacets] : [];

    for (const p of profs) {
        const facet = p?.facet || p?.Facet || p?.tags?.facets?.[0] || p?.Tags?.Facets?.[0] || null;
        if (!facet) continue;
        const knot = typeof p?.knot === 'number' ? p.knot : 0;
        const role = typeof p?.role === 'string' ? p.role.toLowerCase() : '';
        const pia = p?.ProfInAnnex;

        if (!tangleFacet && (role === 'tangle' || (knot & ANNEX_TIE_MASKS.TANGLE) !== 0 || p?.Tangle === 1 || p?.Tangle === true || pia === 2)) {
            tangleFacet = facet;
        }

        if (role === 'root') {
            if (!rootFacet) rootFacet = facet;
        } else if (role === 'channel') {
            if (!channelFacet) channelFacet = facet;
        } else if (role === 'umbral') {
            umbralFacets.push(facet);
        } else if (role === 'nimbed') {
            nimbedFacets.push(facet);
        } else if (role === 'tangle') {
            // Tangle role recorded above; fallback Root/Channel assignment handled below if missing.
        } else if (!role) {
            if ((knot & ANNEX_TIE_MASKS.ROOT) !== 0) {
                if (!rootFacet) rootFacet = facet;
            } else if ((knot & ANNEX_TIE_MASKS.CHANNEL) !== 0) {
                if (!channelFacet) channelFacet = facet;
            } else if ((knot & ANNEX_TIE_MASKS.UMBRAL) !== 0) {
                umbralFacets.push(facet);
            } else if ((knot & ANNEX_TIE_MASKS.NIMBED) !== 0) {
                nimbedFacets.push(facet);
            } else if (pia === 0) {
                if (!rootFacet) rootFacet = facet;
            } else if (pia === 1) {
                if (!channelFacet) channelFacet = facet;
            } else if (pia === 3) {
                umbralFacets.push(facet);
            } else if (pia === 4) {
                nimbedFacets.push(facet);
            }
        }
    }

    // Per canonical PHP createProfAnnex (class-t13-ne-annexes.php:1375-1418):
    // a Tangle (ProfInAnnex 2) fills in for a missing Root or Channel; otherwise Root serves as default Tangle.
    if (tangleFacet && !rootFacet) rootFacet = tangleFacet;
    else if (tangleFacet && !channelFacet) channelFacet = tangleFacet;
    if (!rootFacet && annex.facet) rootFacet = annex.facet;
    if (!tangleFacet && rootFacet) tangleFacet = rootFacet;

    return { rootFacet, channelFacet, tangleFacet, umbralFacets, nimbedFacets, profs };
}

/**
 * Computes an Annex's Value and Boon from its Root, Channel, and Umbrals
 * (plus Super-Annex direct Boon addition and optional Monster Facet multiplier).
 */
export function calculateAnnexBoon(annex = {}, charBoons = {}, { scale = 0, monsterFacets = [] } = {}) {
    const type = annex.type || annex.annexType || 'Skill';
    if (type === 'Size') {
        const sizeVal = Number(annex.size ?? annex.boon ?? 1) || 0;
        return {
            type: 'Size',
            boon: sizeVal,
            value: Number(T13Boons.getBoonValue(sizeVal)) || 0,
            dice: null,
            draw: Number(T13Boons.getBoonDraw(sizeVal)) || 0,
            score: Number(T13Boons.getBoonReduced(sizeVal)) || 0
        };
    }

    if (type === 'Personality') {
        const personas = Array.isArray(annex.personas) ? annex.personas : (annex.persona ? [annex.persona] : []);
        const cores = Array.isArray(annex.cores) ? annex.cores : (annex.core ? [annex.core] : []);
        const hitches = Array.isArray(annex.hitches) ? annex.hitches : [];
        let totalValue = 0;
        for (const p of personas) {
            const b = typeof p === 'number' ? p : (p?.boon ?? resolveFacetBoonValue(charBoons, p?.facet, { scale }));
            totalValue += Number(T13Boons.getBoonValue(b)) || 0;
        }
        for (const c of cores) {
            const b = typeof c === 'number' ? c : (c?.boon ?? resolveFacetBoonValue(charBoons, c?.facet, { scale }));
            totalValue += Number(T13Boons.getBoonValue(b)) || 0;
        }
        for (const h of hitches) {
            const b = typeof h === 'number' ? h : (h?.bane ?? h?.boon ?? 0);
            totalValue += Number(T13Boons.getBoonValue(b)) || 0;
        }
        if (totalValue === 0 && Number.isFinite(Number(annex.boon))) {
            const fallbackBoon = Number(annex.boon);
            totalValue = Number(T13Boons.getBoonValue(fallbackBoon)) || 0;
        }
        const resolvedBoon = getBoonForValue(totalValue);
        return {
            type: 'Personality',
            boon: resolvedBoon,
            value: totalValue,
            score: Number(T13Boons.getBoonReduced(resolvedBoon)) || 0,
            draw: Number(T13Boons.getBoonDraw(resolvedBoon)) || 0
        };
    }

    const { rootFacet, channelFacet, umbralFacets } = extractAnnexRoleFacets(annex);
    if (!rootFacet && !channelFacet && Number.isFinite(Number(annex.boon))) {
        const explicitBoon = Number(annex.boon);
        return {
            type,
            boon: explicitBoon,
            value: Number(T13Boons.getBoonValue(explicitBoon)) || 0,
            score: Number(T13Boons.getBoonReduced(explicitBoon)) || 0,
            draw: Number(T13Boons.getBoonDraw(explicitBoon)) || 0
        };
    }

    const isSuper = String(type).startsWith('Super');
    let totalValue = 0;
    if (isSuper) {
        // Super-Annex adds Root and Channel Boons directly before Umbral Values (docs/rules/Annexes.md:692)
        const rBoon = rootFacet ? resolveFacetBoonValue(charBoons, rootFacet, { scale }) : 0;
        const cBoon = channelFacet ? resolveFacetBoonValue(charBoons, channelFacet, { scale }) : 0;
        const baseSuperBoon = rBoon + cBoon;
        totalValue = Number(T13Boons.getBoonValue(baseSuperBoon)) || 0;
    } else {
        if (rootFacet) totalValue += getEffectiveFacetValue(charBoons, rootFacet, { scale, monsterFacets });
        if (channelFacet) totalValue += getEffectiveFacetValue(charBoons, channelFacet, { scale, monsterFacets });
    }

    for (const uFacet of umbralFacets) {
        totalValue += getEffectiveFacetValue(charBoons, uFacet, { scale, monsterFacets });
    }

    const boon = totalValue > 0 ? getBoonForValue(totalValue) : (Number(annex.boon) || 0);
    return {
        type,
        boon,
        value: totalValue,
        score: Number(T13Boons.getBoonReduced(boon)) || 0,
        draw: Number(T13Boons.getBoonDraw(boon)) || 0,
        rootFacet: rootFacet ? (getFacetMeta(rootFacet)?.FacetName || rootFacet) : null,
        channelFacet: channelFacet ? (getFacetMeta(channelFacet)?.FacetName || channelFacet) : null
    };
}

function getBoonForValue(value) {
    if (!Number.isFinite(value) || value <= 0) return 0;
    let boon = Number(T13Boons.getBoonReduced(value)) || 0;
    while (Number(T13Boons.getBoonValue(boon)) < value && boon < 200) {
        boon += 1;
    }
    return boon;
}

/**
 * Calculates Chi purchasing cost for an Annex per docs/rules/Annexes.md:700-722:
 * Chi Cost = Base + Annex Boon + 2 * Additional Proficiencies + sum(Nimbed Boons) - sum(Umbral Boons)
 */
export function calculateAnnexChiCost(annex = {}, { boon = null, charBoons = {}, scale = 0 } = {}) {
    const type = annex.type || annex.annexType || 'Skill';
    const baseCost = ANNEX_BASE_CHI[type] ?? 2;
    if (type === 'Personality' || type === 'Size') {
        return { baseCost: 0, boonCost: 0, proficiencyCost: 0, nimbedCost: 0, umbralDiscount: 0, totalChiCost: 0 };
    }

    const resolvedBoon = boon ?? calculateAnnexBoon(annex, charBoons, { scale }).boon;
    const { umbralFacets, nimbedFacets, profs } = extractAnnexRoleFacets(annex);
    // Root is intrinsic to the Annex, remaining bound proficiencies (beginning with Channel) add +2 Chi each
    const profCount = Math.max(0, (profs.length > 0 ? profs.length - 1 : 0));
    const proficiencyCost = profCount * 2;
    const nimbedCost = nimbedFacets.reduce((sum, f) => sum + resolveFacetBoonValue(charBoons, f, { scale }), 0);
    // Umbral Boon for costs ignores Scale per canonical PHP costicator() and docs/rules/Annexes.md:331
    const umbralDiscount = umbralFacets.reduce((sum, f) => sum + resolveFacetBoonValue(charBoons, f, { scale: 0 }), 0);
    const totalChiCost = Math.max(1, baseCost + resolvedBoon + proficiencyCost + nimbedCost - umbralDiscount);

    return {
        type,
        baseCost,
        boonCost: resolvedBoon,
        proficiencyCost,
        nimbedCost,
        umbralDiscount,
        totalChiCost
    };
}

/**
 * Evaluates Nimbed stacking progression and Game Type caps per docs/rules/Annexes.md:
 * 1st same Facet = Nimbed trick, 2nd = Edge, 3rd = Glow, 4th+ = +1 Automatic Success Level each.
 */
export function evaluateNimbedProgression(nimbeds = [], umbralCount = 0, gameType = 'Intrepid', options = {}) {
    const list = Array.isArray(nimbeds) ? nimbeds : [];
    const {
        isSuperAnnex = false,
        rootFacet = null,
        channelFacet = null,
        umbralFacets = []
    } = options || {};
    const countsByFacet = new Map();
    for (const entry of list) {
        const raw = typeof entry === 'string' ? entry : (entry?.facet || entry?.Facet);
        if (!raw) continue;
        const name = getFacetMeta(raw)?.FacetName || String(raw);
        countsByFacet.set(name, (countsByFacet.get(name) || 0) + 1);
    }

    if (isSuperAnnex) {
        const autoEntries = [rootFacet, channelFacet, ...(Array.isArray(umbralFacets) ? umbralFacets : [])];
        for (const raw of autoEntries) {
            if (!raw) continue;
            const name = getFacetMeta(raw)?.FacetName || String(raw);
            countsByFacet.set(name, (countsByFacet.get(name) || 0) + 3);
        }
    }

    const grants = [];
    for (const [facet, count] of countsByFacet.entries()) {
        grants.push({
            facet,
            count,
            hasNimbed: count >= 1,
            hasEdge: count >= 2,
            hasGlow: count >= 3,
            autoSuccessLevels: Math.max(0, count - 3)
        });
    }

    let maxNimbeds;
    const gt = String(gameType || 'Intrepid').toLowerCase();
    if (gt === 'banal') maxNimbeds = Math.max(0, umbralCount);
    else if (gt === 'bold') maxNimbeds = umbralCount > 0 ? (Number(T13Boons.getBoonValue(umbralCount)) || 0) : 0;
    else maxNimbeds = Math.max(0, umbralCount * 2);

    return {
        gameType,
        superAnnex: Boolean(isSuperAnnex),
        umbralCount,
        totalNimbeds: list.length,
        maxNimbeds,
        withinLimit: list.length <= maxNimbeds,
        grants
    };
}

export function lookupDescendantSizeTier(size = 1, sizeCategory = null) {
    if (sizeCategory) {
        const match = DESCENDANT_SIZE_TABLE.find(e => e.type.toLowerCase() === String(sizeCategory).trim().toLowerCase());
        if (match) return match;
    }
    const n = Number(size) || 0;
    if (n <= 0) return DESCENDANT_SIZE_TABLE[2]; // Small
    if (n === 1) return DESCENDANT_SIZE_TABLE[4]; // Hand-held / standard personal
    if (n === 2) return DESCENDANT_SIZE_TABLE[7]; // Two-handed / Heavy
    if (n === 3) return DESCENDANT_SIZE_TABLE[14]; // Large
    if (n <= 6) return DESCENDANT_SIZE_TABLE[15]; // Huge
    return DESCENDANT_SIZE_TABLE[16]; // Enormous
}

export function calculateAnnexRTandGRT(annex = {}, { boon = 13, size = 1, sizeCategory = null } = {}) {
    const type = annex.type || annex.annexType || 'Skill';
    const baseRT = Math.max(0, Number(T13Boons.getBoonReduced(boon)) || 0);
    const baseGRT = ANNEX_GRT_BONUS[type] ?? 0;
    const sizeInfo = lookupDescendantSizeTier(size, annex.sizeCategory || sizeCategory);
    const sizeScore = Number(T13Boons.getBoonReduced(Number(size) || 1)) || 1;
    const rt = Math.max(sizeInfo.minRT, baseRT);
    const grt = Math.max(baseGRT, sizeInfo.suggestedGRT);
    const reach = annex.reach !== undefined
        ? Number(annex.reach)
        : (size > 1 ? sizeInfo.reach * Math.max(1, sizeScore) : sizeInfo.reach);

    return {
        rt,
        grt,
        minRT: sizeInfo.minRT,
        suggestedRT: sizeInfo.suggestedRT,
        suggestedGRT: sizeInfo.suggestedGRT,
        reach,
        sizeCategory: sizeInfo.type
    };
}

/**
 * Evaluates active T13 Wounds against an Annex per docs/rules/Wounds.md:
 * - Stabilized wounds do not impose active penalties.
 * - Treated wounds behave at -1 Level.
 * - Untreated / Re-opened wounds cause an additional Distract (+2 Pips); Festering wounds cause an additional Flesh (+1 card discard).
 * - Maiming (level 3) deletes Proficiency slots (Nimbeds -> Umbrals -> core Root/Channel/Tangle).
 * - Crippling+ (level 4+) disables the Annex (0 Draw / 0 Play), and Mortal+ (level 5+) triggers Hitch escalation.
 */
export function evaluateAnnexUnderWounds(annex = {}, wounds = [], charBoons = {}, options = {}) {
    const type = annex?.type || annex?.annexType || 'Skill';
    const extracted = extractAnnexRoleFacets(annex || {});
    let rootFacet = extracted.rootFacet;
    let channelFacet = extracted.channelFacet;
    let tangleFacet = extracted.tangleFacet;
    const umbralFacets = [...extracted.umbralFacets];
    const nimbedFacets = [...extracted.nimbedFacets];

    let distractCount = 0;
    let fleshCount = 0;
    let maimedSlots = 0;
    let disabled = false;
    let hitchTriggered = false;

    for (const w of Array.isArray(wounds) ? wounds : []) {
        if (!w || typeof w !== 'object') continue;
        const freshness = String(w.freshness || 'Fresh');
        if (freshness === 'Stabilized') continue;

        if (freshness === 'Untreated' || freshness === 'Re-opened') distractCount += 1;
        else if (freshness === 'Festering') fleshCount += 1;

        const baseLevel = Math.max(0, Math.trunc(Number(w.level) || 0));
        const effLevel = freshness === 'Treated' ? Math.max(0, baseLevel - 1) : baseLevel;
        if (effLevel <= 0) continue;

        if (effLevel === 1) distractCount += 1;
        else if (effLevel === 2) fleshCount += 1;
        else if (effLevel === 3) maimedSlots += 1;
        else {
            disabled = true;
            if (effLevel >= 5) hitchTriggered = true;
        }
    }

    for (let i = 0; i < maimedSlots; i++) {
        if (nimbedFacets.length > 0) {
            nimbedFacets.pop();
        } else if (umbralFacets.length > 0) {
            umbralFacets.pop();
        } else {
            // Maiming past Umbrals/Nimbeds cuts into Root, Channel, or Tangle and disables the Annex
            if (channelFacet) channelFacet = null;
            else if (tangleFacet && tangleFacet !== rootFacet) tangleFacet = null;
            else rootFacet = null;
            disabled = true;
        }
    }

    const effectiveProfs = [
        ...(rootFacet ? [{ role: 'root', facet: rootFacet }] : []),
        ...(channelFacet ? [{ role: 'channel', facet: channelFacet }] : []),
        ...umbralFacets.map(facet => ({ role: 'umbral', facet })),
        ...nimbedFacets.map(facet => ({ role: 'nimbed', facet }))
    ];
    const effectiveAnnex = {
        ...annex,
        type,
        rootFacet,
        channelFacet,
        tangleFacet,
        umbralFacets,
        nimbedFacets,
        proficiencies: effectiveProfs
    };

    const boonInfo = disabled
        ? { type, boon: 0, value: 0, score: 0, draw: 0 }
        : calculateAnnexBoon(effectiveAnnex, charBoons, options);
    const draw = disabled ? 0 : Math.max(1, Number(boonInfo.draw) || 1);
    const play = disabled ? 0 : Math.max(1, draw - 1);

    return {
        disabled,
        effectiveAnnex,
        boon: boonInfo.boon || 0,
        score: boonInfo.score || 0,
        draw,
        play,
        distractPipDrain: distractCount * 2,
        fleshCardDrain: fleshCount,
        maimedSlots,
        hitchTriggered
    };
}

/**
 * Validates Pattern hierarchy rules (docs/rules/Patterns-Extras-Descendants.md:10-14):
 * Sub-Annexes in a Pattern should be lower rank than the Master/Pattern Annex (except Super-Annex).
 */
export function validatePatternSubAnnexes(patternAnnex = {}, subAnnexes = []) {
    const masterType = patternAnnex.type || patternAnnex.annexType || 'Skill';
    const masterRank = PATTERN_TYPE_RANK[masterType] ?? 1;
    const list = Array.isArray(subAnnexes) ? subAnnexes : [];
    const errors = [];

    const counts = {
        total: list.length,
        lowerRank: 0,
        equalOrHigherRank: 0,
        byType: {}
    };

    for (const sub of list) {
        const subType = sub?.type || sub?.annexType || 'Skill';
        const subRank = PATTERN_TYPE_RANK[subType] ?? 1;
        counts.byType[subType] = (counts.byType[subType] || 0) + 1;
        if (masterType !== 'Super-Annex' && !String(masterType).startsWith('Super-') && subRank >= masterRank) {
            counts.equalOrHigherRank += 1;
            errors.push(`Sub-Annex '${sub?.name || subType}' (${subType}) must be lower rank than Master Annex (${masterType}).`);
        } else {
            counts.lowerRank += 1;
        }
    }

    const minSubAnnexes = Number.isFinite(patternAnnex.minSubAnnexes) ? patternAnnex.minSubAnnexes : 0;
    const maxSubAnnexes = Number.isFinite(patternAnnex.maxSubAnnexes) ? patternAnnex.maxSubAnnexes : Infinity;
    if (counts.total < minSubAnnexes) {
        errors.push(`Pattern requires at least ${minSubAnnexes} sub-annex(es), found ${counts.total}.`);
    }
    if (counts.total > maxSubAnnexes) {
        errors.push(`Pattern allows at most ${maxSubAnnexes} sub-annex(es), found ${counts.total}.`);
    }

    const lowerRankRatio = counts.total > 0 ? counts.lowerRank / counts.total : 1;
    return {
        valid: errors.length === 0,
        errors,
        counts,
        ratios: {
            lowerRankRatio,
            equalOrHigherRatio: counts.total > 0 ? counts.equalOrHigherRank / counts.total : 0
        }
    };
}

/**
 * Evaluates Rook Incarna auto-rules:
 * Rook Incarna grants automatic structural/defense bonuses based on Rook Boon/Score.
 */
export function evaluateRookIncarnaAutoRules(character = {}, options = {}) {
    const rookBoon = resolveFacetBoonValue(character.boons || character.Boons || {}, 'Rook', options);
    const rookScore = Number(T13Boons.getBoonReduced(rookBoon)) || 0;
    const isRookIncarna = Boolean(
        character.incarna === 'Rook' ||
        character.Incarna === 'Rook' ||
        options.incarna === 'Rook'
    );
    return {
        active: isRookIncarna,
        rookBoon,
        rookScore,
        autoArmourBonus: isRookIncarna ? rookScore : 0,
        autoStabilityBonus: isRookIncarna ? Math.max(1, Math.floor(rookScore / 2)) : 0,
        immuneToDisplacement: isRookIncarna && rookBoon >= 13
    };
}

/**
 * Calculates Descendant / Location creation & Edge/Glow tier costs
 * per docs/rules/Patterns-Extras-Descendants.md:184-240.
 */
export function calculateDescendantCost(descendant = {}, charBoons = {}, { scale = 0 } = {}) {
    const dType = descendant.descendantType || 'Item';
    const locTier = descendant.locationTier || 'Location';
    const basePatternChi = dType === 'Location'
        ? (DESCENDANT_LOCATION_TIERS[locTier] ?? 12)
        : (DESCENDANT_BASE_CHI[dType] ?? 6);

    const masterAnnex = descendant.masterAnnex || null;
    const masterCost = masterAnnex ? calculateAnnexChiCost(masterAnnex, { charBoons, scale }).totalChiCost : 0;

    const subAnnexes = Array.isArray(descendant.subAnnexes) ? descendant.subAnnexes : [];
    let subAnnexCost = 0;
    for (const sub of subAnnexes) {
        const c = calculateAnnexChiCost(sub, { charBoons, scale }).totalChiCost;
        subAnnexCost += Math.max(0, Number(T13Boons.getBoonReduced(c)) || 0);
    }

    const hitches = Array.isArray(descendant.hitches) ? descendant.hitches : [];
    const hitchReduction = hitches.reduce((sum, h) => sum + (Number(h?.bane ?? h?.boon ?? 0) || 0), 0);

    const totalCost = Math.max(1, basePatternChi + masterCost + subAnnexCost - hitchReduction);

    // Trophy/Prize Edge Tier Cost = max Score of Master + Sub-Annexes; Glow Tier Cost = Value(EdgeTierCost)
    const masterBoon = masterAnnex ? (masterAnnex.boon ?? calculateAnnexBoon(masterAnnex, charBoons, { scale }).boon) : 13;
    const masterMaxScore = Math.max(1, Number(T13Boons.getBoonReduced(masterBoon)) * 2 || 10);
    const subMaxScore = subAnnexes.reduce((s, sub) => {
        const b = sub.boon ?? calculateAnnexBoon(sub, charBoons, { scale }).boon;
        return s + Math.max(1, (Number(T13Boons.getBoonReduced(b)) || 1) * 2);
    }, 0);
    const edgeTierCost = masterMaxScore + subMaxScore;
    const glowTierCost = Number(T13Boons.getBoonValue(edgeTierCost)) || edgeTierCost * 2;

    return {
        descendantType: dType,
        basePatternChi,
        masterCost,
        subAnnexCost,
        hitchReduction,
        totalCost,
        edgeTierCost,
        glowTierCost
    };
}

/**
 * Computes Size Shift (signed Pip modifier and collateral card draws) between entities of differing Size
 * per docs/rules/Wounds.md:224-256.
 */
export function calculateSizeShift(attackerSize = 1, targetSize = 1) {
    const a = Number(attackerSize) || 1;
    const t = Number(targetSize) || 1;
    const diff = a - t;
    if (diff === 0) {
        return { attackerSize: a, targetSize: t, diff: 0, pipShift: 0, extraCollateralCards: 0, direction: 'equal' };
    }
    const absDiff = Math.abs(diff);
    const shiftAmount = Number(T13Boons.getBoonReduced(absDiff)) || 0;
    const pipShift = Math.sign(diff) * shiftAmount;
    const extraCollateralCards = diff > 0 ? Math.max(0, Number(T13Boons.getBoonDraw(absDiff)) || 0) : 0;
    return {
        attackerSize: a,
        targetSize: t,
        diff,
        pipShift,
        extraCollateralCards,
        direction: diff > 0 ? 'attacker-larger' : 'target-larger'
    };
}

export function lookupLocationSizeLabel(sizeChi = 1) {
    const n = Math.max(0, Math.trunc(Number(sizeChi) || 0));
    if (LOCATION_SIZE_LABELS[n]) return LOCATION_SIZE_LABELS[n];
    if (n <= 24) return 'A City District / Megastructure';
    return 'A Continent, World, or Cosmic Expanse';
}

export const VALID_TERRAIN_TYPES = Object.freeze(['Open', 'Closed', 'Confined']);

export function normalizeDescendantData(raw = {}) {
    const id = String(raw.id ?? `desc-${Date.now().toString(36)}`).trim();
    const descendantType = String(raw.descendantType || 'Item');
    const size = raw.size !== undefined
        ? Math.max(0, Math.trunc(Number(raw.size) || 0))
        : (raw.masterAnnex?.size !== undefined ? Math.max(0, Math.trunc(Number(raw.masterAnnex.size) || 0)) : 1);
    return {
        id,
        name: String(raw.name || id),
        description: String(raw.description || ''),
        descendantType,
        incarna: String(raw.incarna || 'Trial'),
        ownerId: raw.ownerId ?? raw.ownerActorId ?? null,
        size,
        masterAnnex: raw.masterAnnex ? { ...raw.masterAnnex } : null,
        subAnnexes: Array.isArray(raw.subAnnexes) ? [...raw.subAnnexes] : [],
        hitches: Array.isArray(raw.hitches) ? [...raw.hitches] : [],
        wounds: Array.isArray(raw.wounds) ? [...raw.wounds] : [],
        edges: Array.isArray(raw.edges) ? [...raw.edges] : [],
        sway: { Chi: 0, Yarn: 0, ...(raw.sway || {}) },
        equipped: Boolean(raw.equipped),
        wielder: raw.wielder ?? null,
        tags: raw.tags || { facets: [raw.incarna || 'Trial'] }
    };
}

export function normalizeLocationData(raw = {}) {
    const id = String(raw.id ?? `loc-${Date.now().toString(36)}`).trim();
    const size = Math.max(0, Math.trunc(Number(raw.size ?? raw.masterAnnex?.size ?? raw.masterAnnex?.boon ?? 10) || 10));
    const locationFacet = String(raw.locationFacet || raw.logicalDefinition?.type || 'Urban');
    const terrainType = VALID_TERRAIN_TYPES.includes(raw.terrainType)
        ? raw.terrainType
        : (VALID_TERRAIN_TYPES.includes(raw.logicalDefinition?.terrainType) ? raw.logicalDefinition.terrainType : 'Closed');

    const masterAnnex = raw.masterAnnex
        ? { ...raw.masterAnnex, type: 'Size', size, boon: Number(raw.masterAnnex.boon ?? size) }
        : { name: `${raw.name || id} Size`, type: 'Size', size, boon: size, sizeLabel: lookupLocationSizeLabel(size) };

    return {
        id,
        name: String(raw.name || id),
        description: String(raw.description || ''),
        descendantType: 'Location',
        incarna: String(raw.incarna || 'Yonder'),
        locationFacet,
        formationIncarna: String(raw.formationIncarna || raw.materialFacet || 'Burden'),
        locationTier: String(raw.locationTier || 'Location'),
        terrainType,
        size,
        sizeLabel: lookupLocationSizeLabel(size),
        ownerId: raw.ownerId ?? raw.ownerActorId ?? null,
        masterAnnex,
        subAnnexes: Array.isArray(raw.subAnnexes) ? [...raw.subAnnexes] : [],
        hitches: Array.isArray(raw.hitches) ? [...raw.hitches] : [],
        wounds: Array.isArray(raw.wounds) ? [...raw.wounds] : [],
        edges: Array.isArray(raw.edges) ? [...raw.edges] : [],
        sway: { Chi: 0, Yarn: 0, ...(raw.sway || {}) },
        connections: Array.isArray(raw.connections) ? [...raw.connections] : [],
        tags: raw.tags || { facets: [raw.incarna || 'Yonder', raw.formationIncarna || 'Burden'] },
        sceneDefinition: raw.sceneDefinition || {
            renderMode: raw.renderMode || '3d',
            modelPath: raw.modelPath || '',
            mapPath: raw.mapPath || '',
            background: raw.background || '',
            environment: raw.environment || null,
            boardConfig: raw.sceneDefinition?.boardConfig || null,
            zones: Array.isArray(raw.sceneDefinition?.zones) ? [...raw.sceneDefinition.zones] : []
        }
    };
}

/**
 * Executable 24-Facet Annex Tangle Evaluators (docs/rules/Annexes.md:163-245).
 */
export const ANNEX_TANGLE_SPECS = Object.freeze({
    Awe: (ctx) => ({ facet: 'Awe', groupSize: ctx.reduced, selfEmotionTestTarget: ctx.boon, triggersEmotions: true }),
    Burden: (ctx) => ({ facet: 'Burden', taoSwayCost: ctx.draw, canActivate: ctx.availableTaoSway >= ctx.draw }),
    Craft: (ctx) => ({ facet: 'Craft', requiredMeasures: ctx.reduced, maxCarryingCapacity: ctx.boon }),
    Dominion: (ctx) => ({ facet: 'Dominion', requiredAudienceGroupSize: ctx.nimbedFacets.includes('Dominion') ? 0 : ctx.reduced }),
    Enigma: (ctx) => ({ facet: 'Enigma', requiredQuestions: ctx.draw, selfTargetedIfUnanswered: true }),
    Fury: (ctx) => ({ facet: 'Fury', noiseAreaSize: ctx.boon, perceptionBonus: ctx.reduced }),
    Gossamer: (ctx) => ({ facet: 'Gossamer', fumbleOnMinRoll: ctx.roll === 1 || ctx.cardPips === 2, fumbleTriggered: ctx.roll === 1 || ctx.cardPips === 2 }),
    Heresy: (ctx) => ({ facet: 'Heresy', dispelCost: Math.max(1, 2 * ctx.chiCost - ctx.opponentFacetScore) }),
    Inertia: (ctx) => ({ facet: 'Inertia', preActionRT: ctx.draw, grtDelay: ctx.reduced }),
    Jeer: (ctx) => ({ facet: 'Jeer', chiLimitDuration: ctx.boon, maxRoundsOrPhases: ctx.reduced }),
    Key: (ctx) => ({ facet: 'Key', requiredAnswers: ctx.draw, revealsClues: ctx.reduced }),
    Liberty: (ctx) => ({ facet: 'Liberty', strangeElementsCount: ctx.reduced }),
    Miasma: (ctx) => ({ facet: 'Miasma', toxicFalloutPips: ctx.reduced }),
    Nature: (ctx) => ({ facet: 'Nature', requiresNaturalMedium: true, unnaturalPenalty: ctx.reduced }),
    Orthodox: (ctx) => ({ facet: 'Orthodox', failureLevelsOnBreach: Math.max(1, ctx.draw), blocksInvalidTargets: true }),
    Phoenix: (ctx) => ({ facet: 'Phoenix', volatilityThreshold: ctx.reduced, shiftsControlOnFailure: ctx.failed || ctx.doubles }),
    Quiet: (ctx) => ({ facet: 'Quiet', usesBeforePenalty: Math.max(1, T13Boons.getBoonReduced(ctx.averageFacetBoon)), extraUsePenalty: Math.max(0, ctx.usesInScene - Math.max(1, T13Boons.getBoonReduced(ctx.averageFacetBoon))) }),
    Rook: (ctx) => ({ facet: 'Rook', heraldWarnings: ctx.reduced, warningPhasesPrior: ctx.draw }),
    Sin: (ctx) => ({ facet: 'Sin', maxUsesBeforeConsume: Math.max(1, 27 - ctx.boon), devouringLimit: 27 - ctx.boon }),
    Trial: (ctx) => ({ facet: 'Trial', selfWoundPips: ctx.reduced, unsoakable: true }),
    Virtue: (ctx) => ({ facet: 'Virtue', requiredStyleReserveCards: ctx.draw, cautiousReserveRequired: true }),
    Wyrd: (ctx) => ({ facet: 'Wyrd', refereeHiddenDrawCount: ctx.draw }),
    Yonder: (ctx) => ({ facet: 'Yonder', minOpenSpaceSize: ctx.reduced, blockedInConfined: ctx.locationSize < ctx.reduced }),
    Zeal: (ctx) => ({ facet: 'Zeal', requiredTravelDistance: ctx.reduced })
});

export function evaluateAnnexTangle(tangleFacet, context = {}) {
    const key = Object.keys(ANNEX_TANGLE_SPECS).find(k => k.toLowerCase() === String(tangleFacet || '').trim().toLowerCase());
    const boon = Math.max(1, Number(context.annexBoon ?? context.boon ?? 13) || 13);
    const ctx = {
        boon,
        reduced: Math.max(1, Number(T13Boons.getBoonReduced(boon)) || 1),
        draw: Math.max(1, Number(T13Boons.getBoonDraw(boon)) || 1),
        chiCost: Math.max(1, Number(context.chiCost ?? boon) || boon),
        availableTaoSway: Number(context.availableTaoSway ?? 0),
        opponentFacetScore: Number(context.opponentFacetScore ?? 0),
        nimbedFacets: Array.isArray(context.nimbedFacets) ? context.nimbedFacets : [],
        roll: context.roll ?? null,
        cardPips: context.cardPips ?? null,
        failed: Boolean(context.failed),
        doubles: Boolean(context.doubles),
        averageFacetBoon: Number(context.averageFacetBoon ?? boon),
        usesInScene: Number(context.usesInScene ?? 0),
        locationSize: Number(context.locationSize ?? 10)
    };
    if (!key) {
        return { facet: tangleFacet || 'Unknown', recognized: false, boon, reduced: ctx.reduced, draw: ctx.draw };
    }
    return { recognized: true, ...ANNEX_TANGLE_SPECS[key](ctx) };
}

export default {
    ANNEX_TIE_MASKS,
    ANNEX_BASE_CHI,
    ANNEX_GRT_BONUS,
    DESCENDANT_LOCATION_TIERS,
    DESCENDANT_BASE_CHI,
    DESCENDANT_SIZE_TABLE,
    VALID_TERRAIN_TYPES,
    extractAnnexRoleFacets,
    calculateAnnexBoon,
    calculateAnnexChiCost,
    evaluateNimbedProgression,
    lookupDescendantSizeTier,
    calculateAnnexRTandGRT,
    evaluateAnnexUnderWounds,
    validatePatternSubAnnexes,
    evaluateRookIncarnaAutoRules,
    calculateDescendantCost,
    calculateSizeShift,
    lookupLocationSizeLabel,
    normalizeDescendantData,
    normalizeLocationData,
    ANNEX_TANGLE_SPECS,
    evaluateAnnexTangle
};


// ---------------------------------------------------------------------------
// Wave 5: Umbral, Nimbed/Edge/Glow/AutoSL & Outcome Flavour (all 24 Facets)
// ---------------------------------------------------------------------------

export const ALL_24_FACETS = Object.freeze([
    'Awe', 'Charm', 'Guile', 'Presence', 'Empathy', 'Intimidation',
    'Grace', 'Precision', 'Reflexes', 'Stealth', 'Agility', 'Sleight',
    'Might', 'Endurance', 'Fortitude', 'Vigor', 'Resilience', 'Toughness',
    'Focus', 'Insight', 'Lore', 'Perception', 'Willpower', 'Wit'
]);

/**
 * Evaluates Umbral Annex effects for any of the 24 Facets.
 */
export function evaluateAnnexUmbral(facet, { tieValue = 0, umbralTier = 1 } = {}) {
    const meta = getFacetMeta(facet);
    const facetName = meta?.name || facet || 'Awe';
    const tier = Math.max(1, Number(umbralTier) || 1);
    return {
        facet: facetName,
        umbral: true,
        umbralTier: tier,
        shadowPenalty: -tier,
        concealmentBonus: tier * 2,
        tieMask: ANNEX_TIE_MASKS.UMBRAL,
        tieValue
    };
}

/**
 * Evaluates Nimbed/Edge/Glow/AutoSL effects for any of the 24 Facets.
 * tier: 1 = Nimbed, 2 = Edge, 3 = Glow, 4+ = AutoSL
 */
export function evaluateAnnexNimbedEffects(facet, { tier = 1 } = {}) {
    const meta = getFacetMeta(facet);
    const facetName = meta?.name || facet || 'Awe';
    const numericTier = Math.max(1, Number(tier) || 1);
    const stage = numericTier === 1
        ? 'Nimbed'
        : numericTier === 2
            ? 'Edge'
            : numericTier === 3
                ? 'Glow'
                : 'AutoSL';
    return {
        facet: facetName,
        tier: numericTier,
        stage,
        autoSuccessLevels: numericTier >= 4 ? numericTier - 3 : 0,
        dieUpgrade: numericTier === 3,
        edgeBonus: numericTier >= 2 ? numericTier - 1 : 0,
        tieMask: ANNEX_TIE_MASKS.NIMBED
    };
}

/**
 * Evaluates narrative outcome flavour for a Facet test result.
 */
export function evaluateFacetOutcomeFlavour(facet, { success = true, levels = 1 } = {}) {
    const meta = getFacetMeta(facet);
    const facetName = meta?.name || facet || 'Awe';
    const intensity = Math.max(1, Number(levels) || 1);
    const tone = success ? 'triumph' : 'setback';
    return {
        facet: facetName,
        success: Boolean(success),
        levels: intensity,
        tone,
        description: `${facetName} ${tone} (Level ${intensity})`
    };
}
