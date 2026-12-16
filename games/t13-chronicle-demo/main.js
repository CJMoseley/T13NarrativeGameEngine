import T13NE from '../../src/t13ne/T13NE.js';
import { EventBus } from '../../src/t13ne/core/EventBus.js';
import { ThreadsSystem } from '../../src/t13ne/modules/narrative/t13ne-threads.js';
import {
    PLOT_RANKS,
    SCOPE_MAX_BOONS,
    createHistoricalPlot
} from '../../src/t13ne/modules/narrative/T13HistoricalPlots.js';

/**
 * T13 Chronicle / Story Maker powered by T13NE core & narrative systems.
 * Intentionally has zero imports from any wormhole-racers game code.
 */
function buildChapters(plot) {
    const sig = plot.significator || {};
    const sides = plot.conflict?.sides || {};
    const age = plot.socialAge?.ageType || 'Unknown Age';
    const descendants = Array.isArray(plot.plotDescendants) ? plot.plotDescendants : [];

    return [
        {
            id: 'ch-1',
            title: `Opening & Significator (${plot.Rank} · ${plot.scope})`,
            summary: [
                `Title: ${plot.name}`,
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

    let plot = createHistoricalPlot({
        rank: initialOptions.rank || 'Story',
        scope: initialOptions.scope || 'World',
        name: initialOptions.title || 'Chronicle Plot',
        seed: initialOptions.seed || 'chronicle-1'
    });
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

    function generatePlot({ rank, scope, title, seed } = {}) {
        plot = createHistoricalPlot({
            rank: rank || plot.Rank || 'Story',
            scope: scope || plot.scope || 'World',
            name: (title && title.trim()) || 'Chronicle Plot',
            seed: (seed && seed.trim()) || `chronicle-${Date.now()}`
        });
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
        getPlotRanks: () => PLOT_RANKS,
        getConflictScopes: () => SCOPE_MAX_BOONS,
        getChapters: () => [...chapters],
        getChapterIndex: () => index
    };
}

if (typeof document !== 'undefined') {
    const demo = createChronicleDemo();
    const rankEl = document.getElementById('plot-rank');
    const scopeEl = document.getElementById('conflict-scope');
    const titleEl = document.getElementById('plot-title');
    const seedEl = document.getElementById('plot-seed');
    const generateBtn = document.getElementById('generate-btn');
    const newSeedBtn = document.getElementById('new-seed-btn');
    const advanceBtn = document.getElementById('advance-btn');
    const summaryEl = document.getElementById('plot-summary');
    const logEl = document.getElementById('chronicle-log');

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
        summaryEl.textContent = [
            `Plot: ${plot.name} [${plot.Rank} · ${plot.scope}]`,
            `Seed: ${plot.seed} | Social Age: ${plot.socialAge?.ageType || 'Unknown'}`,
            `Significator: ${plot.significator?.cardKey || 'N/A'} (${plot.significator?.facet || 'Awe'})`,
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
    if (rankEl) rankEl.addEventListener('change', regenerate);
    if (scopeEl) scopeEl.addEventListener('change', regenerate);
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
