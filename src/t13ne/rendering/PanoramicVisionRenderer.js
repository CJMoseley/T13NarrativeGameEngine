/**
 * @module Rendering/PanoramicVisionRenderer
 * @description Hybrid >140 deg .. 360 deg panoramic vision system:
 *  - Default ('multi_eye'): Spider / Compound multi-eye surround array where forward Principal Eyes
 *    render at 1.0x resolution and lateral/rear eyes render at lower resolution, merged across
 *    angular overlaps via a Perceptual Overlap Blend Matrix (`computePerceptualBlendMatrix`).
 *  - Optional ('cylindrical_360'): Fast scaled-CubeCamera equirectangular/cylindrical shader
 *    spanning up to a full seamless 360 deg horizontal panorama.
 */
import * as THREE from 'three';
import { horizontalToVerticalFov } from '../games/wormhole-racers/WormholeSpeciesAdapter.js';

export const PANORAMIC_RENDER_MODES = Object.freeze(['multi_eye', 'cylindrical_360']);

export const SPIDER_EYE_LAYOUT = Object.freeze([
    Object.freeze({
        id: 'ame_center',
        label: 'Principal Eyes (AME — High-Res Forward)',
        yawOffsetDeg: 0,
        horizontalFovDeg: 100,
        resolutionScale: 1.0,
        perceptualWeight: 1.0,
        viewport: Object.freeze({ x: 0.25, y: 0.0, width: 0.50, height: 1.0 })
    }),
    Object.freeze({
        id: 'ale_left',
        label: 'Anterior Lateral Left (ALE-L)',
        yawOffsetDeg: -72,
        horizontalFovDeg: 86,
        resolutionScale: 0.55,
        perceptualWeight: 0.78,
        viewport: Object.freeze({ x: 0.08, y: 0.06, width: 0.22, height: 0.88 })
    }),
    Object.freeze({
        id: 'ale_right',
        label: 'Anterior Lateral Right (ALE-R)',
        yawOffsetDeg: 72,
        horizontalFovDeg: 86,
        resolutionScale: 0.55,
        perceptualWeight: 0.78,
        viewport: Object.freeze({ x: 0.70, y: 0.06, width: 0.22, height: 0.88 })
    }),
    Object.freeze({
        id: 'pme_left',
        label: 'Posterior Median Flank Left (PME-L)',
        yawOffsetDeg: -130,
        horizontalFovDeg: 82,
        resolutionScale: 0.42,
        perceptualWeight: 0.62,
        viewport: Object.freeze({ x: 0.0, y: 0.12, width: 0.12, height: 0.76 })
    }),
    Object.freeze({
        id: 'pme_right',
        label: 'Posterior Median Flank Right (PME-R)',
        yawOffsetDeg: 130,
        horizontalFovDeg: 82,
        resolutionScale: 0.42,
        perceptualWeight: 0.62,
        viewport: Object.freeze({ x: 0.88, y: 0.12, width: 0.12, height: 0.76 })
    }),
    Object.freeze({
        id: 'ple_rear',
        label: 'Posterior Lateral Rear Wrap (PLE — Motion Peripheral)',
        yawOffsetDeg: 180,
        horizontalFovDeg: 96,
        resolutionScale: 0.35,
        perceptualWeight: 0.52,
        viewport: Object.freeze({ x: 0.32, y: 0.78, width: 0.36, height: 0.22 })
    })
]);

function normalizeAngleDiffDeg(a, b) {
    let diff = ((a - b + 540) % 360) - 180;
    return Math.abs(diff);
}

/**
 * Computes a compact NxN perceptual overlap matrix measuring shared angular cone coverage
 * between eyes plus normalized fusion weights for smooth overlap merging.
 */
export function computePerceptualBlendMatrix(eyes = []) {
    const n = eyes.length;
    const matrix = Array.from({ length: n }, () => new Array(n).fill(0));
    const overlapDegreeSums = new Array(n).fill(0);

    for (let i = 0; i < n; i++) {
        const ei = eyes[i];
        const halfI = (ei.horizontalFovDeg || 90) * 0.5;
        for (let j = 0; j < n; j++) {
            if (i === j) {
                matrix[i][j] = 1.0;
                continue;
            }
            const ej = eyes[j];
            const halfJ = (ej.horizontalFovDeg || 90) * 0.5;
            const sep = normalizeAngleDiffDeg(ei.yawOffsetDeg || 0, ej.yawOffsetDeg || 0);
            const overlap = Math.max(0, (halfI + halfJ) - sep);
            const normalized = Number(Math.min(1, overlap / Math.max(1, Math.min(ei.horizontalFovDeg, ej.horizontalFovDeg))).toFixed(3));
            matrix[i][j] = normalized;
            overlapDegreeSums[i] += overlap;
        }
    }

    const totalWeight = eyes.reduce((acc, e) => acc + (e.perceptualWeight || 0.5), 0) || 1;
    const eyeWeights = eyes.map(e => Number(((e.perceptualWeight || 0.5) / totalWeight).toFixed(3)));

    return {
        eyeCount: n,
        matrix,
        overlapDegreeSums: overlapDegreeSums.map(v => Number(v.toFixed(1))),
        eyeWeights,
        hasPeripheralOverlap: overlapDegreeSums.some(v => v > 0)
    };
}

