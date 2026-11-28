/**
 * @module Modules/Workbench/AssetBrowser
 * @description Reusable asset picker for indexed audio catalogs (`audio-catalog.v1.json` / legacy manifest)
 * and 3D model catalogs (`model-catalog.v1.json`) showing metrics, duplicates, and explicit provenance/license status.
 */

import { listTaxonomyTerms, matchesT13TagFilter } from '../codex/T13TagTaxonomy.js';

export class AssetBrowser {
    constructor(containerId, musicModule = null, onSelect = null) {
        this.containerId = containerId;
        this.module = musicModule;
        this.onSelect = onSelect; // Callback(id, category, item)
        this.audioCatalog = null;
        this.modelCatalog = null;
        this.activeKind = 'audio'; // 'audio' | 'models'
        this.currentCategory = 'samples';
        this.filterGenre = 'all';
        this.filterEra = 'all';
        this.currentPath = [];
        this.searchTerm = '';
    }

    setCatalogs({ audioCatalog = null, modelCatalog = null } = {}) {
        if (audioCatalog) this.audioCatalog = audioCatalog;
        if (modelCatalog) this.modelCatalog = modelCatalog;
    }

    _getActiveItemsMap() {
        if (this.activeKind === 'models' && this.modelCatalog?.items) {
            return this.modelCatalog.items;
        }
        if (this.audioCatalog?.items) {
            if (this.currentCategory === 'all') return this.audioCatalog.items;
            const out = {};
            for (const [k, item] of Object.entries(this.audioCatalog.items)) {
                if ((item.category || 'samples') === this.currentCategory) out[k] = item;
            }
            return out;
        }
        const manifest = this.module?.manifestManager?.manifest;
        return manifest?.[this.currentCategory] || {};
    }

    render() {
        if (typeof document === 'undefined') return;
        const container = document.getElementById(this.containerId);
        if (!container) return;

        const categories = this.activeKind === 'models'
            ? ['models']
            : (this.audioCatalog?.items
                ? ['all', 'samples', 'loops', 'tracks', 'stems', 'sequences']
                : Object.keys(this.module?.manifestManager?.manifest || { samples: {} }));

        const genreOpts = listTaxonomyTerms('genres')
            .map(g => `<option value="${g.slug}" ${g.slug === this.filterGenre ? 'selected' : ''}>${g.name}</option>`)
            .join('');
        const eraOpts = listTaxonomyTerms('eras')
            .map(e => `<option value="${e.slug}" ${e.slug === this.filterEra ? 'selected' : ''}>${e.name}</option>`)
            .join('');

        const html = `
            <div style="display:flex; flex-direction:column; height:100%; font-family:monospace; color:#f3ecd8;">
                <div style="display:flex; gap:5px; margin-bottom:5px; flex-wrap:wrap;">
                    <select id="ab-kind-select" style="background:#0c071b; color:#f3ecd8; border:1px solid rgba(216,178,54,0.45); padding:3px 6px;">
                        <option value="audio" ${this.activeKind === 'audio' ? 'selected' : ''}>Audio Catalog</option>
                        <option value="models" ${this.activeKind === 'models' ? 'selected' : ''}>3D Model Catalog</option>
                    </select>
                    <select id="ab-category-select" style="background:#0c071b; color:#f3ecd8; border:1px solid rgba(216,178,54,0.45); padding:3px 6px;">
                        ${categories.map(c => `<option value="${c}" ${c === this.currentCategory ? 'selected' : ''}>${c}</option>`).join('')}
                    </select>
                    <select id="ab-genre-select" style="background:#0c071b; color:#f3ecd8; border:1px solid rgba(216,178,54,0.45); padding:3px 6px;" title="T13 Genre">
                        <option value="all">All Genres</option>
                        ${genreOpts}
                    </select>
                    <select id="ab-era-select" style="background:#0c071b; color:#f3ecd8; border:1px solid rgba(216,178,54,0.45); padding:3px 6px;" title="T13 Era">
                        <option value="all">All Eras</option>
                        ${eraOpts}
                    </select>
                    <input type="text" id="ab-search" value="${this.searchTerm}" placeholder="Search assets..." style="background:#0c071b; color:#f3ecd8; border:1px solid rgba(216,178,54,0.45); flex:1; padding:3px 6px;">
                </div>
                <div style="font-size:0.8em; color:#b6aac8; padding:2px; border-bottom:1px solid rgba(216,178,54,0.25);">${this.currentPath.length ? this.currentPath.join('/') : '/'}</div>
                <div id="ab-list" style="flex:1; overflow-y:auto; border:1px solid rgba(216,178,54,0.35); background:#070412; max-height:240px;">
                    ${this.renderList()}
                </div>
                <div style="font-size:0.76em; color:#b6aac8; padding:3px 0;">
                    Click an asset to inspect or attach to Package / VTT.
                </div>
            </div>
        `;

        container.innerHTML = html;
        this.bindEvents(container);
    }

