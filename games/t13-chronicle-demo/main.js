import T13NE from '../../src/t13ne/T13NE.js';
import { EventBus } from '../../src/t13ne/core/EventBus.js';
import { ThreadsSystem } from '../../src/t13ne/modules/narrative/t13ne-threads.js';
import {
    PLOT_RANKS,
    SCOPE_MAX_BOONS,
    createHistoricalPlot
} from '../../src/t13ne/modules/narrative/T13HistoricalPlots.js';
import T13NE_NarrativeWeaving from '../../src/t13ne/modules/narrative/t13ne-narrative-weaving.js';
import T13Tapestry, { TAPESTRY_CHRONOLOGY_TIERS } from '../../src/t13ne/modules/world/T13Tapestry.js';
import {
    GENRE_TAXONOMY,
    ERA_TAXONOMY,
    SCOPE_TAXONOMY,
    matchesT13TagFilter
} from '../../src/t13ne/modules/codex/T13TagTaxonomy.js';
import { FACETS, CARDS_DATA, GEOMETRY_CODEX } from '../../src/t13ne/modules/codex/CodexData.js';
import { renderFacetWebSVG } from '../../src/t13ne/modules/ui/T13FacetWebRenderer.js';
import CodexLoader from '../../src/t13ne/modules/codex/CodexLoader.js';
import { PersonalityAnnex, Hitch } from '../../src/t13ne/modules/mechanics/t13ne-knots.js';
import T13Name from '../../src/t13ne/modules/characters/t13ne-names.js';
import T13Geometry from '../../src/t13ne/modules/world/t13ne-geometry.js';
import NAME_SOUNDS from '../../src/t13ne/data/json/naming/nameSounds.json' with { type: 'json' };
import { HEXAGRAMS } from '../../src/t13ne/modules/mechanics/iching-hexagrams.js';
import NAMES_LIST from '../../src/t13ne/data/json/naming/names-list.json' with { type: 'json' };
import CORE_HITCHES_DATA from '../../src/t13ne/data/json/hitches/core_hitches.json' with { type: 'json' };
import BASE_SKILLS_DATA from '../../src/t13ne/data/json/annexes/base_skills.json' with { type: 'json' };
import NARRATIVE_ARCHETYPES_DATA from '../../src/t13ne/data/json/narrative/NarrativeArchetypes.json' with { type: 'json' };
import RIVALS_DATA from '../../src/t13ne/data/json/characters/rivals.json' with { type: 'json' };
import ProcGen from '../../src/t13ne/procgen/ProcGen.js';
import AIService from '../../src/t13ne/modules/ai/AIService.js';

const LOOM_PAIRS_BY_RANK = {
    Scene: 0,
    Act: 1,
    'Sub-Plot': 1,
    Story: 2,
    Chapter: 2,
    Arc: 3,
    Volume: 3,
    Epic: 4,
    Cycle: 4
};

const CAST_COUNT_BY_RANK = {
    Scene: 2,
    Act: 3,
    'Sub-Plot': 3,
    Story: 4,
    Chapter: 4,
    Arc: 5,
    Volume: 5,
    Epic: 6,
    Cycle: 6
};

const LOCATION_COUNT_BY_RANK = {
    Scene: 1,
    Act: 2,
    'Sub-Plot': 2,
    Story: 2,
    Chapter: 2,
    Arc: 3,
    Volume: 3,
    Epic: 3,
    Cycle: 3
};

function pickFrom(arr, prng) {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    return arr[Math.floor(prng.nextDouble() * arr.length) % arr.length];
}

function getTapestries() {
    return (T13Tapestry.mystats || []).map(t => ({
        name: t.Name,
        scale: t.Scale,
        hex: t.Hex
    }));
}

function generatePlaceWord(prng) {
    const cleanConsonants = (NAME_SOUNDS.consonants || ['t', 'r', 'n', 'l', 's']).filter(c => !c.includes("'"));
    const cleanVowels = (NAME_SOUNDS.vowels || ['a', 'e', 'i', 'o']).filter(v => v.length <= 2);
    const patterns = ['cvcv', 'cvc', 'vcvc'];
    const pattern = pickFrom(patterns, prng) || 'cvcv';
    let out = '';
    for (const ch of pattern) {
        out += ch === 'c'
            ? (pickFrom(cleanConsonants, prng) || 'r')
            : (pickFrom(cleanVowels, prng) || 'a');
    }
    return out.charAt(0).toUpperCase() + out.slice(1);
}

function generateRealCharacterName(prng) {
    const entry = pickFrom(NAMES_LIST, prng);
    if (Array.isArray(entry) && entry[1]) {
        const first = String(entry[1]).trim();
        const surnameEntry = pickFrom(NAMES_LIST, prng);
        const aliases = String(surnameEntry?.[2] || '').split(',').map(s => s.trim()).filter(s => s && !s.includes('-') && s !== first);
        const last = pickFrom(aliases, prng) || String(surnameEntry?.[1] || 'Vane').trim();
        const full = first === last ? first : `${first} ${last}`;
        return new T13Name([String(entry[0] || first).trim(), full, String(entry[2] || '').trim()]);
    }
    const fallback = generatePlaceWord(prng);
    return new T13Name([fallback, fallback]);
}

