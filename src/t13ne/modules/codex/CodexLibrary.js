import Logger from '../../core/Logger.js';
import CodexDB from './CodexDB.js';

function isSafeRelativePath(value) {
    return typeof value === 'string' && value.length > 0 &&
        !value.startsWith('/') && !/[\\%?#\x00-\x1f]/.test(value) &&
        !value.split('/').some(part => part === '.' || part === '..' || part === '');
}

/**
 * CodexLibrary
 * Responsible for raw file I/O, caching, and the base library index.
 */
export class CodexLibrary {
    constructor() {
        this.codex = null;
        this.cache = {};
        this.fileIndex = new Map();
        this.lowerCaseIndex = new Map();
        this.config = {
            cachingStrategy: 'indexedDB', // Default to DB caching
            base: './'
        };
        this.baseRoot = './';
        this.dataRoot = `${this.baseRoot}data/`;
        this.basePath = `${this.dataRoot}json/`;
        this.allCards = null;
        this._initPromise = null;
    }

    async initialize(retries = 3, delay = 1000) {
        if (this.codex) return;
        if (this._initPromise) return this._initPromise;

        this._initPromise = (async () => {
            await CodexDB.open();
            const rawCandidates = [
                { basePath: this.basePath, dataRoot: this.dataRoot },
                { basePath: `${this.baseRoot}plugins/t13ne/data/json/`, dataRoot: `${this.baseRoot}plugins/t13ne/data/` },
                { basePath: `${this.baseRoot}data/json/`, dataRoot: `${this.baseRoot}data/` }
            ];
            const candidates = [];
            const seen = new Set();
            for (const c of rawCandidates) {
                if (!seen.has(c.basePath)) {
                    seen.add(c.basePath);
                    candidates.push(c);
                }
            }

            let attempt = 0;
            while (attempt <= retries) {
                let lastError = null;
                for (const candidate of candidates) {
                    try {
                        const response = await fetch(`${candidate.basePath}library-codex.json`);
                        if (!response.ok) {
                            lastError = new Error(`HTTP error! status: ${response.status}`);
                            if (response.status === 404) {
                                continue;
                            }
                            throw lastError;
                        }

                        this.basePath = candidate.basePath;
                        this.dataRoot = candidate.dataRoot;
                        this.codex = await response.json();
                        Logger.message('CodexLibrary: Library codex loaded successfully.');
                        this._buildFileIndex();
                        return;
                    } catch (error) {
                        lastError = error;
                        break;
                    }
                }
                attempt++;
                if (attempt > retries) {
                    Logger.error(`CodexLibrary: Failed to load library-codex.json after ${attempt} attempts: ${lastError}`);
                    this.codex = null;
                    throw lastError;
                }
                Logger.warn(`CodexLibrary: Failed to load library-codex.json (Attempt ${attempt}/${retries + 1}). Retrying...`);
                await new Promise(resolve => setTimeout(resolve, delay));
            }
        })();

        try {
            await this._initPromise;
        } catch (e) {
            this._initPromise = null;
            throw e;
        }
    }

    _buildFileIndex() {
        this.fileIndex.clear();
        this.lowerCaseIndex.clear();
        const traverse = (obj, currentCategory) => {
            for (const key in obj) {
                if (key === 'files') {
                    for (const fileName in obj.files) {
                        const entry = { category: currentCategory, fileName };
                        this.fileIndex.set(fileName, entry);
                        this.lowerCaseIndex.set(fileName.toLowerCase(), entry);

                        const nameNoExt = fileName.replace(/\.[^/.]+$/, "");
                        if (!this.fileIndex.has(nameNoExt)) {
                            this.fileIndex.set(nameNoExt, entry);
                            this.lowerCaseIndex.set(nameNoExt.toLowerCase(), entry);
                        }
                    }
                } else if (typeof obj[key] === 'object' && obj[key] !== null && key !== 'description') {
                    const nextCategory = currentCategory ? `${currentCategory}/${key}` : key;
                    traverse(obj[key], nextCategory);
                }
            }
        };
        if (this.codex) traverse(this.codex, '');
    }

    setConfig(config) {
        if (!config || typeof config !== 'object') return;
        if (typeof config.base === 'string' && config.base.length > 0) {
            this.baseRoot = config.base.endsWith('/') ? config.base : `${config.base}/`;
            this.basePath = `${this.baseRoot}data/json/`;
            this.config.base = this.baseRoot;
        }
        if (config.cachingStrategy && ['loadAndStore', 'loadAndDestroy'].includes(config.cachingStrategy)) {
            // this.config.cachingStrategy = config.cachingStrategy; // Deprecated config override for now
            if (this.config.cachingStrategy === 'loadAndDestroy') {
                this.clearCache();
            }
        }
    }

    clearCache() {
        this.cache = {};
        Logger.message('CodexLibrary: Cache cleared.');
    }

    getFilePath(category, file) {
        if (!isSafeRelativePath(category) || !isSafeRelativePath(file)) {
            Logger.warn(`CodexLibrary: Rejected potentially unsafe path traversal in category '${category}' file '${file}'`);
            return null;
        }

        const pathParts = category.split('/');
        let currentLevel = this.codex;

        for (const part of pathParts) {
            if (currentLevel && currentLevel[part]) {
                currentLevel = currentLevel[part];
            } else {
                if (category.startsWith('proficiencies/proficiency-list') || category.startsWith('proficiencies/Profs') || category.startsWith('knots/')) {
                    return `${this.basePath}${category}/${file}`;
                }
                return null;
            }
        }

        if (currentLevel && currentLevel.files && currentLevel.files[file]) {
            return `${this.basePath}${category}/${file}`;
        }
        return null;
    }

    async getData(categoryOrKey, file) {
        if (!isSafeRelativePath(categoryOrKey) || (file !== undefined && !isSafeRelativePath(file))) {
            Logger.warn(`CodexLibrary: Rejected unsafe data path '${categoryOrKey}' file '${file}'.`);
            return null;
        }
        let category = categoryOrKey;
        let fileName = file;

        if (file === undefined) {
            if (categoryOrKey.includes('/')) {
                const lastSlash = categoryOrKey.lastIndexOf('/');
                category = categoryOrKey.substring(0, lastSlash);
                fileName = categoryOrKey.substring(lastSlash + 1);
            }
        }

        if (fileName && !fileName.endsWith('.json') && !fileName.includes('.')) {
            fileName += '.json';
        }

        // Special paths
        if (category.startsWith('proficiencies/proficiency-list') || category.startsWith('proficiencies/Profs') || category.startsWith('knots/')) {
            const fullPath = `${this.basePath}${category}/${fileName}`;
            return this._fetchFile(fullPath, `${category}/${fileName}`);
        }

        if (category === 'tagging' || category.startsWith('tagging/')) {
            const fullPath = `${this.baseRoot}data/tagging/${fileName}`;
            return this._fetchFile(fullPath, `tagging/${fileName}`);
        }

        if (category === 'dressing' || category.startsWith('dressing/')) {
            const fullPath = `/data/dressing/${fileName}`;
            return this._fetchFile(fullPath, `dressing/${fileName}`);
        }

        if (!this.codex) await this.initialize();
        if (!this.codex) return null;

        if (file === undefined && !category.includes('/')) {
            const entry = this._findBestMatch(category);
            if (entry) {
                category = entry.category;
                fileName = entry.fileName;
            }
        }

        const cacheKey = `${category}/${fileName}`;
        const filePath = this.getFilePath(category, fileName);

        if (!filePath) {
            Logger.error(`CodexLibrary: File path not found for category '${category}' and file '${fileName}'.`);
            return null;
        }

        return this._fetchFile(filePath, cacheKey);
    }

    async _fetchFile(filePath, cacheKey) {
        // 1. Check Active Memory Cache
        if (this.cache[cacheKey]) {
            return this.cache[cacheKey];
        }
        if (this.cache[filePath]) {
            this.cache[cacheKey] = this.cache[filePath];
            return this.cache[filePath];
        }

        // 2. Check IndexedDB
        const dbData = await CodexDB.getFile(filePath);
        if (dbData) {
            this.cache[cacheKey] = dbData;
            return dbData;
        }

        try {
            const response = await fetch(filePath);
            if (!response.ok) return null;

            const contentType = response.headers.get("content-type");
            if (contentType && !contentType.includes("application/json")) return null;

            const data = await response.json();

            // 3. Store in Memory and DB
            this.cache[cacheKey] = data;
            await CodexDB.saveFile(filePath, data);
            return data;
        } catch (error) {
            // In headless Node, relative URLs (./data/json/...) throw TypeError: Failed to parse URL
            if (typeof process !== 'undefined' && process.versions?.node && !/^https?:\/\//i.test(filePath)) {
                try {
                    const { readFile } = await import('node:fs/promises');
                    const rel = filePath.replace(/^\.\//, '').replace(/^\//, '');
                    const diskUrl = new URL(`../../${rel}`, import.meta.url);
                    const raw = await readFile(diskUrl, 'utf8');
                    const data = JSON.parse(raw);
                    this.cache[cacheKey] = data;
                    await CodexDB.saveFile(filePath, data);
                    return data;
                } catch (fsErr) {
                    if (fsErr?.code === 'ENOENT') return null;
                }
            }
            Logger.error(`CodexLibrary: Failed to load '${filePath}': ${error}`);
            return null;
        }
    }

    _findBestMatch(key) {
        if (this.fileIndex.has(key)) return this.fileIndex.get(key);
        const lowerKey = key.toLowerCase();
        if (this.lowerCaseIndex.has(lowerKey)) return this.lowerCaseIndex.get(lowerKey);
        return null;
    }

    // --- Specific Data Loaders ---

    async getAllCardData() {
        if (this.allCards) return this.allCards;
        const root = this.dataRoot || `${this.baseRoot}data/`;
        const manifestPath = `${root}cards/cards-manifest.json`;
        const individualBasePath = `${root}cards/individual/`;

        try {
            const manifestResponse = await fetch(manifestPath);
            if (!manifestResponse.ok) throw new Error(`Failed to load cards manifest`);
            const manifest = await manifestResponse.json();

            const loadPromises = Object.values(manifest).map(async (filename) => {
                try {
                    const res = await fetch(`${individualBasePath}${filename}`);
                    if (!res.ok) return null;
                    return await res.json();
                } catch (err) { return null; }
            });

            const cards = await Promise.all(loadPromises);
            this.allCards = cards.filter(c => c !== null);
            return this.allCards;
        } catch (error) {
            Logger.error(`CodexLibrary: Error loading card data: ${error}`);
            return null;
        }
    }

    async loadSwayTypesData() {
        if (!this.codex) await this.initialize();
        if (!this.codex?.sway?.files) return [];

        const filesToLoad = Object.keys(this.codex.sway.files).filter(f => f.startsWith('sway_'));
        const loadPromises = filesToLoad.map(async (filename) => {
            const data = await this.getData('sway', filename);
            return Array.isArray(data) ? data : (data ? [data] : []);
        });

        const results = await Promise.all(loadPromises);
        const allSwayTypes = [];
        results.forEach(arr => allSwayTypes.push(...arr));
        return allSwayTypes;
    }

    async loadWoundsData() {
        const levels = await this.getData('wounds', 'woundLevels.json') || [];
        const types = await this.getData('wounds', 'woundFreshTypes.json') || [];
        return { levels, types };
    }

    async storeCache(category, id, content) {
        const knotId = `cache:${category}:${id}`;
        try {
            await CodexDB.saveKnot({
                id: knotId,
                type: 'CacheEntry',
                category,
                content
            });
        } catch (e) {
            console.error(`CodexLibrary: Failed to store cache ${category}/${id}`, e);
        }
    }

    async getCache(category, id) {
        const knotId = `cache:${category}:${id}`;
        try {
            const knot = await CodexDB.getKnot(knotId);
            return knot ? knot.content : null;
        } catch (e) {
            console.error(`CodexLibrary: Failed to retrieve cache ${category}/${id}`, e);
            return null;
        }
    }
}




