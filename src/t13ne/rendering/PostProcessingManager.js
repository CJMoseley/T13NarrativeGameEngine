import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { LuminosityShader } from 'three/examples/jsm/shaders/LuminosityShader.js';
import { SobelOperatorShader } from 'three/examples/jsm/shaders/SobelOperatorShader.js';
import { RenderStyleManager } from './RenderStyleManager.js';
import { createNeuralUpscalerPass } from './UnifiedRenderPipeline.js';

export const INK_OUTLINE_COMPOSITE_SHADER = Object.freeze({
    uniforms: {
        tDiffuse: { value: null },
        uResolution: { value: new THREE.Vector2(1280, 720) },
        uEdgeStrength: { value: 0.65 },
        uInkColor: { value: new THREE.Color(0x101014) }
    },
    vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `,
    fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uResolution;
        uniform float uEdgeStrength;
        uniform vec3 uInkColor;
        varying vec2 vUv;

        void main() {
            vec2 texel = 1.0 / max(uResolution, vec2(1.0));
            vec4 center = texture2D(tDiffuse, vUv);
            vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb;
            vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb;
            vec3 e = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb;
            vec3 w = texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb;
            float edge = length(n - s) + length(e - w);
            float mask = smoothstep(0.15, 0.65, edge) * uEdgeStrength;
            vec3 finalColor = mix(center.rgb, uInkColor, clamp(mask, 0.0, 1.0));
            gl_FragColor = vec4(finalColor, center.a);
        }
    `
});

/**
 * @module Rendering/PostProcessingManager
 * @description Manages post-processing effects (Sobel Edge Detection) and selectable scene shader presets.
 */
export class PostProcessingManager {
    constructor(renderer, scene, camera, options = {}) {
        this.renderer = renderer;
        this.scene = scene;
        this.camera = camera;
        this.styleManager = options.styleManager || new RenderStyleManager({ mode: options.shaderMode || 'cel_cartoon' });
        this.enableEdgePass = Boolean(options.enableEdgePass ?? true);

        this.composer = new EffectComposer(renderer);
        this.composer.addPass(new RenderPass(scene, camera));

        // 1. Luminosity pass (needed for Sobel)
        this.effectGrayScale = new ShaderPass(LuminosityShader);
        this.effectGrayScale.enabled = this.enableEdgePass && this.styleManager.getPreset().outlineEnabled === true;
        this.composer.addPass(this.effectGrayScale);

        // 2. Sobel pass
        this.effectSobel = new ShaderPass(SobelOperatorShader);
        this.effectSobel.enabled = this.effectGrayScale.enabled;
        const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
        const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const h = typeof window !== 'undefined' ? window.innerHeight : 720;
        this.effectSobel.uniforms['resolution'].value.set(w * dpr, h * dpr);
        this.composer.addPass(this.effectSobel);

        // 3. Color-preserving Ink-Outline Composite pass
        this.effectInkComposite = new ShaderPass(INK_OUTLINE_COMPOSITE_SHADER);
        this.effectInkComposite.uniforms.uResolution.value.set(w * dpr, h * dpr);
        this.effectInkComposite.enabled = false;
        this.composer.addPass(this.effectInkComposite);

        // 4. Node 7 Neural Upscaler pass
        this.effectNeuralUpscaler = createNeuralUpscalerPass({ srcWidth: w, srcHeight: h, dstWidth: w, dstHeight: h });
        this.effectNeuralUpscaler.enabled = false;
        this.composer.addPass(this.effectNeuralUpscaler);
    }

    configurePipelinePreset(presetId) {
        const res = this.styleManager.setPipelinePreset(presetId);
        if (res.ok) {
            const p = res.preset;
            this.effectInkComposite.enabled = Boolean(p.inkOutline);
            this.effectNeuralUpscaler.enabled = Boolean(p.neuralUpscaler);
            const w = this.effectNeuralUpscaler.uniforms?.uDstResolution?.value?.x || 1920;
            const h = this.effectNeuralUpscaler.uniforms?.uDstResolution?.value?.y || 1080;
            const srcH = p.neuralUpscaler ? Math.min(h, p.internalHeight || 720) : h;
            const srcW = Math.max(1, Math.round(srcH * (w / Math.max(1, h))));
            this.effectNeuralUpscaler.uniforms?.uSrcResolution?.value?.set(srcW, srcH);
        }
        return res;
    }

    setStyleMode(modeId) {
        const res = this.styleManager.setMode(modeId);
        if (res.ok) {
            const useOutline = this.enableEdgePass && res.preset.outlineEnabled === true;
            this.effectGrayScale.enabled = useOutline;
            this.effectSobel.enabled = useOutline;
            if (this.scene) this.styleManager.applyToScene(this.scene, res.activeMode);
        }
        return res;
    }

    getStyleMode() {
        return this.styleManager.activeMode;
    }

    render() {
        this.composer.render();
    }

    setSize(width, height) {
        this.composer.setSize(width, height);
        const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
        this.effectSobel.uniforms['resolution'].value.set(width * dpr, height * dpr);
    }
}
