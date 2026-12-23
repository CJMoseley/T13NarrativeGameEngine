import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { LuminosityShader } from 'three/examples/jsm/shaders/LuminosityShader.js';
import { SobelOperatorShader } from 'three/examples/jsm/shaders/SobelOperatorShader.js';
import { RenderStyleManager } from './RenderStyleManager.js';
import { createNeuralUpscalerPass } from './UnifiedRenderPipeline.js';

export const ETCHING_ENGRAVING_SHADER = Object.freeze({
    uniforms: {
        tDiffuse: { value: null },
        uResolution: { value: new THREE.Vector2(1280, 720) },
        uLineDensity: { value: 48.0 },
        uCrossHatchThreshold: { value: 0.45 },
        uInkColor: { value: new THREE.Color(0x181410) },
        uPaperColor: { value: new THREE.Color(0xf2e9d8) },
        uPaperGrain: { value: 0.18 },
        uContourStrength: { value: 0.85 }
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
        uniform float uLineDensity;
        uniform float uCrossHatchThreshold;
        uniform vec3 uInkColor;
        uniform vec3 uPaperColor;
        uniform float uPaperGrain;
        uniform float uContourStrength;
        varying vec2 vUv;
        void main() {
            vec2 texel = 1.0 / max(uResolution, vec2(1.0));
            vec3 c = texture2D(tDiffuse, vUv).rgb;
            vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb;
            vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb;
            vec3 e = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb;
            vec3 w = texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb;
            float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
            float edge = (length(n - s) + length(e - w)) * uContourStrength;
            float hatchA = step(0.55, fract((vUv.x + vUv.y) * uLineDensity));
            float hatchB = step(0.55, fract((vUv.x - vUv.y) * uLineDensity));
            float grain = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
            float ink = 0.0;
            if (luma < 0.75) ink = max(ink, hatchA * 0.6);
            if (luma < uCrossHatchThreshold) ink = max(ink, hatchB * 0.85);
            if (luma < 0.16 && grain > 0.35) ink = 1.0;
            ink = clamp(ink + smoothstep(0.14, 0.55, edge), 0.0, 1.0);
            vec3 paper = uPaperColor * (1.0 - (grain - 0.5) * uPaperGrain * 0.25);
            gl_FragColor = vec4(mix(paper, uInkColor, ink), 1.0);
        }
    `
});

export const VOXEL_BLUR_SHADER = Object.freeze({
    uniforms: {
        tDiffuse: { value: null },
        uResolution: { value: new THREE.Vector2(1280, 720) },
        uRadius: { value: 1.5 },
        uEdgeThreshold: { value: 0.18 }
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
        uniform float uRadius;
        uniform float uEdgeThreshold;
        varying vec2 vUv;
        void main() {
            vec2 texel = uRadius / max(uResolution, vec2(1.0));
            vec4 center = texture2D(tDiffuse, vUv);
            vec3 sum = center.rgb;
            float wSum = 1.0;
            vec2 offs[4];
            offs[0] = vec2(texel.x, 0.0);
            offs[1] = vec2(-texel.x, 0.0);
            offs[2] = vec2(0.0, texel.y);
            offs[3] = vec2(0.0, -texel.y);
            for (int i = 0; i < 4; i++) {
                vec3 s = texture2D(tDiffuse, vUv + offs[i]).rgb;
                float diff = length(s - center.rgb);
                float w = exp(-diff / max(0.01, uEdgeThreshold));
                sum += s * w;
                wSum += w;
            }
            gl_FragColor = vec4(sum / wSum, center.a);
        }
    `
});

export const VIGNETTE_COLOR_GRADING_GAMMA_SHADER = Object.freeze({
    uniforms: {
        tDiffuse: { value: null },
        uResolution: { value: new THREE.Vector2(1280, 720) },
        uVignetteMode: { value: 1 }, // 0=none, 1=shaded, 2=blurred, 3=hybrid
        uVignetteIntensity: { value: 0.35 },
        uVignetteRadius: { value: 0.72 },
        uVignetteSoftness: { value: 0.35 },
        uBlurStrength: { value: 0.4 },
        uVignetteColor: { value: new THREE.Color(0x05060b) },
        uExposure: { value: 1.0 },
        uContrast: { value: 1.0 },
        uSaturation: { value: 1.0 },
        uTemperature: { value: 0.0 },
        uTint: { value: 0.0 },
        uGamma: { value: 1.0 },
        uBrightness: { value: 1.0 }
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
        uniform float uVignetteMode;
        uniform float uVignetteIntensity;
        uniform float uVignetteRadius;
        uniform float uVignetteSoftness;
        uniform float uBlurStrength;
        uniform vec3 uVignetteColor;
        uniform float uExposure;
        uniform float uContrast;
        uniform float uSaturation;
        uniform float uTemperature;
        uniform float uTint;
        uniform float uGamma;
        uniform float uBrightness;
        varying vec2 vUv;
        void main() {
            vec4 base = texture2D(tDiffuse, vUv);
            vec3 col = base.rgb;
            float dist = length(vUv - vec2(0.5)) * 1.4142;
            float vig = smoothstep(uVignetteRadius - uVignetteSoftness, uVignetteRadius + uVignetteSoftness, dist);
            if (uVignetteMode >= 1.5) {
                vec2 texel = (uBlurStrength * 3.0 * vig) / max(uResolution, vec2(1.0));
                vec3 blurred = (
                    texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb +
                    texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb +
                    texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb +
                    texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb
                ) * 0.25;
                col = mix(col, blurred, clamp(vig * uBlurStrength, 0.0, 1.0));
            }
            if (uVignetteMode == 1.0 || uVignetteMode >= 2.5) {
                col = mix(col, uVignetteColor, clamp(vig * uVignetteIntensity, 0.0, 1.0));
            }
            col *= uExposure * uBrightness;
            col.r += uTemperature * 0.08;
            col.b -= uTemperature * 0.08;
            col.g += uTint * 0.06;
            col = (col - 0.5) * uContrast + 0.5;
            float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
            col = mix(vec3(luma), col, uSaturation);
            col = pow(max(col, vec3(0.0)), vec3(1.0 / max(0.1, uGamma)));
            gl_FragColor = vec4(clamp(col, 0.0, 1.0), base.a);
        }
    `
});

export const PIXEL_ART_UPSCALER_SHADER = Object.freeze({
    uniforms: {
        tDiffuse: { value: null },
        uSrcResolution: { value: new THREE.Vector2(320, 180) }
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
        uniform vec2 uSrcResolution;
        varying vec2 vUv;
        void main() {
            vec2 texel = vUv * uSrcResolution;
            vec2 seam = floor(texel + 0.5);
            vec2 sharpUv = (seam + clamp((texel - seam) / max(fwidth(texel), vec2(0.001)), -0.5, 0.5)) / max(uSrcResolution, vec2(1.0));
            gl_FragColor = texture2D(tDiffuse, clamp(sharpUv, 0.0, 1.0));
        }
    `
});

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

        // 5. Wave 11B: Voxel Blur, Pixel-Art Upscaler, Vignette + Color Grading + Gamma
        this.effectVoxelBlur = new ShaderPass(VOXEL_BLUR_SHADER);
        this.effectVoxelBlur.uniforms.uResolution.value.set(w * dpr, h * dpr);
        this.effectVoxelBlur.enabled = false;
        this.composer.addPass(this.effectVoxelBlur);

        this.effectPixelArtUpscaler = new ShaderPass(PIXEL_ART_UPSCALER_SHADER);
        this.effectPixelArtUpscaler.enabled = false;
        this.composer.addPass(this.effectPixelArtUpscaler);

        this.effectGrading = new ShaderPass(VIGNETTE_COLOR_GRADING_GAMMA_SHADER);
        this.effectGrading.uniforms.uResolution.value.set(w * dpr, h * dpr);
        this.effectGrading.enabled = true;
        this.composer.addPass(this.effectGrading);

        this.effectEtching = new ShaderPass(ETCHING_ENGRAVING_SHADER);
        this.effectEtching.uniforms.uResolution.value.set(w * dpr, h * dpr);
        this.effectEtching.enabled = false;
        this.composer.addPass(this.effectEtching);
    }

    applyRenderEngineSettings(settings = {}) {
        const a = settings.author || {};
        const c = settings.client || {};
        if (a.voxelBlur && this.effectVoxelBlur) {
            this.effectVoxelBlur.enabled = Boolean(a.voxelBlur.enabled);
            this.effectVoxelBlur.uniforms.uRadius.value = a.voxelBlur.radius ?? 1.5;
            this.effectVoxelBlur.uniforms.uEdgeThreshold.value = a.voxelBlur.edgeThreshold ?? 0.18;
        }
        if (a.upscalerProfile && this.effectPixelArtUpscaler) {
            this.effectPixelArtUpscaler.enabled = a.upscalerProfile === 'pixel_art_sharp';
        }
        if (this.effectGrading) {
            const u = this.effectGrading.uniforms;
            if (a.vignette) {
                const modeMap = { none: 0, shaded: 1, blurred: 2, hybrid: 3 };
                u.uVignetteMode.value = modeMap[a.vignette.mode] ?? 1;
                u.uVignetteIntensity.value = a.vignette.intensity ?? 0.35;
                u.uVignetteRadius.value = a.vignette.radius ?? 0.72;
                u.uVignetteSoftness.value = a.vignette.softness ?? 0.35;
                u.uBlurStrength.value = a.vignette.blurStrength ?? 0.4;
                if (a.vignette.color) u.uVignetteColor.value.set(a.vignette.color);
            }
            if (a.colorGrading) {
                u.uExposure.value = a.colorGrading.exposure ?? 1.0;
                u.uContrast.value = a.colorGrading.contrast ?? 1.0;
                u.uSaturation.value = a.colorGrading.saturation ?? 1.0;
                u.uTemperature.value = a.colorGrading.temperature ?? 0.0;
                u.uTint.value = a.colorGrading.tint ?? 0.0;
            }
            if (c.gamma !== undefined) u.uGamma.value = c.gamma;
            if (c.brightness !== undefined) u.uBrightness.value = c.brightness;
        }
        if (a.etching && this.effectEtching) {
            this.effectEtching.enabled = Boolean(a.etching.enabled);
            const eu = this.effectEtching.uniforms;
            eu.uLineDensity.value = a.etching.lineDensity ?? 48.0;
            eu.uCrossHatchThreshold.value = a.etching.crossHatchThreshold ?? 0.45;
            eu.uPaperGrain.value = a.etching.paperGrain ?? 0.18;
            eu.uContourStrength.value = a.etching.contourStrength ?? 0.85;
            if (a.etching.inkColor) eu.uInkColor.value.set(a.etching.inkColor);
            if (a.etching.paperColor) eu.uPaperColor.value.set(a.etching.paperColor);
        }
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
