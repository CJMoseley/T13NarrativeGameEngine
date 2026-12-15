/**
 * @module Modules/Mechanics/T13GeometryRuntime
 * @description Canonical PHP-parity T13 Geometry & Harmonics runtime engine.
 * Executes Name -> Geometry (1..13 + 10..13 dual reductions), Facade/Soul/Nascent/Ghost
 * Attunements, Tonal Scale/Mode & Perfect/Wolf/Sustained/Nemesis intervals,
 * Geometry Gifts & 1-Chi Soul Gifts (including Decagon Resolve, Dodecagon Communication,
 * and Triskaidecagon 1d6 Luck), Chi/Yin/Yang/Stressor gain evaluation, and
 * canonical Zeroth Impressions synchronously across Node and browser builds.
 */

import { GEOMETRY_CODEX } from '../codex/CodexData.js';
import { calculateValue, crunch, tidyName } from '../world/t13ne-gematria.js';
import T13Name from '../characters/t13ne-names.js';

const {
    geometries: rawGeometries,
    tonalModes: rawTonalModes,
    intervalRatios: rawIntervalRatios,
    keys: rawKeys,
    numberTypes: rawNumberTypes
} = GEOMETRY_CODEX;

function unwrapList(list) {
    if (!Array.isArray(list)) return [];
    if (list.length > 0 && list[0] && list[0].data !== undefined && list[0].id !== undefined) {
        return list.map(entry => entry.data);
    }
    return list;
}

const GEOMETRIES = unwrapList(rawGeometries).sort((a, b) => Number(a.Geometry) - Number(b.Geometry));
const TONAL_MODES = unwrapList(rawTonalModes);
const INTERVAL_RATIOS = unwrapList(rawIntervalRatios);
const KEYS = unwrapList(rawKeys);
const NUMBER_TYPES = unwrapList(rawNumberTypes);

const NUMBER_TYPE_BY_NAME = Object.freeze(
    Object.fromEntries(NUMBER_TYPES.map(entry => [entry.Type, entry]))
);

export const DUAL_GEOMETRY_REDUCED = Object.freeze({
    10: 1,
    11: 2,
    12: 3,
    13: 4
});

function stripHtml(text) {
    return String(text || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&rsquo;|&lsquo;/g, "'")
        .replace(/&ldquo;|&rdquo;|&quot;/g, '"')
        .replace(/&mdash;/g, '—')
        .replace(/&ndash;/g, '–')
        .replace(/\s+/g, ' ')
        .trim();
}

function getGeometryRecord(num) {
    const idx = Math.max(0, Math.min(GEOMETRIES.length - 1, Math.trunc(Number(num) || 0)));
    return GEOMETRIES[idx] || GEOMETRIES[0];
}

function resolveTonalMode(search, distance) {
    const matches = [];
    const total = (Array.isArray(search) ? search.reduce((s, n) => s + Number(n || 0), 0) : 0) + Number(distance || 0);
    const len = Array.isArray(search) ? search.length : 0;

    TONAL_MODES.forEach((mode, id) => {
        const modalNums = Array.isArray(mode.ModalNumbers) ? mode.ModalNumbers : [];
        if (len < modalNums.length && mode.Type !== 'Chromatic') {
            if (search.every(n => modalNums.includes(n))) {
                matches.push({ id, mode });
            }
        }
    });

    matches.sort((a, b) => a.mode.ModalNumbers.length - b.mode.ModalNumbers.length);
    const groupSize = Math.ceil(matches.length / 3) || 0;
    if (groupSize > 0) {
        const picked = matches[Math.abs(total) % groupSize];
        return {
            tonalmode: picked.id,
            tonename: picked.mode.Type,
            modaltones: picked.mode.ModalNumbers,
            modeData: picked.mode
        };
    }

    const lastIdx = TONAL_MODES.length - 1;
    const chromatic = TONAL_MODES[lastIdx] || { Type: 'Chromatic', ModalNumbers: Array.from({ length: 14 }, (_, i) => i) };
    return {
        tonalmode: lastIdx,
        tonename: chromatic.Type || 'Chromatic',
        modaltones: chromatic.ModalNumbers || Array.from({ length: 14 }, (_, i) => i),
        modeData: chromatic
    };
}

