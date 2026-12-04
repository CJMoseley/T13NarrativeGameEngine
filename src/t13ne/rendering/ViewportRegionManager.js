/**
 * @module Rendering/ViewportRegionManager
 * @description Manages scaled internal WebGL framebuffer resolutions (display size larger than
 * internal canvas size for GPU savings or retro/cel-shaded crispness), Dynamic Resolution Scaling
 * (DRS) synced with EnginePerformanceGovernor, and low-resolution sub-region viewports
 * (cockpit wall monitors, turret feeds, astrogation holomaps, comms PIP) using setViewport/setScissor.
 */

export const RENDER_SCALE_PRESETS = Object.freeze([1.0, 0.75, 0.67, 0.5, 0.33]);

export const VIRTUAL_RESOLUTION_PRESETS = Object.freeze({
    native: null,
    hd720: Object.freeze([1280, 720]),
    qhd540: Object.freeze([960, 540]),
    nHD360: Object.freeze([640, 360])
});

function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
}

export class ViewportRegionManager {
    constructor(options = {}) {
        this.renderScale = clamp(Number(options.renderScale ?? 1.0) || 1.0, 0.25, 1.0);
        this.upscaleFilter = options.upscaleFilter === 'pixelated' ? 'pixelated' : 'smooth';
        this.dynamicResolution = options.dynamicResolution !== undefined ? Boolean(options.dynamicResolution) : true;
        this.virtualResolution = Array.isArray(options.virtualResolution) && options.virtualResolution.length === 2
            ? [Math.max(160, Math.trunc(options.virtualResolution[0])), Math.max(90, Math.trunc(options.virtualResolution[1]))]
            : null;
        this.subViewportScale = clamp(Number(options.subViewportScale ?? 0.5) || 0.5, 0.2, 1.0);

        this.displayWidth = Math.max(1, Math.trunc(Number(options.displayWidth ?? 1280) || 1280));
        this.displayHeight = Math.max(1, Math.trunc(Number(options.displayHeight ?? 720) || 720));
        this.internalWidth = this.displayWidth;
        this.internalHeight = this.displayHeight;
        this.effectiveScale = this.renderScale;

        this.regions = new Map();
    }

    configure({
        renderScale,
        upscaleFilter,
        dynamicResolution,
        virtualResolution,
        subViewportScale
    } = {}) {
        if (renderScale !== undefined && Number.isFinite(Number(renderScale))) {
            this.renderScale = clamp(Number(renderScale), 0.25, 1.0);
        }
        if (upscaleFilter === 'pixelated' || upscaleFilter === 'smooth') {
            this.upscaleFilter = upscaleFilter;
        }
        if (dynamicResolution !== undefined) {
            this.dynamicResolution = Boolean(dynamicResolution);
        }
        if (virtualResolution !== undefined) {
            if (typeof virtualResolution === 'string' && VIRTUAL_RESOLUTION_PRESETS[virtualResolution] !== undefined) {
                const preset = VIRTUAL_RESOLUTION_PRESETS[virtualResolution];
                this.virtualResolution = preset ? [...preset] : null;
            } else if (Array.isArray(virtualResolution) && virtualResolution.length === 2) {
                this.virtualResolution = [
                    Math.max(160, Math.trunc(Number(virtualResolution[0]) || 640)),
                    Math.max(90, Math.trunc(Number(virtualResolution[1]) || 360))
                ];
            } else if (virtualResolution === null) {
                this.virtualResolution = null;
            }
        }
        if (subViewportScale !== undefined && Number.isFinite(Number(subViewportScale))) {
            this.subViewportScale = clamp(Number(subViewportScale), 0.2, 1.0);
        }
        return this.getState();
    }

    computeInternalSize(displayW, displayH, { performanceGovernor = null } = {}) {
        const safeW = Math.max(160, Math.trunc(Number(displayW) || this.displayWidth || 1280));
        const safeH = Math.max(90, Math.trunc(Number(displayH) || this.displayHeight || 720));
        this.displayWidth = safeW;
        this.displayHeight = safeH;

        let drsFactor = 1.0;
        if (this.dynamicResolution && performanceGovernor) {
            const tier = String(performanceGovernor.tier || 'nominal');
            if (tier === 'survival' || tier === 'critical') drsFactor = 0.6;
            else if (tier === 'base_limit' || tier === 'reduced') drsFactor = 0.78;
            else if (tier === 'degraded') drsFactor = 0.88;
        }

        const effectiveScale = clamp(this.renderScale * drsFactor, 0.25, 1.0);
        this.effectiveScale = Number(effectiveScale.toFixed(3));

        if (this.virtualResolution) {
            this.internalWidth = Math.max(160, Math.round(this.virtualResolution[0] * drsFactor));
            this.internalHeight = Math.max(90, Math.round(this.virtualResolution[1] * drsFactor));
        } else {
            this.internalWidth = Math.max(160, Math.round(safeW * effectiveScale));
            this.internalHeight = Math.max(90, Math.round(safeH * effectiveScale));
        }

        return {
            width: this.internalWidth,
            height: this.internalHeight,
            effectiveScale: this.effectiveScale,
            displayWidth: safeW,
            displayHeight: safeH,
            upscaleFilter: this.upscaleFilter
        };
    }

    applyToRenderer(renderer, displayW, displayH, options = {}) {
        const size = this.computeInternalSize(displayW, displayH, options);
        if (renderer && typeof renderer.setSize === 'function') {
            // updateStyle = false keeps CSS dimensions independent from internal drawing buffer!
            renderer.setSize(size.width, size.height, false);
        }
        const dom = renderer?.domElement;
        if (dom?.style) {
            dom.style.width = '100%';
            dom.style.height = '100%';
            dom.style.display = 'block';
            dom.style.imageRendering = this.upscaleFilter === 'pixelated' ? 'pixelated' : 'auto';
        }
        return size;
    }

