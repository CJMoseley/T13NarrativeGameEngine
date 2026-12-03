/**
 * @module Core/SaveGameManager
 * @description Versioned, Node- and browser-safe Save/Load manager supporting Quicksave,
 * Autosave, manual slots, JSON export/import validation, and lossless seed-first restoration
 * across CampaignLoopController, T13Session, GameSettingsStore, and UnifiedCameraController.
 */

export const SAVE_SCHEMA_VERSION = 1;
export const DEFAULT_SAVE_SLOTS = Object.freeze(['quicksave', 'autosave', 'slot-1', 'slot-2', 'slot-3']);

function sanitizeSlotId(slotId) {
    const clean = String(slotId || 'quicksave').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    return clean || 'quicksave';
}

export class SaveGameManager {
    constructor({
        storage = null,
        keyPrefix = 'T13NE_SAVE_SLOT_',
        indexKey = 'T13NE_SAVE_INDEX_V1',
        maxSaveBytes = 512 * 1024,
        chiSaveCost = 1,
        chiLoadCost = 1
    } = {}) {
        this.keyPrefix = String(keyPrefix || 'T13NE_SAVE_SLOT_');
        this.indexKey = String(indexKey || 'T13NE_SAVE_INDEX_V1');
        this.maxSaveBytes = Math.max(4096, Math.trunc(Number(maxSaveBytes) || 512 * 1024));
        this.chiSaveCost = Math.max(0, Number(chiSaveCost) || 0);
        this.chiLoadCost = Math.max(0, Number(chiLoadCost) || 0);
        this._memoryMap = new Map();
        this.storage = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    }

    _getItem(key) {
        if (this.storage && typeof this.storage.getItem === 'function') {
            return this.storage.getItem(key);
        }
        return this._memoryMap.get(key) ?? null;
    }

    _setItem(key, val) {
        if (this.storage && typeof this.storage.setItem === 'function') {
            this.storage.setItem(key, val);
            return;
        }
        this._memoryMap.set(key, val);
    }

    _removeItem(key) {
        if (this.storage && typeof this.storage.removeItem === 'function') {
            this.storage.removeItem(key);
            return;
        }
        this._memoryMap.delete(key);
    }

