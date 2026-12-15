/**
 * @module Rendering/SpeciesPortraitRenderer
 * @description Stage 16.1 Procedural 2D Species Portrait Renderer.
 * Generates deterministic, data-driven 2D portrait descriptors, SVG strings,
 * and Canvas 2D draw calls from T13 species traits and character descriptors.
 */

export const SPECIES_ARCHETYPES = Object.freeze({
    Human: Object.freeze({
        headShape: 'oval',
        eyeStyle: 'humanoid',
        eyeCount: 2,
        crestStyle: 'none',
        palette: ['#d8a98c', '#8d5524', '#f1c27d', '#c68642'],
        eyePalette: ['#3a7bd5', '#2e7d32', '#5d4037', '#6a1b9a']
    }),
    Synthetic: Object.freeze({
        headShape: 'hex',
        eyeStyle: 'visor',
        eyeCount: 1,
        crestStyle: 'antenna',
        palette: ['#455a64', '#607d8b', '#37474f', '#78909c'],
        eyePalette: ['#00e5ff', '#76ff03', '#ffab00', '#ff4081']
    }),
    Avian: Object.freeze({
        headShape: 'beaked',
        eyeStyle: 'sharp',
        eyeCount: 2,
        crestStyle: 'plume',
        palette: ['#b39ddb', '#4fc3f7', '#ffb74d', '#e57373'],
        eyePalette: ['#ffd600', '#ff6d00', '#00e676', '#ffffff']
    }),
    Reptilian: Object.freeze({
        headShape: 'angular',
        eyeStyle: 'slit',
        eyeCount: 2,
        crestStyle: 'horns',
        palette: ['#2e7d32', '#558b2f', '#00695c', '#827717'],
        eyePalette: ['#ffab00', '#ff3d00', '#c6ff00', '#ffea00']
    }),
    Insectoid: Object.freeze({
        headShape: 'mandible',
        eyeStyle: 'compound',
        eyeCount: 2,
        crestStyle: 'antennae',
        palette: ['#4a148c', '#311b92', '#880e4f', '#bf360c'],
        eyePalette: ['#ff1744', '#00e5ff', '#ffea00', '#76ff03']
    }),
    Crystalline: Object.freeze({
        headShape: 'faceted',
        eyeStyle: 'prism',
        eyeCount: 3,
        crestStyle: 'shards',
        palette: ['#80deea', '#b388ff', '#ea80fc', '#84ffff'],
        eyePalette: ['#ffffff', '#e0f7fa', '#f3e5f5', '#fff9c4']
    })
});

const TIER_AURA = Object.freeze({
    Common: { ringWidth: 1, glowAlpha: 0.15, badge: 'none' },
    Veteran: { ringWidth: 2, glowAlpha: 0.3, badge: 'chevron' },
    Elite: { ringWidth: 3, glowAlpha: 0.45, badge: 'star' },
    Hero: { ringWidth: 4, glowAlpha: 0.65, badge: 'crown' }
});

function hashString(str) {
    let h = 2166136261 >>> 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
}

function pickFrom(arr, hash, shift = 0) {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    return arr[((hash >>> shift) % arr.length + arr.length) % arr.length];
}

export class SpeciesPortraitRenderer {
    constructor({ defaultSize = 128 } = {}) {
        this.defaultSize = Math.max(32, Math.trunc(Number(defaultSize) || 128));
    }

