import { FACETS } from '../codex/CodexData.js';

function clampBoon(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 13;
    return Math.max(0, Math.min(26, n));
}

function resolveFacet(ref) {
    if (ref === undefined || ref === null) return null;
    if (typeof ref === 'object' && ref.FacetIndex !== undefined) return ref;
    if (typeof ref === 'number' || /^\d+$/.test(String(ref))) {
        return FACETS[Number(ref)] || null;
    }
    const lower = String(ref).trim().toLowerCase();
    return FACETS.find(f =>
        String(f.FacetName).toLowerCase() === lower ||
        String(f.FacetInitial || '').toLowerCase() === lower ||
        String(f.Persona?.Name || '').toLowerCase() === lower
    ) || null;
}

/**
 * Normalizes either a 12-pair T13Tapestry Stats array or a 24-entry { facet, boon }
 * statblock into 12 clock-face spokes (index 0 = 12 o'clock Formation spoke).
 * Does NOT mutate stored Boons.
 */
export function normalizeFacetWebPairs(input, { formationFacet = null } = {}) {
    if (!Array.isArray(input) || input.length === 0) return [];

    // Case A: Already a 12-pair T13Tapestry Stats array (order is immutable once set)
    if (input[0] && input[0].Facet !== undefined && input[0].Antifacet !== undefined) {
        return input.slice(0, 12).map((pair, idx) => {
            const fA = resolveFacet(pair.Facet) || FACETS[idx * 2];
            const fB = resolveFacet(pair.Antifacet) || FACETS[fA?.AntiFacet ?? (idx * 2 + 1)];
            const bA = clampBoon(pair.Facet_Boon ?? 13);
            const bB = clampBoon(pair.Antifacet_Boon ?? 13);
            const yangFacet = fA?.Yang ? fA : fB;
            const yinFacet = fA?.Yang ? fB : fA;
            const yangBoon = fA?.Yang ? bA : bB;
            const yinBoon = fA?.Yang ? bB : bA;

            const yangRadiusRatio = yangBoon / 26;
            const yinRadiusRatio = (26 - yinBoon) / 26;
            const isSplit = Math.abs(yangRadiusRatio - yinRadiusRatio) > 1e-6;

            return {
                spokeIndex: idx,
                yangFacet,
                yinFacet,
                yangBoon,
                yinBoon,
                yangRadiusRatio,
                yinRadiusRatio,
                isSplit,
                joined: pair.Joined !== false && !isSplit
            };
        });
    }

    // Case B: 24-entry { facet, boon } statblock array
    const boonByIndex = new Map();
    for (const item of input) {
        const f = resolveFacet(item?.facet ?? item?.FacetIndex ?? item?.FacetName);
        if (f) boonByIndex.set(Number(f.FacetIndex), clampBoon(item?.boon ?? 13));
    }

    const seen = new Set();
    const pairs = [];
    for (const f of FACETS) {
        const idx = Number(f.FacetIndex);
        if (seen.has(idx)) continue;
        const antiIdx = Number(f.AntiFacet);
        seen.add(idx);
        seen.add(antiIdx);
        const fAnti = FACETS[antiIdx] || f;
        const yangFacet = f.Yang ? f : fAnti;
        const yinFacet = f.Yang ? fAnti : f;
        const yangBoon = boonByIndex.get(Number(yangFacet.FacetIndex)) ?? 13;
        const yinBoon = boonByIndex.get(Number(yinFacet.FacetIndex)) ?? 13;
        const yangRadiusRatio = yangBoon / 26;
        const yinRadiusRatio = (26 - yinBoon) / 26;
        const isSplit = Math.abs(yangRadiusRatio - yinRadiusRatio) > 1e-6;

        pairs.push({
            yangFacet,
            yinFacet,
            yangBoon,
            yinBoon,
            yangRadiusRatio,
            yinRadiusRatio,
            isSplit,
            joined: !isSplit
        });
    }

    // Place Formation Facet pair at 12 o'clock (index 0)
    const form = resolveFacet(formationFacet);
    if (form) {
        const fIdx = Number(form.FacetIndex);
        const hit = pairs.findIndex(p =>
            Number(p.yangFacet.FacetIndex) === fIdx || Number(p.yinFacet.FacetIndex) === fIdx
        );
        if (hit > 0) {
            const rotated = [...pairs.slice(hit), ...pairs.slice(0, hit)];
            return rotated.map((p, i) => ({ ...p, spokeIndex: i }));
        }
    }

    return pairs.slice(0, 12).map((p, i) => ({ ...p, spokeIndex: i }));
}

