import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
    createContentPackage,
    importContentPackageJSON,
    savePackageToCodex,
    loadPackageFromCodex,
    listPackagesFromCodex,
    previewPackageInIsolatedSession
} from '../src/t13ne/modules/workbench/T13PackageManager.js';
import { T13ProficiencyWidget } from '../ttrpg-companion/src/components/T13ProficiencyWidget.js';
import { T13AnnexWidget } from '../ttrpg-companion/src/components/T13AnnexWidget.js';

function createMockShadowRoot() {
    const root = {
        _innerHTML: '',
        children: [],
        get innerHTML() { return this._innerHTML; },
        set innerHTML(v) {
            this._innerHTML = String(v);
            if (this._innerHTML === '') this.children = [];
        },
        appendChild(node) {
            this.children.push(node);
            return node;
        }
    };
    return root;
}

function withMockDocument(fn) {
    const prevDoc = globalThis.document;
    const prevHTMLElement = globalThis.HTMLElement;
    globalThis.HTMLElement = class {};
    globalThis.document = {
        createElement(tag) {
            const el = new globalThis.HTMLElement();
            el.tagName = tag.toUpperCase();
            el.attributes = {};
            el.children = [];
            el.textContent = '';
            Object.defineProperty(el, 'innerHTML', {
                get() { return el.textContent; },
                set(v) { el.textContent = String(v); }
            });
            el.setAttribute = (k, v) => { el.attributes[k] = String(v); };
            el.appendChild = (child) => { el.children.push(child); return child; };
            el.addEventListener = () => {};
            return el;
        },
        createTextNode(text) {
            return { nodeType: 3, textContent: String(text) };
        }
    };
    try {
        return fn();
    } finally {
        globalThis.document = prevDoc;
        globalThis.HTMLElement = prevHTMLElement;
    }
}

function collectText(node) {
    if (!node) return '';
    if (typeof node === 'string') return node;
    let out = (node.textContent || '') + (node.innerHTML || '');
    if (Array.isArray(node.children)) {
        for (const c of node.children) out += collectText(c);
    }
    return out;
}

test('T13PackageManager requires checksum on import, validates before re-normalizing on save, and supports load/list', async () => {
    const pkg = createContentPackage(
        { packageId: 'p1-test-pkg', name: 'P1 Test Package', kind: 'mixed' },
        {
            proficiencies: [
                { id: 'custom-star-navigation', name: 'Star Navigation', source: 'Custom', tags: { facets: ['Voyage'] }, description: 'Navigate by starlight.' }
            ],
            ruleComponents: [
                { id: 'rc-starlight', name: 'Starlight Bonus', description: 'Gain +1 SL under clear skies.', requirement: 'Outdoors at night', revision: 1 }
            ],
            annexes: [
                { name: 'Astral Sextant', annexType: 'Gear', proficiencies: [{ facet: 'Mind', role: 'root', knot: 16 }] }
            ],
            plots: [
                { id: 'plot-1', title: 'The Starlit Crossing' }
            ]
        }
    );

    // 1. Missing checksum on import must fail
    const noChecksum = { ...pkg };
    delete noChecksum.checksum;
    const importRes = importContentPackageJSON(JSON.stringify(noChecksum));
    assert.equal(importRes.ok, false);
    assert.ok(importRes.errors.some(e => /checksum/i.test(e)));

    // 2. Tampered checksum on savePackageToCodex must fail before re-normalizing
    const store = new Map();
    const mockCodexDB = {
        async saveFile(p, data) { store.set(p, data); },
        async getFile(p) { return store.get(p) ?? null; },
        async listFiles(prefix) {
            return [...store.entries()]
                .filter(([k]) => k.startsWith(prefix))
                .map(([, v]) => v);
        }
    };

    const tampered = { ...pkg, checksum: '00000000000000000000000000000000' };
    await assert.rejects(() => savePackageToCodex(tampered, mockCodexDB), /Checksum mismatch/i);

    // 3. Valid save, load, and list
    const saved = await savePackageToCodex(pkg, mockCodexDB);
    assert.equal(saved.packageId, 'p1-test-pkg');

    const loaded = await loadPackageFromCodex('p1-test-pkg', mockCodexDB);
    assert.equal(loaded.packageId, 'p1-test-pkg');

    const listed = await listPackagesFromCodex(mockCodexDB);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].packageId, 'p1-test-pkg');

    // 4. previewPackageInIsolatedSession loads proficiencies, ruleComponents, annexes, plots
    const preview = previewPackageInIsolatedSession(pkg);
    assert.equal(preview.ok, true);
    assert.equal(preview.loadedCounts.proficiencies, 1);
    assert.equal(preview.loadedCounts.ruleComponents, 1);
    assert.equal(preview.loadedCounts.annexes, 1);
    assert.equal(preview.loadedCounts.plots, 1);
    assert.equal(preview.session.previewContent.proficiencies[0].id, 'custom-star-navigation');
    assert.equal(preview.session.previewContent.ruleComponents[0].id, 'rc-starlight');
    assert.equal(preview.session.previewContent.annexes[0].name, 'Astral Sextant');
    assert.equal(preview.session.previewContent.plots[0].id, 'plot-1');
});