    /**
     * Generates a deterministic 2D portrait descriptor from T13 species traits.
     */
    generateDescriptor({
        species = 'Human',
        formation = 'Solo',
        characterTier = 'Common',
        roleId = 'pilot',
        seed = '',
        mood = 'neutral',
        accentColor = null,
        size = this.defaultSize
    } = {}) {
        const archetype = SPECIES_ARCHETYPES[species] || SPECIES_ARCHETYPES.Human;
        const tierStyle = TIER_AURA[characterTier] || TIER_AURA.Common;
        const seedKey = `${species}|${formation}|${characterTier}|${roleId}|${seed}`;
        const h = hashString(seedKey);

        const primaryColor = pickFrom(archetype.palette, h, 0);
        const eyeColor = accentColor || pickFrom(archetype.eyePalette, h, 5);
        const bgHue = h % 360;
        const bgColor = `hsl(${bgHue}, 32%, 16%)`;
        const rimColor = `hsl(${(bgHue + 40) % 360}, 75%, 58%)`;

        const s = Math.max(32, Math.trunc(Number(size) || this.defaultSize));
        const cx = s * 0.5;
        const cy = s * 0.52;
        const headRadius = s * 0.28;

        const eyeOffsetX = headRadius * 0.42;
        const eyeY = cy - headRadius * 0.12;
        const eyeRadius = Math.max(2, s * 0.045);

        const eyes = [];
        if (archetype.eyeCount === 1) {
            eyes.push({ x: cx, y: eyeY, w: headRadius * 1.1, h: eyeRadius * 1.4, style: archetype.eyeStyle });
        } else {
            eyes.push({ x: cx - eyeOffsetX, y: eyeY, r: eyeRadius, style: archetype.eyeStyle });
            eyes.push({ x: cx + eyeOffsetX, y: eyeY, r: eyeRadius, style: archetype.eyeStyle });
            if (archetype.eyeCount === 3) {
                eyes.push({ x: cx, y: eyeY - headRadius * 0.35, r: eyeRadius * 0.85, style: archetype.eyeStyle });
            }
        }

        return {
            species,
            formation,
            characterTier,
            roleId,
            mood,
            seedHash: h,
            size: s,
            headShape: archetype.headShape,
            crestStyle: archetype.crestStyle,
            colors: {
                background: bgColor,
                rim: rimColor,
                primary: primaryColor,
                eye: eyeColor
            },
            aura: tierStyle,
            geometry: {
                cx,
                cy,
                headRadius,
                eyes,
                mouthY: cy + headRadius * 0.42
            }
        };
    }

    /**
     * Renders a self-contained SVG portrait string.
     */
    renderSVG(options = {}) {
        const d = this.generateDescriptor(options);
        const { size, colors, aura, geometry, headShape, crestStyle, mood } = d;
        const { cx, cy, headRadius, eyes, mouthY } = geometry;

        let headEl = '';
        if (headShape === 'hex' || headShape === 'faceted') {
            const pts = [];
            for (let i = 0; i < 6; i++) {
                const a = (Math.PI / 3) * i - Math.PI / 6;
                pts.push(`${(cx + Math.cos(a) * headRadius).toFixed(1)},${(cy + Math.sin(a) * headRadius).toFixed(1)}`);
            }
            headEl = `<polygon points="${pts.join(' ')}" fill="${colors.primary}" stroke="${colors.rim}" stroke-width="2" />`;
        } else if (headShape === 'angular' || headShape === 'mandible') {
            const pts = [
                `${(cx - headRadius * 0.85).toFixed(1)},${(cy - headRadius * 0.7).toFixed(1)}`,
                `${(cx + headRadius * 0.85).toFixed(1)},${(cy - headRadius * 0.7).toFixed(1)}`,
                `${(cx + headRadius).toFixed(1)},${cy.toFixed(1)}`,
                `${cx.toFixed(1)},${(cy + headRadius * 1.1).toFixed(1)}`,
                `${(cx - headRadius).toFixed(1)},${cy.toFixed(1)}`
            ];
            headEl = `<polygon points="${pts.join(' ')}" fill="${colors.primary}" stroke="${colors.rim}" stroke-width="2" />`;
        } else {
            headEl = `<ellipse cx="${cx}" cy="${cy}" rx="${(headRadius * 0.92).toFixed(1)}" ry="${(headRadius * 1.05).toFixed(1)}" fill="${colors.primary}" stroke="${colors.rim}" stroke-width="2" />`;
        }

        let crestEl = '';
        if (crestStyle === 'horns' || crestStyle === 'antennae') {
            crestEl = `<path d="M${cx - headRadius * 0.6},${cy - headRadius * 0.7} L${cx - headRadius * 0.95},${cy - headRadius * 1.35} M${cx + headRadius * 0.6},${cy - headRadius * 0.7} L${cx + headRadius * 0.95},${cy - headRadius * 1.35}" stroke="${colors.rim}" stroke-width="3" stroke-linecap="round" fill="none" />`;
        } else if (crestStyle === 'antenna') {
            crestEl = `<line x1="${cx}" y1="${cy - headRadius}" x2="${cx}" y2="${cy - headRadius * 1.45}" stroke="${colors.eye}" stroke-width="2.5" /><circle cx="${cx}" cy="${cy - headRadius * 1.45}" r="3" fill="${colors.eye}" />`;
        } else if (crestStyle === 'plume' || crestStyle === 'shards') {
            crestEl = `<polygon points="${cx},${cy - headRadius * 1.45} ${cx - headRadius * 0.35},${cy - headRadius * 0.85} ${cx + headRadius * 0.35},${cy - headRadius * 0.85}" fill="${colors.rim}" />`;
        }

        const eyeEls = eyes.map(e => {
            if (e.style === 'visor') {
                return `<rect x="${(e.x - e.w / 2).toFixed(1)}" y="${(e.y - e.h / 2).toFixed(1)}" width="${e.w.toFixed(1)}" height="${e.h.toFixed(1)}" rx="3" fill="${colors.eye}" />`;
            }
            return `<circle cx="${e.x.toFixed(1)}" cy="${e.y.toFixed(1)}" r="${e.r.toFixed(1)}" fill="${colors.eye}" />`;
        }).join('');

        const mouthCurve = mood === 'determined' ? -3 : mood === 'alert' ? 4 : 0;
        const mouthEl = `<path d="M${(cx - headRadius * 0.28).toFixed(1)},${mouthY.toFixed(1)} Q${cx.toFixed(1)},${(mouthY + mouthCurve).toFixed(1)} ${(cx + headRadius * 0.28).toFixed(1)},${mouthY.toFixed(1)}" stroke="#111" stroke-width="2" fill="none" stroke-linecap="round" />`;

        return [
            `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" data-species="${d.species}" data-tier="${d.characterTier}">`,
            `<rect width="${size}" height="${size}" rx="${Math.round(size * 0.12)}" fill="${colors.background}" />`,
            `<circle cx="${cx}" cy="${cy}" r="${(headRadius * 1.28).toFixed(1)}" fill="none" stroke="${colors.rim}" stroke-width="${aura.ringWidth}" stroke-opacity="${aura.glowAlpha}" />`,
            crestEl,
            headEl,
            eyeEls,
            mouthEl,
            `</svg>`
        ].filter(Boolean).join('');
    }

