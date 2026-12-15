import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createChronicleDemo } from '../games/t13-chronicle-demo/main.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const demoDir = path.join(repoRoot, 'games', 't13-chronicle-demo');

test('Stage 17.1: games/t13-chronicle-demo exists with valid HTML and JS entry points', () => {
    const indexPath = path.join(demoDir, 'index.html');
    const mainPath = path.join(demoDir, 'main.js');

    assert.ok(fs.existsSync(indexPath), 'index.html should exist');
    assert.ok(fs.existsSync(mainPath), 'main.js should exist');

    const html = fs.readFileSync(indexPath, 'utf8');
    assert.match(html, /<script\s+type="module"\s+src="\.\/main\.js"><\/script>/);
});

test('Stage 17.2: t13-chronicle-demo uses T13NE core/narrative systems and has zero wormhole-racers imports', () => {
    const mainPath = path.join(demoDir, 'main.js');
    const source = fs.readFileSync(mainPath, 'utf8');

    assert.match(source, /src\/t13ne\/T13NE\.js/);
    assert.match(source, /src\/t13ne\/core\/EventBus\.js/);
    assert.match(source, /src\/t13ne\/modules\/narrative\/t13ne-threads\.js/);

    const importLines = source
        .split(/\r?\n/)
        .filter((line) => /^\s*import\b/.test(line));
    for (const line of importLines) {
        assert.ok(
            !line.includes('wormhole-racers'),
            `Expected no wormhole-racers import, found: ${line}`
        );
    }
});

test('Stage 17.2: createChronicleDemo runs non-racing narrative progression via T13NE', () => {
    const demo = createChronicleDemo();
    assert.ok(demo.engine, 'T13NE engine instance should be created');
    assert.ok(demo.bus, 'EventBus instance should be created');
    assert.ok(demo.threads, 'ThreadsSystem instance should be created');

    const seen = [];
    demo.bus.on('chronicle:chapter', (ch) => seen.push(ch.id));

    assert.equal(demo.currentChapter().id, 'ch-1');
    const second = demo.advance();
    assert.equal(second.id, 'ch-2');
    const third = demo.advance();
    assert.equal(third.id, 'ch-3');
    assert.deepEqual(seen, ['ch-2', 'ch-3']);
});
