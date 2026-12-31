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
import T13Geometry from '../../src/t13ne/modules/world/t13ne-geometry.js';
import NAME_SOUNDS from '../../src/t13ne/data/json/naming/nameSounds.json' with { type: 'json' };
import CURATED_SKILLS_DATA from '../../src/t13ne/data/json/annexes/curated_skills.json' with { type: 'json' };
import ProcGen from '../../src/t13ne/procgen/ProcGen.js';
import {
    createCharacter,
    createGuidedCharacterSession,
    T13CharacterSpinner,
    buildGameCast
} from '../../src/t13ne/modules/characters/T13CharacterCreator.js';
import AIService from '../../src/t13ne/modules/ai/AIService.js';
import T13PatternRegistry from '../../src/t13ne/core/T13PatternRegistry.js';
import { buildModePrompt, formatChronicleOutput } from '../../src/t13ne/modules/narrative/T13ChronicleFormatter.js';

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

function weaveChronicleStory(plot, context, seed, castConfig = {}) {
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

    const allSkills = Array.isArray(CURATED_SKILLS_DATA) ? CURATED_SKILLS_DATA : [];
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

    // 2. Build real T13 Characters via T13CharacterCreator
    const castCount = CAST_COUNT_BY_RANK[plot.Rank] || 4;
    const modelProfile = castConfig.modelProfile || 'Mixed';
    const isExtraProfile = modelProfile.startsWith('Extra:');
    const defaultModel = isExtraProfile ? 'Extra' : modelProfile;
    const defaultSubtype = isExtraProfile ? modelProfile.split(':')[1] : 'Cast';
    const castMode = castConfig.mode || 'random';

    let characters = [];
    if (castMode === 'specified' && Array.isArray(castConfig.specifiedSpecs) && castConfig.specifiedSpecs.length > 0) {
        if (castConfig.useSpinner !== false) {
            const spinner = new T13CharacterSpinner({
                entries: castConfig.specifiedSpecs,
                seed: `${seed}-spinner`,
                defaultContext: { genre: context.genre, era: context.era, world: context.world }
            });
            characters = buildGameCast({
                count: castCount,
                mode: 'specified',
                defaultModel,
                defaultSubtype,
                seed,
                context,
                spinner,
                rollMonsterByGenre: true,
                ...(plot.conflictFacets ? { plotConflictFacets: plot.conflictFacets } : {})
            });
        } else {
            characters = buildGameCast({
                count: castCount,
                mode: 'specified',
                defaultModel,
                defaultSubtype,
                seed,
                context,
                authoredSpecs: castConfig.specifiedSpecs,
                rollMonsterByGenre: true,
                ...(plot.conflictFacets ? { plotConflictFacets: plot.conflictFacets } : {})
            });
        }
    } else if (castMode === 'guided' && Array.isArray(castConfig.guidedQueue) && castConfig.guidedQueue.length > 0) {
        characters = [...castConfig.guidedQueue.slice(0, castCount)];
        if (characters.length < castCount) {
            const filler = buildGameCast({
                count: castCount - characters.length,
                mode: 'random',
                defaultModel,
                defaultSubtype,
                seed: `${seed}-guided-fill`,
                context,
                rollMonsterByGenre: true,
                ...(plot.conflictFacets ? { plotConflictFacets: plot.conflictFacets } : {})
            });
            characters.push(...filler);
        }
    } else {
        characters = buildGameCast({
            count: castCount,
            mode: castMode === 'procedural' ? 'procedural' : 'random',
            defaultModel,
            defaultSubtype,
            seed,
            context,
            rollMonsterByGenre: true,
            ...(plot.conflictFacets ? { plotConflictFacets: plot.conflictFacets } : {})
        });
    }

    const lead = characters[0];
    const rival = characters[1] || lead;
    if (characters[1] && !characters[1].rival) {
        characters[1].rival = { name: 'Rival', role: 'Antagonist' };
    }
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

    function generatePlot({ rank, scope, title, seed, tapestry, world, genre, era, castConfig } = {}) {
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
        story = weaveChronicleStory(plot, context, currentSeed, castConfig);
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

                const badge = document.createElement('div');
                badge.className = 'char-badge';
                const modelLabel = ch.model === 'Extra' && ch.subtype ? `${ch.model} / ${ch.subtype}` : (ch.model || 'Detailed');
                const badgeParts = [
                    modelLabel,
                    ch.ageCategory || 'Adult',
                    ch.experienceTier || 'Fresh',
                    `${ch.proficiencyDice ?? 2}d`
                ];
                if (ch.scale && ch.scale !== 0) badgeParts.push(`Scale ${ch.scale > 0 ? '+' : ''}${ch.scale}`);
                badge.textContent = badgeParts.join(' · ');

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
                if (ch.isMonster && ch.monster) {
                    const chip = document.createElement('dfn');
                    chip.className = 't13-chip monster-chip t13-tip';
                    chip.tabIndex = 0;
                    chip.dataset.tip = `Monster (${ch.monster.tier})`;
                    chip.textContent = `Monster: ${ch.monster.tier} (${ch.monster.isHuman ? 'Human' : 'Non-Human'}) · ${ch.monster.monsterFacets.join(', ')}`;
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

                const extraParts = [];
                if (ch.masterAnnex) extraParts.push(`Master Annex: ${ch.masterAnnex.name || ch.masterAnnex}`);
                if (Array.isArray(ch.talents) && ch.talents.length > 0) extraParts.push(`Talents: ${ch.talents.map(t => t.name || t).join(', ')}`);
                if (Array.isArray(ch.powers) && ch.powers.length > 0) extraParts.push(`Powers: ${ch.powers.map(pw => pw.name || pw).join(', ')}`);
                if (Array.isArray(ch.alternates) && ch.alternates.length > 0) extraParts.push(`Alternates (${ch.alternates.length}): ${ch.alternates.map(a => a.name || a.type || 'Alt').join(', ')}`);
                if (extraParts.length > 0) {
                    const extrasEl = document.createElement('div');
                    extrasEl.className = 'char-meta';
                    extrasEl.style.marginTop = '0.35rem';
                    extrasEl.textContent = extraParts.join(' · ');
                    details.appendChild(extrasEl);
                }

                details.appendChild(webWrap);

                card.appendChild(head);
                card.appendChild(badge);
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

    const castModeEl = document.getElementById('cast-mode-select');
    const castModelEl = document.getElementById('cast-model-select');
    const guidedBoxEl = document.getElementById('guided-creator-box');
    const guidedStepTitleEl = document.getElementById('guided-step-title');
    const guidedRuleBoxEl = document.getElementById('guided-rule-box');
    const guidedOptionSelectEl = document.getElementById('guided-option-select');
    const guidedNameInputEl = document.getElementById('guided-name-input');
    const guidedRandBtn = document.getElementById('guided-rand-btn');
    const guidedPrevBtn = document.getElementById('guided-prev-btn');
    const guidedNextBtn = document.getElementById('guided-next-btn');
    const guidedCopyPromptBtn = document.getElementById('guided-copy-prompt-btn');
    const guidedAddBtn = document.getElementById('guided-add-btn');
    const guidedClearBtn = document.getElementById('guided-clear-btn');
    const guidedQueueListEl = document.getElementById('guided-queue-list');
    const specifiedBoxEl = document.getElementById('specified-creator-box');
    const specifiedJsonEl = document.getElementById('specified-cast-json');
    const useSpinnerEl = document.getElementById('use-cast-spinner');
    const loadExampleSpinnerBtn = document.getElementById('load-example-spinner-btn');
    const applyCastBtn = document.getElementById('apply-cast-btn');

    const guidedQueue = [];
    let guidedSession = createGuidedCharacterSession({
        seed: seedEl?.value || 'chronicle-1',
        genre: genreEl?.value || 'General',
        era: eraEl?.value || 'Contemporary',
        world: worldEl?.value || ''
    });

    const renderGuidedStep = () => {
        if (!guidedSession) return;
        const step = guidedSession.getCurrentStep();
        if (guidedStepTitleEl) guidedStepTitleEl.textContent = step.title;
        if (guidedRuleBoxEl) guidedRuleBoxEl.textContent = step.ruleExplanation || step.question || '';
        const isNameStep = step.id === 'name';
        if (guidedOptionSelectEl) {
            guidedOptionSelectEl.style.display = isNameStep ? 'none' : 'block';
            guidedOptionSelectEl.innerHTML = '';
            for (const opt of step.options || []) {
                const o = document.createElement('option');
                o.value = opt.value;
                o.textContent = opt.summary ? `${opt.label} — ${opt.summary}` : opt.label;
                if (String(opt.value) === String(step.value)) o.selected = true;
                guidedOptionSelectEl.appendChild(o);
            }
        }
        if (guidedNameInputEl) {
            guidedNameInputEl.style.display = isNameStep ? 'block' : 'none';
            if (isNameStep) guidedNameInputEl.value = step.value || '';
        }
        if (guidedQueueListEl) {
            guidedQueueListEl.textContent = guidedQueue.length > 0
                ? `Queued Guided Cast (${guidedQueue.length}): ${guidedQueue.map(c => c.name).join(', ')}`
                : 'No guided characters queued yet.';
        }
    };

    const syncCreatorModeUI = () => {
        const mode = castModeEl?.value || 'random';
        if (guidedBoxEl) guidedBoxEl.style.display = mode === 'guided' ? 'block' : 'none';
        if (specifiedBoxEl) specifiedBoxEl.style.display = mode === 'specified' ? 'block' : 'none';
        if (mode === 'guided') renderGuidedStep();
    };

    const getCastConfig = () => {
        let specifiedSpecs = [];
        if (specifiedJsonEl && specifiedJsonEl.value.trim()) {
            try {
                const parsed = JSON.parse(specifiedJsonEl.value);
                if (Array.isArray(parsed)) specifiedSpecs = parsed;
            } catch {
                specifiedSpecs = [];
            }
        }
        return {
            mode: castModeEl?.value || 'random',
            modelProfile: castModelEl?.value || 'Mixed',
            guidedQueue,
            specifiedSpecs,
            useSpinner: useSpinnerEl ? useSpinnerEl.checked : true
        };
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
            seed: seedEl?.value,
            castConfig: getCastConfig()
        });
    };

    if (castModeEl) {
        castModeEl.addEventListener('change', () => {
            syncCreatorModeUI();
            regenerate();
        });
    }
    if (castModelEl) {
        castModelEl.addEventListener('change', regenerate);
    }
    if (guidedOptionSelectEl) {
        guidedOptionSelectEl.addEventListener('change', () => {
            const step = guidedSession.getCurrentStep();
            guidedSession.setChoice(step.id, guidedOptionSelectEl.value);
            renderGuidedStep();
        });
    }
    if (guidedNameInputEl) {
        guidedNameInputEl.addEventListener('input', () => {
            guidedSession.setChoice('name', guidedNameInputEl.value);
        });
    }
    if (guidedRandBtn) {
        guidedRandBtn.addEventListener('click', () => {
            const step = guidedSession.getCurrentStep();
            if (step.options && step.options.length > 0) {
                const pick = step.options[Math.floor(Math.random() * step.options.length)];
                guidedSession.setChoice(step.id, pick.value);
                renderGuidedStep();
            }
        });
    }
    if (guidedPrevBtn) {
        guidedPrevBtn.addEventListener('click', () => {
            guidedSession.prevStep();
            renderGuidedStep();
        });
    }
    if (guidedNextBtn) {
        guidedNextBtn.addEventListener('click', () => {
            guidedSession.nextStep();
            renderGuidedStep();
        });
    }
    if (guidedCopyPromptBtn) {
        guidedCopyPromptBtn.addEventListener('click', async () => {
            const promptText = guidedSession.exportPromptContext();
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(promptText).catch(() => {});
            }
            if (guidedQueueListEl) guidedQueueListEl.textContent = 'Copied AI Rule Prompt to clipboard.';
        });
    }
    if (guidedAddBtn) {
        guidedAddBtn.addEventListener('click', () => {
            guidedQueue.push(guidedSession.build());
            guidedSession = createGuidedCharacterSession({
                seed: `${seedEl?.value || 'chronicle'}-g-${guidedQueue.length}`,
                genre: genreEl?.value || 'General',
                era: eraEl?.value || 'Contemporary',
                world: worldEl?.value || ''
            });
            renderGuidedStep();
            regenerate();
        });
    }
    if (guidedClearBtn) {
        guidedClearBtn.addEventListener('click', () => {
            guidedQueue.length = 0;
            renderGuidedStep();
            regenerate();
        });
    }
    if (loadExampleSpinnerBtn) {
        loadExampleSpinnerBtn.addEventListener('click', () => {
            if (specifiedJsonEl) {
                specifiedJsonEl.value = JSON.stringify([
                    { label: 'Veteran Investigator', weight: 3, spec: { model: 'Detailed', pcType: 'Hero', ageCategory: 'Middle-Aged', experienceTier: 'Experienced', personaFacet: 'Awe', coreFacet: 'Craft' } },
                    { label: 'Archivist Ally', weight: 2, spec: { model: 'Archetype', ageCategory: 'Senior', experienceTier: 'Veteran', personaFacet: 'Intellect', coreFacet: 'Lore' } },
                    { label: 'Street Informant', weight: 2, spec: { model: 'Extra', subtype: 'Cast', ageCategory: 'Young', experienceTier: 'Fresh' } },
                    { label: 'Shadow Vex', weight: 1, spec: { model: 'Extra', subtype: 'Vex', experienceTier: 'Experienced' } }
                ], null, 2);
            }
        });
    }
    if (applyCastBtn) {
        applyCastBtn.addEventListener('click', regenerate);
    }
    syncCreatorModeUI();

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

    const graceEffortEl = document.getElementById('grace-thinking-effort');
    const gracePatternEl = document.getElementById('grace-thought-pattern');
    const graceTempEl = document.getElementById('grace-temperature');
    const graceTempValEl = document.getElementById('grace-temperature-val');
    const graceMarkovEl = document.getElementById('grace-markov-cap');
    const graceMarkovValEl = document.getElementById('grace-markov-cap-val');
    const graceMisfireEl = document.getElementById('grace-misfire-prob');
    const graceMisfireValEl = document.getElementById('grace-misfire-prob-val');
    if (graceTempEl && graceTempValEl) {
        graceTempEl.addEventListener('input', () => {
            graceTempValEl.textContent = Number(graceTempEl.value).toFixed(2);
        });
    }
    if (graceMarkovEl && graceMarkovValEl) {
        graceMarkovEl.addEventListener('input', () => {
            graceMarkovValEl.textContent = `${graceMarkovEl.value}%`;
        });
    }
    if (graceMisfireEl && graceMisfireValEl) {
        graceMisfireEl.addEventListener('input', () => {
            graceMisfireValEl.textContent = `${(Number(graceMisfireEl.value) * 0.0001).toFixed(4)}%`;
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
            const effectiveProvider = (!savedAi.provider || savedAi.provider === 'mock') ? 'grace' : savedAi.provider;
            if (effectiveProvider !== 'ollama' && effectiveProvider !== 'grace') {
                if (aiStatusEl) {
                    aiStatusEl.innerHTML = 'No local AI is active. Configure <strong>T13-GRACE (Local Native)</strong> or <strong>Local Ollama</strong> on the <a href="../index.html" style="color:#9dc1ff;">T13 Home page</a> first.';
                }
                return;
            }
            const story = demo.getStory();
            const outputModeEl = document.getElementById('chronicle-output-mode');
            const outputMode = outputModeEl?.value || 'novelization';
            const graceTemperature = Number(graceTempEl?.value ?? 0.45);
            const graceThinkingEffort = graceEffortEl?.value || 'medium';
            const graceThoughtPattern = gracePatternEl?.value || 'linear';
            const graceMarkovCap = Number(graceMarkovEl?.value ?? 50) / 100;
            const graceMisfireProb = Number(graceMisfireEl?.value ?? 1) * 1e-6;
            const isGrace = effectiveProvider === 'grace';
            if (aiStatusEl) {
                aiStatusEl.textContent = isGrace
                    ? 'Narrating scene beats with T13-GRACE (Local Native)...'
                    : 'Narrating with Local Ollama...';
            }
            aiNarrateBtn.disabled = true;
            try {
                AIService.configure({ ...savedAi, provider: effectiveProvider });
                let prose = '';
                if (isGrace) {
                    const slug = String(story.title || 'story').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'story';
                    const profileId = `game_player_chronicle_${slug}`;
                    try {
                        await AIService.establishGraceState({
                            profileId,
                            mode: 'game_player',
                            game: story.title,
                            genre: story.genre || 'General',
                            era: story.era || 'Contemporary',
                            tags: story.motifs || (story.motif ? [story.motif] : []),
                            extraContext: story.characters.map(c => `${c.name} (${c.persona.name})`).join(', '),
                            reset: true
                        });
                    } catch {
                        // Proceed with stateless generation if state prefill fails
                    }
                    const patternRegistry = new T13PatternRegistry({
                        defaultTapestry: slug,
                        aiService: AIService
                    });
                    const characterPatterns = new Map();
                    for (const c of story.characters) {
                        const pattern = patternRegistry.registerPattern({
                            kind: 'npc',
                            tapestry: slug,
                            displayName: c.name,
                            summary: `${c.persona.name}: ${c.drives.goal}`,
                            tags: c.adjectives || []
                        });
                        characterPatterns.set(c.name, pattern);
                        try {
                            await patternRegistry.hydrateGraceBrain(pattern.t13ngeId, {
                                genre: story.genre || 'General',
                                era: story.era || 'Contemporary',
                                packIfMissing: true
                            });
                        } catch {
                            // Optional NPC packet packing
                        }
                    }
                    const sceneTexts = [];
                    for (let i = 0; i < story.scenes.length; i++) {
                        const s = story.scenes[i];
                        const leadChar = story.characters[i % Math.max(1, story.characters.length)];
                        const leadPattern = leadChar ? characterPatterns.get(leadChar.name) : null;
                        const beatPrompt = buildModePrompt(outputMode, story, s, {
                            narratorName: leadChar?.name
                        });
                        const out = leadPattern
                            ? await patternRegistry.hotswapSpeak(leadPattern.t13ngeId, beatPrompt, {
                                maxTokens: 56,
                                temperature: graceTemperature,
                                thinkingEffort: graceThinkingEffort,
                                thoughtPattern: graceThoughtPattern,
                                markovCap: graceMarkovCap,
                                misfireProb: graceMisfireProb,
                                timeout: 30000,
                                profileId,
                                persistTurn: true
                            })
                            : await AIService.generateGraceFull(beatPrompt, {
                                maxTokens: 56,
                                temperature: graceTemperature,
                                thinkingEffort: graceThinkingEffort,
                                thoughtPattern: graceThoughtPattern,
                                markovCap: graceMarkovCap,
                                misfireProb: graceMisfireProb,
                                retries: 0,
                                timeout: 30000,
                                profileId,
                                persistTurn: true
                            });
                        sceneTexts.push(out?.text || '');
                    }
                    prose = formatChronicleOutput(outputMode, story, sceneTexts, {
                        narratorName: story.characters?.[0]?.name
                    });
                } else {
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
                            `  Skills: ${c.skills.map(s => s.name).join(', ')}`,
                            `  Hitches: ${c.hitches.map(h => `${h.name} (${h.tier}: ${h.description})`).join('; ')}${c.chemistry ? ' | ' + c.chemistry : ''}`
                        ].join('\n')).join('\n')}`,
                        `First Impressions Grid (directional initial attitudes, -10 to +10; show how these alter over the story):\n${story.impressionsGrid.names.map((n, i) =>
                            `- ${n} toward: ${story.impressionsGrid.names.map((m, j) => i === j ? null : `${m}: ${story.impressionsGrid.matrix[i][j].Value} (${impressionTone(story.impressionsGrid.matrix[i][j].Value)})`).filter(Boolean).join(', ')}`
                        ).join('\n')}`,
                        `Locations:\n${story.locations.map(l => `- ${l.name}: ${l.atmosphere}`).join('\n')}`,
                        `Scene Beats:\n${story.scenes.map((s, i) => `[${s.act}] Scene ${i + 1} (${s.title}): ${s.summary}`).join('\n')}`,
                        `Write engaging fiction prose with dialogue and sensory detail under Act and Scene headings.`
                    ].join('\n\n');
                    prose = await AIService.generateText(prompt, { retries: 0, timeout: 180000 });
                }
                if (!prose || prose.startsWith('[AI Error:')) {
                    if (aiStatusEl) aiStatusEl.textContent = prose || `${isGrace ? 'T13-GRACE' : 'Ollama'} returned an empty response.`;
                    return;
                }
                if (aiStoryOutput && aiStorySection) {
                    aiStoryOutput.textContent = prose;
                    aiStorySection.style.display = 'block';
                }
                if (aiStatusEl) aiStatusEl.textContent = `Narrated using ${isGrace ? 'T13-GRACE (Local Native)' : (savedAi.model || 'Ollama')} (shown below Scenes).`;
            } catch (err) {
                if (aiStatusEl) aiStatusEl.textContent = `${isGrace ? 'T13-GRACE' : 'Ollama'} narration failed: ${err.message}`;
            } finally {
                aiNarrateBtn.disabled = false;
            }
        });
    }
}
