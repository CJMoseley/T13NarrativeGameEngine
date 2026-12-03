import Logger from './Logger.js';
import { EventBus } from './EventBus.js';

export const FPS_THRESHOLDS = Object.freeze({
    TARGET_FPS: 60,
    BASE_OPS_LIMIT_FPS: 30,
    SURVIVAL_FLOOR_FPS: 15
});

export const PERFORMANCE_TIERS = Object.freeze({
    NOMINAL: 'nominal',
    DEGRADED: 'degraded',
    BASE_OPS_ONLY: 'base_ops_only',
    EMERGENCY_SURVIVAL: 'emergency_survival'
});

function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
}

function mapTierToLegacyMode(tier) {
    if (tier === PERFORMANCE_TIERS.NOMINAL) return 'high';
    if (tier === PERFORMANCE_TIERS.DEGRADED) return 'medium';
    return 'low';
}

/**
 * Deterministic FPS Governor enforcing 60 FPS target, 30 FPS hard limit for non-base operations,
 * and 15 FPS survival floor while always protecting wormhole integrity, rival ship visibility,
 * and core manual flight controls. Uses pre-allocated ring buffers for zero per-frame allocations.
 */
export class EnginePerformanceGovernor {
    constructor({
        historySize = 30,
        targetFps = FPS_THRESHOLDS.TARGET_FPS,
        baseOpsLimitFps = FPS_THRESHOLDS.BASE_OPS_LIMIT_FPS,
        survivalFloorFps = FPS_THRESHOLDS.SURVIVAL_FLOOR_FPS
    } = {}) {
        this.historySize = Math.max(4, Math.trunc(historySize) || 30);
        this.targetFps = Math.max(30, Number(targetFps) || FPS_THRESHOLDS.TARGET_FPS);
        this.baseOpsLimitFps = Math.max(15, Number(baseOpsLimitFps) || FPS_THRESHOLDS.BASE_OPS_LIMIT_FPS);
        this.survivalFloorFps = Math.max(5, Number(survivalFloorFps) || FPS_THRESHOLDS.SURVIVAL_FLOOR_FPS);

        this._frameRing = new Float64Array(this.historySize);
        this._sortedScratch = new Float64Array(this.historySize);
        this._ringIndex = 0;
        this._sampleCount = 0;

        this.currentFps = this.targetFps;
        this.avgFps = this.targetFps;
        this.avgFrameMs = 1000 / this.targetFps;
        this.p95FrameMs = 1000 / this.targetFps;
        this.p99FrameMs = 1000 / this.targetFps;
        this.droppedFrames = 0;
        this.totalFrames = 0;

        this.tier = PERFORMANCE_TIERS.NOMINAL;
        this.budget = this.evaluateForFps(this.targetFps);
    }

