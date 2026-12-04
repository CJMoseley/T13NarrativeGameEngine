import * as THREE from 'three';
import ProcGen from '../procgen/ProcGen.js';

function buildProceduralSplatTexture({
    seed,
    size = 256,
    offsetScale = 47.0,
    expFalloff = 4.2,
    smoothEdge = 0.35,
    warpFreq = 1.4,
    warpAmp = 0.55,
    stretchX = 2.1,
    stretchY = 3.8,
    baseAmp = 0.52,
    ampDecay = 0.5,
    freqMul = 2.08,
    power = 1.35,
    peakAlpha = 220,
    ridged = false
}) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(size, size);
    const data = img.data;

    const prng = ProcGen.create32PRNG(seed);
    const ox = prng.nextDouble() * offsetScale;
    const oy = prng.nextDouble() * offsetScale;
    const smooth = (edge0, edge1, x) => {
        const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
        return t * t * (3 - 2 * t);
    };

    for (let py = 0; py < size; py++) {
        const v = (py / (size - 1)) * 2.0 - 1.0;
        for (let px = 0; px < size; px++) {
            const u = (px / (size - 1)) * 2.0 - 1.0;
            const r2 = u * u + v * v;
            const idx = (py * size + px) * 4;
            data[idx] = 255;
            data[idx + 1] = 255;
            data[idx + 2] = 255;
            if (r2 >= 1.0) {
                data[idx + 3] = 0;
                continue;
            }
            const r = Math.sqrt(r2);
            const envelope = Math.exp(-r2 * expFalloff) * smooth(1.0, smoothEdge, r);

            const wx = ProcGen.simplex2D(u * warpFreq + ox, v * warpFreq + oy) * warpAmp;
            const wy = ProcGen.simplex2D(u * warpFreq + ox + 11.3, v * warpFreq + oy + 5.7) * warpAmp;
            const sx = u * stretchX + wx;
            const sy = v * stretchY + wy;

            let fbm = 0.0;
            let amp = baseAmp;
            let freq = 1.0;
            let norm = 0.0;
            for (let oct = 0; oct < 4; oct++) {
                const sample = ProcGen.simplex2D(sx * freq + ox, sy * freq + oy);
                const val = ridged ? Math.pow(1.0 - Math.abs(sample), 2) : (sample * 0.5 + 0.5);
                fbm += val * amp;
                norm += amp;
                amp *= ampDecay;
                freq *= freqMul;
            }
            const mask = Math.pow(Math.max(0, Math.min(1, fbm / norm)), power);
            data[idx + 3] = Math.round(envelope * mask * peakAlpha);
        }
    }

    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
}