export function getCanonicalInterval(note, root) {
    const t = Math.abs(Math.trunc(Number(note) || 0) - Math.trunc(Number(root) || 0));
    if (t < 20 && INTERVAL_RATIOS[t]) {
        return { Interval: { ...INTERVAL_RATIOS[t] }, root, note };
    }
    let tt = t % 12;
    if (tt === 0) tt = 12;
    const base = INTERVAL_RATIOS[tt] || INTERVAL_RATIOS[0];
    return {
        Interval: {
            ...base,
            Name: `Compound-${base.Name}`,
            Description: `This interval is a compound of at least one Octave and ${base.Description}`,
            Interval: t,
            Ratio: base.Ratio / (1 + Math.floor(t / 12))
        },
        root,
        note
    };
}

export function getCanonicalKey(tone) {
    const toneInt = Math.trunc(Number(tone) || 0);
    const noteIndex = ((toneInt % 12) + 12) % 12;
    const octave = Math.floor(toneInt / 12);
    const baseKey = { ...(KEYS[noteIndex] || KEYS[0] || {}) };
    if (typeof baseKey.Frequency === 'number') {
        baseKey.Frequency = baseKey.Frequency * Math.pow(2, octave - 4);
    }
    return { Key: baseKey, KeyNo: octave };
}

/**
 * Exact PHP-parity `calculateHarmonics`.
 */
export function computeCanonicalHarmonics(geo = 1, soul = 3, facade = 4, nascent = 2, length = 10, aka = []) {
    const aliasList = Array.isArray(aka) ? aka.map(Number).filter(n => Number.isFinite(n) && n > 0) : [];
    const ac = aliasList.length;
    const uniqueAkas = Array.from(new Set(aliasList));

    let ghost = Number(geo) + Number(soul) + Number(facade) + Number(nascent) + Number(length);
    if (ac > 2) {
        ghost = Math.trunc(uniqueAkas.reduce((s, v) => s + v, 0) / ac);
    } else {
        ghost = crunch(ghost);
    }

    // PHP identifies base key BEFORE merging AKA numbers
    const baseNotes = [Number(geo), Number(soul), Number(facade), Number(nascent), Number(ghost)].sort((a, b) => a - b);
    const rootKey = baseNotes[0] || 0;

    const merged = Array.from(new Set([...baseNotes, ...uniqueAkas])).sort((a, b) => a - b);
    const corrected = merged.map(note => (13 + Number(note) - rootKey) % 13).sort((a, b) => a - b);
    const noteSum = merged.reduce((s, n) => s + Number(n || 0), 0);
    const mode = resolveTonalMode(corrected, noteSum);

    let harmonics = [];
    let dissonants = [];
    for (let i = 0; i < 14; i++) {
        const num = 1 + ((i + rootKey - 1 + 13) % 13);
        if (mode.modaltones.includes(i)) harmonics.push(num);
        else dissonants.push(num);
    }

    const fallbackGeo = getGeometryRecord(((rootKey % 13) + 13) % 13);
    if (harmonics.length < 1 || dissonants.length < 1) {
        harmonics = Array.from(new Set([...merged, ...(fallbackGeo.Harmonic || [])]));
    }
    if (dissonants.length < 1) {
        dissonants = Array.from(new Set([
            1 + ((Number(geo) + Number(soul) + Number(facade) + Number(nascent) + Number(length)) % 13),
            ...(fallbackGeo.Dissonant || [])
        ]));
        harmonics = harmonics.filter(h => !dissonants.includes(h));
    }

    harmonics.sort((a, b) => a - b);
    dissonants.sort((a, b) => a - b);

    const pickFrom = (val, arr) => {
        if (arr.includes(val)) return val;
        if (arr.includes(val - 9)) return val - 9;
        return null;
    };

    const perfect = pickFrom(soul, harmonics)
        ?? pickFrom(ghost, harmonics)
        ?? pickFrom(facade, harmonics)
        ?? (harmonics.length ? harmonics[Math.abs(soul) % harmonics.length] : 0);

    const sustained = pickFrom(soul, dissonants)
        ?? pickFrom(ghost, dissonants)
        ?? pickFrom(facade, dissonants)
        ?? (dissonants.length ? dissonants[Math.abs(facade) % dissonants.length] : 0);

    const remHarm = harmonics.filter(h => h !== perfect);
    const remDiss = dissonants.filter(d => d !== sustained);
    const wolf = remHarm.length ? remHarm[Math.abs(geo + facade + soul + nascent) % remHarm.length] : 0;
    const nemesis = remDiss.length ? remDiss[Math.abs(geo + soul + facade + ghost) % remDiss.length] : 0;

    const harmonicKey = Math.abs((46 + rootKey - nemesis + wolf - geo + soul - facade + ghost - nascent + length) % 88);

    return {
        notes: merged,
        corrected,
        key: harmonicKey,
        len: length,
        Mode: mode,
        ModalTone: mode.tonalmode,
        Harmonic: harmonics,
        Dissonant: dissonants,
        Perfect: perfect,
        Wolf: wolf,
        Sustained: sustained,
        Nemesis: nemesis,
        Ghost: ghost
    };
}