    renderList() {
        const items = this._getActiveItemsMap();
        let keys = Object.keys(items);

        const badgeFor = (item) => {
            const prov = item.provenance?.status === 'attributed'
                ? item.provenance.license || 'CC-BY'
                : (item.provenance?.status === 'declared' ? 'Declared' : 'Unverified');
            const m = item.metrics || {};
            const metric = this.activeKind === 'models'
                ? `${m.format || ''} ${m.triangles ? `${m.triangles} tris` : ''}`.trim()
                : `${m.format || ''} ${m.durationSec ? `${m.durationSec}s` : ''}`.trim();
            const tags = item.tags || item.vtt?.tags || {};
            const tagPill = [tags.genres?.[0], tags.eras?.[0], tags.facets?.[0], tags.geometry ? `Geo ${tags.geometry}` : null]
                .filter(Boolean)
                .join('·');
            return `${tagPill ? `[${tagPill}] ` : ''}${metric ? `[${metric}] ` : ''}(${prov})`;
        };

        if (this.searchTerm || this.filterGenre !== 'all' || this.filterEra !== 'all' || (this.activeKind === 'models' || this.audioCatalog?.items)) {
            if (this.filterGenre !== 'all' || this.filterEra !== 'all') {
                keys = keys.filter(k => matchesT13TagFilter(items[k]?.tags || items[k]?.vtt?.tags || {}, {
                    genre: this.filterGenre,
                    era: this.filterEra
                }));
            }
            if (this.searchTerm) {
                const q = this.searchTerm.toLowerCase();
                keys = keys.filter(k => k.toLowerCase().includes(q) || String(items[k]?.name || '').toLowerCase().includes(q));
            }
            const limit = 150;
            const displayKeys = keys.slice(0, limit);
            return displayKeys.map(k => {
                const item = items[k];
                const name = item.relativePath || item.filename || item.name || k;
                const icon = this.activeKind === 'models' ? '🧊' : '🎵';
                return `
                    <div class="ab-item" data-asset-id="${k}" style="padding:4px 6px; cursor:pointer; border-bottom:1px solid rgba(216,178,54,0.12); display:flex; justify-content:space-between; gap:8px;" title="${item.path || name}">
                        <span>${icon} ${name}</span>
                        <span style="color:#38e8ff; font-size:0.75em; white-space:nowrap;">${badgeFor(item)}</span>
                    </div>
                `;
            }).join('') + (keys.length > limit ? `<div style="padding:5px; color:#b6aac8;">...and ${keys.length - limit} more</div>` : '');
        }

        // Legacy folder navigation when using legacy SoundEngine manifest
        const prefix = this.currentPath.length > 0 ? this.currentPath.join('/') + '/' : '';
        const folders = new Set();
        const files = [];

        keys.forEach(k => {
            if (!k.startsWith(prefix)) return;
            const relative = k.substring(prefix.length);
            const parts = relative.split('/');
            if (parts.length > 1) folders.add(parts[0]);
            else files.push({ id: k, name: parts[0], item: items[k] });
        });

        let html = '';
        if (this.currentPath.length > 0) {
            html += `<div class="ab-nav-up" style="padding:3px 6px; cursor:pointer; color:#38e8ff;">.. [Up]</div>`;
        }
        Array.from(folders).sort().forEach(f => {
            html += `<div class="ab-folder" data-folder="${f}" style="padding:3px 6px; cursor:pointer; color:#f2cf66;">📁 ${f}</div>`;
        });
        files.sort((a, b) => a.name.localeCompare(b.name)).forEach(f => {
            html += `<div class="ab-item" data-asset-id="${f.id}" style="padding:3px 6px; cursor:pointer; border-bottom:1px solid rgba(216,178,54,0.12);">🎵 ${f.name}</div>`;
        });

        return html || '<div style="padding:6px;">No matching assets.</div>';
    }

    bindEvents(container) {
        container.querySelector('#ab-kind-select')?.addEventListener('change', (e) => {
            this.activeKind = e.target.value;
            this.currentCategory = this.activeKind === 'models' ? 'models' : 'all';
            this.currentPath = [];
            this.render();
        });

        container.querySelector('#ab-category-select')?.addEventListener('change', (e) => {
            this.currentCategory = e.target.value;
            this.currentPath = [];
            this.render();
        });

        container.querySelector('#ab-genre-select')?.addEventListener('change', (e) => {
            this.filterGenre = e.target.value;
            const list = container.querySelector('#ab-list');
            if (list) list.innerHTML = this.renderList();
            this._bindItemClicks(container);
        });

        container.querySelector('#ab-era-select')?.addEventListener('change', (e) => {
            this.filterEra = e.target.value;
            const list = container.querySelector('#ab-list');
            if (list) list.innerHTML = this.renderList();
            this._bindItemClicks(container);
        });

        container.querySelector('#ab-search')?.addEventListener('input', (e) => {
            this.searchTerm = e.target.value;
            const list = container.querySelector('#ab-list');
            if (list) list.innerHTML = this.renderList();
            this._bindItemClicks(container);
        });

        this._bindItemClicks(container);
    }

    _bindItemClicks(container) {
        container.querySelector('.ab-nav-up')?.addEventListener('click', () => this.navigateUp());
        container.querySelectorAll('.ab-folder').forEach(el => {
            el.addEventListener('click', () => this.navigateDown(el.getAttribute('data-folder')));
        });
        container.querySelectorAll('.ab-item[data-asset-id]').forEach(el => {
            el.addEventListener('click', () => this.select(el.getAttribute('data-asset-id')));
        });
    }

    navigateDown(folder) {
        this.currentPath.push(folder);
        this.render();
    }

    navigateUp() {
        this.currentPath.pop();
        this.render();
    }

    select(id) {
        const items = this._getActiveItemsMap();
        const item = items[id];
        if (this.onSelect && item) {
            this.onSelect(id, this.activeKind === 'models' ? 'models' : this.currentCategory, item);
        }
    }
}
