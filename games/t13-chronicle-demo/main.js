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

/**
 * T13 Chronicle / Story Maker powered by T13NE core & narrative systems.
 * Intentionally has zero imports from any wormhole-racers game code.
 */
function getTapestries() {
    return (T13Tapestry.mystats || []).map(t => ({
        name: t.Name,
        scale: t.Scale,
        hex: t.Hex
    }));
}

function buildChapters(plot) {
    const sig = plot.significator || {};
    const sides = plot.conflict?.sides || {};
    const age = plot.socialAge?.ageType || 'Unknown Age';
    const ctx = plot.chronicleContext || {};
    const descendants = Array.isArray(plot.plotDescendants) ? plot.plotDescendants : [];

    return [
        {
            id: 'ch-1',
            title: `Opening & Significator (${plot.Rank} · ${plot.scope})`,
            summary: [
                `Title: ${plot.name}`,
                `Tapestry: ${ctx.tapestry || 'Universal'} | World / Universe: ${ctx.world || 'World'}`,
                `Genre: ${ctx.genre || '—'} | Era: ${ctx.era || '—'}`,
                `Social Age: ${age}`,
                `Significator Card: ${sig.cardKey || 'N/A'} (${sig.facet || 'Awe'})`,
                sig.historyDescription || sig.plotText || plot.description || 'A new thread opens in the chronicle.'
            ].join('\n')
        },
        {
            id: 'ch-2',
            title: `Conflict Spread (Central Total: ${plot.conflict?.centralTotal ?? '—'})`,
            summary: [
                `Dominant: ${sides.Dominant?.facet || '—'} (Boon ${sides.Dominant?.boon ?? '—'})`,
                `Pressed:  ${sides.Pressed?.facet || '—'} (Boon ${sides.Pressed?.boon ?? '—'})`,
                `Above:    ${sides.Above?.facet || '—'} (Boon ${sides.Above?.boon ?? '—'})`,
                `Below:    ${sides.Below?.facet || '—'} (Boon ${sides.Below?.boon ?? '—'})`,
                `Hand Limits: ${plot.minHand}–${plot.maxHand} cards (max ${plot.maxFacetsPerSide} facets/side, ${plot.suggestedEmbodiments} suggested embodiments)`
            ].join('\n')
        },
        {
            id: 'ch-3',
            title: `Resolution & Plot Descendants (${descendants.length})`,
            summary: descendants.length
                ? descendants.map((d, i) => `${i + 1}. ${d.name || d.type || 'Pact'} (${d.pactType || d.rank || 'Descendant'})`).join('\n')
                : 'The conflict settles as the chronicle closes.'
        }
    ];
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

    let plot = createHistoricalPlot({
        rank: initialOptions.rank || 'Story',
        scope: initialOptions.scope || 'World',
        name: initialOptions.title || 'Chronicle Plot',
        seed: buildSeed(initialOptions.seed || 'chronicle-1')
    });
    plot.chronicleContext = { ...context };
    let chapters = buildChapters(plot);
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
        plot = createHistoricalPlot({
            rank: rank || plot.Rank || 'Story',
            scope: scope || plot.scope || 'World',
            name: (title && title.trim()) || 'Chronicle Plot',
            seed: buildSeed(baseSeed)
        });
        plot.chronicleContext = { ...context };
        chapters = buildChapters(plot);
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
    const generateBtn = document.getElementById('generate-btn');
    const newSeedBtn = document.getElementById('new-seed-btn');
    const advanceBtn = document.getElementById('advance-btn');
    const summaryEl = document.getElementById('plot-summary');
    const logEl = document.getElementById('chronicle-log');

    if (tapestryEl) {
        tapestryEl.innerHTML = '';
        for (const t of demo.getTapestries()) {
            const opt = document.createElement('option');
            opt.value = t.name;
            opt.textContent = `${t.name} (Scale ${t.scale})`;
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
        for (const [rankName, meta] of Object.entries(PLOT_RANKS)) {
            const opt = document.createElement('option');
            opt.value = rankName;
            opt.textContent = `${rankName} (Chi ${meta.chi}, Hand ${meta.minHand}–${meta.maxHand})`;
            if (rankName === 'Story') opt.selected = true;
            rankEl.appendChild(opt);
        }
    }

    if (scopeEl) {
        scopeEl.innerHTML = '';
        for (const [scopeName, boon] of Object.entries(SCOPE_MAX_BOONS)) {
            const opt = document.createElement('option');
            opt.value = scopeName;
            opt.textContent = `${scopeName} (Base Boon ${boon})`;
            if (scopeName === 'World') opt.selected = true;
            scopeEl.appendChild(opt);
        }
    }

    const renderPlotSummary = (plot) => {
        if (!summaryEl || !plot) return;
        const sides = plot.conflict?.sides || {};
        const ctx = plot.chronicleContext || {};
        summaryEl.textContent = [
            `Plot: ${plot.name} [${plot.Rank} · ${plot.scope}]`,
            `Tapestry: ${ctx.tapestry || 'Universal'} | World: ${ctx.world || 'World'} | Genre: ${ctx.genre || '—'} | Era: ${ctx.era || '—'}`,
            `Social Age: ${plot.socialAge?.ageType || 'Unknown'} | Significator: ${plot.significator?.cardKey || 'N/A'} (${plot.significator?.facet || 'Awe'})`,
            `Conflict Spread: Dominant ${sides.Dominant?.boon ?? '—'} > Pressed ${sides.Pressed?.boon ?? '—'} (Above ${sides.Above?.boon ?? '—'} / Below ${sides.Below?.boon ?? '—'})`
        ].join('\n');
    };

    const renderChapter = (chapter) => {
        if (logEl && chapter) {
            const total = demo.getChapters().length;
            const pos = demo.getChapterIndex() + 1;
            logEl.textContent = `[${chapter.id} · ${pos}/${total}] ${chapter.title}\n\n${chapter.summary}`;
        }
        if (advanceBtn) {
            const atEnd = demo.getChapterIndex() >= demo.getChapters().length - 1;
            advanceBtn.disabled = atEnd;
            advanceBtn.textContent = atEnd ? 'Chronicle Complete' : 'Advance Chronicle';
        }
    };

    const regenerate = () => {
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

    demo.bus.on('chronicle:plot', renderPlotSummary);
    demo.bus.on('chronicle:chapter', renderChapter);

    renderPlotSummary(demo.getPlot());
    renderChapter(demo.currentChapter());

    if (generateBtn) generateBtn.addEventListener('click', regenerate);
    [tapestryEl, worldEl, genreEl, eraEl, rankEl, scopeEl].forEach((el) => {
        if (el) el.addEventListener('change', regenerate);
    });
    if (newSeedBtn) {
        newSeedBtn.addEventListener('click', () => {
            if (seedEl) seedEl.value = `chronicle-${Math.random().toString(36).slice(2, 8)}`;
            regenerate();
        });
    }
    if (advanceBtn) {
        advanceBtn.addEventListener('click', () => demo.advance());
    }
}