function stripHtml(str) {
    return String(str || '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&apos;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\s+/g, ' ')
        .trim();
}

function getFacetAdjective(facet, boon = 16, kind = 'Adjective') {
    const list = facet?.FacetAdjectives || [];
    if (!list.length) return '';
    let best = list[0];
    let bestDiff = Math.abs((best.Boon ?? 13) - boon);
    for (const entry of list) {
        const diff = Math.abs((entry.Boon ?? 13) - boon);
        if (diff < bestDiff) {
            best = entry;
            bestDiff = diff;
        }
    }
    return best[kind] || best.Adjective || '';
}

function getPlaceNouns(genre = '') {
    const g = String(genre).toLowerCase();
    if (/space|sci-fi|cyber|future|star|mech/.test(g)) {
        return ['Relay', 'Orbital Exchange', 'Dockyard', 'Observatory', 'Transit Hub', 'Archive'];
    }
    if (/fantasy|magic|myth|sword|medieval/.test(g)) {
        return ['Citadel', 'Keep', 'Sanctuary', 'Crossroads', 'Harbor', 'Watchtower'];
    }
    if (/noir|crime|mystery|detective/.test(g)) {
        return ['Precinct', 'Exchange', 'Harbor', 'Clubhouse', 'Archive', 'Courtyard'];
    }
    return ['District', 'Exchange', 'Archive', 'Harbor', 'Watchtower', 'Crossroads'];
}

function createPlotDeck(prng) {
    const pool = (CARDS_DATA || []).filter(c => c && c.Yarn);
    const deck = [...pool];
    for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(prng.nextDouble() * (i + 1)) % (i + 1);
        [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    let cursor = 0;
    const draw = (n = 1) => {
        const out = [];
        for (let i = 0; i < n && deck.length > 0; i++) {
            out.push(deck[cursor % deck.length]);
            cursor += 1;
        }
        return out;
    };
    return { draw };
}

const FACET_NAMES_LOWER = new Set(FACETS.map(f => String(f.FacetName).toLowerCase()));

function pickCoherentArchetype(personaName, archetypePool, prng) {
    if (!archetypePool.length) return { Type: 'Cast', Description: '' };
    const p = String(personaName || '').toLowerCase();
    let preferred = [];
    if (/healer|hallow|guardian|mentor|craft|virtu|innocent|martyr/.test(p)) {
        preferred = ['Mentor', 'Ally', 'Confidante', 'Magna Mater', 'Innocent', 'Protagonist', 'Everyone', 'Side-kick', 'Minder'];
    } else if (/fiend|deviant|rake|trickster|mocker|tyrant|schemer|rebel|rogue|zealot/.test(p)) {
        preferred = ['Antagonist', 'Rival', 'Fatale', 'Janus', 'Scoundrel', 'Obsessive', 'Vice', 'Rogue', 'Fall-guy', 'Imposter', 'Wretch'];
    } else {
        preferred = ['Protagonist', 'Rational', 'Outsider', 'Critic', 'Foil', 'Herald', 'Patron', 'Master', 'Wit', 'Dynamic'];
    }
    const matching = archetypePool.filter(a => preferred.includes(a.Type));
    const chosen = pickFrom(matching.length ? matching : archetypePool, prng);
    const idx = archetypePool.indexOf(chosen);
    if (idx >= 0) archetypePool.splice(idx, 1);
    return chosen || { Type: 'Cast', Description: '' };
}

const _facetAnnexProfCache = new Map();

function parseFacetAnnexProfs(text) {
    const raw = String(text || '');
    if (!raw.includes(':')) return [];
    return raw.split(':').slice(1).join(':').split('/').map(s => s.trim()).filter(Boolean);
}

function getFacetAnnexProfs(facet, kind = 'root') {
    const key = `${facet?.FacetIndex}:${kind}`;
    if (_facetAnnexProfCache.has(key)) return _facetAnnexProfCache.get(key);
    const list = parseFacetAnnexProfs(kind === 'root' ? facet?.Annex_Root_Text : facet?.Annex_Channel_Text);
    _facetAnnexProfCache.set(key, list);
    return list;
}

const SKILL_DOMAIN_AFFINITY = [
    { re: /telepath/i, prefs: ['Distant', 'Remote', 'Communicative', 'Mental', 'Psionic', 'Thoughtful', 'Think', 'Read', 'Listen', 'Transmit', 'Communicate'] },
    { re: /empathic/i, prefs: ['Empathic', 'Emotional', 'Distant', 'Remote', 'Psychic', 'Feel', 'Emote', 'Evoke', 'Imbue', 'Broadcast', 'Transmit', 'Communicate'] },
    { re: /innovat|invent|engineer|research|modif/i, prefs: ['Technological', 'Elaborate', 'Artisanal', 'Cunning', 'Devise', 'Create', 'Imagine', 'Fabricate', 'Discover', 'Solve'] },
    { re: /subterfuge|misdirect|decept|disguise|bluff|conspir/i, prefs: ['Clever', 'Aware', 'Insightful', 'Cunning', 'Beguile', 'Deceive', 'Mislead', 'Disguise', 'Plot', 'Feign'] },
    { re: /sabotage|wreck|demolition|ruin|blight|destroy|atrocity|murder|sloth/i, prefs: ['Evil', 'Criminal', 'Nefarious', 'Sinister', 'Destructive', 'Malignant', 'Shatter', 'Crash', 'Break', 'Destroy', 'Undermine', 'Corrupt', 'Kill'] },
    { re: /commerce|trade|market|bank|accounting|haggling|finance|treasury|tithe|charity|greed|luxury|appraisal/i, prefs: ['Financial', 'Wealth', 'Ownership', 'Materialistic', 'Managerial', 'Mutual', 'Political', 'Buy', 'Finance', 'Purchase', 'Supply', 'Accumulate', 'Afford', 'Provide'] },
    { re: /transport|logistics|pilot|drive|ride|travel|navigation|astronavigation|range|distance|charge|haste|running/i, prefs: ['Vehicular', 'Motorised', 'Mobile', 'Transported', 'Travelled', 'Powered', 'Speeding', 'Spatial', 'Cartographic', 'Drive', 'Pilot', 'Travel', 'Carry', 'Convey', 'Move', 'Propel', 'Accelerate', 'Ride', 'Fly', 'Supply'] },
    { re: /stealth|spy|espionage|infiltrat|smuggl|undercover|assassin|camouflage|secrecy|obscur|disguise|deception|conspiracy|trapping/i, prefs: ['Secret', 'Secretive', 'Deceptive', 'Obscure', 'Subtle', 'Silent', 'Masked', 'Conceal', 'Hide', 'Ambush', 'Smuggle', 'Sneak', 'Cloak', 'Mislead', 'Deceive', 'Disguise'] },
    { re: /heal|medicine|surgery|restoration|cure|first-aid|regeneration|rejuvenation|recovery|herbal/i, prefs: ['Medical', 'Clinical', 'Surgical', 'Regenerative', 'Therapeutic', 'Herbal', 'Botanical', 'Heal', 'Cure', 'Treat', 'Medicate', 'Regenerate', 'Rejuvenate', 'Diagnose', 'Mend'] },
    { re: /combat|melee|war|fencing|archery|brawling|skirmish|siege|weapon|duel|guerrilla|athletics|martial/i, prefs: ['Armed', 'Combative', 'Warlike', 'Military', 'Tactical', 'Athletic', 'Armoured', 'Violent', 'Attack', 'Battle', 'Shoot', 'Oppose', 'Parry', 'Defend', 'Guard', 'Strike', 'Engage'] },
    { re: /diplomacy|politics|etiquette|propaganda|oratory|leadership|governance|bureaucracy|legislation|law|contract|jurisdiction|protocol|ceremony|management/i, prefs: ['Political', 'Social', 'Communal', 'Managerial', 'Formal', 'Legal', 'Official', 'Authorised', 'Command', 'Govern', 'Lead', 'Manage', 'Treaty', 'Accord', 'Influence', 'Legislate', 'Adjudicate', 'Organise', 'Convince'] },
    { re: /mechanics|engineering|craft|masonry|architecture|construction|maintenance|repair|clockwork|armoring|tailoring|weaving|woodworking|alchemy|science|research|invention|modification|design|customization/i, prefs: ['Technological', 'Artisanal', 'Complex', 'Precise', 'Skilled', 'Specialized', 'Practised', 'Motorised', 'Build', 'Create', 'Repair', 'Fix', 'Maintain', 'Manufacture', 'Devise', 'Tinker', 'Tool', 'Weave', 'Synthesise'] },
    { re: /investigat|forensics|analysis|logic|cryptography|scouting|tracking|perception|insight|diagnosis|audit/i, prefs: ['Perceptive', 'Logical', 'Insightful', 'Acute', 'Clever', 'Empirical', 'Investigate', 'Detect', 'Discover', 'Uncover', 'Probe', 'Search', 'Locate', 'Identify', 'Solve', 'Verify', 'Scout'] },
    { re: /performance|comedy|poetry|satire|parody|mimicry|mockery|irony|sarcasm|wit|oratory|preaching|evangelism|ritual|theology|prayer/i, prefs: ['Aesthetic', 'Creative', 'Humorous', 'Satirical', 'Mimetic', 'Religious', 'Devout', 'Spiritual', 'Perform', 'Entertain', 'Express', 'Inspire', 'Charm', 'Mock', 'Satirise', 'Preach', 'Pray', 'Speak'] }
];

function pickSkillProficiency(candidates, skillName, altName, prng) {
    if (!candidates.length) return '';
    const target = `${skillName || ''} ${altName || ''}`.toLowerCase();
    const stemMatch = candidates.find(c => {
        const stem = c.toLowerCase().slice(0, 4);
        return stem.length >= 4 && target.includes(stem);
    });
    if (stemMatch) return stemMatch;

    const candLower = new Map(candidates.map(c => [c.toLowerCase(), c]));
    for (const { re, prefs } of SKILL_DOMAIN_AFFINITY) {
        if (re.test(target)) {
            for (const p of prefs) {
                const hit = candLower.get(p.toLowerCase());
                if (hit) return hit;
            }
        }
    }

    const filtered = candidates.filter(c => !/^(Awful|Bad|Boring|Dull)$/i.test(c));
    const pool = filtered.length ? filtered : candidates;
    return pickFrom(pool, prng) || candidates[0];
}

function resolveSkillProficiencies(skill, prng) {
    const facets = skill?.tags?.facets || [];
    const rootFacet = FACETS[Number(facets[0])];
    const channelFacet = FACETS[Number(facets[1])];
    const proficiencies = [];
    if (rootFacet) {
        const rootCands = getFacetAnnexProfs(rootFacet, 'root');
        const rootProf = pickSkillProficiency(rootCands, skill?.name, skill?.altName, prng) || rootFacet.Annex_Root || rootFacet.FacetName;
        proficiencies.push({
            name: rootProf,
            facet: rootFacet.FacetName,
            initial: rootFacet.FacetInitial || rootFacet.FacetName.charAt(0),
            role: 'Root'
        });
    }
    if (channelFacet) {
        const chanCands = getFacetAnnexProfs(channelFacet, 'channel');
        const chanProf = pickSkillProficiency(chanCands, skill?.name, skill?.altName, prng) || channelFacet.Annex_Channel || channelFacet.FacetName;
        proficiencies.push({
            name: chanProf,
            facet: channelFacet.FacetName,
            initial: channelFacet.FacetInitial || channelFacet.FacetName.charAt(0),
            role: 'Channel'
        });
    }
    return proficiencies;
}

function formatSkillWithProficiencies(skill, proficiencies) {
    if (proficiencies.length >= 2) {
        return `${skill.name} ("${proficiencies[0].name}" (${proficiencies[0].initial}), "${proficiencies[1].name}" (${proficiencies[1].initial}))`;
    }
    return skill.name;
}

function resolveGeometry(num) {
    const list = GEOMETRY_CODEX?.geometries || [];
    const n = Number(num) || 0;
    const found = list.find(g => g?.data?.Geometry === n) || list[Math.abs(n) % Math.max(1, list.length)];
    const d = found?.data || {};
    return {
        number: d.Geometry ?? n,
        name: d.Name || 'Void',
        description: stripHtml(d.Geometry_Description || ''),
        goal: d.Goal || 'Purposeful',
        goalDescription: stripHtml(d.Goal_Description || ''),
        gift: d.Gift || 'Resilient',
        giftDescription: stripHtml(d.Gift_Description || ''),
        chi: stripHtml(d.Chi || ''),
        yang: stripHtml(d.Yang || ''),
        yin: stripHtml(d.Yin || ''),
        stress: stripHtml(d.Stress || ''),
        suggestedPersonality: d.Suggested_Personality,
        harmonic: Array.isArray(d.Harmonic) ? d.Harmonic : [],
        dissonant: Array.isArray(d.Dissonant) ? d.Dissonant : [],
        positiveTraits: Array.isArray(d.Positive_Traits) ? d.Positive_Traits : [],
        negativeTraits: Array.isArray(d.Negative_Traits) ? d.Negative_Traits : []
    };
}

function buildT13Character({ index, prng, context, archetypePool, rivalPool, allSkills, leadChar }) {
    const t13Name = generateRealCharacterName(prng);
    const full = t13Name.full;
    const geometry = resolveGeometry(t13Name.geometryData?.geometryNumber);

    const suggestedIdx = Number(geometry.suggestedPersonality);
    const personaFacet = (Number.isInteger(suggestedIdx) && FACETS[suggestedIdx])
        ? FACETS[suggestedIdx]
        : (pickFrom(FACETS, prng) || FACETS[0]);
    const coreCandidates = FACETS.filter(f => f.FacetIndex !== personaFacet.FacetIndex);
    const coreFacet = pickFrom(coreCandidates, prng) || personaFacet;

    const secondarySet = new Set();
    while (secondarySet.size < 3) {
        const f = pickFrom(FACETS, prng);
        if (f && f.FacetIndex !== personaFacet.FacetIndex && f.FacetIndex !== coreFacet.FacetIndex) {
            secondarySet.add(f.FacetIndex);
        }
    }

    const statblock = FACETS.map(f => {
        let boon = 12 + (Math.floor(prng.nextDouble() * 3) % 3);
        if (f.FacetIndex === personaFacet.FacetIndex) boon = 18;
        else if (f.FacetIndex === coreFacet.FacetIndex) boon = 16;
        else if (secondarySet.has(f.FacetIndex)) boon = 15;
        else if (f.FacetIndex === personaFacet.AntiFacet || f.FacetIndex === coreFacet.AntiFacet) boon = 9;
        return { facet: f, boon };
    });

    const sortedByStrength = [...statblock].sort((a, b) => b.boon - a.boon);
    const sortedByWeakness = [...statblock].sort((a, b) => a.boon - b.boon);
    const traitSet = [];
    for (const s of [...sortedByStrength.slice(0, 6), ...sortedByWeakness.slice(0, 3)]) {
        const adj = getFacetAdjective(s.facet, s.boon, 'Adjective');
        if (adj && !traitSet.includes(adj)) traitSet.push(adj);
        if (traitSet.length >= 7) break;
    }
    const adjectives = traitSet;

    const persona = {
        name: personaFacet.Persona?.Name || personaFacet.FacetName,
        motivation: stripHtml(personaFacet.Persona?.Motivation || ''),
        avoid: stripHtml(personaFacet.Persona?.Avoid || ''),
        shadow: stripHtml(personaFacet.Persona?.Shadow || ''),
        gainChi: stripHtml(personaFacet.Persona?.Gain_Chi || '')
    };

    const core = {
        name: coreFacet.Core || coreFacet.FacetName,
        text: stripHtml(coreFacet.Core_Text || '')
    };

    const sway = personaFacet.Sway || 'Influence';
    const style = personaFacet.Style || 'Balanced';

    const rawHex = pickFrom(HEXAGRAMS, prng);
    const rawHexUnchanging = stripHtml(rawHex?.Hexagram?.Unchanging || '');
    const hex = {
        number: rawHex?.Hexagram?.Number || 1,
        name: rawHex?.Hexagram?.Name || 'The Creative',
        text: rawHex?.Hexagram?.Hexagram_Text || '',
        unchanging: rawHexUnchanging,
        gains: [
            ...(rawHex?.Hexagram_Character?.Gains || []),
            ...(rawHex?.Hexagram_Character?.LineGains || []).slice(0, 2)
        ].map(g => ({ type: g.Type, condition: stripHtml(g.Condition) }))
    };
    const grantsSignificator =
        String(coreFacet.Core || '').toLowerCase() === 'significator' ||
        /significator/i.test(coreFacet.Core_Text || '') ||
        /significator/i.test(rawHexUnchanging);
    const significator = grantsSignificator
        ? (pickCoherentArchetype(personaFacet.Persona?.Name || personaFacet.FacetName, archetypePool, prng)?.Type || null)
        : null;

    const livingHitches = CORE_HITCHES_DATA.filter(h => h.category !== 'death');
    const facetHitches = livingHitches.filter(h =>
        (h.data?.Proficiencies || []).some(p => p.Prof?.Facet === personaFacet.FacetName || p.Prof?.Facet === coreFacet.FacetName)
    );
    const hitchPool = facetHitches.length >= 3 ? facetHitches : livingHitches;
    const hitchCount = 2 + (Math.floor(prng.nextDouble() * 2) % 2); // 2 or 3 hitches
    const hitches = [];
    const usedHitchIds = new Set();
    const hitchTiers = ['Quirk', 'Flaw', 'Quirk'];
    const hitchInstances = [];
    for (let h = 0; h < hitchCount; h++) {
        const avail = hitchPool.filter(x => !usedHitchIds.has(x.id));
        const picked = pickFrom(avail.length ? avail : hitchPool, prng);
        if (picked) {
            usedHitchIds.add(picked.id);
            const hName = String(picked.data?.Name?.[0] || 'Old Debt').replace(/([a-z])([A-Z])/g, '$1 $2');
            const hDesc = stripHtml(picked.data?.Description || '');
            const hBane = Number(picked.data?.Bane) || 13;
            hitches.push({
                name: hName,
                tier: hitchTiers[h] || 'Quirk',
                bane: hBane,
                description: hDesc
            });
            hitchInstances.push(new Hitch(CodexLoader, {
                name: hName,
                description: hDesc,
                bane: hBane,
                tags: { facets: [personaFacet.FacetName, coreFacet.FacetName] }
            }));
        }
    }

    const boons = statblock.slice(0, 12).map(s => s.boon);
    let tapestryStats;
    try {
        tapestryStats = T13Tapestry.setStats(0, boons, [hex.number - 1, hex.number - 1], 0, '%', 'Character');
    } catch {
        tapestryStats = {
            Name: full,
            Hex: [hex.number - 1, hex.number - 1],
            Scale: 0,
            Stats: T13Tapestry.defaultStatblock.Stats
        };
    }
    const facetweb = new T13Tapestry(tapestryStats);
    const personalityAnnex = new PersonalityAnnex(CodexLoader, {
        name: `${full}'s Personality`,
        description: `Persona: ${persona.name}, Core: ${core.name}`,
        personas: [persona.name],
        cores: [core.name],
        hitches: hitches.map(h => h.name),
        statblock: tapestryStats,
        tags: { facets: [personaFacet.FacetName, coreFacet.FacetName] }
    });

    const definedSkills = allSkills.filter(s =>
        s?.name &&
        !/undefined/i.test(String(s.name)) &&
        !/undefined/i.test(String(s.fullName || '')) &&
        !FACET_NAMES_LOWER.has(String(s.name).toLowerCase())
    );
    const genreEraSkills = definedSkills.filter(s =>
        matchesT13TagFilter(s.tags, { genres: [context.genre], eras: [context.era] })
    );
    const facetAndSettingSkills = genreEraSkills.filter(s => {
        const f = s.tags?.facets || [];
        return f.includes(String(personaFacet.FacetIndex)) || f.includes(String(coreFacet.FacetIndex));
    });
    const skillPool = facetAndSettingSkills.length >= 3
        ? facetAndSettingSkills
        : (genreEraSkills.length >= 3 ? genreEraSkills : definedSkills);
    const skill1 = pickFrom(skillPool, prng);
    const skill2 = pickFrom(skillPool.filter(s => s.knot_id !== skill1?.knot_id && s.name !== skill1?.name), prng) || skill1;
    const skill3 = pickFrom(skillPool.filter(s => s.knot_id !== skill1?.knot_id && s.knot_id !== skill2?.knot_id && s.name !== skill1?.name && s.name !== skill2?.name), prng) || skill2;
    const skills = [skill1, skill2, skill3].filter(Boolean).map(s => {
        const proficiencies = resolveSkillProficiencies(s, prng);
        return {
            name: formatSkillWithProficiencies(s, proficiencies),
            rawName: s.name,
            proficiencies,
            description: s.description || ''
        };
    });

    const talent = {
        name: `${personaFacet.Annex_Channel || 'Focused'} ${coreFacet.Annex_Root || 'Craft'}`,
        description: `${style} talent channeling ${persona.name} instincts.`
    };
    const power = {
        name: `${coreFacet.Edge || 'Resonant'} ${personaFacet.Action || 'Surge'}`,
        description: `Distinctive ${coreFacet.Edge || 'extraordinary'} capability.`
    };

    const rival = index === 1 ? pickFrom(rivalPool, prng) : null;
    const rivalClause = rival && leadChar ? ` (${rival.Type} counterpart to ${leadChar.name}.)` : '';

    const cleanDrive = (txt) => stripHtml(txt).replace(/^Gain\s+(Chi|Yang|Yin|Stress)\s*(when|by)?\s*/i, '').trim();
    const byType = (t) => hex.gains.filter(g => String(g.type).toLowerCase() === t).map(g => g.condition).filter(Boolean);
    const drives = {
        goal: `${geometry.goal}: ${geometry.goalDescription}`.trim(),
        gift: `${geometry.gift}: ${geometry.giftDescription}`.trim(),
        chi: [cleanDrive(persona.gainChi), cleanDrive(geometry.chi), ...byType('chi')].filter(Boolean),
        yang: [cleanDrive(geometry.yang), ...byType('yang')].filter(Boolean),
        yin: [cleanDrive(geometry.yin), ...byType('yin')].filter(Boolean),
        stress: [persona.avoid, cleanDrive(geometry.stress), ...byType('stress')].filter(Boolean)
    };

    return {
        name: full,
        t13Name,
        geometry,
        drives,
        chemistry: '',
        significator,
        statblock,
        facetweb,
        personalityAnnex,
        hitchInstances,
        adjectives,
        persona,
        core,
        sway,
        style,
        iching: {
            number: hex.number,
            name: hex.name,
            text: stripHtml(hex.text),
            unchanging: hex.unchanging,
            gains: hex.gains || [],
            label: hex.name
        },
        hitches,
        hitch: hitches[0] || { name: 'Old Debt', description: '' },
        skills,
        talent,
        power,
        annexes: [...skills, talent],
        motivation: `${persona.motivation}${rivalClause}`
    };
}

function cleanKeyword(raw, fallback = 'the contested charter') {
    const cleaned = String(raw || '').split('(')[0].replace(/<[^>]*>/g, '').trim();
    return cleaned || fallback;
}

function createGeometryEngine() {
    const unwrap = (arr) => (Array.isArray(arr) ? arr.map(x => (x && x.data && x.id ? x.data : x)) : []);
    const geo = new T13Geometry(CodexLoader);
    geo.Geometries = unwrap(GEOMETRY_CODEX.geometries);
    geo.tonalModes = unwrap(GEOMETRY_CODEX.tonalModes);
    geo.intervalRatios = unwrap(GEOMETRY_CODEX.intervalRatios);
    geo.keys = unwrap(GEOMETRY_CODEX.keys);
    geo.numberTypes = unwrap(GEOMETRY_CODEX.numberTypes);
    return geo;
}

function impressionTone(val) {
    if (val >= 5) return 'Warm';
    if (val >= 1) return 'Respectful';
    if (val <= -5) return 'Hostile';
    if (val <= -1) return 'Wary';
    return 'Neutral';
}

function weaveChronicleStory(plot, context, seed) {
    const prng = ProcGen.create32PRNG(seed);
    const deck = createPlotDeck(prng);

    // 1. Draw Plot Significators (structural themes only — never pasted as raw card rules)
    const [centralCard, dominantCard] = deck.draw(2);
    const minHand = Math.max(5, plot.minHand || 7);
    const maxHand = Math.max(minHand, plot.maxHand || 26);
    const hand = deck.draw(Math.min(maxHand, minHand + 4));
    const playFromHand = () => {
        if (hand.length < minHand) {
            hand.push(...deck.draw(minHand - hand.length + 2));
        }
        return hand.shift() || centralCard;
    };

    const allSkills = Object.values(BASE_SKILLS_DATA || {});
    const settingSkills = allSkills.filter(s =>
        matchesT13TagFilter(s.tags, { genres: [context.genre], eras: [context.era] })
    );
    const motifPool = settingSkills.length >= 3 ? settingSkills : allSkills;
    const motifCount = ['Epic', 'Cycle'].includes(plot.Rank) ? 3 : (['Arc', 'Volume'].includes(plot.Rank) ? 2 : 1);
    const motifs = [];
    for (let m = 0; m < motifCount; m++) {
        const picked = pickFrom(motifPool.filter(s => !motifs.includes(s.name)), prng);
        if (picked?.name) motifs.push(picked.name);
    }
    const motif = motifs[0] || 'Resolve';
    const objective = plot.plotDescendants?.[0]?.name || 'control of the territory';

    // 2. Build real T13 Characters (Persona, Core, I-Ching, Hitch, Annexes, Geometry)
    const castCount = CAST_COUNT_BY_RANK[plot.Rank] || 4;
    const archetypePool = Array.isArray(NARRATIVE_ARCHETYPES_DATA) ? [...NARRATIVE_ARCHETYPES_DATA] : [];
    const rivalPool = Array.isArray(RIVALS_DATA) ? RIVALS_DATA : [];

    const characters = [];
    for (let i = 0; i < castCount; i++) {
        characters.push(buildT13Character({
            index: i,
            prng,
            context,
            archetypePool,
            rivalPool,
            allSkills,
            leadChar: characters[0]
        }));
    }

    const lead = characters[0];
    const rival = characters[1] || lead;
    const ally = characters[2] || lead;

    for (let i = 1; i < characters.length; i++) {
        const ch = characters[i];
        const gNum = ch.geometry?.number;
        if (lead.geometry?.harmonic?.includes(gNum)) {
            ch.chemistry = `Harmonic with ${lead.name}`;
        } else if (lead.geometry?.dissonant?.includes(gNum)) {
            ch.chemistry = `Dissonant with ${lead.name}`;
        }
    }

    const geoEngine = createGeometryEngine();
    const { grid: impGrid, geolist } = geoEngine.calculateImpressions(characters.map(c => c.t13Name.asArray));
    characters.forEach((ch, idx) => {
        if (geolist[idx]) ch.harmonics = geolist[idx].Harmonics || {};
    });
    const impressionsGrid = {
        names: characters.map(c => c.name),
        matrix: impGrid
    };

    // 3. Build Genre-grounded Named Locations
    const locCount = LOCATION_COUNT_BY_RANK[plot.Rank] || 2;
    const placeNouns = getPlaceNouns(context.genre);
    const articleFor = (word) => (/^[aeiou]/i.test(String(word || '').trim()) ? 'An' : 'A');
    const locations = [];
    for (let i = 0; i < locCount; i++) {
        const properName = generatePlaceWord(prng);
        const noun = placeNouns[i % placeNouns.length];
        const locName = `${properName} ${noun}`;
        const locFacet = pickFrom(FACETS, prng) || FACETS[0];
        const locAdj = getFacetAdjective(locFacet, 16, 'Location_Adjective');
        const adj = locAdj.toLowerCase();
        const art = articleFor(adj);
        const atmosphere = i === 0
            ? `${art} ${adj} quarter where ${lead.name} is first drawn into the struggle over ${objective}, sensing trouble before the full stakes emerge.`
            : i === 1
                ? `${art} ${adj} stronghold where ${rival.name} guards ${objective}, drawing every thread of tension toward it.`
                : i === 2
                    ? `${art} ${adj} refuge where ${ally.name} and ${lead.name} regroup and hidden motives begin to surface.`
                    : `${art} ${adj} crossroads where shifting loyalties and unspoken pressures collide around ${objective}.`;
        locations.push({ name: locName, adjective: locAdj, atmosphere });
    }
    const openingLoc = locations[0];
    const crucibleLoc = locations[1] || openingLoc;
    const refugeLoc = locations[2] || crucibleLoc;

    // 4. Canonical 3-Act Structure (Frame -> Loom [Warp & Weft] -> Zenith)
    let structure = null;
    try {
        structure = T13NE_NarrativeWeaving.generateStandardStructure(plot);
    } catch {
        structure = null;
    }

    const loomPairs = LOOM_PAIRS_BY_RANK[plot.Rank] ?? 2;
    const subPlots = [];
    if (['Arc', 'Volume', 'Epic', 'Cycle'].includes(plot.Rank)) {
        subPlots.push(`${ally.name} must keep ${ally.hitch.name} hidden while assisting ${lead.name}.`);
    }
    if (['Volume', 'Epic', 'Cycle'].includes(plot.Rank) && characters[3]) {
        const c4 = characters[3];
        subPlots.push(`${c4.name} pursues ${objective} independently using ${c4.annexes[0]?.name || 'craft'}.`);
    }

    const scenes = [];
    let sceneIndex = 0;
    const addScene = (actName, sceneTitle, location, proseParagraphs) => {
        sceneIndex += 1;
        scenes.push({
            id: `ch-${sceneIndex}`,
            act: actName,
            title: sceneTitle,
            location: location.name,
            featuredCharacters: [lead.name, rival.name],
            summary: proseParagraphs.filter(Boolean).join('\n\n')
        });
    };

    // Act I: Frame
    playFromHand();
    addScene(
        'Act I: Frame',
        `Trouble at ${openingLoc.name}`,
        openingLoc,
        [
            `In ${openingLoc.name}, ${lead.name} (${lead.adjectives.join(', ').toLowerCase()} ${lead.persona.name}) relies on ${lead.skills[0]?.name || 'wit'} to navigate daily life in ${context.world}.`,
            `When word arrives that ${rival.name} has laid claim to ${objective}, ${lead.name} is drawn into motion—even as ${lead.hitch.name} threatens to complicate every step.`
        ]
    );

    if (loomPairs > 0) {
        playFromHand();
        addScene(
            'Act I: Frame',
            `The Stake in ${objective}`,
            refugeLoc,
            [
                `Meeting at ${refugeLoc.name}, ${ally.name} warns ${lead.name} that ${rival.name} is already using ${rival.annexes[0]?.name || 'influence'} to consolidate control over ${objective}.`,
                `Guided by the sign of ${lead.iching.label}, ${lead.name} commits to recovering ${objective} before ${rival.name} can seal it away.`
            ]
        );
    }

    // Act II: Loom (Braided Warp [Quest] & Weft [Turn/Cost] pairs)
    for (let p = 1; p <= loomPairs; p++) {
        const questCard = playFromHand();
        const weftCard = playFromHand();
        const warpLoc = locations[(p - 1) % locations.length];
        const weftLoc = locations[p % locations.length];
        const weftChar = characters[(p + 1) % characters.length];
        const questGoal = cleanKeyword(questCard?.Yarn?.Fray || questCard?.Yarn?.Gain, objective);
        const turnEvent = cleanKeyword(weftCard?.Yarn?.Snag || weftCard?.Yarn?.Sweeping, 'an unexpected betrayal');

        addScene(
            'Act II: Loom',
            `Quest at ${warpLoc.name}: Securing ${questGoal}`,
            warpLoc,
            [
                `Quest: ${lead.name} sets out for ${warpLoc.name} to secure ${questGoal} and gain leverage over ${objective}.`,
                `Obstacle: ${rival.name} anticipates the move, using ${rival.annexes[0]?.name || 'cunning'} to block the approach while ${lead.name}'s ${lead.hitch.name} flares under pressure. Only by leaning on ${lead.annexes[1]?.name || lead.annexes[0]?.name || 'resolve'} does ${lead.name} press forward.`
            ]
        );

        addScene(
            'Act II: Loom',
            `Fallout at ${weftLoc.name}`,
            weftLoc,
            [
                `While attention is fixed on ${warpLoc.name}, ${weftChar.name} faces ${turnEvent} at ${weftLoc.name}.`,
                `A reminder of ${motif} forces ${lead.name} and ${ally.name} to reassess who they can trust before the final confrontation.`
            ]
        );
    }

    // Act III: Zenith
    playFromHand();
    addScene(
        'Act III: Zenith',
        `Confrontation at ${crucibleLoc.name}`,
        crucibleLoc,
        [
            `All threads converge at ${crucibleLoc.name}, where ${lead.name} and ${ally.name} confront ${rival.name} over ${objective}.`,
            `${rival.name} strikes with ${rival.skills[0]?.name || 'force'}, testing ${lead.name}'s resolve. Overcoming ${lead.hitch.name} at the decisive moment, ${lead.name} turns the tide and claims ${objective}.`
        ]
    );

    if (loomPairs > 0) {
        playFromHand();
        addScene(
            'Act III: Zenith',
            `Aftermath in ${openingLoc.name}`,
            openingLoc,
            [
                `Returning to ${openingLoc.name}, ${lead.name} and ${ally.name} weigh the cost of what unfolded across ${context.world}.`,
                `Though ${objective} is settled, the echo of ${motif} lingers across ${context.tapestry}, leaving ${rival.name} changed by the outcome.`
            ]
        );
    }

    return {
        title: plot.name,
        subtitle: `${context.tapestry} · ${context.world} · ${context.genre} · ${context.era}`,
        motifs,
        motif,
        subPlots,
        structure,
        characters,
        impressionsGrid,
        locations,
        scenes
    };
}

export function createChronicleDemo(initialOptions = {}) {
    const engine = T13NE;
    const bus = EventBus;
    const threads = new ThreadsSystem({ get: () => null });

    const tapestries = getTapestries();
    const context = {
        tapestry: initialOptions.tapestry || tapestries[0]?.name || 'Universal',
        chronologyTier: initialOptions.chronologyTier || 'crux',
        world: initialOptions.world || SCOPE_TAXONOMY.entries[0]?.name || 'World',
        genre: initialOptions.genre || GENRE_TAXONOMY.entries[0]?.name || 'Science Fiction',
        era: initialOptions.era || ERA_TAXONOMY.entries[0]?.name || 'Modern'
    };

    const buildSeed = (baseSeed) =>
        `${baseSeed || 'chronicle-1'}|${context.tapestry}|${context.world}|${context.genre}|${context.era}`;

    let currentSeed = buildSeed(initialOptions.seed || 'chronicle-1');
    let plot = createHistoricalPlot({
        rank: initialOptions.rank || 'Story',
        scope: initialOptions.scope || 'World',
        name: initialOptions.title || 'Chronicle Plot',
        seed: currentSeed
    });
    plot.chronicleContext = { ...context };
    let story = weaveChronicleStory(plot, context, currentSeed);
    let chapters = story.scenes;
    let index = 0;

    function currentChapter() {
        return chapters[index];
    }

    function advance() {
        if (index < chapters.length - 1) {
            index += 1;
        }
        const chapter = currentChapter();
        bus.emit('chronicle:chapter', chapter);
        return chapter;
    }

    function generatePlot({ rank, scope, title, seed, tapestry, world, genre, era } = {}) {
        if (tapestry) context.tapestry = tapestry;
        if (world && world.trim()) context.world = world.trim();
        if (genre) context.genre = genre;
        if (era) context.era = era;

        const baseSeed = (seed && seed.trim()) || `chronicle-${Date.now()}`;
        currentSeed = buildSeed(baseSeed);
        plot = createHistoricalPlot({
            rank: rank || plot.Rank || 'Story',
            scope: scope || plot.scope || 'World',
            name: (title && title.trim()) || 'Chronicle Plot',
            seed: currentSeed
        });
        plot.chronicleContext = { ...context };
        story = weaveChronicleStory(plot, context, currentSeed);
        chapters = story.scenes;
        index = 0;
        bus.emit('chronicle:plot', plot);
        bus.emit('chronicle:chapter', currentChapter());
        return plot;
    }

    return {
        engine,
        bus,
        threads,
        currentChapter,
        advance,
        generatePlot,
        getPlot: () => plot,
        getStory: () => story,
        getContext: () => ({ ...context }),
        getTapestries,
        getGenres: () => GENRE_TAXONOMY.entries,
        getEras: () => ERA_TAXONOMY.entries,
        getWorldScopes: () => SCOPE_TAXONOMY.entries,
        getChronologyTiers: () => TAPESTRY_CHRONOLOGY_TIERS,
        getPlotRanks: () => PLOT_RANKS,
        getConflictScopes: () => SCOPE_MAX_BOONS,
        getChapters: () => [...chapters],
        getChapterIndex: () => index
    };
}

if (typeof document !== 'undefined') {
    const demo = createChronicleDemo();
    const tapestryEl = document.getElementById('tapestry-select');
    const worldEl = document.getElementById('world-name');
    const worldListEl = document.getElementById('world-datalist');
    const genreEl = document.getElementById('genre-select');
    const eraEl = document.getElementById('era-select');
    const rankEl = document.getElementById('plot-rank');
    const scopeEl = document.getElementById('conflict-scope');
    const titleEl = document.getElementById('plot-title');
    const seedEl = document.getElementById('plot-seed');
    const newSeedBtn = document.getElementById('new-seed-btn');
    const aiNarrateBtn = document.getElementById('ai-narrate-btn');
    const aiStatusEl = document.getElementById('ai-narrate-status');
    const headingEl = document.getElementById('story-heading');
    const subtitleEl = document.getElementById('story-subtitle');
    const castEl = document.getElementById('story-cast');
    const impressionsEl = document.getElementById('impressions-grid');
    const locationsEl = document.getElementById('story-locations');
    const elementsEl = document.getElementById('story-elements');
    const logEl = document.getElementById('chronicle-log');
    const aiStorySection = document.getElementById('ai-story-section');
    const aiStoryOutput = document.getElementById('ai-story-output');

    if (tapestryEl) {
        tapestryEl.innerHTML = '';
        for (const t of demo.getTapestries()) {
            const opt = document.createElement('option');
            opt.value = t.name;
            opt.textContent = t.name;
            tapestryEl.appendChild(opt);
        }
    }

    if (worldListEl) {
        worldListEl.innerHTML = '';
        for (const entry of demo.getWorldScopes()) {
            const opt = document.createElement('option');
            opt.value = entry.name;
            worldListEl.appendChild(opt);
        }
    }

    if (genreEl) {
        genreEl.innerHTML = '';
        for (const entry of demo.getGenres()) {
            const opt = document.createElement('option');
            opt.value = entry.name;
            const indent = entry.depth > 0 ? '\u00A0\u00A0'.repeat(entry.depth) + '↳ ' : '';
            opt.textContent = `${indent}${entry.name}`;
            genreEl.appendChild(opt);
        }
    }

    if (eraEl) {
        eraEl.innerHTML = '';
        for (const entry of demo.getEras()) {
            const opt = document.createElement('option');
            opt.value = entry.name;
            const indent = entry.depth > 0 ? '\u00A0\u00A0'.repeat(entry.depth) + '↳ ' : '';
            opt.textContent = `${indent}${entry.name}`;
            eraEl.appendChild(opt);
        }
    }

    if (rankEl) {
        rankEl.innerHTML = '';
        for (const rankName of Object.keys(PLOT_RANKS)) {
            const opt = document.createElement('option');
            opt.value = rankName;
            opt.textContent = rankName;
            if (rankName === 'Story') opt.selected = true;
            rankEl.appendChild(opt);
        }
    }

    if (scopeEl) {
        scopeEl.innerHTML = '';
        for (const scopeName of Object.keys(SCOPE_MAX_BOONS)) {
            const opt = document.createElement('option');
            opt.value = scopeName;
            opt.textContent = scopeName;
            if (scopeName === 'World') opt.selected = true;
            scopeEl.appendChild(opt);
        }
    }

    const renderStory = () => {
        const story = demo.getStory();
        if (headingEl) headingEl.textContent = story.title;
        if (subtitleEl) subtitleEl.textContent = story.subtitle;

        if (castEl) {
            castEl.innerHTML = '';
            for (const ch of story.characters) {
                const card = document.createElement('div');
                card.className = 'story-item';
                const head = document.createElement('div');
                head.className = 'char-head';
                const strong = document.createElement('strong');
                strong.textContent = ch.name;

                const geoTip = document.createElement('dfn');
                geoTip.className = 't13-chip t13-tip';
                geoTip.tabIndex = 0;
                geoTip.dataset.tip = `Goal: ${ch.drives.goal} · Gift: ${ch.drives.gift}`;
                geoTip.textContent = `${ch.geometry.name} · ${ch.iching.name}`;
                head.appendChild(strong);
                head.appendChild(geoTip);

                const chips = document.createElement('div');
                chips.className = 'char-chips';
                for (const s of ch.skills) {
                    const chip = document.createElement('dfn');
                    chip.className = 't13-chip skill-chip t13-tip';
                    chip.tabIndex = 0;
                    chip.dataset.tip = s.name;
                    chip.textContent = s.rawName || s.name;
                    chips.appendChild(chip);
                }
                for (const h of ch.hitches) {
                    const chip = document.createElement('dfn');
                    chip.className = 't13-chip hitch-chip t13-tip';
                    chip.tabIndex = 0;
                    chip.dataset.tip = `Bane ${h.bane}: ${h.description || h.name}`;
                    chip.textContent = h.name;
                    chips.appendChild(chip);
                }

                const details = document.createElement('details');
                details.className = 'char-details';
                const summary = document.createElement('summary');
                summary.textContent = 'Profile, Traits & Drives';
                const p = document.createElement('p');
                p.textContent = ch.motivation;
                const meta = document.createElement('div');
                meta.className = 'char-meta';
                const identityParts = [
                    `Persona: ${ch.persona.name}`,
                    `Core: ${ch.core.name}`,
                    ...(ch.significator ? [`Significator: ${ch.significator}`] : [])
                ];
                meta.textContent = `${identityParts.join(' · ')} · Traits: ${ch.adjectives.join(', ')} · Skills: ${ch.skills.map(s => s.name).join(', ')} · Hitches: ${ch.hitches.map(h => h.name).join(', ')}`;
                const drivesEl = document.createElement('div');
                drivesEl.className = 'char-meta';
                drivesEl.style.marginTop = '0.35rem';
                drivesEl.textContent = [
                    `Goal: ${ch.drives.goal}`,
                    `Gift: ${ch.drives.gift}`,
                    `Chi Gains: ${ch.drives.chi.slice(0, 2).join(' | ')}`,
                    `Yang / Yin: ${ch.drives.yang[0] || '—'} / ${ch.drives.yin[0] || '—'}`,
                    `Stressors: ${ch.drives.stress.slice(0, 2).join(' | ')}`,
                    ...(ch.iching?.unchanging ? [`Unchanging: ${ch.iching.unchanging}`] : [])
                ].join(' · ');
                const webWrap = document.createElement('div');
                webWrap.style.marginTop = '0.5rem';
                webWrap.style.display = 'flex';
                webWrap.style.justifyContent = 'center';
                webWrap.innerHTML = renderFacetWebSVG(ch.statblock, {
                    size: 220,
                    formationFacet: ch.persona.name,
                    title: `${ch.name} Facet Web`
                });
                details.appendChild(summary);
                details.appendChild(p);
                details.appendChild(meta);
                details.appendChild(drivesEl);
                details.appendChild(webWrap);

                card.appendChild(head);
                card.appendChild(chips);
                card.appendChild(details);
                castEl.appendChild(card);
            }
        }

        if (impressionsEl && story.impressionsGrid) {
            const { names, matrix } = story.impressionsGrid;
            const table = document.createElement('table');
            table.className = 'impressions-table';
            const thead = document.createElement('thead');
            const hRow = document.createElement('tr');
            const corner = document.createElement('th');
            corner.textContent = 'From \\ To';
            hRow.appendChild(corner);
            names.forEach(n => {
                const th = document.createElement('th');
                th.textContent = n.split(' ')[0];
                hRow.appendChild(th);
            });
            thead.appendChild(hRow);
            table.appendChild(thead);

            const tbody = document.createElement('tbody');
            names.forEach((rowName, i) => {
                const tr = document.createElement('tr');
                const th = document.createElement('th');
                th.textContent = rowName;
                tr.appendChild(th);
                names.forEach((_, j) => {
                    const td = document.createElement('td');
                    if (i === j) {
                        td.textContent = '—';
                        td.className = 'imp-neu';
                    } else {
                        const val = matrix?.[i]?.[j]?.Value ?? 0;
                        const sign = val > 0 ? `+${val}` : `${val}`;
                        td.textContent = `${sign} (${impressionTone(val)})`;
                        td.className = val > 0 ? 'imp-pos' : (val < 0 ? 'imp-neg' : 'imp-neu');
                    }
                    tr.appendChild(td);
                });
                tbody.appendChild(tr);
            });
            table.appendChild(tbody);
            impressionsEl.innerHTML = '';
            impressionsEl.appendChild(table);
        }

        if (locationsEl) {
            locationsEl.innerHTML = '';
            for (const loc of story.locations) {
                const card = document.createElement('div');
                card.className = 'story-item';
                const strong = document.createElement('strong');
                strong.textContent = loc.name;
                const p = document.createElement('p');
                p.textContent = loc.atmosphere;
                card.appendChild(strong);
                card.appendChild(p);
                locationsEl.appendChild(card);
            }
        }

        if (elementsEl) {
            elementsEl.innerHTML = '';
            const items = [
                { label: 'Plot Motifs', text: (story.motifs || [story.motif]).join(', ') }
            ];
            if (story.subPlots.length) {
                items.push({ label: 'Sub-Plots', text: story.subPlots.join(' · ') });
            }
            for (const item of items) {
                const card = document.createElement('div');
                card.className = 'story-item';
                const strong = document.createElement('strong');
                strong.textContent = item.label;
                const p = document.createElement('p');
                p.textContent = item.text;
                card.appendChild(strong);
                card.appendChild(p);
                elementsEl.appendChild(card);
            }
        }

        if (logEl) {
            logEl.innerHTML = '';
            let currentAct = '';
            story.scenes.forEach((scene, idx) => {
                if (scene.act && scene.act !== currentAct) {
                    currentAct = scene.act;
                    const actHeading = document.createElement('h3');
                    actHeading.className = 'act-heading';
                    actHeading.textContent = currentAct;
                    logEl.appendChild(actHeading);
                }
                const section = document.createElement('section');
                section.className = 'scene-block';
                const h3 = document.createElement('h3');
                h3.textContent = `Scene ${idx + 1}: ${scene.title}`;
                section.appendChild(h3);
                scene.summary.split('\n\n').forEach((para) => {
                    const p = document.createElement('p');
                    p.textContent = para;
                    section.appendChild(p);
                });
                logEl.appendChild(section);
            });
        }
    };

    const regenerate = () => {
        if (aiStatusEl) aiStatusEl.textContent = '';
        if (aiStorySection) aiStorySection.style.display = 'none';
        if (aiStoryOutput) aiStoryOutput.textContent = '';
        demo.generatePlot({
            tapestry: tapestryEl?.value,
            world: worldEl?.value,
            genre: genreEl?.value,
            era: eraEl?.value,
            rank: rankEl?.value,
            scope: scopeEl?.value,
            title: titleEl?.value,
            seed: seedEl?.value
        });
    };

    demo.bus.on('chronicle:plot', renderStory);
    renderStory();

    [tapestryEl, worldEl, genreEl, eraEl, rankEl, scopeEl].forEach((el) => {
        if (el) el.addEventListener('change', regenerate);
    });
    [titleEl, seedEl].forEach((el) => {
        if (el) el.addEventListener('input', regenerate);
    });
    if (newSeedBtn) {
        newSeedBtn.addEventListener('click', () => {
            if (seedEl) seedEl.value = `chronicle-${Math.random().toString(36).slice(2, 8)}`;
            regenerate();
        });
    }

    if (aiNarrateBtn) {
        aiNarrateBtn.addEventListener('click', async () => {
            let savedAi = {};
            try {
                savedAi = (JSON.parse(localStorage.getItem('T13NE_CONFIG') || '{}').ai) || {};
            } catch (e) {
                savedAi = {};
            }
            if (savedAi.provider !== 'ollama') {
                if (aiStatusEl) {
                    aiStatusEl.innerHTML = 'Local Ollama is not active. Configure it on the <a href="../index.html" style="color:#9dc1ff;">T13 Home page</a> first.';
                }
                return;
            }
            const story = demo.getStory();
            if (aiStatusEl) aiStatusEl.textContent = 'Narrating with Local Ollama...';
            aiNarrateBtn.disabled = true;
            try {
                AIService.configure(savedAi);
                const prompt = [
                    `Write a vivid ${story.scenes.length}-scene ${story.subtitle} story titled "${story.title}". Do not mention cards, rules, or game mechanics.`,
                    `Plot Motifs: ${(story.motifs || [story.motif]).join(', ')}`,
                    `Characters:\n${story.characters.map(c => [
                        `- ${c.name}`,
                        `  Persona: ${c.persona.name}${c.significator ? ` | Significator: ${c.significator}` : ''} | Traits: ${c.adjectives.join(', ')} | Style: ${c.style} | Sway: ${c.sway}`,
                        `  Goal: ${c.drives.goal}`,
                        `  Gift: ${c.drives.gift}`,
                        `  Motivation: ${c.persona.motivation}`,
                        `  Shadow: ${c.persona.shadow}`,
                        `  Collated Chi Gains: ${c.drives.chi.join('; ')}`,
                        `  Collated Yang / Yin Gains: Yang when ${c.drives.yang.join('; ')} | Yin when ${c.drives.yin.join('; ')}`,
                        `  Collated Stressors & Avoids: ${c.drives.stress.join('; ')}`,
                        `  Core (${c.core.name}): ${c.core.text}`,
                        `  I-Ching (${c.iching.name}): ${c.iching.text}${c.iching.unchanging ? ` | Unchanging Power: ${c.iching.unchanging}` : ''}`,
                        `  Skills: ${c.skills.map(s => s.name).join(', ')} | Talent: ${c.talent.name} | Power: ${c.power.name}`,
                        `  Hitches: ${c.hitches.map(h => `${h.name} (${h.tier}: ${h.description})`).join('; ')}${c.chemistry ? ' | ' + c.chemistry : ''}`
                    ].join('\n')).join('\n')}`,
                    `First Impressions Grid (directional initial attitudes, -10 to +10; show how these alter over the story):\n${story.impressionsGrid.names.map((n, i) =>
                        `- ${n} toward: ${story.impressionsGrid.names.map((m, j) => i === j ? null : `${m}: ${story.impressionsGrid.matrix[i][j].Value} (${impressionTone(story.impressionsGrid.matrix[i][j].Value)})`).filter(Boolean).join(', ')}`
                    ).join('\n')}`,
                    `Locations:\n${story.locations.map(l => `- ${l.name}: ${l.atmosphere}`).join('\n')}`,
                    `Scene Beats:\n${story.scenes.map((s, i) => `[${s.act}] Scene ${i + 1} (${s.title}): ${s.summary}`).join('\n')}`,
                    `Write engaging fiction prose with dialogue and sensory detail under Act and Scene headings.`
                ].join('\n\n');
                const prose = await AIService.generateText(prompt, { retries: 0, timeout: 180000 });
                if (!prose || prose.startsWith('[AI Error:')) {
                    if (aiStatusEl) aiStatusEl.textContent = prose || 'Ollama returned an empty response.';
                    return;
                }
                if (aiStoryOutput && aiStorySection) {
                    aiStoryOutput.textContent = prose;
                    aiStorySection.style.display = 'block';
                }
                if (aiStatusEl) aiStatusEl.textContent = `Narrated using ${savedAi.model || 'Ollama'} (shown below Scenes).`;
            } catch (err) {
                if (aiStatusEl) aiStatusEl.textContent = `Ollama narration failed: ${err.message}`;
            } finally {
                aiNarrateBtn.disabled = false;
            }
        });
    }
}