    evaluateForFps(fps = this.avgFps) {
        const safeFps = Number.isFinite(fps) ? Math.max(1, fps) : this.targetFps;

        if (safeFps >= this.targetFps) {
            return {
                tier: PERFORMANCE_TIERS.NOMINAL,
                fps: safeFps,
                sensorsScale: 1.0,
                sensorUpdateHz: 20,
                sensorNoise: 0,
                sensorsDegradedToBase: false,
                commsAnimFps: 30,
                commsGlitchLevel: 0,
                commsRenderMode: 'live_3d',
                autoRepairScale: 1.0,
                autoRepairEnabled: true,
                autoTunerScale: 1.0,
                autoTunerEnabled: true,
                particlesEnabled: true,
                ambientSceneryAnimations: true,
                sceneryLodBias: 1.0,
                shipLodBias: 1.0,
                normalRecomputeStride: 1,
                pixelRatioCap: 2.0,
                maxPhysicsSubSteps: 3,
                wormholeIntegrityProtected: true,
                rivalShipsAlwaysVisible: true,
                baseFlightControlsActive: true
            };
        }

        if (safeFps >= this.baseOpsLimitFps) {
            const span = Math.max(1, this.targetFps - this.baseOpsLimitFps);
            const headroom = clamp((safeFps - this.baseOpsLimitFps) / span, 0, 1);
            return {
                tier: PERFORMANCE_TIERS.DEGRADED,
                fps: safeFps,
                sensorsScale: Number((0.2 + 0.65 * headroom).toFixed(3)),
                sensorUpdateHz: Math.round(4 + 10 * headroom),
                sensorNoise: Number((0.55 - 0.45 * headroom).toFixed(3)),
                sensorsDegradedToBase: false,
                commsAnimFps: Math.round(3 + 12 * headroom),
                commsGlitchLevel: Number((0.65 - 0.5 * headroom).toFixed(3)),
                commsRenderMode: 'throttled_portrait',
                autoRepairScale: Number((0.15 + 0.6 * headroom).toFixed(3)),
                autoRepairEnabled: true,
                autoTunerScale: Number((0.15 + 0.6 * headroom).toFixed(3)),
                autoTunerEnabled: true,
                particlesEnabled: safeFps >= 48,
                ambientSceneryAnimations: safeFps >= 42,
                sceneryLodBias: Number((0.45 + 0.5 * headroom).toFixed(3)),
                shipLodBias: Number((0.8 + 0.2 * headroom).toFixed(3)),
                normalRecomputeStride: 1,
                pixelRatioCap: Number((1.0 + 0.5 * headroom).toFixed(2)),
                maxPhysicsSubSteps: 2,
                wormholeIntegrityProtected: true,
                rivalShipsAlwaysVisible: true,
                baseFlightControlsActive: true
            };
        }

        if (safeFps >= this.survivalFloorFps) {
            return {
                tier: PERFORMANCE_TIERS.BASE_OPS_ONLY,
                fps: safeFps,
                sensorsScale: 0,
                sensorUpdateHz: 2,
                sensorNoise: 0.85,
                sensorsDegradedToBase: true,
                commsAnimFps: 0,
                commsGlitchLevel: 0.8,
                commsRenderMode: 'waveform_static',
                autoRepairScale: 0,
                autoRepairEnabled: false,
                autoTunerScale: 0,
                autoTunerEnabled: false,
                particlesEnabled: false,
                ambientSceneryAnimations: false,
                sceneryLodBias: 0.35,
                shipLodBias: 0.75,
                normalRecomputeStride: 1,
                pixelRatioCap: 1.0,
                maxPhysicsSubSteps: 2,
                wormholeIntegrityProtected: true,
                rivalShipsAlwaysVisible: true,
                baseFlightControlsActive: true
            };
        }

        return {
            tier: PERFORMANCE_TIERS.EMERGENCY_SURVIVAL,
            fps: safeFps,
            sensorsScale: 0,
            sensorUpdateHz: 1,
            sensorNoise: 0.95,
            sensorsDegradedToBase: true,
            commsAnimFps: 0,
            commsGlitchLevel: 0.95,
            commsRenderMode: 'text_burst_only',
            autoRepairScale: 0,
            autoRepairEnabled: false,
            autoTunerScale: 0,
            autoTunerEnabled: false,
            particlesEnabled: false,
            ambientSceneryAnimations: false,
            sceneryLodBias: 0.25,
            shipLodBias: 0.55,
            normalRecomputeStride: 2,
            pixelRatioCap: 0.75,
            maxPhysicsSubSteps: 1,
            wormholeIntegrityProtected: true,
            rivalShipsAlwaysVisible: true,
            baseFlightControlsActive: true
        };
    }

    /**
     * Records a measured frame time in milliseconds (zero heap allocation).
     */
    recordFrame(frameMs, now = 0) {
        const dtMs = clamp(Number(frameMs) || 16.6667, 0.5, 500);
        this.totalFrames++;
        if (dtMs > 33.34) {
            this.droppedFrames++;
        }

        this._frameRing[this._ringIndex] = dtMs;
        this._ringIndex = (this._ringIndex + 1) % this.historySize;
        if (this._sampleCount < this.historySize) {
            this._sampleCount++;
        }

        let sumMs = 0;
        for (let i = 0; i < this._sampleCount; i++) {
            const v = this._frameRing[i];
            sumMs += v;
            this._sortedScratch[i] = v;
        }
        const activeSlice = this._sortedScratch.subarray(0, this._sampleCount);
        activeSlice.sort();

        this.avgFrameMs = sumMs / this._sampleCount;
        this.currentFps = 1000 / dtMs;
        this.avgFps = 1000 / Math.max(0.5, this.avgFrameMs);
        const p95Idx = Math.min(this._sampleCount - 1, Math.floor(this._sampleCount * 0.95));
        const p99Idx = Math.min(this._sampleCount - 1, Math.floor(this._sampleCount * 0.99));
        this.p95FrameMs = activeSlice[p95Idx];
        this.p99FrameMs = activeSlice[p99Idx];

        const nextBudget = this.evaluateForFps(this.avgFps);
        const prevTier = this.tier;
        this.tier = nextBudget.tier;
        this.budget = nextBudget;
        this.lastRecordedAt = now;

        if (prevTier !== this.tier) {
            EventBus.emit('performance:governor_tier_change', {
                previousTier: prevTier,
                tier: this.tier,
                avgFps: this.avgFps,
                budget: this.budget
            });
        }
        return this.budget;
    }

    setTargetFpsOverride(fps) {
        const safeFps = clamp(Number(fps) || this.targetFps, 1, 240);
        this.avgFps = safeFps;
        this.currentFps = safeFps;
        this.avgFrameMs = 1000 / safeFps;
        this.p95FrameMs = this.avgFrameMs;
        this.p99FrameMs = this.avgFrameMs;
        const prevTier = this.tier;
        this.budget = this.evaluateForFps(safeFps);
        this.tier = this.budget.tier;
        if (prevTier !== this.tier) {
            EventBus.emit('performance:governor_tier_change', {
                previousTier: prevTier,
                tier: this.tier,
                avgFps: this.avgFps,
                budget: this.budget
            });
        }
        return this.budget;
    }

