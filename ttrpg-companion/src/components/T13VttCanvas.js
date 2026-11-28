import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import P2PNetworkManager from '/src/t13ne/core/P2PNetworkManager.js';
import { EventBus } from '/src/t13ne/core/EventBus.js';
import { VTTBoardController } from '/src/t13ne/modules/vtt/VTTBoardController.js';
import { buildVttToken, disposeVttToken, setTokenOwnershipVisual, setTokenSpeakingState, updateTokenStatusPips } from '/src/t13ne/modules/vtt/VTTTokenBuilder.js';
import { decodeSkinSyncPayload } from '/src/t13ne/procgen/avatar/AvatarSkinDocument.js';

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
        this.dice = [];
        this._frameId = null;
        this._resizeObserver = null;
    }

    connectedCallback() {
        this.shadowRoot.innerHTML = `
            <style>
                :host { display: block; position: relative; width: 100%; height: 100%; min-height: 420px; }
                .vtt-shell { position: relative; width: 100%; height: 100%; overflow: hidden; background: #0f172a; }
                .vtt-toolbar {
                    position: absolute; top: 10px; left: 10px; right: 10px; z-index: 20;
                    display: flex; flex-wrap: wrap; gap: 6px; align-items: center;
                    background: rgba(15, 23, 42, 0.85); border: 1px solid #334155; border-radius: 8px;
                    padding: 6px 10px; color: #e2e8f0; font: 12px/1.2 system-ui, sans-serif;
                }
                .vtt-toolbar button, .vtt-toolbar select, .vtt-toolbar input {
                    background: #1e293b; color: #f8fafc; border: 1px solid #475569; border-radius: 4px;
                    padding: 4px 8px; font-size: 12px; cursor: pointer;
                }
                .vtt-toolbar button.active { background: #2563eb; border-color: #60a5fa; }
                .vtt-measure { margin-left: auto; color: #facc15; font-family: monospace; font-weight: 700; }
                #container { width: 100%; height: 100%; }
                #vtt-labels-overlay { position: absolute; inset: 0; pointer-events: none; z-index: 12; overflow: hidden; }
                .vtt-token-label {
                    position: absolute; transform: translate(-50%, -100%);
                    padding: 2px 8px; border-radius: 999px; font: 700 11px/1.3 system-ui, sans-serif;
                    white-space: nowrap; background: rgba(15, 23, 42, 0.88);
                    border: 2px solid #38bdf8; color: #e0f2fe;
                    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.55);
                }
                .vtt-token-label.mine {
                    border-color: #22c55e; background: rgba(6, 78, 59, 0.92); color: #dcfce7;
                    box-shadow: 0 0 10px rgba(34, 197, 94, 0.45);
                }
                .vtt-token-label.ally { border-color: #38bdf8; color: #e0f2fe; }
                .vtt-token-label.npc { border-color: #f59e0b; background: rgba(69, 26, 3, 0.88); color: #fef3c7; }
                .vtt-token-label.enemy { border-color: #ef4444; background: rgba(69, 10, 10, 0.88); color: #fee2e2; }
                .vtt-token-label.prop { border-color: #94a3b8; color: #e2e8f0; }
                .vtt-token-label.hidden-tok { border-style: dashed; opacity: 0.9; }
                #psychosocial-overlay { position: absolute; inset: 0; pointer-events: none; z-index: 15; display: none; }
            </style>
            <div class="vtt-shell">
                <div class="vtt-toolbar">
                    <button type="button" data-view="3d-orbit" class="active">3D Orbit</button>
                    <button type="button" data-view="2d-topdown">2D Top-Down</button>
                    <button type="button" data-view="psychosocial">Psychosocial</button>
                    <span style="opacity:0.4">|</span>
                    <button type="button" data-tool="move" class="active">Move</button>
                    <button type="button" data-tool="ruler">Reach Ruler</button>
                    <button type="button" data-tool="fog">Fog</button>
                    <select id="vtt-grid-mode" aria-label="Grid type">
                        <option value="square">Square Snap</option>
                        <option value="hex">Hex Snap</option>
                        <option value="none">Free</option>
                    </select>
                    <input type="text" id="vtt-backdrop-input" placeholder="Map backdrop URL..." style="width:150px;">
                    <button type="button" id="vtt-backdrop-apply">Map</button>
                    <span class="vtt-measure" id="vtt-measure-readout">Reach: —</span>
                </div>
                <div id="container"></div>
                <div id="vtt-labels-overlay"></div>
                <div id="psychosocial-overlay"></div>
            </div>
        `;
        this.initThree();
        this.setupToolbar();
        this.setupEventListeners();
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
        this.scene.background = new THREE.Color(0x0f172a);
        this.scene.add(new THREE.HemisphereLight(0xe2e8f0, 0x334155, 1.3));
        const dirLight = new THREE.DirectionalLight(0xffffff, 1.4);
        dirLight.position.set(6, 12, 8);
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
                if (el) el.textContent = `Reach: ${m.gridUnits}u (${m.reachBand})`;
            },
            onFogToggle: (cell) => {
                if (!this.sessionClient || this.viewerRole !== 'referee') return;
                const fog = this.sessionClient.projection?.table?.fogOfWar || { enabled: true, hiddenCells: [] };
                const exists = fog.hiddenCells.some(c => c.x === cell.x && c.z === cell.z);
                const nextCells = exists
                    ? fog.hiddenCells.filter(c => !(c.x === cell.x && c.z === cell.z))
                    : [...fog.hiddenCells, cell];
                this.sessionClient.sendCommand('VTT:SetFog', { enabled: true, hiddenCells: nextCells });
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

    setupToolbar() {
        const viewBtns = this.shadowRoot.querySelectorAll('[data-view]');
        viewBtns.forEach(btn => btn.addEventListener('click', () => {
            const mode = btn.getAttribute('data-view');
            viewBtns.forEach(b => b.classList.toggle('active', b === btn));
            this.setViewMode(mode);
        }));

        const toolBtns = this.shadowRoot.querySelectorAll('[data-tool]');
        toolBtns.forEach(btn => btn.addEventListener('click', () => {
            const tool = btn.getAttribute('data-tool');
            toolBtns.forEach(b => b.classList.toggle('active', b === btn));
            this.boardController?.setTool(tool);
        }));

        const gridSelect = this.shadowRoot.getElementById('vtt-grid-mode');
        gridSelect?.addEventListener('change', () => {
            const gridType = gridSelect.value;
            this.boardController?.configureBoard({ gridType, snapEnabled: gridType !== 'none' });
            if (this.sessionClient && this.viewerRole === 'referee') {
                this.sessionClient.sendCommand('VTT:SetBoardConfig', { gridType, snapEnabled: gridType !== 'none' });
            }
        });

        const mapBtn = this.shadowRoot.getElementById('vtt-backdrop-apply');
        const mapInput = this.shadowRoot.getElementById('vtt-backdrop-input');
        mapBtn?.addEventListener('click', () => {
            const url = mapInput?.value?.trim() || null;
            this.boardController?.setBackdropImage(url);
            if (this.sessionClient && this.viewerRole === 'referee') {
                this.sessionClient.sendCommand('VTT:SetBoardConfig', { backdropUrl: url });
            }
        });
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
        let strokeColor = '#38bdf8';

        if (isMine) {
            cssClass = 'mine';
            labelText = `★ ${name} (You)`;
            strokeColor = '#22c55e';
        } else if (spec.allegiance === 'enemy' || spec.tokenType === 'creature') {
            cssClass = 'enemy';
            labelText = name;
            strokeColor = '#ef4444';
        } else if (spec.allegiance === 'neutral' || spec.tokenType === 'extra') {
            cssClass = 'npc';
            labelText = `${name} (NPC)`;
            strokeColor = '#f59e0b';
        } else if (spec.tokenType === 'prop' || spec.tokenType === 'terrain') {
            cssClass = 'prop';
            labelText = name;
            strokeColor = '#94a3b8';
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
            c.setAttribute('fill', badge.isMine ? '#064e3b' : '#1e293b');
            c.setAttribute('stroke', badge.strokeColor);
            c.setAttribute('stroke-width', badge.isMine ? '3' : '2');
            if (spec.hidden) c.setAttribute('stroke-dasharray', '4 3');
            const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            t.setAttribute('x', String(x));
            t.setAttribute('y', String(y + 4));
            t.setAttribute('text-anchor', 'middle');
            t.setAttribute('fill', '#f8fafc');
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
        if (this.sessionClient?.actorId && !this.viewerActorId) {
            this.viewerActorId = this.sessionClient.actorId;
        }
        const table = projection.table;
        if (table.board) {
            this.boardController?.configureBoard(table.board);
            if (table.board.backdropUrl && this.boardController.boardConfig.backdropUrl !== table.board.backdropUrl) {
                this.boardController.setBackdropImage(table.board.backdropUrl);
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
            this.scene.background.setHex(0x0f172a).lerp(new THREE.Color(0x2a0a0a), tension / 11);
        }
    }

    async addToken(id, name, color = 0x3b82f6, spec = {}) {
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
                const mat = new THREE.MeshLambertMaterial({ color: isMine ? 0x22c55e : (Number.isInteger(color) ? color : 0x3b82f6) });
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
            const dieMat = new THREE.MeshLambertMaterial({ color: 0xef4444 });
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
