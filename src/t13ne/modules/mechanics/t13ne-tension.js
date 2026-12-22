import Logger from '../../core/Logger.js';
import { EventBus } from '../../core/EventBus.js';
import CodexLoader from '../codex/CodexLoader.js';

class T13NE_Tension {
    constructor() {
        this.initialized = false;
        this.tensionLevel = 0;
        this.tiers = {
            scene: 0,
            act: 0,
            plot: 0
        };
    }

    async initialize(t13ne) {
        this.t13ne = t13ne;
        try {
            this.tensionLevels = await CodexLoader.getData('drama', 'tensionLevels.json') || [];
        } catch (e) {
            Logger.warn("T13NE_Tension: Failed to load tensionLevels data.", e);
        }
        this.initialized = true;
        Logger.message("T13NE_Tension: Initialized.");
    }

    setPlotSuspense(level) {
        this.tiers.plot = this._clampRaw(level);
        this._updateTension(Math.max(this.tiers.scene, this.tiers.act, this.tiers.plot));
    }

    setSceneSuspense(level) {
        this.tiers.scene = this._clampRaw(level);
        this._updateTension(Math.max(this.tiers.scene, this.tiers.act, this.tiers.plot));
    }

    setActSuspense(level) {
        this.tiers.act = this._clampRaw(level);
        this._updateTension(Math.max(this.tiers.scene, this.tiers.act, this.tiers.plot));
    }

    getTierSuspense(tier) {
        const key = String(tier || '').toLowerCase();
        return this.tiers[key] ?? 0;
    }

    getHierarchyState() {
        return {
            scene: this.tiers.scene,
            act: this.tiers.act,
            plot: this.tiers.plot,
            effective: this.tensionLevel,
            normalized: this.normalizeTensionLevel(this.tensionLevel)
        };
    }

    /**
     * Propagates a Pull delta from a tier upward through the 3-tier hierarchy (Scene -> Act -> Plot).
     */
    propagatePull(sourceTier = 'scene', delta = 1, { cascade = true } = {}) {
        const key = String(sourceTier || 'scene').toLowerCase();
        const step = Number(delta || 0);
        if (!['scene', 'act', 'plot'].includes(key)) {
            throw new Error(`Invalid tension tier: ${sourceTier}`);
        }

        this.tiers[key] = this._clampRaw(this.tiers[key] + step);

        if (cascade && step !== 0) {
            const sign = Math.sign(step);
            const mag = Math.abs(step);
            if (key === 'scene') {
                const actDelta = sign * Math.max(1, Math.floor(mag / 2));
                this.tiers.act = this._clampRaw(this.tiers.act + actDelta);
                const plotDelta = sign * Math.floor(Math.abs(actDelta) / 2);
                if (plotDelta !== 0) {
                    this.tiers.plot = this._clampRaw(this.tiers.plot + plotDelta);
                }
            } else if (key === 'act') {
                const plotDelta = sign * Math.max(1, Math.floor(mag / 2));
                this.tiers.plot = this._clampRaw(this.tiers.plot + plotDelta);
            }
        }

        this._updateTension(Math.max(this.tiers.scene, this.tiers.act, this.tiers.plot));
        return this.getHierarchyState();
    }

    getTensionLevel() {
        return this.tensionLevel;
    }

    /**
     * Normalizes raw tension (0..11) to 1..6 scale.
     * @param {number} level
     * @returns {number}
     */
    normalizeTensionLevel(level = this.tensionLevel) {
        return Math.max(1, Math.min(6, Math.ceil(Number(level || 0) / 2) || 1));
    }

    /**
     * Converts 1..6 Tension band to canonical 0..11 Suspense scale.
     */
    toSuspense11(tension6) {
        const t = Math.max(1, Math.min(6, Math.trunc(Number(tension6 || 1))));
        return Math.min(11, Math.max(0, (t * 2) - 1));
    }

    /**
     * Converts canonical 0..11 Suspense scale to 1..6 Tension band.
     */
    toTension6(suspense11) {
        return this.normalizeTensionLevel(suspense11);
    }

    /**
     * Hierarchical 2-delta Pull propagation on an 8-rank T13Plot tree.
     * If |node.tensionLevel - parent.tensionLevel| >= 2 (and no Referee Break veto),
     * pulls parent 1 step closer and recurses upward.
     */
    propagatePlotPull(node, options = {}) {
        if (!node || !node.parentPlot && !node.parent || options.refereeBreakVeto) return;
        const parent = node.parentPlot || node.parent;
        const delta = Number(node.tensionLevel || 0) - Number(parent.tensionLevel || 0);
        if (Math.abs(delta) >= 2) {
            parent.tensionLevel = Number(parent.tensionLevel || 0) + Math.sign(delta);
            this.propagatePlotPull(parent, options);
        }
    }

    /**
     * Projects Conflict Force Levels (FLs), Stress, and Monster threat from tension.
     */
    projectConflictMetrics(level = this.tensionLevel, options = {}) {
        const rawLevel = this._clampRaw(level);
        const normalizedLevel = this.normalizeTensionLevel(rawLevel);
        const baseFL = Number(options.baseFL || 0);
        const baseStress = Number(options.baseStress || 0);
        const baseMonster = Number(options.baseMonster || 0);

        return {
            rawLevel,
            normalizedLevel,
            conflictFL: normalizedLevel + baseFL,
            stressCap: normalizedLevel * 2 + baseStress,
            monsterRating: normalizedLevel * 3 + baseMonster,
            hazardTier: Math.min(9, Math.max(1, normalizedLevel + Math.floor(rawLevel / 4)))
        };
    }

    /**
     * Retrieves the description data for a specific tension level.
     * @param {number} level
     * @returns {object|null}
     */
    getSuspenseData(level) {
        if (!this.tensionLevels || this.tensionLevels.length === 0) return null;
        const normalizedLevel = this.normalizeTensionLevel(level);
        return this.tensionLevels.find(l => l.Tension_Level === normalizedLevel) || this.tensionLevels[0];
    }

    _clampRaw(level) {
        return Math.max(0, Math.min(11, Number(level || 0)));
    }

    _updateTension(level) {
        this.tensionLevel = this._clampRaw(level);
        Logger.message(`T13NE_Tension: Tension updated to ${this.tensionLevel}`);
        EventBus.emit('tension:update', {
            level: this.tensionLevel,
            normalized: this.normalizeTensionLevel(this.tensionLevel),
            tiers: { ...this.tiers }
        });
    }
}

export default new T13NE_Tension();
