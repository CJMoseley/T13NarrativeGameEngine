import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import P2PNetworkManager from '/src/t13ne/core/P2PNetworkManager.js';
import { EventBus } from '/src/t13ne/core/EventBus.js';
import { VTTBoardController } from '/src/t13ne/modules/vtt/VTTBoardController.js';
import { VTT_ENVIRONMENT_PRESETS } from '/src/t13ne/procgen/uhpp/UHPPPropBuilder.js';
import { buildVttToken, disposeVttToken, setTokenOwnershipVisual, setTokenSpeakingState, updateTokenStatusPips } from '/src/t13ne/modules/vtt/VTTTokenBuilder.js';
import { decodeSkinSyncPayload } from '/src/t13ne/procgen/avatar/AvatarSkinDocument.js';
import { CANONICAL_FACETS, listTaxonomyTerms, matchesT13TagFilter } from '/src/t13ne/modules/codex/T13TagTaxonomy.js';
import { PRESET_T13_TAGS } from '/src/t13ne/modules/vtt/VTTModelAssetLoader.js';

const LOCATION_PRESET_MAP = Object.freeze({
    loc_bayou_nest: 'bayou-nest',
    loc_vampire_castle: 'vampire-castle',
    loc_orichalcum_bridge: 'orichalcum-bridge',
    loc_rented_apartment: 'rented-apartment'
});

const BUILTIN_MAP_BACKDROPS = Object.freeze([
    { label: 'Test Map', url: '/media/images/Testmap.jpg' },
    { label: 'Underworld Map', url: '/media/images/UnderworldMap.png' },
    { label: 'World Map', url: '/media/images/backgroundmap.jpg' }
]);