function buildAspectsAndMultipliers({ primary, nascent, facade, soul, ghost }) {
    const entries = [
        ['Primary', primary, { gainWhen: 'always', stressWhen: 'always', goalWhen: 'conscious' }],
        ['Nascent', nascent, { gainWhen: 'stressed', stressWhen: 'always', goalWhen: 'stressed' }],
        ['Facade', facade, { gainWhen: 'unstressed', stressWhen: 'fake', goalWhen: 'unstressed' }],
        ['Soul', soul, { gainWhen: 'always', stressWhen: 'always', goalWhen: 'preoccupied' }],
        ['Ghost', ghost, { gainWhen: 'shadow', stressWhen: 'shadow', goalWhen: 'shadow' }]
    ];

    const counts = new Map();
    for (const [, num] of entries) {
        counts.set(num, (counts.get(num) || 0) + 1);
    }

    const aspects = {};
    for (const [role, num, rules] of entries) {
        const rec = getGeometryRecord(num);
        const attunementCount = counts.get(num) || 1;
        const matchedRoles = entries.filter(([r, n]) => n === num && r !== role).map(([r]) => r);
        aspects[role] = {
            role,
            geometryNumber: num,
            geometryName: rec.Name,
            attunementMultiplier: attunementCount,
            attunedWith: matchedRoles,
            rules,
            chiCondition: stripHtml(rec.Chi),
            yangCondition: stripHtml(rec.Yang),
            yinCondition: stripHtml(rec.Yin),
            stressCondition: stripHtml(rec.Stress),
            goalName: rec.Goal,
            goalDescription: stripHtml(rec.Goal_Description),
            giftName: rec.Gift,
            giftDescription: stripHtml(rec.Gift_Description)
        };
    }

    return aspects;
}

/**
 * Computes full canonical T13 Character Geometry + Dual 10..13 option + Harmonics + Aspects.
 */
export function computeCanonicalGeometry(nameInput = 'Unnamed', options = {}) {
    const parsed = new T13Name(nameInput);
    const commonName = parsed.common;
    const fullname = parsed.full;
    const aliasInput = Array.isArray(options.aliases)
        ? options.aliases
        : (parsed.aliases ? String(parsed.aliases).split(',').map(s => s.trim()).filter(Boolean) : []);
    const akaNums = aliasInput.map(a => calculateValue(a)).filter(n => n > 0);

    const baseGeo = typeof nameInput === 'number'
        ? (nameInput > 0 && nameInput < 14 ? nameInput : 0)
        : parsed.geometryData.geometryNumber;

    const dualAlternative = DUAL_GEOMETRY_REDUCED[baseGeo] || null;
    let activeGeometry = baseGeo;
    if (Number.isInteger(options.forceGeometry) && options.forceGeometry >= 0 && options.forceGeometry <= 13) {
        if (options.forceGeometry > 0 || baseGeo === 0) activeGeometry = options.forceGeometry;
    } else if (options.preferReducedDual && dualAlternative) {
        activeGeometry = dualAlternative;
    }

    const tidiedFull = tidyName(fullname);
    const facade = calculateValue(tidiedFull.replace(/[\saeiouy]+/gi, ''));
    const soul = calculateValue(tidiedFull.replace(/[\sbcdfghjklmnpqrstvwxz]+/gi, ''));
    const nascentSource = tidiedFull || String(fullname).trim();
    const initialDigraph = /^(th|ch|sh)/i.test(nascentSource) ? nascentSource.slice(0, 2) : nascentSource.slice(0, 1);
    const nascent = calculateValue(initialDigraph);
    const len = akaNums.length ? fullname.length : commonName.length;

    const harmonics = computeCanonicalHarmonics(activeGeometry, soul, facade, nascent, len, akaNums);
    const geoRecord = getGeometryRecord(activeGeometry);
    const soulRecord = getGeometryRecord(soul);
    const keyInfo = getCanonicalKey(harmonics.key);

    const aspects = buildAspectsAndMultipliers({
        primary: activeGeometry,
        nascent,
        facade,
        soul,
        ghost: harmonics.Ghost
    });

    return {
        Name: commonName,
        FullName: fullname,
        Full: parsed.geometryData.full,
        BaseGeometryNumber: baseGeo,
        DualAlternative: dualAlternative,
        GeometryNumber: activeGeometry,
        Geo: geoRecord,
        Facade: facade,
        Soul: soul,
        Nascent: nascent,
        Ghost: harmonics.Ghost,
        Len: commonName.length,
        Flen: fullname.length,
        AKANums: akaNums,
        Key: keyInfo,
        GeoHarmonics: harmonics,
        Aspects: aspects,
        PrimaryGift: {
            geometry: activeGeometry,
            name: geoRecord.Gift,
            description: stripHtml(geoRecord.Gift_Description),
            chiCost: 0
        },
        SoulGift: {
            geometry: soul,
            name: soulRecord.Gift,
            description: stripHtml(soulRecord.Gift_Description),
            chiCost: 1
        }
    };
}