    /**
     * Renders the procedural portrait onto a 2D CanvasRenderingContext2D.
     */
    renderToCanvas(ctx, options = {}) {
        if (!ctx) return null;
        const d = this.generateDescriptor(options);
        const { size, colors, aura, geometry } = d;
        const { cx, cy, headRadius, eyes, mouthY } = geometry;

        ctx.save?.();
        ctx.fillStyle = colors.background;
        ctx.fillRect?.(0, 0, size, size);

        // Aura ring
        ctx.beginPath?.();
        ctx.arc?.(cx, cy, headRadius * 1.28, 0, Math.PI * 2);
        ctx.strokeStyle = colors.rim;
        ctx.lineWidth = aura.ringWidth;
        ctx.stroke?.();

        // Head
        ctx.beginPath?.();
        ctx.arc?.(cx, cy, headRadius, 0, Math.PI * 2);
        ctx.fillStyle = colors.primary;
        ctx.fill?.();
        ctx.strokeStyle = colors.rim;
        ctx.lineWidth = 2;
        ctx.stroke?.();

        // Eyes
        ctx.fillStyle = colors.eye;
        for (const e of eyes) {
            if (e.style === 'visor') {
                ctx.fillRect?.(e.x - e.w / 2, e.y - e.h / 2, e.w, e.h);
            } else {
                ctx.beginPath?.();
                ctx.arc?.(e.x, e.y, e.r, 0, Math.PI * 2);
                ctx.fill?.();
            }
        }

        // Mouth
        ctx.beginPath?.();
        ctx.moveTo?.(cx - headRadius * 0.28, mouthY);
        ctx.lineTo?.(cx + headRadius * 0.28, mouthY);
        ctx.strokeStyle = '#111111';
        ctx.lineWidth = 2;
        ctx.stroke?.();

        ctx.restore?.();
        return d;
    }
}
