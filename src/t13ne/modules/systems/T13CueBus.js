/**
 * @module Modules/Systems/T13CueBus
 * @description Pure, deterministic, zero-DOM typed Narrative Cue & Event Bus
 * bridging T13 mechanics to game engines (3D, audio, VFX, UI, physics).
 */

export const CANONICAL_CUE_TYPES = Object.freeze([
    'WOUND_INFLICTED',
    'WOUND_HEALED',
    'HITCH_TRIGGERED',
    'DRAMA_PLAYED',
    'SHOCK_ROLLED',
    'ATMOSPHERE_SHIFT',
    'THRESHOLD_CROSSED',
    'THRESHOLD_BLOCKED',
    'COMPONENT_MOUNTED',
    'COMPONENT_DETACHED',
    'COMPONENT_DISABLED',
    'TWIST_SPENT',
    'RIVAL_EMERGED',
    'ALTERNATE_INTEGRATED'
]);

export class T13CueBus {
    constructor({ maxHistory = 200 } = {}) {
        this.maxHistory = Math.max(1, Math.trunc(Number(maxHistory) || 200));
        this._listeners = new Map();
        this._anyListeners = new Set();
        this._history = [];
        this._seq = 0;
    }

    on(type, handler) {
        if (typeof handler !== 'function') throw new Error('T13CueBus.on: handler must be a function.');
        const key = String(type);
        if (!this._listeners.has(key)) this._listeners.set(key, new Set());
        this._listeners.get(key).add(handler);
        return () => this.off(key, handler);
    }

    once(type, handler) {
        if (typeof handler !== 'function') throw new Error('T13CueBus.once: handler must be a function.');
        const unsub = this.on(type, (cue) => {
            unsub();
            handler(cue);
        });
        return unsub;
    }

    off(type, handler) {
        const set = this._listeners.get(String(type));
        if (set) set.delete(handler);
    }

    onAny(handler) {
        if (typeof handler !== 'function') throw new Error('T13CueBus.onAny: handler must be a function.');
        this._anyListeners.add(handler);
        return () => this._anyListeners.delete(handler);
    }

    emit(type, payload = {}, meta = {}) {
        const cue = {
            seq: ++this._seq,
            type: String(type),
            payload: payload && typeof payload === 'object' ? { ...payload } : { value: payload },
            meta: meta && typeof meta === 'object' ? { ...meta } : {}
        };

        this._history.push(cue);
        if (this._history.length > this.maxHistory) {
            this._history.splice(0, this._history.length - this.maxHistory);
        }

        const errors = [];
        const typed = this._listeners.get(cue.type);
        if (typed) {
            for (const fn of [...typed]) {
                try {
                    fn(cue);
                } catch (err) {
                    errors.push(err);
                }
            }
        }
        for (const fn of [...this._anyListeners]) {
            try {
                fn(cue);
            } catch (err) {
                errors.push(err);
            }
        }

        return { cue, errors };
    }

    getHistory({ type = null, sinceSeq = 0 } = {}) {
        const t = type ? String(type) : null;
        const minSeq = Number(sinceSeq) || 0;
        return this._history.filter(c => c.seq > minSeq && (!t || c.type === t));
    }

    clearHistory() {
        this._history = [];
    }

    serializeHistory() {
        return {
            seq: this._seq,
            maxHistory: this.maxHistory,
            history: this._history.map(c => ({ ...c, payload: { ...c.payload }, meta: { ...c.meta } }))
        };
    }
}

export function createCueBus(options = {}) {
    return new T13CueBus(options);
}

export default {
    CANONICAL_CUE_TYPES,
    T13CueBus,
    createCueBus
};