/**
 * Resolves a Character's Geometry Gift (0 Chi) or Soul Gift (1 Chi), enforcing canonical
 * special rules for Decagon (10), Dodecagon (12), and Triskaidecagon (13).
 */
export function resolveGeometryGift(profileOrName, {
    useSoulGift = false,
    chiAvailable = 0,
    domainMatched = true,
    sharedLanguage = true,
    roll1d6 = null,
    rng = Math.random
} = {}) {
    const profile = typeof profileOrName === 'object' && profileOrName?.GeoHarmonics
        ? profileOrName
        : computeCanonicalGeometry(profileOrName);

    const giftCost = useSoulGift ? 1 : 0;
    if (giftCost > chiAvailable) {
        return {
            activated: false,
            reason: 'INSUFFICIENT_CHI_FOR_SOUL_GIFT',
            chiCost: giftCost,
            chiAvailable
        };
    }

    const geometryNumber = useSoulGift ? profile.Soul : profile.GeometryNumber;
    const rec = getGeometryRecord(geometryNumber);

    let successLevelDelta = 0;
    let failureLevelDelta = 0;
    let selfWound = null;
    let luckRoll = null;

    if (geometryNumber === 10) {
        // Decagon: +2 Success Levels at the cost of a Flesh Wound
        successLevelDelta = domainMatched ? 2 : 0;
        if (successLevelDelta > 0) selfWound = 'Flesh';
    } else if (geometryNumber === 12) {
        // Dodecagon: +1 SL communication, +2 SL if target does not share a language
        successLevelDelta = domainMatched ? (sharedLanguage === false ? 2 : 1) : 0;
    } else if (geometryNumber === 13) {
        // Triskaidecagon: 1d6 Luck roll per canonical Geometries.json table
        luckRoll = Number.isInteger(roll1d6) ? Math.max(1, Math.min(6, roll1d6)) : (Math.floor(rng() * 6) + 1);
        if (luckRoll === 1) failureLevelDelta = 2;
        else if (luckRoll <= 3) failureLevelDelta = 1;
        else if (luckRoll <= 5) successLevelDelta = 1;
        else successLevelDelta = 2;
    } else {
        successLevelDelta = domainMatched ? 1 : 0;
    }

    return {
        activated: successLevelDelta > 0 || failureLevelDelta > 0 || luckRoll !== null,
        kind: useSoulGift ? 'SoulGift' : 'GeometryGift',
        geometryNumber,
        geometryName: rec.Name,
        giftName: rec.Gift,
        description: stripHtml(rec.Gift_Description),
        chiCost: giftCost,
        successLevelDelta,
        failureLevelDelta,
        selfWound,
        luckRoll
    };
}

