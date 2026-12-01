import * as THREE from 'three';
import ProcGen from './ProcGen.js';

function parseColor(color) {
    const value = new THREE.Color(color);
    return [
        Math.round(value.r * 255),
        Math.round(value.g * 255),
        Math.round(value.b * 255)
    ];
}

export function createProceduralTexture(seed, colors, {
    width = 64,
    height = 32,
    scale = 0.12,
    threshold = 0.58,
    opacity = 1
} = {}) {
    const palette = (colors?.length ? colors : [0x777777, 0xaaaaaa]).map(parseColor);
    const data = new Uint8Array(width * height * 4);
    const seedValue = Math.floor(ProcGen.create32PRNG(ProcGen.deriveSeed(seed, 'pixel-texture')).nextDouble() * 1000000);
    const offsetX = seedValue * 0.0013;
    const offsetZ = seedValue * 0.0021;

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const large = (ProcGen.simplex2D(x * scale + offsetX, y * scale + offsetZ) + 1) * 0.5;
            const small = (ProcGen.simplex2D(x * scale * 4.1 + offsetZ, y * scale * 4.1 + offsetX) + 1) * 0.5;
            const band = Math.floor(((large * 0.78 + small * 0.22) > threshold ? 1 : 0) * (palette.length - 1));
            const shade = 0.82 + small * 0.28;
            const color = palette[band];
            const index = (y * width + x) * 4;
            data[index] = Math.min(255, color[0] * shade);
            data[index + 1] = Math.min(255, color[1] * shade);
            data[index + 2] = Math.min(255, color[2] * shade);
            data[index + 3] = Math.round(255 * opacity);
        }
    }

    const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.needsUpdate = true;
    return texture;
}

export function createCloudTexture(seed, baseOpacity = 0.82) {
    return createProceduralTexture(seed, [0x000000, 0xeeeeff], {
        width: 96,
        height: 48,
        scale: 0.045,
        threshold: 0.56,
        opacity: baseOpacity
    });
}

export function createLiquidTexture(seed, color = 0x285f91) {
    const liquid = new THREE.Color(color);
    return createProceduralTexture(seed, [
        liquid.clone().multiplyScalar(0.72).getHex(),
        liquid.getHex(),
        liquid.clone().offsetHSL(0.01, 0.05, 0.16).getHex()
    ], {
        width: 64,
        height: 32,
        scale: 0.16,
        threshold: 0.38
    });
}
