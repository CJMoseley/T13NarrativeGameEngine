import T13NE from '../../src/t13ne/T13NE.js';
import { EventBus } from '../../src/t13ne/core/EventBus.js';
import { ThreadsSystem } from '../../src/t13ne/modules/narrative/t13ne-threads.js';
import {
    PLOT_RANKS,
    SCOPE_MAX_BOONS,
    createHistoricalPlot
} from '../../src/t13ne/modules/narrative/T13HistoricalPlots.js';
import T13Tapestry, { TAPESTRY_CHRONOLOGY_TIERS } from '../../src/t13ne/modules/world/T13Tapestry.js';
import {
    GENRE_TAXONOMY,
    ERA_TAXONOMY,
    SCOPE_TAXONOMY
} from '../../src/t13ne/modules/codex/T13TagTaxonomy.js';
import { CARDS_DATA } from '../../src/t13ne/modules/codex/CodexData.js';
import ProcGen from '../../src/t13ne/procgen/ProcGen.js';
import { T13NameGenerator } from '../../src/t13ne/modules/ai/T13NameGenerator.js';
import AIService from '../../src/t13ne/modules/ai/AIService.js';

const SCENE_COUNTS_BY_RANK = {
    Scene: 1,
    Act: 3,
    'Sub-Plot': 3,
    Story: 4,
    Chapter: 4,
    Arc: 5,
    Volume: 5,
    Epic: 6,
    Cycle: 6
};

const CAST_ROLES = ['Protagonist', 'Antagonist', 'Confidante', 'Rival', 'Patron'];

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

function drawDistinctYarnCards(count, prng) {
    const pool = (CARDS_DATA || []).filter(c => c && c.Yarn);
    if (!pool.length) return [];
    const chosen = [];
    const used = new Set();
    let guard = 0;
    while (chosen.length < count && guard < pool.length * 3) {
        guard += 1;
        const idx = Math.floor(prng.nextDouble() * pool.length) % pool.length;
        if (!used.has(idx) || used.size >= pool.length) {
            used.add(idx);
            chosen.push(pool[idx]);
        }
    }
    return chosen;
}

function buildStory(plot, context, seed) {
    const prng = ProcGen.create32PRNG(seed);
    const nameGen = new T13NameGenerator();
    const sceneCount = SCENE_COUNTS_BY_RANK[plot.Rank] || 4;
    const castCount = Math.min(5, Math.max(3, sceneCount));
    const locationCount = Math.min(3, Math.max(2, Math.ceil(sceneCount / 2)));

    const cards = drawDistinctYarnCards(castCount + locationCount + sceneCount, prng);
    const castCards = cards.slice(0, castCount);
    const locCards = cards.slice(castCount, castCount + locationCount);
    const sceneCards = cards.slice(castCount + locationCount);

    const characters = castCards.map((card, i) => {
        const first = nameGen.generateProceduralLatinName(`${seed}:char-first:${i}`);
        const last = nameGen.generateProceduralLatinName(`${seed}:char-last:${i}`);
        const npc = card.Yarn?.NPC || {};
        const diegetic = stripHtml(card.Yarn?.Significator?.Diegetic_Character || npc.Description || '');
        return {
            name: `${first} ${last}`,
            role: CAST_ROLES[i] || 'Supporting',
            archetype: npc.Archetype || card.Yarn?.Yarn_Name || 'Wanderer',
            description: diegetic || 'A figure drawn into the unfolding events.'
        };
    });

    const locations = locCards.map((card, i) => {
        const name = nameGen.generateProceduralLatinName(`${seed}:loc:${i}`);
        const atmosphere = stripHtml(
            card.Yarn?.Revelations?.About_Description ||
            card.Yarn?.History_Description ||
            card.Yarn?.Yarn_Description ||
            ''
        );
        return {
            name,
            atmosphere: atmosphere || `A notable setting within ${context.world}.`
        };
    });

    const lead = characters[0];
    const rival = characters[1] || lead;
    const ally = characters[2] || lead;

    const scenes = sceneCards.map((card, i) => {
        const loc = locations[i % locations.length];
        const yarn = card.Yarn || {};
        const beatTheme = yarn.Yarn_Name || `Chapter ${i + 1}`;
        const hookText = stripHtml(yarn.Hook_Description || yarn.Yarn_Description || '');
        const situationText = stripHtml(yarn.Situation_Description || '');
        const frayText = stripHtml(yarn.Fray_Description || '');
        const snagText = stripHtml(yarn.Snag_Description || '');
        const sweepText = stripHtml(yarn.Sweeping_Text || '');
        const solutionText = stripHtml(yarn.Solution_Description || '');

        let paragraphs;
        if (i === 0) {
            paragraphs = [
                `In ${loc.name}, ${lead.name} (${lead.role}, ${lead.archetype}) steps into a ${context.genre} tale set during the ${context.era} era of ${context.world}. ${loc.atmosphere}`,
                hookText || situationText || `Word spreads of ${beatTheme}, drawing ${rival.name} into motion.`
            ];
        } else if (i === sceneCount - 1) {
            paragraphs = [
                `The threads converge at ${loc.name}, where ${lead.name}, ${ally.name}, and ${rival.name} face the consequences of ${beatTheme}.`,
                sweepText || solutionText || snagText || `At last, the struggle across ${context.world} reaches its turning point.`
            ];
        } else {
            paragraphs = [
                `At ${loc.name}, ${lead.name} and ${ally.name} confront ${rival.name} amid rising tension.`,
                [situationText, frayText, snagText].filter(Boolean).slice(0, 2).join(' ') || `Events around ${beatTheme} complicate their path.`
            ];
        }

        return {
            id: `ch-${i + 1}`,
            title: `${loc.name} — ${beatTheme}`,
            location: loc.name,
            featuredCharacters: [lead.name, rival.name],
            summary: paragraphs.join('\n\n')
        };
    });

    return {
        title: plot.name,
        subtitle: `${context.tapestry} · ${context.world} · ${context.genre} · ${context.era}`,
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
    let story = buildStory(plot, context, currentSeed);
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
        story = buildStory(plot, context, currentSeed);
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

        if (logEl) {
            logEl.innerHTML = '';
            story.scenes.forEach((scene, idx) => {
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
                    `Write a vivid ${story.scenes.length}-scene ${story.subtitle} story titled "${story.title}".`,
                    `Characters:\n${story.characters.map(c => `- ${c.name} (${c.role}, ${c.archetype}): ${c.description}`).join('\n')}`,
                    `Locations:\n${story.locations.map(l => `- ${l.name}: ${l.atmosphere}`).join('\n')}`,
                    `Scene Beats:\n${story.scenes.map((s, i) => `Scene ${i + 1} (${s.title}): ${s.summary}`).join('\n')}`,
                    `Write clear, engaging prose with Scene headings.`
                ].join('\n\n');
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