    _readIndex() {
        try {
            const raw = this._getItem(this.indexKey);
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }

    _writeIndex(entries) {
        this._setItem(this.indexKey, JSON.stringify(entries));
    }

    saveGame(slotId = 'quicksave', {
        campaign = null,
        session = null,
        settingsStore = null,
        cameraController = null,
        chiPurse = null,
        enforceChiCost = true,
        label = null
    } = {}) {
        const cleanSlot = sanitizeSlotId(slotId);
        const purse = chiPurse || campaign?.economy?.walletPurse || null;
        let chiCostPaid = 0;
        if (purse && enforceChiCost !== false && this.chiSaveCost > 0) {
            const avail = Number(purse.get?.('Chi') ?? 0);
            if (avail < this.chiSaveCost) {
                return {
                    ok: false,
                    error: 'INSUFFICIENT_CHI',
                    action: 'save',
                    required: this.chiSaveCost,
                    available: avail
                };
            }
            purse.add('Chi', -this.chiSaveCost);
            chiCostPaid = this.chiSaveCost;
        }

        const campaignData = campaign?.exportSaveData
            ? campaign.exportSaveData()
            : null;
        const sessionSnapshot = session?.exportSnapshot
            ? session.exportSnapshot()
            : (session?.serialize ? session.serialize() : null);
        const settings = settingsStore?.getSettings ? settingsStore.getSettings() : null;
        const cameraState = cameraController?.getState ? cameraController.getState() : null;

        const savedAt = new Date().toISOString();
        const summary = {
            slotId: cleanSlot,
            label: label || `${cleanSlot} — ${campaignData?.currentSystemId || 'Campaign'}`,
            savedAt,
            seed: campaignData?.seed || null,
            phase: campaignData?.phase || null,
            systemId: campaignData?.currentSystemId || null,
            dockedStationId: campaignData?.dockedStationId || null,
            walletWealth: campaignData?.walletWealth ?? null,
            chiRemaining: purse ? Number(purse.get?.('Chi') ?? 0) : null,
            perspective: cameraState?.perspective || settings?.camera?.perspective || 'third_person'
        };

        const payload = {
            version: SAVE_SCHEMA_VERSION,
            slotId: cleanSlot,
            label: summary.label,
            savedAt,
            summary,
            campaign: campaignData,
            sessionSnapshot,
            settings,
            cameraState
        };

        const json = JSON.stringify(payload);
        const bytes = typeof Buffer !== 'undefined'
            ? Buffer.byteLength(json, 'utf8')
            : json.length;
        if (bytes > this.maxSaveBytes) {
            if (purse && chiCostPaid > 0) purse.add('Chi', chiCostPaid);
            return { ok: false, error: 'SAVE_OVERSIZED', bytes, maxSaveBytes: this.maxSaveBytes };
        }

        this._setItem(`${this.keyPrefix}${cleanSlot}`, json);

        const idx = this._readIndex().filter(e => e && e.slotId !== cleanSlot);
        idx.unshift({ ...summary, bytes });
        this._writeIndex(idx.slice(0, 32));

        return {
            ok: true,
            slotId: cleanSlot,
            bytes,
            chiCostPaid,
            remainingChi: summary.chiRemaining,
            summary
        };
    }

    async loadGame(slotId = 'quicksave', {
        campaign = null,
        session = null,
        settingsStore = null,
        cameraController = null,
        chiPurse = null,
        enforceChiCost = true
    } = {}) {
        const cleanSlot = sanitizeSlotId(slotId);
        const raw = this._getItem(`${this.keyPrefix}${cleanSlot}`);
        if (!raw) {
            return { ok: false, error: 'SAVE_NOT_FOUND', slotId: cleanSlot };
        }

        let parsed;
        try {
            parsed = JSON.parse(raw);
        } catch {
            return { ok: false, error: 'SAVE_CORRUPT', slotId: cleanSlot };
        }

        if (!parsed || parsed.version !== SAVE_SCHEMA_VERSION) {
            return { ok: false, error: 'UNSUPPORTED_SAVE_VERSION', version: parsed?.version ?? null };
        }

        const purse = chiPurse || campaign?.economy?.walletPurse || null;
        let chiCostPaid = 0;
        let postLoadChiCeiling = null;
        if (purse && enforceChiCost !== false && this.chiLoadCost > 0) {
            const avail = Number(purse.get?.('Chi') ?? 0);
            if (avail < this.chiLoadCost) {
                return {
                    ok: false,
                    error: 'INSUFFICIENT_CHI',
                    action: 'load',
                    required: this.chiLoadCost,
                    available: avail
                };
            }
            purse.add('Chi', -this.chiLoadCost);
            chiCostPaid = this.chiLoadCost;
            postLoadChiCeiling = Number(purse.get?.('Chi') ?? 0);
        }

        let campaignRestore = null;
        if (campaign?.restoreFromSave && parsed.campaign) {
            campaignRestore = await campaign.restoreFromSave(parsed.campaign);
            // Anti-save-scum invariant: loading a saved timeline cannot refill Chi above post-load remainder
            if (postLoadChiCeiling !== null && campaign.economy?.walletPurse) {
                const curChi = Number(campaign.economy.walletPurse.get('Chi') ?? 0);
                if (curChi > postLoadChiCeiling) {
                    campaign.economy.walletPurse.add('Chi', postLoadChiCeiling - curChi);
                }
            }
        }

        if (settingsStore?.updateSettings && parsed.settings) {
            settingsStore.updateSettings(parsed.settings, { persist: true, emit: true });
        }

        if (cameraController && parsed.cameraState) {
            if (parsed.cameraState.perspective) cameraController.setPerspective?.(parsed.cameraState.perspective);
            if (parsed.cameraState.context) cameraController.setContext?.(parsed.cameraState.context);
        }

        if (session && parsed.sessionSnapshot) {
            if (typeof session.importSnapshot === 'function') {
                session.importSnapshot(parsed.sessionSnapshot);
            } else if (typeof session.loadSnapshot === 'function') {
                session.loadSnapshot(parsed.sessionSnapshot);
            }
        }

        return {
            ok: true,
            slotId: cleanSlot,
            chiCostPaid,
            remainingChi: campaign?.economy?.getChiBalance?.() ?? (purse ? Number(purse.get?.('Chi') ?? 0) : null),
            summary: parsed.summary || null,
            campaignRestore,
            data: parsed
        };
    }

    listSlots() {
        return this._readIndex();
    }

    deleteSlot(slotId) {
        const cleanSlot = sanitizeSlotId(slotId);
        const key = `${this.keyPrefix}${cleanSlot}`;
        const existed = Boolean(this._getItem(key));
        this._removeItem(key);
        const nextIdx = this._readIndex().filter(e => e && e.slotId !== cleanSlot);
        this._writeIndex(nextIdx);
        return { ok: existed, slotId: cleanSlot };
    }

    exportSaveJson(slotId = 'quicksave') {
        const cleanSlot = sanitizeSlotId(slotId);
        const raw = this._getItem(`${this.keyPrefix}${cleanSlot}`);
        if (!raw) return { ok: false, error: 'SAVE_NOT_FOUND', slotId: cleanSlot };
        return { ok: true, slotId: cleanSlot, json: raw };
    }

    importSaveJson(slotId = 'slot-1', rawJson = '') {
        const cleanSlot = sanitizeSlotId(slotId);
        if (typeof rawJson !== 'string' || !rawJson.trim()) {
            return { ok: false, error: 'EMPTY_IMPORT' };
        }
        const bytes = typeof Buffer !== 'undefined'
            ? Buffer.byteLength(rawJson, 'utf8')
            : rawJson.length;
        if (bytes > this.maxSaveBytes) {
            return { ok: false, error: 'SAVE_OVERSIZED', bytes, maxSaveBytes: this.maxSaveBytes };
        }
        let parsed;
        try {
            parsed = JSON.parse(rawJson);
        } catch {
            return { ok: false, error: 'INVALID_JSON' };
        }
        if (!parsed || parsed.version !== SAVE_SCHEMA_VERSION) {
            return { ok: false, error: 'UNSUPPORTED_SAVE_VERSION', version: parsed?.version ?? null };
        }
        parsed.slotId = cleanSlot;
        const normalized = JSON.stringify(parsed);
        this._setItem(`${this.keyPrefix}${cleanSlot}`, normalized);
        const idx = this._readIndex().filter(e => e && e.slotId !== cleanSlot);
        idx.unshift({
            ...(parsed.summary || {}),
            slotId: cleanSlot,
            savedAt: parsed.savedAt || new Date().toISOString(),
            bytes
        });
        this._writeIndex(idx.slice(0, 32));
        return { ok: true, slotId: cleanSlot, bytes };
    }
}
