import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { LuminosityShader } from 'three/examples/jsm/shaders/LuminosityShader.js';
import { SobelOperatorShader } from 'three/examples/jsm/shaders/SobelOperatorShader.js';
import { RenderStyleManager } from './RenderStyleManager.js';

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
