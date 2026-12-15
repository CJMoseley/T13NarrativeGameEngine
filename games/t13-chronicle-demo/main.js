import T13NE from '../../src/t13ne/T13NE.js';
import { EventBus } from '../../src/t13ne/core/EventBus.js';
import { ThreadsSystem } from '../../src/t13ne/modules/narrative/t13ne-threads.js';

/**
 * Minimal non-racing chronicle game proof-of-concept powered by T13NE core & narrative systems.
 * Intentionally has zero imports from any wormhole-racers game code.
 */
export function createChronicleDemo() {
    const engine = T13NE;
    const bus = EventBus;
    const threads = new ThreadsSystem({ get: () => null });

    const chapters = [
        {
            id: 'ch-1',
            title: 'The Quiet Archive',
            summary: 'An archivist opens the sealed ledger of the Outer Reach.'
        },
        {
            id: 'ch-2',
            title: 'Threads of Accord',
            summary: 'Two rival houses weave a truce through shared memory.'
        },
        {
            id: 'ch-3',
            title: 'Dawn Over Meridian',
            summary: 'The chronicle closes as the new council convenes.'
        }
    ];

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

    return {
        engine,
        bus,
        threads,
        currentChapter,
        advance,
        getChapters: () => [...chapters]
    };
}

if (typeof document !== 'undefined') {
    const demo = createChronicleDemo();
    const logEl = document.getElementById('chronicle-log');
    const btn = document.getElementById('advance-btn');

    const render = (chapter) => {
        if (logEl) {
            logEl.textContent = `[${chapter.id}] ${chapter.title}\n${chapter.summary}`;
        }
    };

    demo.bus.on('chronicle:chapter', render);
    render(demo.currentChapter());

    if (btn) {
        btn.addEventListener('click', () => demo.advance());
    }
}