export const PANORAMIC_360_SHADER = {
    uniforms: {
        tCube: { value: null },
        u_horizontalFovRad: { value: Math.PI * 2 },
        u_verticalFovRad: { value: Math.PI * 0.55 },
        u_yawOffsetRad: { value: 0.0 }
    },
    vertexShader: `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = vec4(position.xy, 0.0, 1.0);
        }
    `,
    fragmentShader: `
        uniform samplerCube tCube;
        uniform float u_horizontalFovRad;
        uniform float u_verticalFovRad;
        uniform float u_yawOffsetRad;
        varying vec2 vUv;

        void main() {
            float yaw = (vUv.x - 0.5) * u_horizontalFovRad + u_yawOffsetRad;
            float pitch = (vUv.y - 0.5) * u_verticalFovRad;
            vec3 dir = normalize(vec3(
                sin(yaw) * cos(pitch),
                sin(pitch),
                cos(yaw) * cos(pitch)
            ));
            // Vignette very slightly only at non-360 edges when < 360 deg
            float edge = (u_horizontalFovRad < 6.2) ? smoothstep(0.0, 0.04, vUv.x) * smoothstep(1.0, 0.96, vUv.x) : 1.0;
            gl_FragColor = vec4(textureCube(tCube, dir).rgb * mix(0.85, 1.0, edge), 1.0);
        }
    `
};

export class PanoramicVisionRenderer {
    constructor(options = {}) {
        this.mode = PANORAMIC_RENDER_MODES.includes(options.mode) ? options.mode : 'multi_eye';
        this._eyeCam = new THREE.PerspectiveCamera(75, 1, 0.1, 25000);
        this._upVec = new THREE.Vector3(0, 1, 0);
        this._rotQuat = new THREE.Quaternion();
        this._cubeTarget = null;
        this._cubeCamera = null;
        this._quadScene = null;
        this._quadCam = null;
        this._quadMat = null;
        this.lastPerceptualMatrix = null;
    }

    setMode(mode = 'multi_eye') {
        const clean = String(mode || '').trim();
        if (!PANORAMIC_RENDER_MODES.includes(clean)) {
            return { ok: false, error: 'UNKNOWN_PANORAMIC_MODE', mode: this.mode };
        }
        this.mode = clean;
        return { ok: true, mode: this.mode };
    }

    buildEyeRig(horizontalFovDeg = 360, { speciesId = 'SPECIES_ARACHNOID', eyeCount = 8 } = {}) {
        const hFov = Math.min(360, Math.max(70, Number(horizontalFovDeg) || 95));
        if (hFov <= 140) {
            const single = [{
                id: 'primary_binocular',
                label: 'Forward Binocular View',
                yawOffsetDeg: 0,
                horizontalFovDeg: hFov,
                resolutionScale: 1.0,
                perceptualWeight: 1.0,
                viewport: { x: 0, y: 0, width: 1, height: 1 }
            }];
            this.lastPerceptualMatrix = computePerceptualBlendMatrix(single);
            return {
                mode: 'single_camera',
                horizontalFovDeg: hFov,
                eyes: single,
                perceptualMatrix: this.lastPerceptualMatrix
            };
        }

        const isSpider = String(speciesId).includes('ARACHNOID') || String(speciesId).includes('FIRST_RELIC') || eyeCount >= 6 || hFov >= 320;
        const eyes = isSpider
            ? SPIDER_EYE_LAYOUT.map(e => ({ ...e, viewport: { ...e.viewport } }))
            : [
                SPIDER_EYE_LAYOUT[0],
                { ...SPIDER_EYE_LAYOUT[1], yawOffsetDeg: -Math.min(100, hFov * 0.34), resolutionScale: 0.58 },
                { ...SPIDER_EYE_LAYOUT[2], yawOffsetDeg: Math.min(100, hFov * 0.34), resolutionScale: 0.58 }
            ].map(e => ({ ...e, viewport: { ...e.viewport } }));

        this.lastPerceptualMatrix = computePerceptualBlendMatrix(eyes);
        return {
            mode: this.mode,
            horizontalFovDeg: hFov,
            eyes,
            perceptualMatrix: this.lastPerceptualMatrix
        };
    }

