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
    SCOPE_TAXONOMY
} from '../../src/t13ne/modules/codex/T13TagTaxonomy.js';
import { CARDS_DATA } from '../../src/t13ne/modules/codex/CodexData.js';
import NARRATIVE_ARCHETYPES_DATA from '../../src/t13ne/data/json/narrative/NarrativeArchetypes.json' with { type: 'json' };
import RIVALS_DATA from '../../src/t13ne/data/json/characters/rivals.json' with { type: 'json' };
import EMBODIMENT_TYPES_DATA from '../../src/t13ne/data/json/conflicts/EmbodimentTypes.json' with { type: 'json' };
import ProcGen from '../../src/t13ne/procgen/ProcGen.js';
import { T13NameGenerator } from '../../src/t13ne/modules/ai/T13NameGenerator.js';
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

function weaveChronicleStory(plot, context, seed) {
    const prng = ProcGen.create32PRNG(seed);
    const nameGen = new T13NameGenerator();
    const deck = createPlotDeck(prng);

    // 1. Canonical Side Significators (Central, Dominant, Pressed-as-Lack)
    const [centralCard, dominantCard, pressedCard] = deck.draw(3);
    const centralYarn = centralCard?.Yarn || {};
    const dominantYarn = dominantCard?.Yarn || {};
    const pressedYarn = pressedCard?.Yarn || {};

    // 2. Plot Hand (minHand..maxHand)
    const minHand = Math.max(5, plot.minHand || 7);
    const maxHand = Math.max(minHand, plot.maxHand || 26);
    const hand = deck.draw(Math.min(maxHand, minHand + 4));
    const playFromHand = () => {
        if (hand.length < minHand) {
            hand.push(...deck.draw(minHand - hand.length + 2));
        }
        return hand.shift() || centralCard;
    };

    // 3. Recurring Plot Motif
    const motif = stripHtml(centralYarn.History || centralYarn.Situation || centralYarn.Gain || 'The Broken Seal').split(/[.,(]/)[0].trim();

    // 4. Data-Driven Canonical Embodiments (Cast, Rivals, Locations)
    const makeName = (tag) =>
        `${nameGen.generateProceduralLatinName(`${seed}:${tag}:f`)} ${nameGen.generateProceduralLatinName(`${seed}:${tag}:l`)}`;

    const castCount = CAST_COUNT_BY_RANK[plot.Rank] || 4;
    const archetypePool = Array.isArray(NARRATIVE_ARCHETYPES_DATA) ? [...NARRATIVE_ARCHETYPES_DATA] : [];
    const rivalPool = Array.isArray(RIVALS_DATA) ? RIVALS_DATA : [];
    const embodimentPool = Array.isArray(EMBODIMENT_TYPES_DATA) ? EMBODIMENT_TYPES_DATA : [];

    const characters = [];
    for (let i = 0; i < castCount; i++) {
        const charCard = playFromHand();
        const yarn = charCard?.Yarn || {};
        const archIdx = archetypePool.length ? (Math.floor(prng.nextDouble() * archetypePool.length) % archetypePool.length) : -1;
        const arch = archIdx >= 0 ? archetypePool.splice(archIdx, 1)[0] : null;
        const embodiment = pickFrom(embodimentPool, prng);
        const rival = i === 1 ? pickFrom(rivalPool, prng) : null;

        const role = arch?.Type || yarn.NPC?.Archetype || 'Cast';
        const archetype = yarn.NPC?.Archetype || embodiment?.Type || 'Figure';
        const baseDesc = stripHtml(yarn.Significator?.Diegetic_Character || yarn.NPC?.Description || arch?.Description || '');
        const rivalNote = rival ? ` (${rival.Type} counterpart to ${characters[0]?.name || 'the lead'})` : '';

        characters.push({
            name: makeName(`cast:${i}`),
            role,
            archetype,
            description: `${baseDesc}${rivalNote}`.trim() || `Drawn into the events of ${context.world}.`
        });
    }

    const leadChar = characters[0];
    const opposingChar = characters[1] || leadChar;
    const thirdChar = characters[2] || leadChar;

    // 5. Data-Driven Embodied Locations
    const locCount = LOCATION_COUNT_BY_RANK[plot.Rank] || 2;
    const locations = [];
    for (let i = 0; i < locCount; i++) {
        const locCard = playFromHand();
        const yarn = locCard?.Yarn || {};
        locations.push({
            name: nameGen.generateProceduralLatinName(`${seed}:loc:${i}`),
            atmosphere: stripHtml(
                yarn.Revelations?.About_Description ||
                yarn.History_Description ||
                yarn.Yarn_Description ||
                `A notable setting within ${context.world}.`
            )
        });
    }
    const openingLoc = locations[0];
    const crucibleLoc = locations[1] || openingLoc;
    const refugeLoc = locations[2] || crucibleLoc;

    // 6. Plot Descendant & Lore
    const descendantName = plot.plotDescendants?.[0]?.name || stripHtml(centralYarn.Gain || 'The Contested Charter').split('(')[0].trim();
    const loreRumor = stripHtml(dominantYarn.Revelations?.Info_Description || centralYarn.Revelations?.Info_Description || `Whispers across ${context.world} link ${motif} to ${opposingChar.name}.`);

    // 7. Canonical 3-Act Structure (Frame -> Loom [Warp & Weft] -> Zenith)
    let structure = null;
    try {
        structure = T13NE_NarrativeWeaving.generateStandardStructure(plot);
    } catch {
        structure = null;
    }
    const loomPairs = LOOM_PAIRS_BY_RANK[plot.Rank] ?? 2;
    const subPlots = [];
    if (['Arc', 'Volume', 'Epic', 'Cycle'].includes(plot.Rank)) {
        const subCard = playFromHand();
        subPlots.push(`${thirdChar.name}'s side-thread: ${stripHtml(subCard?.Yarn?.Situation_Description || subCard?.Yarn?.Yarn_Description || 'An internal rift tests their loyalty.')}`);
    }
    if (['Volume', 'Epic', 'Cycle'].includes(plot.Rank) && characters[3]) {
        const subCard2 = playFromHand();
        subPlots.push(`${characters[3].name}'s side-thread: ${stripHtml(subCard2?.Yarn?.Hook_Description || 'Events unfold in the margins.')}`);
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
            featuredCharacters: [leadChar.name, opposingChar.name],
            summary: proseParagraphs.filter(Boolean).join('\n\n')
        });
    };

    // Act I: Frame (Hook + Initial Revelation)
    const hookCard = playFromHand();
    const revCard = playFromHand();
    addScene(
        'Act I: Frame',
        `${openingLoc.name} — ${hookCard?.Yarn?.Yarn_Name || 'The Inciting Hook'}`,
        openingLoc,
        [
            `In ${openingLoc.name}, ${leadChar.name} (${leadChar.role}) is drawn into a ${context.genre} tale set in the ${context.era} era of ${context.world}. ${openingLoc.atmosphere}`,
            stripHtml(hookCard?.Yarn?.Hook_Description || centralYarn.Significator?.Plot || `A sign of ${motif} sets the conflict in motion.`)
        ]
    );

    if (loomPairs > 0) {
        addScene(
            'Act I: Frame',
            `${refugeLoc.name} — ${revCard?.Yarn?.Yarn_Name || 'First Revelation'}`,
            refugeLoc,
            [
                `At ${refugeLoc.name}, ${thirdChar.name} brings ${leadChar.name} word of ${descendantName} and ${opposingChar.name}.`,
                stripHtml(revCard?.Yarn?.Revelations?.Info_Description || revCard?.Yarn?.Situation_Description || loreRumor)
            ]
        );
    }

    // Act II: Loom (Braided Warp & Weft pairs)
    for (let p = 1; p <= loomPairs; p++) {
        const warpCard = playFromHand();
        const weftCard = playFromHand();
        const warpLoc = locations[(p - 1) % locations.length];
        const weftLoc = locations[p % locations.length];
        const weftChar = characters[(p + 1) % characters.length];

        addScene(
            'Act II: Loom',
            `Warp ${p}: ${warpLoc.name} — ${warpCard?.Yarn?.Yarn_Name || 'Escalation'}`,
            warpLoc,
            [
                `Tension pulls ${leadChar.name} toward ${warpLoc.name}, where ${opposingChar.name} presses the issue around ${descendantName}.`,
                stripHtml(warpCard?.Yarn?.Fray_Description || warpCard?.Yarn?.Situation_Description || `The ${motif} motif resurfaces as both sides test each other's resolve.`)
            ]
        );

        addScene(
            'Act II: Loom',
            `Weft ${p}: ${weftLoc.name} — ${weftCard?.Yarn?.Yarn_Name || 'Turn & Recoil'}`,
            weftLoc,
            [
                `Away from the direct clash, ${weftChar.name} feels the cost of the struggle at ${weftLoc.name}.`,
                stripHtml(weftCard?.Yarn?.Snag_Description || weftCard?.Yarn?.Sweeping_Text || `A sudden turn forces ${leadChar.name} to adapt.`)
            ]
        );
    }

    // Act III: Zenith (Finale + Completion)
    const finaleCard = playFromHand();
    const completionCard = playFromHand();
    addScene(
        'Act III: Zenith',
        `${crucibleLoc.name} — ${finaleCard?.Yarn?.Yarn_Name || 'The Crucible'}`,
        crucibleLoc,
        [
            `All threads converge at ${crucibleLoc.name}. ${leadChar.name} and ${thirdChar.name} confront ${opposingChar.name} over ${descendantName} as ${motif} reaches its culmination.`,
            stripHtml(finaleCard?.Yarn?.Sweeping_Text || finaleCard?.Yarn?.Fray_Description || `The decisive ordeal unfolds.`)
        ]
    );

    if (loomPairs > 0) {
        addScene(
            'Act III: Zenith',
            `${openingLoc.name} — ${completionCard?.Yarn?.Yarn_Name || 'Aftermath'}`,
            openingLoc,
            [
                `As the dust settles across ${context.world}, ${leadChar.name} and ${thirdChar.name} reckon with what was won and lost.`,
                stripHtml(completionCard?.Yarn?.Solution_Description || `The chronicle closes, leaving ${motif} etched into the memory of ${context.tapestry}.`)
            ]
        );
    }

    return {
        title: plot.name,
        subtitle: `${context.tapestry} · ${context.world} · ${context.genre} · ${context.era}`,
        motif,
        descendant: descendantName,
        loreRumor,
        subPlots,
        structure,
        characters,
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
    const locationsEl = document.getElementById('story-locations');
    const elementsEl = document.getElementById('story-elements');
    const logEl = document.getElementById('chronicle-log');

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
                const strong = document.createElement('strong');
                strong.textContent = `${ch.name} — ${ch.role} (${ch.archetype})`;
                const p = document.createElement('p');
                p.textContent = ch.description;
                card.appendChild(strong);
                card.appendChild(p);
                castEl.appendChild(card);
            }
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
                { label: 'Recurring Motif', text: story.motif },
                { label: 'Key Pact / Artifact', text: story.descendant },
                { label: 'Rumor & Lore', text: story.loreRumor }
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
                    `Write a vivid ${story.scenes.length}-scene ${story.subtitle} story titled "${story.title}" following a Frame -> Loom (Warp & Weft) -> Zenith structure.`,
                    `Recurring Motif: ${story.motif}\nKey Pact/Artifact: ${story.descendant}\nLore: ${story.loreRumor}`,
                    story.subPlots.length ? `Sub-Plots:\n${story.subPlots.map(s => `- ${s}`).join('\n')}` : '',
                    `Characters:\n${story.characters.map(c => `- ${c.name} (${c.role}, ${c.archetype}): ${c.description}`).join('\n')}`,
                    `Locations:\n${story.locations.map(l => `- ${l.name}: ${l.atmosphere}`).join('\n')}`,
                    `Scene Beats:\n${story.scenes.map((s, i) => `[${s.act}] Scene ${i + 1} (${s.title}): ${s.summary}`).join('\n')}`,
                    `Write clear, engaging prose with Act and Scene headings.`
                ].filter(Boolean).join('\n\n');
                const prose = await AIService.generateText(prompt, { retries: 1 });
                if (logEl) {
                    logEl.innerHTML = '';
                    const pre = document.createElement('div');
                    pre.className = 'ai-prose';
                    pre.textContent = prose;
                    logEl.appendChild(pre);
                }
                if (aiStatusEl) aiStatusEl.textContent = `Narrated using ${savedAi.model || 'Ollama'}.`;
            } catch (err) {
                if (aiStatusEl) aiStatusEl.textContent = `Ollama narration failed: ${err.message}`;
            } finally {
                aiNarrateBtn.disabled = false;
            }
        });
    }
}