const GAIN_TAG_KEYWORDS = Object.freeze({
    inclusive: ['inclusive', 'encourage', 'join', 'speak'],
    knowledgeable: ['knowledgeable', 'knowledge', 'analyze', 'analysis', 'theory', 'question', 'guess', 'plan'],
    bold: ['bold', 'alone', 'solo', 'confident', 'courage', 'determined', 'innovate', 'resolve'],
    orders: ['obey', 'orders', 'follow'],
    cooperate: ['cooperate', 'cooperative', 'diplomatic', 'patient', 'ally', 'draft', 'supportive', 'team'],
    conflict: ['conflict', 'fight', 'argue', 'insult'],
    express: ['communicate', 'express', 'story', 'creative', 'witty', 'fast', 'agile'],
    productive: ['productive', 'helpful', 'build', 'conservative', 'steady', 'disciplined', 'ambitious', 'material'],
    failure: ['failure', 'fail'],
    risk: ['risk', 'brave', 'reckless', 'fun', 'rebel', 'hazardous', 'overtake', 'stunt'],
    commit: ['commit', 'commitment', 'lock'],
    nurture: ['nurture', 'help', 'protect', 'defend', 'generous', 'compassionate', 'idealistic', 'big-picture'],
    passive: ['ignore-aid', 'hesitate', 'unheard', 'lie', 'dishonest', 'emotion', 'vague-rejected'],
    pragmatic: ['focused', 'pragmatic', 'evasive', 'contingency', 'uncertain']
});

function matchConditionText(conditionText, tagSet) {
    const low = String(conditionText || '').toLowerCase();
    for (const tag of tagSet) {
        if (!tag) continue;
        if (low.includes(tag)) return true;
        const synonyms = GAIN_TAG_KEYWORDS[tag];
        if (synonyms && synonyms.some(k => low.includes(k))) return true;
    }
    return false;
}

/**
 * Evaluates Geometry Chi, Yang, Yin & Stressor gains for an action/event tag list.
 * Respects canonical activation rules:
 *  - Primary: Always active
 *  - Facade: Gains active ONLY when !stressed (never truly stresses)
 *  - Nascent: Stressor always active; Gains active when stressed
 *  - Soul: Stress & Chi Gains always active
 *  - Ghost: Active only when shadowActive === true
 */
export function evaluateGeometryChiGain(profileOrName, eventTags = [], {
    stressed = false,
    shadowActive = false
} = {}) {
    const profile = typeof profileOrName === 'object' && profileOrName?.Aspects
        ? profileOrName
        : computeCanonicalGeometry(profileOrName);

    const tagSet = new Set((Array.isArray(eventTags) ? eventTags : [eventTags]).map(t => String(t || '').toLowerCase().trim()).filter(Boolean));
    if (tagSet.size === 0) {
        return { chiGained: 0, yangGained: 0, yinGained: 0, stressGained: 0, matched: [] };
    }

    let chiGained = 0;
    let yangGained = 0;
    let yinGained = 0;
    let stressGained = 0;
    const matched = [];
    const seenPrimaryGeometries = new Set();

    const order = ['Primary', 'Soul', 'Nascent', 'Facade', 'Ghost'];
    for (const role of order) {
        const aspect = profile.Aspects[role];
        if (!aspect) continue;

        const gainActive = role === 'Primary'
            || role === 'Soul'
            || (role === 'Facade' && !stressed)
            || (role === 'Nascent' && stressed)
            || (role === 'Ghost' && shadowActive);

        const stressActive = role === 'Primary'
            || role === 'Soul'
            || (role === 'Nascent' && !stressed)
            || (role === 'Ghost' && shadowActive);

        const mult = aspect.attunementMultiplier || 1;
        const alreadyCountedSameGeo = seenPrimaryGeometries.has(aspect.geometryNumber);
        if (gainActive && !alreadyCountedSameGeo && matchConditionText(aspect.chiCondition, tagSet)) {
            chiGained += mult;
            seenPrimaryGeometries.add(aspect.geometryNumber);
            matched.push({ role, currency: 'Chi', amount: mult, geometry: aspect.geometryName, condition: aspect.chiCondition });
        }
        if (role === 'Primary') {
            if (matchConditionText(aspect.yangCondition, tagSet)) {
                yangGained += 1;
                matched.push({ role, currency: 'Yang', amount: 1, geometry: aspect.geometryName, condition: aspect.yangCondition });
            }
            if (matchConditionText(aspect.yinCondition, tagSet)) {
                yinGained += 1;
                matched.push({ role, currency: 'Yin', amount: 1, geometry: aspect.geometryName, condition: aspect.yinCondition });
            }
        }
        if (stressActive && matchConditionText(aspect.stressCondition, tagSet)) {
            stressGained += 1;
            matched.push({ role, currency: 'Stress', amount: 1, geometry: aspect.geometryName, condition: aspect.stressCondition });
        }
    }

    return { chiGained, yangGained, yinGained, stressGained, matched };
}