    _ensureCubeResources(cubeSize = 256) {
        if (!this._cubeTarget || this._cubeTarget.width !== cubeSize) {
            this._cubeTarget?.dispose?.();
            this._cubeTarget = new THREE.WebGLCubeRenderTarget(cubeSize, {
                generateMipmaps: false,
                minFilter: THREE.LinearFilter,
                magFilter: THREE.LinearFilter
            });
            this._cubeCamera = new THREE.CubeCamera(0.2, 25000, this._cubeTarget);
        }
        if (!this._quadScene) {
            this._quadScene = new THREE.Scene();
            this._quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
            this._quadMat = new THREE.ShaderMaterial({
                uniforms: THREE.UniformsUtils.clone(PANORAMIC_360_SHADER.uniforms),
                vertexShader: PANORAMIC_360_SHADER.vertexShader,
                fragmentShader: PANORAMIC_360_SHADER.fragmentShader,
                depthTest: false,
                depthWrite: false
            });
            const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this._quadMat);
            this._quadScene.add(quad);
        }
    }

    renderMultiEye(renderer, scene, baseCamera, {
        horizontalFovDeg = 360,
        speciesId = 'SPECIES_ARACHNOID',
        eyeCount = 8,
        renderW = 1280,
        renderH = 720
    } = {}) {
        const rig = this.buildEyeRig(horizontalFovDeg, { speciesId, eyeCount });
        if (!renderer || !scene || !baseCamera) return rig;

        const wTotal = Math.max(160, Math.trunc(renderW));
        const hTotal = Math.max(90, Math.trunc(renderH));

        for (const eye of rig.eyes) {
            const vx = Math.round(eye.viewport.x * wTotal);
            const vy = Math.round(eye.viewport.y * hTotal);
            const vw = Math.max(24, Math.round(eye.viewport.width * wTotal));
            const vh = Math.max(24, Math.round(eye.viewport.height * hTotal));
            const aspect = vw / Math.max(1, vh);

            this._eyeCam.position.copy(baseCamera.position);
            this._rotQuat.setFromAxisAngle(this._upVec, THREE.MathUtils.degToRad(-eye.yawOffsetDeg));
            this._eyeCam.quaternion.copy(baseCamera.quaternion).multiply(this._rotQuat);
            this._eyeCam.aspect = aspect;
            this._eyeCam.fov = horizontalToVerticalFov(Math.min(135, eye.horizontalFovDeg), aspect);
            this._eyeCam.updateProjectionMatrix();

            renderer.setScissorTest?.(true);
            renderer.setViewport?.(vx, vy, vw, vh);
            renderer.setScissor?.(vx, vy, vw, vh);
            renderer.clearDepth?.();
            renderer.render(scene, this._eyeCam);
        }

        renderer.setScissorTest?.(false);
        renderer.setViewport?.(0, 0, wTotal, hTotal);
        return rig;
    }

    renderCylindrical360(renderer, scene, baseCamera, {
        horizontalFovDeg = 360,
        renderScale = 1.0,
        performanceGovernor = null
    } = {}) {
        const tier = performanceGovernor?.tier || 'nominal';
        const baseCube = tier === 'survival' ? 128 : (renderScale <= 0.67 ? 192 : 256);
        if (!renderer || !scene || !baseCamera) {
            return { mode: 'cylindrical_360', cubeResolution: baseCube, horizontalFovDeg };
        }
        this._ensureCubeResources(baseCube);
        this._cubeCamera.position.copy(baseCamera.position);
        this._cubeCamera.update(renderer, scene);

        this._quadMat.uniforms.tCube.value = this._cubeTarget.texture;
        this._quadMat.uniforms.u_horizontalFovRad.value = THREE.MathUtils.degToRad(Math.min(360, horizontalFovDeg));
        this._quadMat.uniforms.u_verticalFovRad.value = THREE.MathUtils.degToRad(Math.min(140, Math.max(70, baseCamera.fov * 1.35 || 95)));
        renderer.setScissorTest?.(false);
        renderer.render(this._quadScene, this._quadCam);
        return { mode: 'cylindrical_360', cubeResolution: baseCube, horizontalFovDeg };
    }

    render(renderer, scene, baseCamera, options = {}) {
        const hFov = Number(options.horizontalFovDeg ?? 95);
        if (hFov <= 140) {
            if (renderer && scene && baseCamera) {
                renderer.setScissorTest?.(false);
                renderer.render(scene, baseCamera);
            }
            return { mode: 'single_camera', horizontalFovDeg: hFov };
        }
        if (this.mode === 'cylindrical_360') {
            return this.renderCylindrical360(renderer, scene, baseCamera, options);
        }
        return this.renderMultiEye(renderer, scene, baseCamera, options);
    }

    dispose() {
        this._cubeTarget?.dispose?.();
        this._quadMat?.dispose?.();
    }
}

export default PanoramicVisionRenderer;
