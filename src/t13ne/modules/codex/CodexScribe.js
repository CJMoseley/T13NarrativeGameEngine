import Logger from '../../core/Logger.js';
import CodexDB from './CodexDB.js';
import { isSafeProficiencyId } from './ProficiencyIdentity.js';

/**
 * CodexScribe
 * Handles writing data, creating new entries, and saving state.
 */
export class CodexScribe {
    constructor(library, librarian) {
        this.library = library;
        this.librarian = librarian;
        this.dirtyFiles = {};
        this.codexIsDirty = false;
        this.profManifestIsDirty = false;
        this.knotManifestIsDirty = false;
    }

    /**
     * Checks if a given proficiency/knot ID is part of the immutable Core collection.
     * Core items cannot be modified or overwritten at runtime during play.
     */
    isCoreId(id) {
        if (!id) return false;
        const strId = String(id).trim();
        return this.librarian.coreProficiencyIds.has(strId);
    }

    async createProficiency(profData, suggestedId = null) {
        const funcName = 'CodexScribe.createProficiency';
        if (!profData || typeof profData !== 'object' || Array.isArray(profData)) {
            throw new Error('CodexScribe: Proficiency data must be an object.');
        }
        Logger.start(funcName, { name: profData.name, suggestedId });
        await this.librarian._getOrBuildProficiencyManifest();

        const id = suggestedId === null ? null : String(suggestedId);
        if (id !== null && !isSafeProficiencyId(id)) {
            throw new Error(`CodexScribe: Invalid Proficiency ID '${id}'.`);
        }
        if (id !== null && this.isCoreId(id)) {
            const err = new Error(`CodexScribe: Cannot overwrite Core Proficiency ID '${suggestedId}'. Omniversal Core is immutable.`);
            Logger.error(err.message);
            throw err;
        }

        const record = await CodexDB.saveCustomProficiency(profData, id, this.librarian.coreProficiencyIds);
        const newId = record.id;
        const path = `custom-proficiencies/${newId}.json`;
        for (const index of Object.values(this.librarian.profManifest.indexes)) {
            for (const key of Object.keys(index)) {
                index[key] = index[key].filter(value => String(value) !== newId);
                if (!index[key].length) delete index[key];
            }
        }
        this.dirtyFiles[path] = record;
        this.librarian.profManifest.paths[newId] = path;
        this.librarian._indexProficiency(this.librarian.profManifest, newId, record);
        this.librarian._calcNextProfId();
        this.profManifestIsDirty = true;
        Logger.message(`CodexScribe: Created/Updated custom proficiency ID '${newId}'.`);
        Logger.end(funcName, newId);
        return newId;
    }

    async createKnot(knotData, suggestedId = null) {
        const funcName = 'CodexScribe.createKnot';
        Logger.start(funcName, { name: knotData.name, suggestedId });
        await this.librarian._getOrBuildKnotManifest();

        let newId = suggestedId ? String(suggestedId).trim() : String(this.librarian.nextKnotId++);
        if (suggestedId !== null && suggestedId !== undefined && this.isCoreId(newId)) {
            const err = new Error(`CodexScribe: Cannot overwrite Core Knot ID '${suggestedId}'. Omniversal Core is immutable.`);
            Logger.error(err.message);
            throw err;
        }

        let path;
        if (/^\d+$/.test(newId)) {
            const bundleIndex = Math.floor((parseInt(newId, 10) - 1) / 50);
            const subdir = Math.floor(bundleIndex / 50);
            path = `knots/Knots/${subdir}/knots${bundleIndex}.json`;
        } else {
            path = `knots/Custom/${newId}.json`;
        }
        const fullPath = `${this.library.basePath}${path}`;

        let bundleData = this.dirtyFiles[fullPath] || await this.library.getData(path) || {};

        // Merge if exists
        if (bundleData[newId]) {
            bundleData[newId] = { ...bundleData[newId], ...knotData, id: newId };
        } else {
            bundleData[newId] = { id: newId, ...knotData };
        }

        this.dirtyFiles[fullPath] = bundleData;
        this.library.cache[fullPath] = bundleData;
        this.library.cache[path] = bundleData;

        this.librarian.knotManifest.paths[newId] = fullPath;
        this.librarian._indexKnot(this.librarian.knotManifest, newId, bundleData[newId]);
        this.knotManifestIsDirty = true;

        // Save to DB
        const knotRecord = { id: newId, type: 'Knot', ...knotData };
        await CodexDB.saveKnot(knotRecord);

        Logger.message(`CodexScribe: Created/Updated knot ID '${newId}' in '${fullPath}'.`);
        Logger.end(funcName, newId);
        return newId;
    }

    // Internal helper for legacy support, delegates to createProficiency logic implicitly
    _updateManifest(id, prof, filePath) {
        // This is mostly handled by createProficiency now, but kept for compatibility
        this.librarian.profManifest.paths[id] = filePath;
        this.librarian._indexProficiency(this.librarian.profManifest, id, prof);
        this.profManifestIsDirty = true;
    }

    getUnsavedChanges() {
        const changes = { files_to_save: [] };
        for (const path in this.dirtyFiles) {
            changes.files_to_save.push({
                path: path,
                content: JSON.stringify(this.dirtyFiles[path], null, 2)
            });
        }

        if (this.profManifestIsDirty) {
            this.librarian._cacheManifestToLS('T13NE_PROF_MANIFEST', this.librarian.profManifest, 'T13NE_PROF_MANIFEST_VERSION');
        }
        if (this.knotManifestIsDirty) {
            this.librarian._cacheManifestToLS('T13NE_KNOT_MANIFEST', this.librarian.knotManifest, 'T13NE_KNOT_MANIFEST_VERSION');
        }

        return changes;
    }