function classifyImpressionLevel(val) {
    if (val >= 7) return 'Adoring';
    if (val >= 4) return 'Warm';
    if (val >= 1) return 'Favorable';
    if (val === 0) return 'Neutral';
    if (val >= -3) return 'Wary';
    if (val >= -6) return 'Antagonistic';
    return 'Hostile';
}

/**
 * Computes canonical PHP-parity Zeroth Impression between two entities A and B.
 */
export function calculateCanonicalImpression(profileOrNameA, profileOrNameB) {
    const a = typeof profileOrNameA === 'object' && profileOrNameA?.GeoHarmonics
        ? profileOrNameA
        : computeCanonicalGeometry(profileOrNameA);
    const b = typeof profileOrNameB === 'object' && profileOrNameB?.GeoHarmonics
        ? profileOrNameB
        : computeCanonicalGeometry(profileOrNameB);

    const harmNt = NUMBER_TYPE_BY_NAME.Harmonic || { Impression: 1, Reaction: 0 };
    const perfNt = NUMBER_TYPE_BY_NAME.Perfect || { Impression: 4, Reaction: 2 };
    const wolfNt = NUMBER_TYPE_BY_NAME.Wolf || { Impression: -2, Reaction: -1 };
    const dissNt = NUMBER_TYPE_BY_NAME.Dissonant || { Impression: -1, Reaction: 0 };
    const sustNt = NUMBER_TYPE_BY_NAME.Sustained || { Impression: 2, Reaction: 1 };
    const nemNt = NUMBER_TYPE_BY_NAME.Nemesis || { Impression: -4, Reaction: -2 };

    const scoreDirection = (viewer, subject) => {
        let score = 0;
        const breakdown = [];
        const targetNum = subject.GeometryNumber;
        const viewerNum = viewer.GeometryNumber;
        const vh = viewer.GeoHarmonics;
        const sh = subject.GeoHarmonics;

        if (viewer.Soul === targetNum) {
            score += 1;
            breakdown.push('Soul Resonance (+1)');
        }
        if (viewer.Facade === targetNum) {
            score += 1;
            breakdown.push('Projected Appeal (+1)');
        }
        if (subject.Facade === viewerNum) {
            const subjectFake = subject.Facade !== subject.Soul
                && subject.Facade !== subject.GeometryNumber
                && subject.Facade !== subject.Nascent
                && subject.Facade !== subject.Ghost;
            const mod = subjectFake ? -2 : 1;
            score += mod;
            breakdown.push(subjectFake ? 'Insincere Facade (-2)' : 'Authentic Facade (+1)');
        }

        if ((vh.Harmonic || []).includes(targetNum)) {
            score += harmNt.Impression;
            breakdown.push(`Harmonic (${harmNt.Impression >= 0 ? '+' : ''}${harmNt.Impression})`);
        }
        if ((sh.Harmonic || []).includes(viewerNum) && harmNt.Reaction) {
            score += harmNt.Reaction;
        }
        if ((vh.Dissonant || []).includes(targetNum)) {
            score += dissNt.Impression;
            breakdown.push(`Dissonant (${dissNt.Impression})`);
        }
        if (vh.Perfect === targetNum) {
            score += perfNt.Impression;
            breakdown.push(`Perfect Harmonic (+${perfNt.Impression})`);
        }
        if (sh.Perfect === viewerNum) {
            score += perfNt.Reaction;
            breakdown.push(`Reciprocal Perfect (+${perfNt.Reaction})`);
        }
        if (vh.Wolf === targetNum) {
            score += wolfNt.Impression;
            breakdown.push(`Wolf Harmonic (${wolfNt.Impression})`);
        }
        if (sh.Wolf === viewerNum) {
            score += wolfNt.Reaction;
            breakdown.push(`Reciprocal Wolf (${wolfNt.Reaction})`);
        }
        if (vh.Sustained === targetNum) {
            score += sustNt.Impression;
            breakdown.push(`Sustained (+${sustNt.Impression})`);
        }
        if (sh.Sustained === viewerNum) {
            score += sustNt.Reaction;
            breakdown.push(`Reciprocal Sustained (+${sustNt.Reaction})`);
        }
        if (vh.Nemesis === targetNum) {
            score += nemNt.Impression;
            breakdown.push(`Nemesis Dissonant (${nemNt.Impression})`);
        }
        if (sh.Nemesis === viewerNum) {
            score += nemNt.Reaction;
            breakdown.push(`Reciprocal Nemesis (${nemNt.Reaction})`);
        }

        const interval = getCanonicalInterval(subject.GeoHarmonics.key, viewer.GeoHarmonics.key);
        const intervalEffect = Number(interval?.Interval?.Effect) || 0;
        score += intervalEffect;
        breakdown.push(`Key Interval ${interval.Interval.Name} (${intervalEffect >= 0 ? '+' : ''}${intervalEffect})`);

        const clamped = Math.max(-10, Math.min(10, score));
        return { value: clamped, level: classifyImpressionLevel(clamped), intervalEffect, breakdown };
    };

    const aToB = scoreDirection(a, b);
    const bToA = scoreDirection(b, a);
    return {
        aToB: aToB.value,
        bToA: bToA.value,
        aLevel: aToB.level,
        bLevel: bToA.level,
        aBreakdown: aToB.breakdown,
        bBreakdown: bToA.breakdown
    };
}

