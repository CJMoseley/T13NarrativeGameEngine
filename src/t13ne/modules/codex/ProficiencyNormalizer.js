/**
 * Normalizes Proficiency records from Core (wrapped `{ id, prof: { Name, Description, Tags } }`)
 * or flat `{ id, Name, Description, Tags }` into a consistent flat shape with `String(id)`.
 *
 * @param {object|null|undefined} rec
 * @returns {object|null}
 */
export function unwrapProficiency(rec) {
    if (!rec || typeof rec !== 'object') return null;

    if (rec.prof && typeof rec.prof === 'object') {
        const inner = rec.prof;
        const rawId = rec.id ?? inner.id;
        return {
            ...inner,
            id: rawId != null ? String(rawId) : '',
            Name: inner.Name ?? rec.Name ?? '',
            Description: inner.Description ?? rec.Description ?? '',
            Tags: inner.Tags ?? rec.Tags ?? {}
        };
    }

    const rawId = rec.id;
    return {
        ...rec,
        id: rawId != null ? String(rawId) : '',
        Name: rec.Name ?? '',
        Description: rec.Description ?? '',
        Tags: rec.Tags ?? {}
    };
}