    async saveGame(game, entities) {
        // Save the Game itself as a SuperKnot
        await this.saveEntityToStore(game);

        for (const ent of entities) {
            await this.saveEntityToStore(ent);
        }
        return game.id;
    }

    async saveEntityToStore(entity) {
        const type = entity.constructor.name;
        let category = 'Knots'; // Default

        if (type === 'T13Game') category = 'Games';
        else if (type === 'Character') category = 'Characters';
        else if (type === 'T13Plot') category = 'Plots';
        else if (type === 'Annex') category = 'Annexes';
        else if (type === 'Descendant') category = 'Descendants';
        else if (type === 'T13Tapestry') category = 'Tapestries';

        // Path structure: knots/Category/ID.json
        const relPath = `knots/${category}/${entity.id}.json`;
        const filePath = `${this.library.basePath}${relPath}`;

        let dataToSave = (typeof entity.serialize === 'function') ? entity.serialize() : JSON.parse(JSON.stringify(entity));
        delete dataToSave.t13ne;
        delete dataToSave.codexLoader;

        // 1. Update Dirty Files (for potential JSON export)
        this.dirtyFiles[filePath] = dataToSave;

        // 2. Update Memory Cache
        this.library.cache[filePath] = dataToSave;
        this.library.cache[relPath] = dataToSave;

        // 3. Update IndexedDB (The real save)
        await CodexDB.saveFile(filePath, dataToSave);
        await CodexDB.saveKnot({ id: entity.id, type: type, ...dataToSave });

        // 4. Update SuperKnot Catalogue if it's a Plot or other key entity
        if (type === 'T13Plot' || type === 'Character') {
            await this.updateSuperKnotCatalogue(entity.id, type, entity.Name || entity.name);
        }
    }

    async updateSuperKnotCatalogue(id, type, name) {
        const cataloguePath = 'knots/superknots/superknot-catalogue.json';
        const fullPath = `${this.library.basePath}${cataloguePath}`;
        
        let catalogue = this.dirtyFiles[fullPath] || await this.library.getData(cataloguePath) || [];
        if (!Array.isArray(catalogue)) catalogue = [];

        const existing = catalogue.find(item => item.id === id);
        if (existing) {
            existing.name = name;
            existing.type = type;
            existing.updatedAt = Date.now();
        } else {
            catalogue.push({ id, type, name, createdAt: Date.now(), updatedAt: Date.now() });
        }

        this.dirtyFiles[fullPath] = catalogue;
        this.library.cache[fullPath] = catalogue;
        this.library.cache[cataloguePath] = catalogue;
        
        // Also save to DB
        await CodexDB.saveFile(fullPath, catalogue);
    }

    async loadEntity(entityId, type) {
        // Try DB first via getKnot
        const knot = await CodexDB.getKnot(entityId);
        if (knot) return this._reconstructEntity(knot, type || knot.type);

        // Fallback to file path construction if not in DB index but file exists
        let category = 'Knots';
        if (type === 'Character') category = 'Characters';
        // ... (other mappings)

        const path = `knots/${category}/${entityId}.json`;
        const data = await this.library.getData(path); // This now checks DB files store too
        if (data) return this._reconstructEntity(data, type);
        return null;
    }

    async saveSuperKnot(superKnotObject) {
        await this.librarian._getOrBuildKnotManifest();

        const descendantIds = [];
        if (superKnotObject.descendants) {
            for (const d of superKnotObject.descendants) {
                descendantIds.push(await this.saveSuperKnot(d));
            }
        }

        const dataToSave = {
            ...superKnotObject,
            descendants: descendantIds,
            knot: superKnotObject.knot ? superKnotObject.knot.serialize() : []
        };
        // Clean up circular refs
        delete dataToSave.t13ne;
        delete dataToSave.codexLoader;

        const savedId = await this.createKnot(dataToSave, superKnotObject.proficiencyId);
        superKnotObject.proficiencyId = savedId;

        // Update catalogue
        await this.updateSuperKnotCatalogue(savedId, superKnotObject.constructor.name, superKnotObject.Name || superKnotObject.name);

        return savedId;
    }

    async loadSuperKnot(superKnotId) {
        const data = await this.librarian.getKnot(superKnotId);
        if (!data) return null;
        return this._reconstructEntity(data, data.type);
    }

    async _reconstructEntity(data, type) {
        // Dynamic imports to avoid circular dependencies in Scribe
        if (type === 'Character') {
            const { Character } = await import('../characters/t13ne-chars.js');
            // We need to pass the CodexLoader facade, not just library/scribe
            // Assuming CodexLoader is available globally or passed down. 
            // Since we are inside CodexLoader composition, we might need a reference to the parent.
            // For now, we assume the caller handles the instance or we pass `this.loader` if we had it.
            // Actually, the classes expect `codexLoader`.
            // We will rely on the fact that `import CodexLoader` gets the singleton instance.
            const CodexLoader = (await import('./CodexLoader.js')).default;
            return new Character(CodexLoader, data);
        } else if (type === 'Descendant') {
            const { Descendant } = await import('../characters/t13ne-descendants.js');
            const CodexLoader = (await import('./CodexLoader.js')).default;
            return new Descendant(CodexLoader, data);
        } else if (type === 'T13Tapestry') {
            const { default: Tapestry } = await import('../world/T13Tapestry.js');
            return new Tapestry(data);
        } else if (type === 'T13Game') {
            // Circular dependency risk if importing T13Game here directly? 
            // Usually GameState handles Game reconstruction.
            return data;
        }
        return data;
    }
}