function esc(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Renders a canonical 12-spoke clock-face T13 Facet Web SVG.
 * - 12 radial spokes at 30° intervals (spoke 0 at 12 o'clock = Formation Facet)
 * - 26 spots per spoke (0/26 at center; Yang 26 at edge, Yin 26 at center)
 * - Terminal 13 midpoint ring at 0.5 * R
 * - Diverging Yang/Yin polygons when Facets are split; single unified polygon when merged
 */
export function renderFacetWebSVG(input, {
    size = 240,
    formationFacet = null,
    showSpots = true,
    showLabels = true,
    title = 'T13 Facet Web'
} = {}) {
    const pairs = normalizeFacetWebPairs(input, { formationFacet });
    if (!pairs.length) return '';

    const cx = size / 2;
    const cy = size / 2;
    const R = size * 0.31;
    const R1 = size * 0.36;
    const R2 = size * 0.41;
    const R3 = size * 0.475;
    const labelR = (R2 + R3) / 2;
    const n = pairs.length;
    const hasSplit = pairs.some(p => p.isSplit);

    const polar = (angle, radius) => ({
        x: Number((cx + Math.cos(angle) * radius).toFixed(2)),
        y: Number((cy + Math.sin(angle) * radius).toFixed(2))
    });

    const pt = (spokeIdx, ratio) => {
        const angle = -Math.PI / 2 + (spokeIdx * 2 * Math.PI) / n;
        return polar(angle, R * ratio);
    };

    const ringsSvg = [];
    for (let s = 1; s <= 26; s++) {
        const r = ((s / 26) * R).toFixed(2);
        let stroke = 'rgba(216,130,85,0.28)';
        let width = '0.65';
        if (s === 13) {
            stroke = 'rgba(216,178,54,0.68)';
            width = '1.15';
        } else if (s === 26) {
            stroke = 'rgba(216,130,85,0.68)';
            width = '1.15';
        }
        ringsSvg.push(`<circle class="facet-web-ring" data-ring="${s}" cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${stroke}" stroke-width="${width}" />`);
    }

    const collarDividersSvg = [];
    for (let d = 0; d < 36; d++) {
        if (d % 3 === 0) continue;
        const angle = -Math.PI / 2 + (d * 2 * Math.PI) / 36;
        const pIn = polar(angle, R);
        const pOut = polar(angle, R2);
        collarDividersSvg.push(`<line x1="${pIn.x}" y1="${pIn.y}" x2="${pOut.x}" y2="${pOut.y}" stroke="rgba(216,130,85,0.45)" stroke-width="0.85" />`);
    }

    const spokesSvg = [];
    const spotsSvg = [];
    const labelsSvg = [];
    const splitConnectorsSvg = [];
    const vertexDotsSvg = [];
    const yangPts = [];
    const yinPts = [];
    const labelFontSize = Math.max(8, Number((size * 0.036).toFixed(1)));

    for (let i = 0; i < n; i++) {
        const p = pairs[i];
        const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
        const outerEdge = polar(angle, R3);
        spokesSvg.push(`<line x1="${cx}" y1="${cy}" x2="${outerEdge.x}" y2="${outerEdge.y}" stroke="rgba(216,130,85,0.55)" stroke-width="1.05" />`);

        if (showSpots) {
            for (let s = 1; s <= 26; s++) {
                const sp = pt(i, s / 26);
                const rSpot = s === 13 ? 1.55 : 0.95;
                const fillSpot = s === 13 ? 'rgba(242,207,102,0.85)' : 'rgba(216,130,85,0.58)';
                spotsSvg.push(`<circle cx="${sp.x}" cy="${sp.y}" r="${rSpot}" fill="${fillSpot}" />`);
            }
        }

        const yp = pt(i, p.yangRadiusRatio);
        const np = pt(i, p.yinRadiusRatio);
        yangPts.push(`${yp.x},${yp.y}`);
        yinPts.push(`${np.x},${np.y}`);

        const tip = `${p.yangFacet.FacetName} (${p.yangBoon}) / ${p.yinFacet.FacetName} (${p.yinBoon})`;
        if (p.isSplit) {
            splitConnectorsSvg.push(`<line x1="${yp.x}" y1="${yp.y}" x2="${np.x}" y2="${np.y}" stroke="rgba(248,113,113,0.75)" stroke-width="1.5" stroke-dasharray="2,2" />`);
            vertexDotsSvg.push(`<circle cx="${yp.x}" cy="${yp.y}" r="3.2" fill="#60a5fa" stroke="#0f172a" stroke-width="1"><title>${esc(tip)} [Yang]</title></circle>`);
            vertexDotsSvg.push(`<circle cx="${np.x}" cy="${np.y}" r="3.2" fill="#c084fc" stroke="#0f172a" stroke-width="1"><title>${esc(tip)} [Yin]</title></circle>`);
        } else {
            vertexDotsSvg.push(`<circle cx="${yp.x}" cy="${yp.y}" r="3.2" fill="#f2cf66" stroke="#0f172a" stroke-width="1"><title>${esc(tip)}</title></circle>`);
        }

        if (showLabels) {
            const lp = polar(angle, labelR);
            const yInit = p.yangFacet.FacetInitial || p.yangFacet.FacetName.charAt(0);
            const nInit = p.yinFacet.FacetInitial || p.yinFacet.FacetName.charAt(0);
            const isFormation = i === 0;
            const fill = isFormation ? '#f2cf66' : '#e2e8f0';
            const weight = isFormation ? '700' : '500';
            labelsSvg.push(`<text x="${lp.x}" y="${lp.y}" fill="${fill}" font-size="${labelFontSize}" font-weight="${weight}" text-anchor="middle" dominant-baseline="central"><title>${esc(tip)}</title>${esc(yInit)}/${esc(nInit)}</text>`);
        }
    }

    const polygonsSvg = hasSplit
        ? `<polygon points="${yangPts.join(' ')}" fill="rgba(96,165,250,0.16)" stroke="#60a5fa" stroke-width="1.6" />
           <polygon points="${yinPts.join(' ')}" fill="rgba(192,132,252,0.14)" stroke="#c084fc" stroke-width="1.6" stroke-dasharray="3,2" />`
        : `<polygon points="${yangPts.join(' ')}" fill="rgba(242,207,102,0.18)" stroke="#f2cf66" stroke-width="1.75" />`;

    return `<svg class="t13-facet-web" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${esc(title)}">
  <title>${esc(title)}</title>
  <circle cx="${cx}" cy="${cy}" r="${R3.toFixed(2)}" fill="rgba(15,23,42,0.58)" />
  <g class="facet-web-rings">
    ${ringsSvg.join('\n    ')}
  </g>
  <g class="facet-web-collar">
    <circle cx="${cx}" cy="${cy}" r="${R1.toFixed(2)}" fill="none" stroke="rgba(216,130,85,0.55)" stroke-width="1" />
    <circle cx="${cx}" cy="${cy}" r="${R2.toFixed(2)}" fill="none" stroke="rgba(216,130,85,0.55)" stroke-width="1" />
    <circle cx="${cx}" cy="${cy}" r="${R3.toFixed(2)}" fill="none" stroke="rgba(216,130,85,0.7)" stroke-width="1.25" />
    ${collarDividersSvg.join('\n    ')}
  </g>
  ${spokesSvg.join('\n  ')}
  ${spotsSvg.join('\n  ')}
  <circle cx="${cx}" cy="${cy}" r="2.4" fill="rgba(216,130,85,0.75)" />
  ${polygonsSvg}
  ${splitConnectorsSvg.join('\n  ')}
  ${vertexDotsSvg.join('\n  ')}
  ${labelsSvg.join('\n  ')}
</svg>`;
}
