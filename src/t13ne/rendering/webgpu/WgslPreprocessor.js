/**
 * Minimal line-based WGSL preprocessor.
 *
 * WGSL has no preprocessor; the shared kernel library (shaders/wgsl) uses comment directives so the
 * same file stays valid-looking WGSL and can be specialised per capability tier:
 *
 *   //#if SUBGROUPS      //#if !F16      //#else      //#endif
 *
 * Directives may be nested. Unknown defines are treated as false.
 */
export function preprocessWgsl(source, defines = {}) {
    const lines = String(source).split(/\r?\n/);
    const out = [];
    // Stack frames: { parentActive, branchTaken, active }
    const stack = [];
    let active = true;

    lines.forEach((line, idx) => {
        const m = line.match(/^\s*\/\/#(if|else|endif)\b\s*(!?)\s*([A-Za-z_][A-Za-z0-9_]*)?\s*$/);
        if (!m) {
            if (active) out.push(line);
            return;
        }
        const [, kind, neg, name] = m;
        if (kind === 'if') {
            if (!name) throw new Error(`WGSL preprocessor: //#if without a name at line ${idx + 1}`);
            const value = Boolean(defines[name]);
            const cond = neg ? !value : value;
            stack.push({ parentActive: active, branchTaken: cond });
            active = active && cond;
        } else if (kind === 'else') {
            const top = stack[stack.length - 1];
            if (!top) throw new Error(`WGSL preprocessor: //#else without //#if at line ${idx + 1}`);
            active = top.parentActive && !top.branchTaken;
            top.branchTaken = true;
        } else {
            const top = stack.pop();
            if (!top) throw new Error(`WGSL preprocessor: //#endif without //#if at line ${idx + 1}`);
            active = top.parentActive;
        }
    });

    if (stack.length) throw new Error('WGSL preprocessor: unterminated //#if block');
    return out.join('\n');
}