/**
 * Derives normalized behavioral weights (0..1) from Geometry for racing AI & simulation actors.
 */
export function deriveGeometryBehaviorWeights(profileOrName) {
    const p = typeof profileOrName === 'object' && profileOrName?.GeoHarmonics
        ? profileOrName
        : computeCanonicalGeometry(profileOrName);
    const g = p.GeometryNumber;

    const base = {
        aggression: 0.5,
        reflexes: 0.5,
        planning: 0.5,
        precision: 0.5,
        defense: 0.5,
        riskTaking: 0.5,
        cooperation: 0.5
    };

    switch (g) {
        case 1: // Circle
            base.aggression = 0.78; base.precision = 0.65; base.cooperation = 0.25; base.riskTaking = 0.7; break;
        case 2: // Half-Moon
            base.cooperation = 0.85; base.defense = 0.7; base.aggression = 0.3; base.planning = 0.65; break;
        case 3: // Triangle
            base.reflexes = 0.82; base.riskTaking = 0.68; base.precision = 0.62; base.planning = 0.45; break;
        case 4: // Square
            base.precision = 0.82; base.defense = 0.78; base.planning = 0.75; base.riskTaking = 0.28; break;
        case 5: // Pentagon
            base.riskTaking = 0.9; base.reflexes = 0.78; base.aggression = 0.72; base.defense = 0.3; break;
        case 6: // Hexagon
            base.planning = 0.8; base.cooperation = 0.76; base.defense = 0.68; base.precision = 0.7; break;
        case 7: // Heptagon
            base.planning = 0.9; base.precision = 0.84; base.aggression = 0.38; base.reflexes = 0.6; break;
        case 8: // Octagon
            base.aggression = 0.84; base.planning = 0.74; base.precision = 0.72; base.cooperation = 0.36; break;
        case 9: // Nonagon
            base.cooperation = 0.82; base.defense = 0.74; base.reflexes = 0.66; base.aggression = 0.52; break;
        case 10: // Decagon (10/1)
            base.aggression = 0.88; base.riskTaking = 0.82; base.precision = 0.72; base.defense = 0.34; break;
        case 11: // Undecagon (11/2)
            base.reflexes = 0.86; base.planning = 0.78; base.cooperation = 0.66; base.aggression = 0.42; break;
        case 12: // Dodecagon (12/3)
            base.cooperation = 0.78; base.reflexes = 0.76; base.precision = 0.74; base.planning = 0.72; break;
        case 13: // Triskaidecagon (13/4)
            base.planning = 0.84; base.riskTaking = 0.78; base.precision = 0.76; base.defense = 0.62; break;
        default: // Void (0)
            base.reflexes = 0.72; base.riskTaking = 0.74; base.planning = 0.55; break;
    }

    // Subtle secondary nudge from Soul Geometry (+15% blend)
    if (p.Soul && p.Soul !== g) {
        const soulBonus = (p.Soul % 3 === 0) ? 0.08 : -0.04;
        base.reflexes = Math.max(0.1, Math.min(0.98, base.reflexes + soulBonus));
    }
    return base;
}

