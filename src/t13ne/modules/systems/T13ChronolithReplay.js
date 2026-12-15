/**
 * @module Modules/Systems/T13ChronolithReplay
 * @description Unified serialization, deterministic replay, and state diffing of
 * T13Session, Composite Descendants, delta t13-content-package, and PRNG state.
 */

function fnv1a32(str) {
    let h = 0x811c9dc5;
    const s = String(str);
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
}

function deepClone(value) {
    if (value === null || typeof value !== 'object') return value;
    if (typeof value.serialize === 'function') return deepClone(value.serialize());
    if (typeof value.toJSON === 'function') return deepClone(value.toJSON());
    if (Array.isArray(value)) return value.map(deepClone);
    const out = {};
    for (const k of Object.keys(value)) {
        out[k] = deepClone(value[k]);
    }
    return out;
}

function canonicalStringify(value) {
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return '[' + value.map(canonicalStringify).join(',') + ']';
    }
    const keys = Object.keys(value).sort();
    return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalStringify(value[k])).join(',') + '}';
}

function diffValues(a, b, path = '', out = { added: [], removed: [], changed: [] }) {
    if (a === b) return out;
    const aObj = a !== null && typeof a === 'object';
    const bObj = b !== null && typeof b === 'object';

    if (!aObj || !bObj || Array.isArray(a) !== Array.isArray(b)) {
        if (canonicalStringify(a) !== canonicalStringify(b)) {
            out.changed.push({ path: path || '$', before: a, after: b });
        }
        return out;
    }

    if (Array.isArray(a)) {
        const maxLen = Math.max(a.length, b.length);
        for (let i = 0; i < maxLen; i++) {
            const p = `${path}[${i}]`;
            if (i >= a.length) {
                out.added.push({ path: p, value: b[i] });
            } else if (i >= b.length) {
                out.removed.push({ path: p, value: a[i] });
            } else {
                diffValues(a[i], b[i], p, out);
            }
        }
        return out;
    }

    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of [...keys].sort()) {
        const p = path ? `${path}.${k}` : k;
        const inA = Object.prototype.hasOwnProperty.call(a, k);
        const inB = Object.prototype.hasOwnProperty.call(b, k);
        if (!inA && inB) {
            out.added.push({ path: p, value: b[k] });
        } else if (inA && !inB) {
            out.removed.push({ path: p, value: a[k] });
        } else {
            diffValues(a[k], b[k], p, out);
        }
    }
    return out;
}

export class T13ChronolithReplay {
    static captureSnapshot({
        session = null,
        descendants = [],
        deltaPackage = null,
        prngState = null,
        meta = {}
    } = {}) {
        const payload = {
            schema: 't13-chronolith-snapshot',
            version: '1.0.0',
            session: deepClone(session),
            descendants: Array.isArray(descendants) ? descendants.map(deepClone) : deepClone(descendants),
            deltaPackage: deepClone(deltaPackage),
            prngState: deepClone(prngState),
            meta: deepClone(meta)
        };
        const checksum = fnv1a32(canonicalStringify({
            session: payload.session,
            descendants: payload.descendants,
            deltaPackage: payload.deltaPackage,
            prngState: payload.prngState
        }));
        return {
            ...payload,
            checksum
        };
    }

    static serializeSnapshot(snapshot) {
        return JSON.stringify(snapshot);
    }

    static deserializeSnapshot(json) {
        const parsed = typeof json === 'string' ? JSON.parse(json) : deepClone(json);
        if (!parsed || parsed.schema !== 't13-chronolith-snapshot') {
            throw new Error('T13ChronolithReplay.deserializeSnapshot: invalid snapshot schema.');
        }
        return parsed;
    }

    static replayLog({ initialSnapshot, actions = [], reducer }) {
        if (typeof reducer !== 'function') {
            throw new Error('T13ChronolithReplay.replayLog: reducer must be a function.');
        }
        let current = T13ChronolithReplay.captureSnapshot(initialSnapshot);
        const trace = [];

        for (let i = 0; i < actions.length; i++) {
            const action = actions[i];
            const nextState = reducer(deepClone(current), deepClone(action), i);
            current = T13ChronolithReplay.captureSnapshot(nextState);
            trace.push({
                step: i,
                actionType: action && action.type ? String(action.type) : 'UNKNOWN',
                checksum: current.checksum
            });
        }

        return {
            finalSnapshot: current,
            trace,
            checksum: current.checksum
        };
    }

    static diffSnapshots(snapshotA, snapshotB) {
        const a = T13ChronolithReplay.captureSnapshot(snapshotA || {});
        const b = T13ChronolithReplay.captureSnapshot(snapshotB || {});

        const sections = {
            session: diffValues(a.session, b.session),
            descendants: diffValues(a.descendants, b.descendants),
            deltaPackage: diffValues(a.deltaPackage, b.deltaPackage),
            prngState: diffValues(a.prngState, b.prngState)
        };

        const equal = Object.values(sections).every(
            s => s.added.length === 0 && s.removed.length === 0 && s.changed.length === 0
        );

        return {
            equal,
            checksumA: a.checksum,
            checksumB: b.checksum,
            sections
        };
    }
}

export default T13ChronolithReplay;