test('T13ProficiencyWidget supports wrapped/flat objects and real description', () => {
    withMockDocument(() => {
        const widget = new T13ProficiencyWidget();
        widget.shadowRoot = createMockShadowRoot();

        // Wrapped object
        widget.setProficiency({
            prof: {
                name: 'Astrogation',
                source: 'Voyager',
                synonyms: ['Star Mapping'],
                description: 'Charting safe hyperspace corridors.'
            }
        });
        let text = collectText(widget.shadowRoot.children[1]);
        assert.ok(text.includes('Astrogation'));
        assert.ok(text.includes('Charting safe hyperspace corridors.'));

        // Flat object
        widget.setProficiency({
            name: 'Alchemy',
            source: 'Core',
            synonyms: 'Transmutation',
            description: 'Brewing tinctures and elixirs.'
        });
        text = collectText(widget.shadowRoot.children[1]);
        assert.ok(text.includes('Alchemy'));
        assert.ok(text.includes('Brewing tinctures and elixirs.'));
    });
});

test('T13AnnexWidget supports annexType and relative ./media/ path', () => {
    withMockDocument(() => {
        const widget = new T13AnnexWidget();
        widget.shadowRoot = createMockShadowRoot();
        widget.setAnnex({
            name: 'Chrono-Compass',
            annexType: 'Relic',
            description: 'Points toward temporal anomalies.',
            proficiencies: [{ facet: 'Mind', role: 'root', knot: 16 }]
        });

        const styleText = collectText(widget.shadowRoot.children[0]);
        const cardText = collectText(widget.shadowRoot.children[1]);
        assert.ok(styleText.includes('./media/images/background-swirl1.png'));
        assert.ok(!styleText.includes("url('/media/"));
        assert.ok(cardText.includes('Relic'));
        assert.ok(cardText.includes('Chrono-Compass'));
    });
});

test('cards.json is synced with individual/*.json for diegetic fields', () => {
    const cardsPath = path.resolve('src/t13ne/data/cards/cards.json');
    const indDir = path.resolve('src/t13ne/data/cards/individual');
    const cards = JSON.parse(fs.readFileSync(cardsPath, 'utf8'));
    const key = c => `${c.Card}::${c.Card_Corner}::${c.Suit || ''}`;
    const byKey = new Map(cards.map(c => [key(c), c]));

    const files = fs.readdirSync(indDir).filter(f => f.endsWith('.json'));
    assert.equal(files.length, 54);
    assert.equal(cards.length, 54);

    for (const f of files) {
        const ind = JSON.parse(fs.readFileSync(path.join(indDir, f), 'utf8'));
        const card = byKey.get(key(ind));
        assert.ok(card, `Missing card ${key(ind)} in cards.json`);
        assert.equal(
            card.Yarn?.Significator?.Diegetic_Character,
            ind.Yarn?.Significator?.Diegetic_Character,
            `Mismatch Yarn.Significator.Diegetic_Character for ${f}`
        );
        assert.equal(
            card.Yarn?.Diegetic_Gain,
            ind.Yarn?.Diegetic_Gain,
            `Mismatch Yarn.Diegetic_Gain for ${f}`
        );
        assert.equal(
            card.Age?.Diegetic_Description,
            ind.Age?.Diegetic_Description,
            `Mismatch Age.Diegetic_Description for ${f}`
        );
    }
});
