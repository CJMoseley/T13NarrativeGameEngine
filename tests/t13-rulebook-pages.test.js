import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const PAGES = [
    {
        title: 'Spinners',
        md: 'docs/rules/Spinners.md',
        html: 'ttrpg-companion/rulebook/meta/spinners.html'
    },
    {
        title: 'Conflict Spreads',
        md: 'docs/rules/Conflict-Spreads.md',
        html: 'ttrpg-companion/rulebook/mechanics/conflict-spreads.html'
    },
    {
        title: 'Monsters',
        md: 'docs/rules/Monsters.md',
        html: 'ttrpg-companion/rulebook/characters/monsters.html'
    },
    {
        title: 'Pact Descendants',
        md: 'docs/rules/Pact-Descendants.md',
        html: 'ttrpg-companion/rulebook/meta/pact-descendants.html'
    },
    {
        title: 'Modelling Weather',
        md: 'docs/rules/Modelling-Weather.md',
        html: 'ttrpg-companion/rulebook/mechanics/modelling-weather.html'
    },
    {
        title: 'Atmospherics',
        md: 'docs/rules/Atmospherics.md',
        html: 'ttrpg-companion/rulebook/narrative/atmospherics.html'
    },
    {
        title: 'Bulmas',
        md: 'docs/rules/Bulmas.md',
        html: 'ttrpg-companion/rulebook/characters/bulmas.html'
    },
    {
        title: 'The Lea',
        md: 'docs/rules/The-Lea.md',
        html: 'ttrpg-companion/rulebook/meta/the-lea.html'
    }
];

describe('T13 Missing Rulebook Pages', () => {
    const readmeContent = fs.readFileSync(path.join(rootDir, 'docs/rules/README.md'), 'utf8');
    const indexContent = fs.readFileSync(path.join(rootDir, 'ttrpg-companion/rulebook/index.html'), 'utf8');

    for (const page of PAGES) {
        it(`should have non-empty Markdown and HTML pages for ${page.title} indexed in README and index.html`, () => {
            const mdPath = path.join(rootDir, page.md);
            const htmlPath = path.join(rootDir, page.html);

            assert.ok(fs.existsSync(mdPath), `Missing Markdown file: ${page.md}`);
            assert.ok(fs.existsSync(htmlPath), `Missing HTML file: ${page.html}`);

            const mdText = fs.readFileSync(mdPath, 'utf8').trim();
            const htmlText = fs.readFileSync(htmlPath, 'utf8').trim();

            assert.ok(mdText.length > 0, `Empty Markdown file: ${page.md}`);
            assert.ok(htmlText.length > 0, `Empty HTML file: ${page.html}`);

            const mdBasename = path.basename(page.md);
            assert.ok(
                readmeContent.includes(`(${mdBasename})`),
                `README.md does not link to ${mdBasename}`
            );

            assert.ok(
                indexContent.includes(page.title) || indexContent.toLowerCase().includes(page.md.replace(/\.md$/i, '').toLowerCase()),
                `rulebook/index.html does not index ${page.title}`
            );
        });
    }
});