    registerRegion(id, spec = {}) {
        const cleanId = String(id || '').trim();
        if (!cleanId) throw new Error('ViewportRegionManager.registerRegion requires an id');
        const entry = {
            id: cleanId,
            label: String(spec.label || cleanId),
            x: Number.isFinite(Number(spec.x)) ? Number(spec.x) : 0.65,
            y: Number.isFinite(Number(spec.y)) ? Number(spec.y) : 0.62,
            width: clamp(Number(spec.width ?? 0.32) || 0.32, 0.05, 1.0),
            height: clamp(Number(spec.height ?? 0.32) || 0.32, 0.05, 1.0),
            normalized: spec.normalized !== false,
            scale: Number.isFinite(Number(spec.scale)) ? clamp(Number(spec.scale), 0.2, 1.0) : null,
            scene: spec.scene || null,
            camera: spec.camera || null,
            active: spec.active !== false,
            clearDepth: spec.clearDepth !== false
        };
        this.regions.set(cleanId, entry);
        return entry;
    }

    setRegionActive(id, active) {
        const entry = this.regions.get(String(id));
        if (!entry) return false;
        entry.active = Boolean(active);
        return true;
    }

    removeRegion(id) {
        return this.regions.delete(String(id));
    }

    getRegionPixelRect(id, renderW = this.internalWidth, renderH = this.internalHeight) {
        const entry = this.regions.get(String(id));
        if (!entry) return null;
        const wTotal = Math.max(1, Math.trunc(renderW));
        const hTotal = Math.max(1, Math.trunc(renderH));
        const subScale = entry.scale ?? this.subViewportScale;

        let px;
        let py;
        let pw;
        let ph;
        if (entry.normalized) {
            px = Math.round(clamp(entry.x, 0, 0.95) * wTotal);
            py = Math.round(clamp(entry.y, 0, 0.95) * hTotal);
            pw = Math.max(32, Math.round(entry.width * wTotal));
            ph = Math.max(24, Math.round(entry.height * hTotal));
        } else {
            px = Math.max(0, Math.round(entry.x));
            py = Math.max(0, Math.round(entry.y));
            pw = Math.max(32, Math.round(entry.width));
            ph = Math.max(24, Math.round(entry.height));
        }
        if (px + pw > wTotal) pw = Math.max(16, wTotal - px);
        if (py + ph > hTotal) ph = Math.max(16, hTotal - py);

        // Track effective virtual sub-sampling dimensions for telemetry/monitors
        return {
            x: px,
            y: py,
            width: pw,
            height: ph,
            virtualSampleWidth: Math.max(32, Math.round(pw * subScale)),
            virtualSampleHeight: Math.max(24, Math.round(ph * subScale))
        };
    }

    renderComposite(renderer, primaryScene, primaryCamera, {
        renderW = null,
        renderH = null
    } = {}) {
        if (!renderer || !primaryScene || !primaryCamera) return false;
        let w = renderW ?? this.internalWidth;
        let h = renderH ?? this.internalHeight;
        if ((renderW === null || renderH === null) && typeof renderer.getSize === 'function') {
            const actual = { x: w, y: h, set(nx, ny) { this.x = nx; this.y = ny; return this; } };
            renderer.getSize(actual);
            if (renderW === null && Number.isFinite(actual.x) && actual.x > 0) w = actual.x;
            if (renderH === null && Number.isFinite(actual.y) && actual.y > 0) h = actual.y;
        }
        w = Math.max(1, Math.trunc(w));
        h = Math.max(1, Math.trunc(h));

        renderer.setScissorTest?.(false);
        renderer.setViewport?.(0, 0, w, h);
        if (primaryCamera.aspect !== undefined) {
            primaryCamera.aspect = w / h;
            primaryCamera.updateProjectionMatrix?.();
        }
        renderer.render(primaryScene, primaryCamera);

        for (const region of this.regions.values()) {
            if (!region.active || !region.scene || !region.camera) continue;
            const rect = this.getRegionPixelRect(region.id, w, h);
            if (!rect || rect.width <= 0 || rect.height <= 0) continue;

            renderer.setScissorTest?.(true);
            renderer.setViewport?.(rect.x, rect.y, rect.width, rect.height);
            renderer.setScissor?.(rect.x, rect.y, rect.width, rect.height);
            if (region.clearDepth) {
                renderer.clearDepth?.();
            }
            if (region.camera.aspect !== undefined) {
                region.camera.aspect = rect.width / Math.max(1, rect.height);
                region.camera.updateProjectionMatrix?.();
            }
            renderer.render(region.scene, region.camera);
        }

        renderer.setScissorTest?.(false);
        renderer.setViewport?.(0, 0, w, h);
        return true;
    }

    getState() {
        return {
            renderScale: this.renderScale,
            effectiveScale: this.effectiveScale,
            upscaleFilter: this.upscaleFilter,
            dynamicResolution: this.dynamicResolution,
            virtualResolution: this.virtualResolution ? [...this.virtualResolution] : null,
            subViewportScale: this.subViewportScale,
            displayWidth: this.displayWidth,
            displayHeight: this.displayHeight,
            internalWidth: this.internalWidth,
            internalHeight: this.internalHeight,
            regions: Array.from(this.regions.values()).map(r => ({
                id: r.id,
                label: r.label,
                active: r.active,
                x: r.x,
                y: r.y,
                width: r.width,
                height: r.height
            }))
        };
    }
}

export default ViewportRegionManager;