export const SceneTools = {
    /**
     * Creates a radial gradient texture for stars or glows.
     * @param {number} size - Width/Height of the texture.
     * @param {string} color - CSS color string.
     * @returns {THREE.CanvasTexture}
     */
    createStarTexture: (size = 128, color = 'rgba(255, 255, 255, 1)') => {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const center = size / 2;

        ctx.clearRect(0, 0, size, size);

        const grad = ctx.createRadialGradient(center, center, 0, center, center, center);
        grad.addColorStop(0, color);
        // Hacky alpha adjustment for inner glow
        grad.addColorStop(0.2, color.replace('1)', '0.8)').replace('1)', '0.8)'));
        grad.addColorStop(0.5, color.replace('1)', '0.2)').replace('1)', '0.2)'));
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size);

        const tex = new THREE.CanvasTexture(canvas);
        tex.needsUpdate = true;
        return tex;
    },

    /**
     * Creates a soft glow texture (white).
     * @returns {THREE.CanvasTexture}
     */
    createGlowTexture: () => {
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');
        const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
        grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
        grad.addColorStop(0.2, 'rgba(255, 255, 255, 0.8)');
        grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.2)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 128, 128);
        return new THREE.CanvasTexture(canvas);
    },


    /**
     * Creates a cloud-like texture for nebulae.
     * @param {string} seed - Seed for deterministic generation.
     * @returns {THREE.CanvasTexture}
     */
    createCloudTexture: (seed = 'cloud') => {
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');

        const prng = ProcGen.createPRNG(seed);

        // Draw multiple soft puffs to create an irregular cloud shape
        for (let i = 0; i < 8; i++) {
            const x = 64 + (prng.nextDouble() - 0.5) * 40;
            const y = 64 + (prng.nextDouble() - 0.5) * 40;
            const r = 10 + prng.nextDouble() * 20;

            const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
            grad.addColorStop(0, 'rgba(255, 255, 255, 0.15)');
            grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, 128, 128);
        }
        return new THREE.CanvasTexture(canvas);
    },

    /**
     * Creates an anisotropic, domain-warped FBM wispy gas texture for spiral arm nebulae.
     * Guarantees zero circular/square hard edges via Gaussian + smoothstep radial falloff.
     * @param {string} seed - Seed for deterministic noise offset.
     * @param {number} size - Texture width/height in pixels.
     * @returns {THREE.CanvasTexture}
     */
    createNebulaWispTexture: (seed = 'nebula-wisp', size = 256) => buildProceduralSplatTexture({
        seed,
        size,
        offsetScale: 47.0,
        expFalloff: 4.2,
        smoothEdge: 0.35,
        warpFreq: 1.4,
        warpAmp: 0.55,
        stretchX: 2.1,
        stretchY: 3.8,
        baseAmp: 0.52,
        ampDecay: 0.5,
        freqMul: 2.08,
        power: 1.35,
        peakAlpha: 220,
        ridged: false
    }),

    /**
     * Creates a ridged, filamentary texture for obscuring galactic dust lanes.
     * @param {string} seed - Seed for deterministic noise offset.
     * @param {number} size - Texture width/height in pixels.
     * @returns {THREE.CanvasTexture}
     */
    createDustRiftTexture: (seed = 'dust-rift', size = 256) => buildProceduralSplatTexture({
        seed,
        size,
        offsetScale: 61.0,
        expFalloff: 3.8,
        smoothEdge: 0.3,
        warpFreq: 1.6,
        warpAmp: 0.45,
        stretchX: 2.4,
        stretchY: 4.2,
        baseAmp: 0.55,
        ampDecay: 0.48,
        freqMul: 2.12,
        power: 1.25,
        peakAlpha: 225,
        ridged: true
    }),


    /**
     * Creates a particle system starfield.
     * @param {number} radius - The radius of the starfield sphere.
     * @param {number} count - Number of stars.
     * @param {number} size - Size of the particles.
     * @param {boolean} sizeAttenuation - Whether size scales with distance.
     * @param {string} seed - Seed for deterministic generation.
     * @returns {THREE.Points}
     */
    createStarfield: (radius, count = 10000, size = 1, sizeAttenuation = false, seed = 'stars') => {
        const starsGeo = new THREE.BufferGeometry();
        const starsPos = [];
        const starsCol = [];

        const prng = ProcGen.createPRNG(seed);

        for (let i = 0; i < count; i++) {
            const theta = 2 * Math.PI * prng.nextDouble();
            const phi = Math.acos(2 * prng.nextDouble() - 1);
            const r = radius * (0.8 + prng.nextDouble() * 0.4);

            const x = r * Math.sin(phi) * Math.cos(theta);
            const y = r * Math.sin(phi) * Math.sin(theta);
            const z = r * Math.cos(phi);

            starsPos.push(x, y, z);

            const color = new THREE.Color();
            color.setHSL(prng.nextDouble(), 0.5, prng.nextDouble() * 0.5 + 0.5);
            starsCol.push(color.r, color.g, color.b);
        }

        starsGeo.setAttribute('position', new THREE.Float32BufferAttribute(starsPos, 3));
        starsGeo.setAttribute('color', new THREE.Float32BufferAttribute(starsCol, 3));

        const starsMat = new THREE.PointsMaterial({
            size: size,
            vertexColors: true,
            transparent: true,
            opacity: 0.8,
            sizeAttenuation: sizeAttenuation,
            depthWrite: false,
            fog: false
        });

        return new THREE.Points(starsGeo, starsMat);
    },

    /**
     * Generates a procedural planet texture using Simplex noise.
     * @param {object} planet - The planet data object.
     * @param {number} size - Texture resolution.
     * @returns {THREE.CanvasTexture}
     */
    generatePlanetTexture: (planet, size = 512) => {
        const canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        const ctx = canvas.getContext('2d');
        const imgData = ctx.createImageData(size, size);
        const data = imgData.data;

        const prng = ProcGen.createPRNG(planet.name || 'planet-tex');

        const h = planet.color ? planet.color.h : prng.nextDouble();
        const s = planet.color ? planet.color.s : 0.5;
        const l = planet.color ? planet.color.l : 0.5;
        const baseColor = new THREE.Color().setHSL(h, s, l);
        const secondaryColor = new THREE.Color().setHSL((h + 0.1) % 1, s * 0.8, l * 0.8);
        const noiseScale = 5.0;
        const seed = prng.nextDouble() * 100;

        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const u = x / size; const v = y / size;
                const nx = Math.cos(u * Math.PI * 2) * noiseScale;
                const ny = Math.sin(u * Math.PI * 2) * noiseScale;
                const nz = v * noiseScale;
                const n = ProcGen.simplex2D(nx + seed, ny + nz);
                const mix = (n + 1) / 2;
                const index = (x + y * size) * 4;
                data[index] = (baseColor.r * mix + secondaryColor.r * (1 - mix)) * 255;
                data[index + 1] = (baseColor.g * mix + secondaryColor.g * (1 - mix)) * 255;
                data[index + 2] = (baseColor.b * mix + secondaryColor.b * (1 - mix)) * 255;
                data[index + 3] = 255;
            }
        }
        ctx.putImageData(imgData, 0, 0);
        if (planet.atmosphere && planet.atmosphere !== 'None') {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
            for(let i=0; i<20; i++) {
                ctx.beginPath(); ctx.arc(prng.nextDouble() * size, prng.nextDouble() * size, prng.nextDouble() * size / 4, 0, Math.PI * 2); ctx.fill();
            }
        }
        return new THREE.CanvasTexture(canvas);
    },


    /**
     * Calculates normalized mouse coordinates from a mouse event.
     * @param {MouseEvent} event - The mouse event.
     * @param {HTMLElement} domElement - The renderer's DOM element.
     * @returns {THREE.Vector2} Normalized coordinates (-1 to +1).
     */
    getMouseVector: (event, domElement) => {
        const rect = domElement.getBoundingClientRect();
        return new THREE.Vector2(
            ((event.clientX - rect.left) / rect.width) * 2 - 1,
            -((event.clientY - rect.top) / rect.height) * 2 + 1
        );
    }
};