function resolveKeySemitone(key) {
    if (key === undefined || key === null || key === '') return 0;
    if (typeof key === 'number' && Number.isFinite(key)) {
        return ((Math.trunc(key) % 12) + 12) % 12;
    }
    const raw = String(key).trim();
    if (/^-?\d+$/.test(raw)) {
        return ((Math.trunc(Number(raw)) % 12) + 12) % 12;
    }
    const norm = raw
        .toLowerCase()
        .replace(/♯/g, '#')
        .replace(/♭/g, 'b')
        .replace(/&sharp;/g, '#')
        .replace(/&flat;/g, 'b');
    const idx = KEYS.findIndex(k => {
        const kName = String(k.Key || '')
            .toLowerCase()
            .replace(/&sharp;/g, '#')
            .replace(/&flat;/g, 'b');
        const kAlt = String(k.Alt || '')
            .toLowerCase()
            .replace(/&sharp;/g, '#')
            .replace(/&flat;/g, 'b');
        return kName === norm || kAlt === norm;
    });
    return idx >= 0 ? idx : 0;
}

function resolveModeEntry(mode) {
    if (!mode) return null;
    if (typeof mode === 'object' && Array.isArray(mode.ModalNumbers)) {
        return mode;
    }
    const norm = String(mode).trim().toLowerCase();
    if (!norm) return null;
    return TONAL_MODES.find(m => {
        const typeNorm = String(m.Type || '').toLowerCase();
        return typeNorm === norm || typeNorm.split('/').some(part => part.trim() === norm);
    }) || null;
}

/**
 * Evaluates canonical resonance bonuses and penalties for a crew member
 * working in a given musical Key & Mode, using Zeroth Impressions
 * harmonic interval consonance/dissonance logic.
 */
export function evaluateCrewModeResonance(crewNameOrGeometry, { key, mode, rootSemitone } = {}) {
    const profile = typeof crewNameOrGeometry === 'object' && crewNameOrGeometry?.GeoHarmonics
        ? crewNameOrGeometry
        : computeCanonicalGeometry(crewNameOrGeometry);

    const crewTone = Number(profile.GeoHarmonics?.key ?? 0);
    const crewSemitone = ((Math.trunc(crewTone) % 12) + 12) % 12;

    const targetRootSemitone = Number.isFinite(Number(rootSemitone))
        ? ((Math.trunc(Number(rootSemitone)) % 12) + 12) % 12
        : resolveKeySemitone(key);

    const modeData = resolveModeEntry(mode);
    const relativeSemitone = ((crewSemitone - targetRootSemitone) % 12 + 12) % 12;

    const interval = getCanonicalInterval(crewSemitone, targetRootSemitone);
    const intervalEffect = Number(interval?.Interval?.Effect) || 0;
    const intervalName = interval?.Interval?.Name || 'Unison';

    let inMode = null;
    let modeAdjustment = 0;
    if (modeData && Array.isArray(modeData.ModalNumbers)) {
        inMode = modeData.ModalNumbers.includes(relativeSemitone)
            || (relativeSemitone === 0 && modeData.ModalNumbers.includes(12));
        modeAdjustment = inMode ? 1 : -2;
    }

    const resonanceScore = intervalEffect + modeAdjustment;
    let classification = 'Neutral';
    if (resonanceScore >= 4) classification = 'Perfect Resonance';
    else if (resonanceScore >= 1) classification = 'Harmonic Resonance';
    else if (resonanceScore <= -4) classification = 'Wolf / Nemesis Dissonance';
    else if (resonanceScore < 0) classification = 'Dissonant';

    return {
        crewName: profile.Name,
        geometryNumber: profile.GeometryNumber,
        crewSemitone,
        crewKey: getCanonicalKey(crewSemitone).Key?.Key || 'C',
        targetRootSemitone,
        targetKey: getCanonicalKey(targetRootSemitone).Key?.Key || 'C',
        targetMode: modeData ? modeData.Type : null,
        relativeSemitone,
        inMode,
        intervalName,
        intervalSemitones: interval?.Interval?.Interval ?? relativeSemitone,
        intervalEffect,
        modeAdjustment,
        resonanceScore,
        classification,
        isBonus: resonanceScore > 0,
        isPenalty: resonanceScore < 0
    };
}

export default {
    DUAL_GEOMETRY_REDUCED,
    computeCanonicalGeometry,
    computeCanonicalHarmonics,
    resolveGeometryGift,
    evaluateGeometryChiGain,
    calculateCanonicalImpression,
    deriveGeometryBehaviorWeights,
    evaluateCrewModeResonance,
    getCanonicalInterval,
    getCanonicalKey
};