    getBudget() {
        return this.budget;
    }

    /**
     * Clamps raw frame delta to avoid physics spiral-of-death while returning safe substep caps.
     */
    computeSafeStep(rawDt = 1 / 60, fixedStep = 1 / 60) {
        const clampedDt = clamp(Number(rawDt) || fixedStep, 0.001, 1 / 15);
        const step = Math.max(0.004, Number(fixedStep) || (1 / 60));
        const desiredSubSteps = Math.max(1, Math.ceil(clampedDt / step));
        const maxSubSteps = this.budget?.maxPhysicsSubSteps ?? 3;
        return {
            stepDt: clampedDt,
            subSteps: Math.min(maxSubSteps, desiredSubSteps),
            maxSubSteps
        };
    }

    getTelemetry() {
        return {
            tier: this.tier,
            legacyMode: mapTierToLegacyMode(this.tier),
            currentFps: Number(this.currentFps.toFixed(2)),
            avgFps: Number(this.avgFps.toFixed(2)),
            avgFrameMs: Number(this.avgFrameMs.toFixed(3)),
            p95FrameMs: Number(this.p95FrameMs.toFixed(3)),
            p99FrameMs: Number(this.p99FrameMs.toFixed(3)),
            droppedFrames: this.droppedFrames,
            totalFrames: this.totalFrames,
            budget: this.budget
        };
    }
}

export class PerformanceMonitor {
    constructor(viewManager) {
        this.viewManager = viewManager;
        this.governor = new EnginePerformanceGovernor();
        this.lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
        this.frameCount = 0;
        this.fps = 60;
        this.tier = 'high'; // legacy alias: 'high' | 'medium' | 'low'
        this.isRunning = false;

        this.fpsHistory = [];
        this.HISTORY_SIZE = 10;
        this.CHECK_INTERVAL = 1000; // ms
        this._lastFrameTs = this.lastTime;
    }

    start() {
        if (this.isRunning) return;
        this.isRunning = true;
        this.lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
        this._lastFrameTs = this.lastTime;
        this.update();

        this.checkTimer = setInterval(() => this.checkTier(), this.CHECK_INTERVAL);
        Logger.message("PerformanceMonitor started.");
    }

    stop() {
        this.isRunning = false;
        if (this.checkTimer) clearInterval(this.checkTimer);
        if (this._rafId && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
    }

    update() {
        if (!this.isRunning) return;

        this.frameCount++;
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const frameMs = Math.max(0.5, now - this._lastFrameTs);
        this._lastFrameTs = now;
        this.governor.recordFrame(frameMs, now);

        const delta = now - this.lastTime;
        if (delta >= 1000) {
            this.fps = (this.frameCount * 1000) / delta;
            this.frameCount = 0;
            this.lastTime = now;

            this.fpsHistory.push(this.fps);
            if (this.fpsHistory.length > this.HISTORY_SIZE) this.fpsHistory.shift();
        }

        if (typeof requestAnimationFrame === 'function') {
            this._rafId = requestAnimationFrame(() => this.update());
        }
    }

    checkTier() {
        if (this.fpsHistory.length < 3) return;

        const avgFps = this.fpsHistory.reduce((a, b) => a + b, 0) / this.fpsHistory.length;
        const budget = this.governor.setTargetFpsOverride(avgFps);
        const newTier = mapTierToLegacyMode(budget.tier);

        if (newTier !== this.tier) {
            this.tier = newTier;
            this.applyTierSettings();
            EventBus.emit('performance:tier_change', this.tier);
            Logger.message(`Performance tier changed to: ${this.tier} [${budget.tier}] (Avg FPS: ${avgFps.toFixed(1)})`);
        }
    }

    applyTierSettings() {
        try {
            const budget = this.governor.getBudget();
            const music = this.viewManager?.engine?.getModule?.('Music');
            if (music && typeof music.setPerformanceMode === 'function') {
                music.setPerformanceMode(this.tier, budget);
            }

            const gameEngine = this.viewManager?.gameEngine;
            if (gameEngine && gameEngine.shipFactory && typeof gameEngine.shipFactory.setPerformanceMode === 'function') {
                gameEngine.shipFactory.setPerformanceMode(this.tier, budget);
            }

            if (typeof this.viewManager?.applyPerformanceBudget === 'function') {
                this.viewManager.applyPerformanceBudget(budget);
            }

            // Update current scene if it supports it
            if (this.viewManager?.currentScene && typeof this.viewManager.currentScene.setPerformanceMode === 'function') {
                this.viewManager.currentScene.setPerformanceMode(this.tier, budget);
            }
        } catch (e) {
            Logger.warn("PerformanceMonitor: Failed to apply tier settings.", e);
        }
    }
}