export class T13VttCanvas extends HTMLElement {
    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this.scene = null;
        this.renderer = null;
        this.controls = null;
        this.boardController = null;
        this.sessionClient = null;
        this.viewerRole = 'player';
        this.viewerActorId = null;
        this.activeCharacterId = null;
        this.tokens = new Map();
        this._tokenSpecs = new Map();
        this._labelEls = new Map();
        this._pendingTokens = new Set();
        this._lastActiveLocationId = null;
        this._activeLocation = null;
        this._scenePopoverOpen = false;
        this._modelCatalog = null;
        this._lastPlacedPropSpec = null;
        this.dice = [];
        this._frameId = null;
        this._resizeObserver = null;
    }

    connectedCallback() {
        const presetOptions = Object.values(VTT_ENVIRONMENT_PRESETS)
            .map((p) => `<option value="${p.id}">${p.label}</option>`)
            .join('');
        const quickMapBtns = BUILTIN_MAP_BACKDROPS
            .map((m) => `<button type="button" class="pop-btn" data-quick-map="${m.url}">${m.label}</button>`)
            .join('');
        const genreOptions = listTaxonomyTerms('genres')
            .map((g) => `<option value="${g.slug}">${'· '.repeat(Math.min(2, g.depth))}${g.name}</option>`)
            .join('');
        const eraOptions = listTaxonomyTerms('eras')
            .map((e) => `<option value="${e.slug}">${'· '.repeat(Math.min(2, e.depth))}${e.name}</option>`)
            .join('');
        const facetOptions = CANONICAL_FACETS
            .map((f) => `<option value="${f}">${f}</option>`)
            .join('');

        this.shadowRoot.innerHTML = `
            <style>
                :host { display: block; position: relative; width: 100%; height: 100%; min-height: 420px; }
                .vtt-shell { position: relative; width: 100%; height: 100%; overflow: hidden; background: #05030e; }
                .vtt-toolbar {
                    position: absolute; top: 10px; left: 10px; right: 10px; z-index: 20;
                    display: flex; flex-wrap: wrap; gap: 6px; align-items: center;
                    background: linear-gradient(180deg, rgba(18, 13, 44, 0.92), rgba(7, 4, 18, 0.95));
                    border: 3px double rgba(216, 178, 54, 0.48);
                    border-radius: 8px;
                    padding: 6px 10px;
                    color: #f3ecd8;
                    font: 600 12px/1.2 'Jura', 'Trebuchet MS', sans-serif;
                    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.65);
                }
                .vtt-toolbar button, .vtt-toolbar select, .vtt-toolbar input {
                    background: rgba(14, 10, 36, 0.92);
                    color: #f3ecd8;
                    border: 1px solid rgba(216, 178, 54, 0.42);
                    border-radius: 4px;
                    padding: 4px 9px;
                    font-size: 12px;
                    font-family: inherit;
                    cursor: pointer;
                }
                .vtt-toolbar button:hover, .vtt-toolbar select:hover {
                    border-color: #38e8ff;
                    color: #38e8ff;
                }
                .vtt-toolbar button.active {
                    background: linear-gradient(180deg, #e7c65a 0%, #b38922 100%);
                    border-color: #f7db7a;
                    color: #130b04;
                    font-weight: 700;
                }
                .vtt-divider { color: rgba(216, 178, 54, 0.45); user-select: none; }
                .vtt-measure {
                    margin-left: auto;
                    color: #f2cf66;
                    font-family: monospace;
                    font-weight: 700;
                    background: rgba(8, 5, 22, 0.88);
                    border: 1px solid rgba(216, 178, 54, 0.4);
                    padding: 3px 8px;
                    border-radius: 4px;
                    display: none;
                }
                .vtt-scene-wrap { position: relative; display: inline-flex; align-items: center; gap: 6px; }
                .vtt-scene-popover {
                    position: absolute; top: 36px; right: 0; z-index: 35; width: 360px; max-height: 78vh; overflow-y: auto;
                    background: linear-gradient(170deg, rgba(18, 13, 46, 0.97), rgba(7, 4, 18, 0.99));
                    border: 3px double rgba(216, 178, 54, 0.56);
                    border-radius: 8px; padding: 12px;
                    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.85);
                    display: none; flex-direction: column; gap: 10px;
                    color: #f3ecd8; font: 500 12px/1.3 'Jura', sans-serif;
                }
                .vtt-scene-popover.open { display: flex; }
                .pop-title {
                    font-family: 'Cinzel', 'Jura', serif; font-size: 0.8rem; font-weight: 800;
                    color: #f2cf66; font-variant: small-caps; letter-spacing: 0.8px;
                    border-bottom: 1px solid rgba(216, 178, 54, 0.35); padding-bottom: 4px;
                }
                .pop-group { display: flex; flex-direction: column; gap: 5px; }
                .pop-group label { font-size: 11px; color: #dcdcf4; font-weight: 700; }
                .pop-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
                .pop-btn {
                    background: rgba(24, 22, 68, 0.92); color: #f3ecd8;
                    border: 1px solid rgba(216, 178, 54, 0.42); border-radius: 4px;
                    padding: 4px 8px; font-size: 11px; cursor: pointer;
                }
                .pop-btn:hover { border-color: #38e8ff; color: #38e8ff; }
                .pop-btn.gold { background: linear-gradient(180deg, #e7c65a 0%, #b38922 100%); color: #130b04; font-weight: 700; }
                .pop-status { font-size: 11px; color: #38e8ff; min-height: 14px; }
                .pop-status.error { color: #fca5a5; }
                .pop-model-list {
                    max-height: 150px; overflow-y: auto;
                    border: 1px solid rgba(216, 178, 54, 0.32); border-radius: 4px;
                    background: rgba(6, 4, 14, 0.92); display: flex; flex-direction: column;
                }
                .pop-model-row {
                    display: flex; justify-content: space-between; align-items: center; gap: 6px;
                    padding: 4px 7px; border-bottom: 1px solid rgba(216, 178, 54, 0.14); font-size: 11px;
                }
                .pop-model-meta { color: #b6aac8; font-size: 10px; }
                #container { width: 100%; height: 100%; }
                #vtt-labels-overlay { position: absolute; inset: 0; pointer-events: none; z-index: 12; overflow: hidden; }
                .vtt-token-label {
                    position: absolute; transform: translate(-50%, -100%);
                    padding: 2px 8px; border-radius: 999px; font: 700 11px/1.3 'Jura', system-ui, sans-serif;
                    white-space: nowrap; background: rgba(12, 8, 30, 0.9);
                    border: 2px solid #38e8ff; color: #e0f2fe;
                    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.65);
                }
                .vtt-token-label.mine {
                    border-color: #2ed59a; background: rgba(6, 78, 59, 0.92); color: #dcfce7;
                    box-shadow: 0 0 10px rgba(46, 213, 154, 0.45);
                }
                .vtt-token-label.ally { border-color: #38e8ff; color: #e0f2fe; }
                .vtt-token-label.npc { border-color: #f2cf66; background: rgba(69, 26, 3, 0.88); color: #fef3c7; }
                .vtt-token-label.enemy { border-color: #e04848; background: rgba(69, 10, 10, 0.88); color: #fee2e2; }
                .vtt-token-label.prop { border-color: #b6aac8; color: #f3ecd8; }
                .vtt-token-label.hidden-tok { border-style: dashed; opacity: 0.9; }
                #psychosocial-overlay { position: absolute; inset: 0; pointer-events: none; z-index: 15; display: none; }
            </style>
            <div class="vtt-shell">
                <div class="vtt-toolbar">
                    <button type="button" data-view="3d-orbit" class="active">3D Orbit</button>
                    <button type="button" data-view="2d-topdown">2D Top-Down</button>
                    <button type="button" data-view="psychosocial">Psychosocial</button>
                    <span class="vtt-divider">|</span>
                    <button type="button" data-tool="move" class="active">Move</button>
                    <button type="button" data-tool="ruler">Reach Ruler</button>
                    <button type="button" data-tool="fog" data-referee-only="true">Fog</button>
                    <button type="button" id="vtt-clear-fog-btn" data-referee-only="true" style="display:none;">Clear Fog</button>
                    <select id="vtt-grid-mode" aria-label="Grid type">
                        <option value="square">Square Snap</option>
                        <option value="hex">Hex Snap</option>
                        <option value="none">Free</option>
                    </select>
                    <div class="vtt-scene-wrap" data-referee-only="true">
                        <button type="button" id="vtt-scene-btn">Scene &amp; Map ▾</button>
                        <div class="vtt-scene-popover" id="vtt-scene-popover">
                            <div class="pop-title">Tabletop Scene &amp; Map</div>
                            <div class="pop-group">
                                <label for="vtt-env-preset">3D Arena Preset</label>
                                <select id="vtt-env-preset">${presetOptions}</select>
                            </div>
                            <div class="pop-group">
                                <label>T13 Legacy Map Backdrops</label>
                                <div class="pop-row">
                                    ${quickMapBtns}
                                    <button type="button" class="pop-btn" id="vtt-backdrop-clear">Clear Map</button>
                                </div>
                            </div>
                            <div class="pop-group">
                                <label for="vtt-map-file">Upload Local Map Image</label>
                                <input type="file" id="vtt-map-file" accept="image/*">
                            </div>
                            <div class="pop-group">
                                <label for="vtt-backdrop-input">Custom Backdrop URL</label>
                                <div class="pop-row">
                                    <input type="text" id="vtt-backdrop-input" placeholder="/media/images/Testmap.jpg" style="flex:1;">
                                    <button type="button" class="pop-btn gold" id="vtt-backdrop-apply">Apply</button>
                                </div>
                            </div>
                            <div class="pop-group">
                                <div class="pop-title">3D Set Dressing (T13 Taxonomy)</div>
                                <div class="pop-row">
                                    <select id="vtt-model-genre" style="flex:1;" aria-label="T13 Genre filter">
                                        <option value="all">All Genres</option>
                                        ${genreOptions}
                                    </select>
                                    <select id="vtt-model-era" style="flex:1;" aria-label="T13 Era filter">
                                        <option value="all">All Eras</option>
                                        ${eraOptions}
                                    </select>
                                </div>
                                <div class="pop-row">
                                    <select id="vtt-model-facet" style="flex:1;" aria-label="T13 Facet filter">
                                        <option value="all">All Facets</option>
                                        ${facetOptions}
                                    </select>
                                    <button type="button" class="pop-btn" id="vtt-model-match-loc" title="Pre-fill Genre/Era/Facet from active T13 Location">Match Location</button>
                                </div>
                                <div class="pop-row">
                                    <input type="text" id="vtt-model-search" placeholder="Filter models..." style="flex:1;">
                                </div>
                                <div class="pop-row">
                                    <button type="button" class="pop-btn gold" id="vtt-auto-dress-btn">Auto-Dress Arena</button>
                                    <button type="button" class="pop-btn" id="vtt-revert-proc-btn">Procedural</button>
                                    <button type="button" class="pop-btn" id="vtt-promote-prop-btn" style="display:none;">Promote to Descendant</button>
                                </div>
                                <div class="pop-model-list" id="vtt-model-list">
                                    <div style="padding:6px; color:#b6aac8; font-size:11px;">Open Scene &amp; Map to load indexed 3D models...</div>
                                </div>
                            </div>
                            <div class="pop-status" id="vtt-map-status"></div>
                        </div>
                    </div>
                    <span class="vtt-measure" id="vtt-measure-readout">Reach: Click 2 points</span>
                </div>
                <div id="container"></div>
                <div id="vtt-labels-overlay"></div>
                <div id="psychosocial-overlay"></div>
            </div>
        `;
        this.initThree();
        this.setupToolbar();
        this.setupEventListeners();
        this._syncRoleVisibility();
        this.animate();
    }

    disconnectedCallback() {
        if (this._frameId) cancelAnimationFrame(this._frameId);
        this._resizeObserver?.disconnect();
        this.controls?.dispose();
        this.boardController?.dispose();
        this.renderer?.dispose();
    }

    initThree() {
        const container = this.shadowRoot.getElementById('container');
        const width = Math.max(container.clientWidth || 800, 320);
        const height = Math.max(container.clientHeight || 500, 320);

        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x090517);
        this.scene.add(new THREE.HemisphereLight(0xf3ecd8, 0x261e47, 1.35));
        const dirLight = new THREE.DirectionalLight(0xfff4d6, 1.45);
        dirLight.position.set(7, 14, 9);
        this.scene.add(dirLight);

        this.boardController = new VTTBoardController({
            scene: this.scene,
            aspect: width / height,
            onTokenMoveCommit: (tokenId, pos) => {
                if (this.sessionClient) {
                    this.sessionClient.sendCommand('VTT:MoveToken', { tokenId, position: pos });
                } else {
                    P2PNetworkManager.broadcast({ type: 'TOKEN_MOVE', tokenId, position: pos });
                }
            },
            onMeasure: (m) => {
                const el = this.shadowRoot?.getElementById('vtt-measure-readout');
                if (el && this.boardController?.activeTool === 'ruler') {
                    el.style.display = 'inline-block';
                    el.textContent = `Reach: ${m.gridUnits}u (${m.metres}m • ${m.reachBand})`;
                }
            },
            onFogToggle: (cell, opts = {}) => {
                if (!this.sessionClient || this.viewerRole !== 'referee') return;
                const fog = this.sessionClient.projection?.table?.fogOfWar || { enabled: true, hiddenCells: [] };
                const currentCells = Array.isArray(fog.hiddenCells) ? fog.hiddenCells : [];
                const exists = currentCells.some(c => c.x === cell.x && c.z === cell.z);
                const mode = opts.mode || (exists ? 'remove' : 'add');
                let nextCells;
                if (mode === 'add') {
                    nextCells = exists ? currentCells : [...currentCells, cell];
                } else {
                    nextCells = currentCells.filter(c => !(c.x === cell.x && c.z === cell.z));
                }
                if (nextCells !== currentCells) {
                    // Optimistically update local board immediately so drag strokes don't double-paint
                    this.boardController?.syncFogOfWar({ enabled: nextCells.length > 0, hiddenCells: nextCells }, this.viewerRole);
                    this.sessionClient.sendCommand('VTT:SetFog', { enabled: nextCells.length > 0, hiddenCells: nextCells });
                }
            }
        });

        this.renderer = new THREE.WebGLRenderer({ antialias: true });
        this.renderer.setSize(width, height);
        container.appendChild(this.renderer.domElement);

        this.controls = new OrbitControls(this.boardController.activeCamera, this.renderer.domElement);
        this.controls.maxPolarAngle = Math.PI * 0.47;

        const toNdc = (event) => {
            const rect = this.renderer.domElement.getBoundingClientRect();
            return {
                x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
                y: -((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
            };
        };

        this.renderer.domElement.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            const res = this.boardController.handlePointerDown(toNdc(e));
            if (res && this.controls) this.controls.enabled = false;
        });
        this.renderer.domElement.addEventListener('pointermove', (e) => {
            this.boardController.handlePointerMove(toNdc(e));
        });
        this.renderer.domElement.addEventListener('pointerup', (e) => {
            this.boardController.handlePointerUp(toNdc(e));
            if (this.controls) this.controls.enabled = true;
        });

        this._resizeObserver = new ResizeObserver(() => {
            const w = container.clientWidth;
            const h = container.clientHeight;
            if (!w || !h) return;
            this.boardController.setAspect(w / h);
            this.renderer.setSize(w, h);
        });
        this._resizeObserver.observe(container);
    }

    _syncRoleVisibility() {
        const isReferee = this.viewerRole === 'referee';
        this.shadowRoot?.querySelectorAll('[data-referee-only="true"]').forEach((el) => {
            if (el.id === 'vtt-clear-fog-btn') {
                el.style.display = isReferee && this.boardController?.activeTool === 'fog' ? '' : 'none';
            } else {
                el.style.display = isReferee ? '' : 'none';
            }
        });
        if (!isReferee) {
            this._scenePopoverOpen = false;
            this.shadowRoot?.getElementById('vtt-scene-popover')?.classList.remove('open');
            if (this.boardController?.activeTool === 'fog') {
                this.boardController.setTool('move');
                this.shadowRoot?.querySelectorAll('[data-tool]').forEach((b) => {
                    b.classList.toggle('active', b.getAttribute('data-tool') === 'move');
                });
            }
        }
    }

    _setMapStatus(text, isError = false) {
        const statusEl = this.shadowRoot?.getElementById('vtt-map-status');
        if (!statusEl) return;
        statusEl.textContent = text;
        statusEl.classList.toggle('error', Boolean(isError));
    }

    _applyBackdropUrl(url) {
        const cleanUrl = url ? String(url).trim() : null;
        if (!cleanUrl) {
            this.boardController?.setBackdropImage(null);
            this._setMapStatus('Backdrop cleared.', false);
            if (this.sessionClient && this.viewerRole === 'referee') {
                this.sessionClient.sendCommand('VTT:SetBoardConfig', { backdropUrl: null });
            }
            return;
        }
        this._setMapStatus('Loading backdrop...', false);
        this.boardController?.setBackdropImage(cleanUrl, {
            onLoad: () => this._setMapStatus('Map backdrop loaded.', false),
            onError: () => this._setMapStatus('Failed to load map image.', true)
        });
        if (this.sessionClient && this.viewerRole === 'referee') {
            this.sessionClient.sendCommand('VTT:SetBoardConfig', { backdropUrl: cleanUrl }).catch((err) => {
                this._setMapStatus(err?.message || 'Map sync error.', true);
            });
        }
    }

    setupToolbar() {
        const viewBtns = this.shadowRoot.querySelectorAll('[data-view]');
        viewBtns.forEach(btn => btn.addEventListener('click', () => {
            const mode = btn.getAttribute('data-view');
            viewBtns.forEach(b => b.classList.toggle('active', b === btn));
            this.setViewMode(mode);
        }));

        const measureReadout = this.shadowRoot.getElementById('vtt-measure-readout');
        const clearFogBtn = this.shadowRoot.getElementById('vtt-clear-fog-btn');
        const toolBtns = this.shadowRoot.querySelectorAll('[data-tool]');
        toolBtns.forEach(btn => btn.addEventListener('click', () => {
            const tool = btn.getAttribute('data-tool');
            toolBtns.forEach(b => b.classList.toggle('active', b === btn));
            this.boardController?.setTool(tool);
            if (measureReadout) {
                if (tool === 'ruler') {
                    measureReadout.style.display = 'inline-block';
                    measureReadout.textContent = 'Reach: Click 2 points';
                } else {
                    measureReadout.style.display = 'none';
                }
            }
            if (clearFogBtn) {
                clearFogBtn.style.display = this.viewerRole === 'referee' && tool === 'fog' ? '' : 'none';
            }
        }));

        clearFogBtn?.addEventListener('click', () => {
            if (!this.sessionClient || this.viewerRole !== 'referee') return;
            this.boardController?.syncFogOfWar({ enabled: false, hiddenCells: [] }, this.viewerRole);
            this.sessionClient.sendCommand('VTT:SetFog', { enabled: false, hiddenCells: [] });
        });

        const gridSelect = this.shadowRoot.getElementById('vtt-grid-mode');
        gridSelect?.addEventListener('change', () => {
            const gridType = gridSelect.value;
            this.boardController?.configureBoard({ gridType, snapEnabled: gridType !== 'none' });
            if (this.sessionClient && this.viewerRole === 'referee') {
                this.sessionClient.sendCommand('VTT:SetBoardConfig', { gridType, snapEnabled: gridType !== 'none' });
            }
        });

        const sceneBtn = this.shadowRoot.getElementById('vtt-scene-btn');
        const scenePopover = this.shadowRoot.getElementById('vtt-scene-popover');
        sceneBtn?.addEventListener('click', () => {
            this._scenePopoverOpen = !this._scenePopoverOpen;
            scenePopover?.classList.toggle('open', this._scenePopoverOpen);
            if (this._scenePopoverOpen && !this._modelCatalog) {
                this._ensureModelCatalogLoaded();
            }
        });

        const genreSelect = this.shadowRoot.getElementById('vtt-model-genre');
        const eraSelect = this.shadowRoot.getElementById('vtt-model-era');
        const facetSelect = this.shadowRoot.getElementById('vtt-model-facet');
        const searchInput = this.shadowRoot.getElementById('vtt-model-search');
        genreSelect?.addEventListener('change', () => this._renderModelCatalogList());
        eraSelect?.addEventListener('change', () => this._renderModelCatalogList());
        facetSelect?.addEventListener('change', () => this._renderModelCatalogList());
        searchInput?.addEventListener('input', () => this._renderModelCatalogList());

        this.shadowRoot.getElementById('vtt-model-match-loc')?.addEventListener('click', () => {
            const presetId = this.shadowRoot.getElementById('vtt-env-preset')?.value || this.boardController?.boardConfig?.environmentPreset || 'outpost-courtyard';
            const srcTags = this._activeLocation?.tags || PRESET_T13_TAGS[presetId] || {};
            if (genreSelect) genreSelect.value = srcTags.genres?.[0] || 'all';
            if (eraSelect) eraSelect.value = srcTags.eras?.[0] || 'all';
            if (facetSelect) facetSelect.value = srcTags.facets?.[0] || this._activeLocation?.formationIncarna || 'all';
            this._renderModelCatalogList();
            this._setMapStatus(`Filtered models to ${this._activeLocation?.name || presetId} T13 tags.`, false);
        });

        this.shadowRoot.getElementById('vtt-auto-dress-btn')?.addEventListener('click', async () => {
            await this._ensureModelCatalogLoaded();
            const presetId = this.shadowRoot.getElementById('vtt-env-preset')?.value || this.boardController?.boardConfig?.environmentPreset || 'outpost-courtyard';
            const target = this._activeLocation ? { ...this._activeLocation, environmentPreset: presetId } : presetId;
            const res = await this.boardController?.autoDressEnvironmentFromCatalog(target, { enabled: true });
            this._setMapStatus(res?.appliedCount ? `Auto-dressed ${res.appliedCount} T13-matched set pieces.` : 'No matching catalog models; kept procedural arena.', false);
        });

        this.shadowRoot.getElementById('vtt-revert-proc-btn')?.addEventListener('click', () => {
            const presetId = this.shadowRoot.getElementById('vtt-env-preset')?.value || this.boardController?.boardConfig?.environmentPreset || 'outpost-courtyard';
            this.boardController?.autoDressEnvironmentFromCatalog(presetId, { enabled: false });
            this._setMapStatus(`Reverted to procedural '${presetId}' arena.`, false);
        });

        this.shadowRoot.getElementById('vtt-promote-prop-btn')?.addEventListener('click', async () => {
            const last = this._lastPlacedPropSpec;
            if (!last || !this.sessionClient || this.viewerRole !== 'referee') return;
            try {
                await this.sessionClient.sendCommand('Descendant:Register', {
                    descendant: {
                        id: `desc_${last.id}`,
                        name: last.name,
                        descendantType: last.tokenType === 'terrain' ? 'Location' : 'Item',
                        incarna: last.incarna || 'Burden',
                        ...(last.tags ? { tags: last.tags } : {}),
                        description: `Promoted VTT set piece (${last.modelAsset?.modelUrl || 'model'})`
                    }
                });
                this._setMapStatus(`Promoted '${last.name}' to T13 Descendant.`, false);
            } catch (err) {
                this._setMapStatus(err?.message || 'Promote failed.', true);
            }
        });

        const envSelect = this.shadowRoot.getElementById('vtt-env-preset');
        envSelect?.addEventListener('change', () => {
            const presetId = envSelect.value;
            this.boardController?.setEnvironmentPreset(presetId);
            if (this.sessionClient && this.viewerRole === 'referee') {
                this.sessionClient.sendCommand('VTT:SetBoardConfig', { environmentPreset: presetId });
            }
        });

        this.shadowRoot.querySelectorAll('[data-quick-map]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const url = btn.getAttribute('data-quick-map');
                const input = this.shadowRoot.getElementById('vtt-backdrop-input');
                if (input) input.value = url;
                this._applyBackdropUrl(url);
            });
        });

        const clearMapBtn = this.shadowRoot.getElementById('vtt-backdrop-clear');
        clearMapBtn?.addEventListener('click', () => {
            const input = this.shadowRoot.getElementById('vtt-backdrop-input');
            if (input) input.value = '';
            this._applyBackdropUrl(null);
        });

        const fileInput = this.shadowRoot.getElementById('vtt-map-file');
        fileInput?.addEventListener('change', () => {
            const file = fileInput.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                const dataUrl = String(reader.result || '');
                this._applyBackdropUrl(dataUrl);
            };
            reader.onerror = () => this._setMapStatus('Failed to read local map file.', true);
            reader.readAsDataURL(file);
        });

        const mapBtn = this.shadowRoot.getElementById('vtt-backdrop-apply');
        const mapInput = this.shadowRoot.getElementById('vtt-backdrop-input');
        mapBtn?.addEventListener('click', () => {
            const url = mapInput?.value?.trim() || null;
            this._applyBackdropUrl(url);
        });
    }

    async _ensureModelCatalogLoaded() {
        if (this._modelCatalog) return this._modelCatalog;
        const listEl = this.shadowRoot?.getElementById('vtt-model-list');
        if (listEl) listEl.innerHTML = '<div style="padding:6px; color:#b6aac8; font-size:11px;">Loading 3D model catalog...</div>';
        try {
            const res = await fetch('./data/manifests/model-catalog.v1.json');
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            this._modelCatalog = await res.json();
            this.boardController?.setModelCatalog(this._modelCatalog);
            this._renderModelCatalogList();
            return this._modelCatalog;
        } catch (err) {
            if (listEl) listEl.innerHTML = `<div style="padding:6px; color:#fca5a5; font-size:11px;">Catalog unavailable: ${err.message}</div>`;
            return null;
        }
    }

    _renderModelCatalogList() {
        const listEl = this.shadowRoot?.getElementById('vtt-model-list');
        if (!listEl || !this._modelCatalog?.items) return;
        const genre = this.shadowRoot?.getElementById('vtt-model-genre')?.value || 'all';
        const era = this.shadowRoot?.getElementById('vtt-model-era')?.value || 'all';
        const facet = this.shadowRoot?.getElementById('vtt-model-facet')?.value || 'all';
        const q = (this.shadowRoot?.getElementById('vtt-model-search')?.value || '').trim().toLowerCase();

        const matches = Object.values(this._modelCatalog.items).filter((item) => {
            if (!item?.vtt?.vttReady) return false;
            const tags = item.tags || item.vtt?.tags || {};
            if (!matchesT13TagFilter(tags, { genre, era, facet })) return false;
            if (q && !item.name.toLowerCase().includes(q) && !item.relativePath.toLowerCase().includes(q)) return false;
            return true;
        }).slice(0, 60);

        if (!matches.length) {
            listEl.innerHTML = '<div style="padding:6px; color:#b6aac8; font-size:11px;">No matching VTT-ready models.</div>';
            return;
        }

        listEl.innerHTML = '';
        for (const item of matches) {
            const row = document.createElement('div');
            row.className = 'pop-model-row';
            const prov = item.provenance?.status === 'attributed' ? (item.provenance.license || 'CC-BY') : 'Unverified';
            const tris = item.metrics?.triangles ? `${item.metrics.triangles}t` : (item.metrics?.format || '');
            const tags = item.tags || item.vtt?.tags || {};
            const tagLine = [
                tags.genres?.[0],
                tags.eras?.[0],
                tags.facets?.[0],
                tags.geometry ? `Geo ${tags.geometry}` : null
            ].filter(Boolean).join(' · ');
            row.innerHTML = `
                <div style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                    <div style="color:#f3ecd8; font-weight:700;">${item.name}</div>
                    <div class="pop-model-meta">${item.vtt.vttRole} · ${tagLine || prov}${tris ? ` · ${tris}` : ''}</div>
                </div>
                <button type="button" class="pop-btn gold">+ Place</button>
            `;
            row.querySelector('button')?.addEventListener('click', () => this._placeCatalogModel(item));
            listEl.appendChild(row);
        }
    }

    async _placeCatalogModel(item) {
        if (!item) return;
        const itemTags = item.tags || item.vtt?.tags || null;
        const tokenType = item.vtt?.vttRole === 'set-piece' ? 'terrain' : 'prop';
        const spec = {
            id: `set-${item.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}-${Date.now().toString(36)}`,
            name: item.name,
            tokenType,
            allegiance: 'prop',
            incarna: itemTags?.facets?.[0] || 'Burden',
            ...(itemTags ? { tags: itemTags } : {}),
            position: { x: 0, y: 0, z: 0 },
            modelAsset: {
                assetId: item.id,
                modelUrl: item.path,
                ...(item.vtt?.mtlPath ? { mtlUrl: item.vtt.mtlPath } : {}),
                format: item.metrics?.format || 'obj',
                targetSize: item.vtt?.targetSize ?? 1.8,
                isSetDecoration: true
            }
        };
        this._lastPlacedPropSpec = spec;
        const promoteBtn = this.shadowRoot?.getElementById('vtt-promote-prop-btn');
        if (promoteBtn) promoteBtn.style.display = '';

        if (this.sessionClient && this.viewerRole === 'referee') {
            await this.sessionClient.sendCommand('VTT:SpawnToken', spec);
        } else {
            await this.addToken(spec.id, spec.name, spec.color, spec);
        }
        this._setMapStatus(`Placed set piece '${item.name}'. Drag to move.`, false);
    }

    setActiveCharacterId(charId) {
        this.activeCharacterId = charId || null;
        this._refreshTokenOwnershipVisuals();
    }

    isTokenMine(spec) {
        if (!spec) return false;
        if (spec.characterId) {
            return this.activeCharacterId
                ? spec.characterId === this.activeCharacterId
                : (Boolean(this.viewerActorId) && spec.ownerActorId === this.viewerActorId);
        }
        return spec.tokenType === 'character'
            && spec.allegiance === 'ally'
            && !String(spec.id || '').startsWith('npc-')
            && Boolean(this.viewerActorId)
            && spec.ownerActorId === this.viewerActorId;
    }

    _classifyTokenBadge(spec = {}) {
        const name = String(spec.name ?? spec.id ?? 'Token');
        const isMine = this.isTokenMine(spec);
        let cssClass = 'ally';
        let labelText = name;
        let strokeColor = '#38e8ff';

        if (isMine) {
            cssClass = 'mine';
            labelText = `★ ${name} (You)`;
            strokeColor = '#2ed59a';
        } else if (spec.allegiance === 'enemy' || spec.tokenType === 'creature') {
            cssClass = 'enemy';
            labelText = name;
            strokeColor = '#e04848';
        } else if (spec.allegiance === 'neutral' || spec.tokenType === 'extra') {
            cssClass = 'npc';
            labelText = `${name} (NPC)`;
            strokeColor = '#f2cf66';
        } else if (spec.tokenType === 'prop' || spec.tokenType === 'terrain') {
            cssClass = 'prop';
            labelText = name;
            strokeColor = '#b6aac8';
        }

        if (spec.hidden) {
            cssClass += ' hidden-tok';
            labelText += ' [Hidden]';
        }

        return { isMine, cssClass, labelText, strokeColor };
    }

    _upsertTokenLabel(tokenId, spec) {
        const overlay = this.shadowRoot?.getElementById('vtt-labels-overlay');
        if (!overlay) return;
        let el = this._labelEls.get(tokenId);
        if (!el) {
            el = document.createElement('div');
            el.setAttribute('data-token-label-id', tokenId);
            overlay.appendChild(el);
            this._labelEls.set(tokenId, el);
        }
        const badge = this._classifyTokenBadge(spec);
        el.className = `vtt-token-label ${badge.cssClass}`;
        el.textContent = badge.labelText;
    }

    _removeTokenLabel(tokenId) {
        const el = this._labelEls.get(tokenId);
        if (el) {
            el.remove();
            this._labelEls.delete(tokenId);
        }
    }

    _refreshTokenOwnershipVisuals() {
        for (const [tokenId, obj] of this.tokens.entries()) {
            const spec = this._tokenSpecs.get(tokenId);
            if (!spec) continue;
            const isMine = this.isTokenMine(spec);
            setTokenOwnershipVisual(obj, {
                isMine,
                allegiance: spec.allegiance ?? 'ally',
                tokenType: spec.tokenType ?? 'character',
                hidden: Boolean(spec.hidden),
                color: spec.color ?? null
            });
            this._upsertTokenLabel(tokenId, spec);
        }
        if (this.boardController?.viewMode === 'psychosocial') {
            const overlay = this.shadowRoot?.getElementById('psychosocial-overlay');
            if (overlay) this._renderPsychosocialGraph(overlay);
        }
    }

    _updateProjectedLabels() {
        const overlay = this.shadowRoot?.getElementById('vtt-labels-overlay');
        const container = this.shadowRoot?.getElementById('container');
        const camera = this.boardController?.activeCamera;
        if (!overlay || !container || !camera) return;

        if (this.boardController?.viewMode === 'psychosocial') {
            overlay.style.display = 'none';
            return;
        }
        overlay.style.display = 'block';

        const width = container.clientWidth || 800;
        const height = container.clientHeight || 500;
        const proj = new THREE.Vector3();

        for (const [tokenId, obj] of this.tokens.entries()) {
            const el = this._labelEls.get(tokenId);
            if (!el) continue;
            const spec = this._tokenSpecs.get(tokenId);
            const yOffset = this.boardController?.viewMode === '2d-topdown' ? 0.85 : 1.45 * (spec?.scale || 1);
            proj.set(obj.position.x, (obj.position.y || 0) + yOffset, obj.position.z);
            proj.project(camera);
            if (proj.z > 1 || proj.z < -1) {
                el.style.display = 'none';
                continue;
            }
            const x = (proj.x * 0.5 + 0.5) * width;
            const y = (-proj.y * 0.5 + 0.5) * height;
            el.style.display = 'block';
            el.style.left = `${x.toFixed(1)}px`;
            el.style.top = `${y.toFixed(1)}px`;
        }
    }

    setViewMode(mode) {
        if (!this.boardController) return;
        const cam = this.boardController.setViewMode(mode);
        if (this.controls) {
            this.controls.object = cam;
            this.controls.enableRotate = mode === '3d-orbit';
            this.controls.update();
        }
        const overlay = this.shadowRoot.getElementById('psychosocial-overlay');
        if (overlay) {
            overlay.style.display = mode === 'psychosocial' ? 'block' : 'none';
            if (mode === 'psychosocial') {
                this._renderPsychosocialGraph(overlay);
            }
        }
        this._updateProjectedLabels();
    }

    _renderPsychosocialGraph(container) {
        container.innerHTML = '';
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('width', '100%');
        svg.setAttribute('height', '100%');
        const cx = (container.clientWidth || 600) / 2;
        const cy = (container.clientHeight || 400) / 2;
        const tokens = Array.from(this.tokens.entries());
        tokens.forEach(([id, obj], i) => {
            const spec = this._tokenSpecs.get(id) || { id, name: obj.userData?.nameplate?.text || id };
            const badge = this._classifyTokenBadge(spec);
            const x = cx + (obj.position.x || (i * 2 - 2)) * 28;
            const y = cy + (obj.position.z || 0) * 28;
            const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            c.setAttribute('cx', String(x));
            c.setAttribute('cy', String(y));
            c.setAttribute('r', badge.isMine ? '22' : '18');
            c.setAttribute('fill', badge.isMine ? '#064e3b' : '#161642');
            c.setAttribute('stroke', badge.strokeColor);
            c.setAttribute('stroke-width', badge.isMine ? '3' : '2');
            if (spec.hidden) c.setAttribute('stroke-dasharray', '4 3');
            const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            t.setAttribute('x', String(x));
            t.setAttribute('y', String(y + 4));
            t.setAttribute('text-anchor', 'middle');
            t.setAttribute('fill', '#f3ecd8');
            t.setAttribute('font-size', '10');
            t.setAttribute('font-weight', badge.isMine ? '700' : '600');
            t.textContent = badge.labelText;
            g.append(c, t);
            svg.appendChild(g);
        });
        container.appendChild(svg);
    }

    bindSessionClient(client, viewerRole = 'player', viewerActorId = null) {
        this.sessionClient = client;
        this.viewerRole = viewerRole;
        this.viewerActorId = viewerActorId || client?.actorId || this.viewerActorId;
        this._syncRoleVisibility();
        if (!client) return;
        client.on('projection', (proj) => this.syncFromProjection(proj, this.viewerRole));
        client.on('event', (evt) => {
            if (evt.type === 'Test:Resolved' || evt.type === 'Test:Performed' || evt.type === 'RNG:Drawn') {
                const rolls = evt.payload?.result?.diceRolls
                    ?? evt.payload?.result?.rolls
                    ?? evt.payload?.rolls
                    ?? evt.payload?.results
                    ?? evt.payload?.dice?.rolls;
                if (Array.isArray(rolls) && rolls.length) this.spawnDice(rolls.slice(0, 12));
            } else if (evt.type === 'Drama:PoolRolled') {
                const rolls = Array.isArray(evt.payload?.rolledDice)
                    ? evt.payload.rolledDice.map(d => Number(d.roll ?? d.value)).filter(n => Number.isFinite(n))
                    : [];
                if (rolls.length) this.spawnDice(rolls.slice(0, 12));
            }
        });
        if (client.projection) {
            this.syncFromProjection(client.projection, this.viewerRole);
        }
    }

    async syncFromProjection(projection, viewerRole = 'player') {
        if (!projection?.table) return;
        this.viewerRole = viewerRole;
        this._syncRoleVisibility();
        if (this.sessionClient?.actorId && !this.viewerActorId) {
            this.viewerActorId = this.sessionClient.actorId;
        }
        const table = projection.table;

        // Auto-sync Location Descendant preset when activeLocationId changes
        let resolvedPreset = table.board?.environmentPreset;
        this._activeLocation = table.activeLocationId ? (projection.locations?.[table.activeLocationId] || null) : null;
        if (table.activeLocationId && table.activeLocationId !== this._lastActiveLocationId) {
            this._lastActiveLocationId = table.activeLocationId;
            if (LOCATION_PRESET_MAP[table.activeLocationId]) {
                resolvedPreset = LOCATION_PRESET_MAP[table.activeLocationId];
            }
        }

        if (table.board || resolvedPreset) {
            const nextBoard = {
                ...(table.board || {}),
                ...(resolvedPreset ? { environmentPreset: resolvedPreset } : {})
            };
            this.boardController?.configureBoard(nextBoard);
            const gridSel = this.shadowRoot?.getElementById('vtt-grid-mode');
            if (gridSel && nextBoard.gridType && gridSel.value !== nextBoard.gridType) {
                gridSel.value = nextBoard.gridType;
            }
            const envSel = this.shadowRoot?.getElementById('vtt-env-preset');
            if (envSel && this.boardController?.boardConfig?.environmentPreset) {
                envSel.value = this.boardController.boardConfig.environmentPreset;
            }
        }

        this.boardController?.syncZones(table.zones || {});
        this.boardController?.syncFogOfWar(table.fogOfWar || { enabled: false, hiddenCells: [] }, viewerRole);

        const nextTokens = table.tokens || {};
        for (const existingId of Array.from(this.tokens.keys())) {
            if (!nextTokens[existingId]) {
                const obj = this.tokens.get(existingId);
                this.scene.remove(obj);
                disposeVttToken(obj);
                this.tokens.delete(existingId);
                this._tokenSpecs.delete(existingId);
                this._removeTokenLabel(existingId);
                this.boardController?.unregisterTokenObject(existingId);
            }
        }
        for (const [tokenId, spec] of Object.entries(nextTokens)) {
            const rawSkin = table.skins?.[spec.characterId ?? tokenId];
            const skinDocument = rawSkin ? (rawSkin.rlePixels ? decodeSkinSyncPayload(rawSkin) : rawSkin) : null;
            const prev = this.tokens.get(tokenId);
            if (!prev) {
                const char = projection.characters?.[spec.characterId];
                const species = projection.speciesDescendants?.[spec.speciesId];
                await this.addToken(tokenId, spec.name, spec.color, { ...spec, skinDocument, character: char, species });
            } else {
                prev.position.set(spec.position?.x || 0, spec.position?.y || 0, spec.position?.z || 0);
                if (Number.isFinite(spec.facing)) prev.rotation.y = spec.facing;
                this._tokenSpecs.set(tokenId, { ...this._tokenSpecs.get(tokenId), ...spec });
                setTokenOwnershipVisual(prev, {
                    isMine: this.isTokenMine(spec),
                    allegiance: spec.allegiance ?? 'ally',
                    tokenType: spec.tokenType ?? 'character',
                    hidden: Boolean(spec.hidden),
                    color: spec.color ?? null
                });
                this._upsertTokenLabel(tokenId, spec);
                updateTokenStatusPips(prev, spec.status);
            }
        }
        if (this.boardController?.viewMode === 'psychosocial') {
            const overlay = this.shadowRoot?.getElementById('psychosocial-overlay');
            if (overlay) this._renderPsychosocialGraph(overlay);
        }
        this._updateProjectedLabels();
    }

    setupEventListeners() {
        EventBus.on('p2p:msg:TOKEN_MOVE', ({ message }) => this.updateTokenPosition(message.tokenId, message.position, false));
        EventBus.on('p2p:msg:DICE_ROLL', ({ message }) => this.spawnDice(message.rolls));
        EventBus.on('p2p:msg:PLOT_SYNC', ({ message }) => this.updatePlotContext(message.plot));
        EventBus.on('p2p:msg:CLEAR_TABLE', () => this.clearDice());
        EventBus.on('vtt:place-prop', (tokenSpec) => {
            if (this.sessionClient) {
                this.sessionClient.sendCommand('VTT:SpawnToken', tokenSpec);
            } else {
                this.addToken(tokenSpec.id, tokenSpec.name, tokenSpec.color, tokenSpec);
            }
        });
    }

    updatePlotContext(plot) {
        const tension = plot?.tensionLevel || 0;
        if (this.scene?.background) {
            this.scene.background.setHex(0x090517).lerp(new THREE.Color(0x2a0a0a), tension / 11);
        }
    }

    async addToken(id, name, color = 0x38bdf8, spec = {}) {
        if (this.tokens.has(id)) {
            return this.tokens.get(id);
        }
        if (this._pendingTokens.has(id)) {
            return null;
        }
        this._pendingTokens.add(id);
        const tokenSpec = {
            id,
            name: name ?? id,
            color,
            ...spec
        };
        const isMine = this.isTokenMine(tokenSpec);
        try {
            let group;
            try {
                group = await buildVttToken(tokenSpec, {
                    isMine,
                    character: spec.character ?? null,
                    species: spec.species ?? null,
                    skinDocument: spec.skinDocument ?? null
                });
            } catch (err) {
                console.warn(`VTT token build fallback for '${id}':`, err?.message || err);
                group = new THREE.Group();
                const geo = new THREE.CylinderGeometry(0.32, 0.38, 1.1, 10);
                const mat = new THREE.MeshLambertMaterial({ color: isMine ? 0x2ed59a : (Number.isInteger(color) ? color : 0x38bdf8) });
                const mesh = new THREE.Mesh(geo, mat);
                mesh.position.y = 0.55;
                group.add(mesh);
                group.position.set(tokenSpec.position?.x || 0, tokenSpec.position?.y || 0, tokenSpec.position?.z || 0);
            }
            if (!this.tokens.has(id)) {
                this.scene.add(group);
                this.tokens.set(id, group);
                this._tokenSpecs.set(id, tokenSpec);
                this.boardController?.registerTokenObject(id, group);
                this._upsertTokenLabel(id, tokenSpec);
                this._updateProjectedLabels();
            }
            return this.tokens.get(id);
        } finally {
            this._pendingTokens.delete(id);
        }
    }

    setActorSpeaking(actorId, active, level = 1) {
        for (const [id, spec] of this._tokenSpecs.entries()) {
            if (spec.ownerActorId === actorId || id === actorId) {
                const grp = this.tokens.get(id);
                if (grp) setTokenSpeakingState(grp, active, level);
            }
        }
    }

    async updateTokenPosition(id, pos, broadcast = true) {
        const t = this.tokens.get(id) || await this.addToken(id, id);
        t.position.set(pos.x, pos.y || 0, pos.z);
        if (broadcast) {
            if (this.sessionClient) {
                this.sessionClient.sendCommand('VTT:MoveToken', { tokenId: id, position: pos });
            } else {
                P2PNetworkManager.broadcast({ type: 'TOKEN_MOVE', tokenId: id, position: pos });
            }
        }
    }

    spawnDice(rolls) {
        rolls.forEach((v, i) => {
            const dieGeo = new THREE.BoxGeometry(0.45, 0.45, 0.45);
            const dieMat = new THREE.MeshLambertMaterial({ color: 0xe04848 });
            const die = new THREE.Mesh(dieGeo, dieMat);
            die.position.set((i % 4) - 1.5, 4 + i * 0.6, Math.floor(i / 4) - 0.5);
            die.userData.rollValue = v;
            this.scene.add(die);
            this.dice.push(die);
        });
    }

    clearDice() {
        this.dice.forEach(d => {
            this.scene.remove(d);
            d.geometry?.dispose?.();
            d.material?.dispose?.();
        });
        this.dice = [];
    }

    animate() {
        this._frameId = requestAnimationFrame(() => this.animate());
        this.dice.forEach(d => { if (d.position.y > 0.25) d.position.y -= 0.12; });
        this.controls?.update();
        if (this.renderer && this.scene && this.boardController?.activeCamera) {
            this.renderer.render(this.scene, this.boardController.activeCamera);
        }
        this._updateProjectedLabels();
    }
}

if (typeof customElements !== 'undefined' && !customElements.get('t13-vtt-canvas')) {
    customElements.define('t13-vtt-canvas', T13VttCanvas);
}
