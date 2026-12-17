import test from 'node:test';
import assert from 'node:assert/strict';
import { FACETS } from '../src/t13ne/modules/codex/CodexData.js';
import { normalizeFacetWebPairs, renderFacetWebSVG } from '../src/t13ne/modules/ui/T13FacetWebRenderer.js';

function makeUniform13Stats() {
    const seen = new Set();
    const stats = [];
    for (const f of FACETS) {
        if (seen.has(f.FacetIndex)) continue;
        seen.add(f.FacetIndex);
        seen.add(f.AntiFacet);
        stats.push({
            Facet: f.FacetIndex,
            Facet_Boon: 13,
            Antifacet: f.AntiFacet,
            Antifacet_Boon: 13,
            Joined: true
        });
    }
    return stats;
}

test('Terminal 13 world (all 13/13) places all 12 spokes at 0.5 midpoint with single unified polygon', () => {
    const stats = makeUniform13Stats();
    const pairs = normalizeFacetWebPairs(stats);
    assert.equal(pairs.length, 12);
    for (const p of pairs) {
        assert.equal(p.yangRadiusRatio, 0.5);
        assert.equal(p.yinRadiusRatio, 0.5);
        assert.equal(p.isSplit, false);
    }
    const svg = renderFacetWebSVG(stats, { size: 240 });
    assert.ok(svg.includes('class="t13-facet-web"'));
    assert.equal((svg.match(/<polygon /g) || []).length, 1);
});

test('Yang goes out (26->1, 0->0) and Yin goes in (26->0, 0->1) without mutating stored Boons', () => {
    const stats = makeUniform13Stats();
    stats[0].Facet_Boon = 26;
    stats[0].Antifacet_Boon = 26;
    stats[1].Facet_Boon = 0;
    stats[1].Antifacet_Boon = 0;
    const pairs = normalizeFacetWebPairs(stats);
    assert.equal(pairs[0].yangBoon, 26);
    assert.equal(pairs[0].yinBoon, 26);
    assert.equal(pairs[0].yangRadiusRatio, 1);
    assert.equal(pairs[0].yinRadiusRatio, 0);
    assert.equal(pairs[0].isSplit, true);
    assert.equal(pairs[1].yangRadiusRatio, 0);
    assert.equal(pairs[1].yinRadiusRatio, 1);

    const svg = renderFacetWebSVG(stats, { size: 240 });
    assert.equal((svg.match(/<polygon /g) || []).length, 2);
});

test('Formation Facet is placed at 12 o-clock (index 0) when building from 24-facet statblock', () => {
    const statblock = FACETS.map(f => ({ facet: f, boon: 13 }));
    const pairs = normalizeFacetWebPairs(statblock, { formationFacet: 'Zeal' });
    assert.equal(pairs.length, 12);
    const spoke0 = pairs[0];
    assert.ok(spoke0.yangFacet.FacetName === 'Zeal' || spoke0.yinFacet.FacetName === 'Zeal');
});

test('SVG renders all 26 concentric cobweb rings and 3-band outer collar with 24 intermediate dividers', () => {
    const stats = makeUniform13Stats();
    const svg = renderFacetWebSVG(stats, { size: 240 });
    assert.equal((svg.match(/class="facet-web-ring"/g) || []).length, 26);
    assert.ok(svg.includes('class="facet-web-collar"'));
    const collarMatch = svg.match(/<g class="facet-web-collar">([\s\S]*?)<\/g>/);
    assert.ok(collarMatch, 'collar group should exist');
    assert.equal((collarMatch[1].match(/<line /g) || []).length, 24);
});
