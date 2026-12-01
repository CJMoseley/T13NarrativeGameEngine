import * as THREE from 'three';
import T13NE from '/src/t13ne/T13NE.js';
import Logger from '/src/t13ne/core/Logger.js';
import P2PNetworkManager from '/src/t13ne/core/P2PNetworkManager.js';
import { VOIPManager } from '/src/t13ne/core/VOIPManager.js';
import { EventBus } from '/src/t13ne/core/EventBus.js';
import { createHumanSpeciesDescendant, createSpeciesDescendant } from '/src/t13ne/modules/characters/T13SpeciesDescendant.js';
import { seedRulebookExamplesIntoSession } from '/src/t13ne/data/T13RulebookExamples.js';
import T13NE_AudioDirector from '/src/t13ne/modules/audio/t13ne-audio-director.js';
import { LiveAvatarController } from '/src/t13ne/procgen/avatar/LiveAvatarController.js';
import { AvatarStage } from '/src/t13ne/procgen/uhpp/AvatarStage.js';
import { resolveBodyPlan } from '/src/t13ne/procgen/avatar/BodyPlanSchema.js';
import CharacterUI from '/src/t13ne/modules/workbench/t13ne-chars-UI.js';
import { AssetBrowser } from '/src/t13ne/modules/workbench/t13ne-asset-browser.js';
import { MusicEditorUI } from '/src/t13ne/modules/workbench/t13ne-music-editor.js';
import { EngineTestbenchUI } from '/src/t13ne/modules/workbench/t13ne-testbench-ui.js';
import { calculateAnnexBoon, calculateAnnexChiCost, calculateAnnexRTandGRT } from '/src/t13ne/modules/mechanics/T13AnnexRules.js';
import { cutEntity, mergeEntities } from '/src/t13ne/modules/systems/t13ne-editor.js';
import {
  createContentPackage,
  exportContentPackageJSON,
  importContentPackageJSON,
  previewPackageInIsolatedSession,
  validateContentPackage
} from '/src/t13ne/modules/workbench/T13PackageManager.js';

import '/src/components/T13VttCanvas.js';
import { frameAvatarPortraitCamera } from '/src/components/T13CharacterSheet.js';
import '/src/components/T13PlotWidget.js';
import '/src/components/T13YarnCardWidget.js';
import '/src/components/T13ProficiencyWidget.js';
import '/src/components/T13AnnexWidget.js';
import '/src/components/T13EntityInspector.js';
import './src/components/T13CardOrdealHud.js';
import { buildMinimalHexagramTable } from './src/components/T13RefereeConsole.js';
import './src/components/T13RefereeConsole.js';
import { SessionCompanionBridge } from './src/services/SessionCompanionBridge.js';

console.log("Bootstrap: Initializing TTRPG Companion client...");

// ==========================================
// 🛡️ Client Mode & Authorization Logic
// ==========================================

const CLIENT_MODE = import.meta.env.VITE_CLIENT_MODE || 'player';
const SERVER_URL = 'http://localhost:5713';
const WS_URL = 'ws://localhost:5713';

function getTabActorId() {
  if (typeof sessionStorage === 'undefined') return `${CLIENT_MODE}-${Math.random().toString(36).slice(2, 8)}`;
  let id = sessionStorage.getItem('t13ne_actor_id');
  if (!id) {
    id = `${CLIENT_MODE}-${Math.random().toString(36).slice(2, 8)}`;
    sessionStorage.setItem('t13ne_actor_id', id);
  }
  return id;
}

const storedRefToken = typeof localStorage !== 'undefined' ? localStorage.getItem('t13ne_referee_token') : null;
const storedPlayerToken = typeof localStorage !== 'undefined' ? localStorage.getItem('t13ne_player_token') : null;
window.T13NE_Auth = {
  mode: CLIENT_MODE,
  isAuthorized: false,
  token: storedRefToken || storedPlayerToken
};

window.getAuthHeaders = () => {
  const headers = { 'Content-Type': 'application/json' };
  if (window.T13NE_Auth.token) {
    headers['Authorization'] = `Bearer ${window.T13NE_Auth.token}`;
  }
  return headers;
};

const bridge = new SessionCompanionBridge({
  apiBase: SERVER_URL,
  wsUrl: WS_URL,
  sessionId: (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('t13ne_session_id')) || 'default',
  actorId: getTabActorId(),
  mode: CLIENT_MODE
});

// Mode & Navigation Control (Play Mode vs Author Mode)
const navLinks = document.querySelectorAll('.nav-link');
const panelViews = document.querySelectorAll('.panel-view');
const btnModePlay = document.getElementById('btnModePlay');
const btnModeAuthor = document.getElementById('btnModeAuthor');
const playNavLinks = document.getElementById('playNavLinks');
const authorNavLinks = document.getElementById('authorNavLinks');
const sessionConnPanel = document.getElementById('sessionConnPanel');
const vtuberWidget = document.getElementById('vtuberWidget');

function activatePanel(panelId) {
    panelViews.forEach(p => p.classList.remove('active'));
    const panel = document.getElementById(`view-${panelId}`);
    if (panel) panel.classList.add('active');
}

function activateWorkbenchPane(viewKey) {
    const panes = {
        narrative: document.getElementById('wb-pane-narrative'),
        knots: document.getElementById('wb-pane-knots'),
        chars: document.getElementById('wb-pane-chars'),
        packages: document.getElementById('wb-pane-packages'),
        daw: document.getElementById('wb-pane-daw'),
        testbench: document.getElementById('wb-pane-testbench')
    };
    for (const [k, el] of Object.entries(panes)) {
        if (el) el.style.display = k === viewKey ? 'block' : 'none';
    }
    document.querySelectorAll('.wb-nav-btn').forEach(b => {
        b.classList.toggle('active', b.getAttribute('data-wb-view') === viewKey);
    });
    if (viewKey === 'daw' && typeof window.__T13_MOUNT_DAW__ === 'function') {
        window.__T13_MOUNT_DAW__();
    }
    if (viewKey === 'testbench' && typeof window.__T13_MOUNT_TESTBENCH__ === 'function') {
        window.__T13_MOUNT_TESTBENCH__();
    }
}

function setAppMode(mode) {
    const isAuthor = mode === 'author';
    btnModePlay?.classList.toggle('active', !isAuthor);
    btnModeAuthor?.classList.toggle('active', isAuthor);
    btnModePlay?.setAttribute('aria-selected', String(!isAuthor));
    btnModeAuthor?.setAttribute('aria-selected', String(isAuthor));
    if (playNavLinks) playNavLinks.style.display = isAuthor ? 'none' : '';
    if (authorNavLinks) authorNavLinks.style.display = isAuthor ? '' : 'none';
    if (sessionConnPanel) sessionConnPanel.style.display = isAuthor ? 'none' : '';
    if (vtuberWidget) vtuberWidget.style.display = isAuthor ? 'none' : '';

    const activeNavList = isAuthor ? authorNavLinks : playNavLinks;
    const defaultLink = activeNavList?.querySelector('.nav-link');
    navLinks.forEach(l => l.classList.remove('active'));
    if (defaultLink) {
        defaultLink.classList.add('active');
        activatePanel(defaultLink.getAttribute('data-panel'));
        const wbView = defaultLink.getAttribute('data-wb-view');
        if (wbView) activateWorkbenchPane(wbView);
    } else {
        activatePanel(isAuthor ? 'author' : 'vtt');
    }
}

btnModePlay?.addEventListener('click', () => setAppMode('play'));
btnModeAuthor?.addEventListener('click', () => setAppMode('author'));

navLinks.forEach(link => {
    link.addEventListener('click', (e) => {
        e.preventDefault();
        navLinks.forEach(l => l.classList.remove('active'));
        link.classList.add('active');
        const targetPanel = link.getAttribute('data-panel');
        activatePanel(targetPanel);
        const wbView = link.getAttribute('data-wb-view');
        if (wbView) activateWorkbenchPane(wbView);
    });
});

document.querySelectorAll('.wb-nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const wbView = btn.getAttribute('data-wb-view');
        if (wbView) activateWorkbenchPane(wbView);
    });
});

let voipManager = null;
let liveAvatarController = null;
let activeCharacterSheet = null;
let activeCharacterId = null;
let _livePreviewCleanup = null;

async function updateLiveAvatarForCharacter(charData = null) {
    try {
        const subject = charData || { id: 'live-preview', name: 'Live Avatar', species: 'Human', incarna: 'Nature' };
        const speciesObj = typeof subject.species === 'object' ? subject.species : null;
        const bodyPlan = speciesObj?.bodyPlan ? resolveBodyPlan(speciesObj.bodyPlan) : null;
        const bodyPlanKey = bodyPlan?.name?.toLowerCase() || 'humanoid';
        const stage = new AvatarStage('HUMANOID');
        const built = await stage.execute({
            character: subject,
            ...(bodyPlan ? { bodyPlan } : {}),
            ...(speciesObj ? { species: speciesObj } : {}),
            avatarSeed: (Array.isArray(subject.name) ? subject.name[0] : subject.name) || subject.id || 'live-preview'
        });
        const previewMesh = built?.avatar;
        if (!previewMesh) return;
        if (!liveAvatarController) {
            liveAvatarController = new LiveAvatarController(previewMesh, bodyPlanKey, {
                onPuppetPacket: (packet) => bridge.client?.sendPuppetFrame(packet)
            });
            await liveAvatarController.init();
            liveAvatarController.attachVOIP(voipManager);
        } else {
            liveAvatarController.setMesh(previewMesh, bodyPlanKey);
        }
        mountLiveAvatarPreview(previewMesh, liveAvatarController);
    } catch (avatarErr) {
        console.warn('LiveAvatarController init deferred:', avatarErr);
    }
}

window.__T13_COMPANION__ = {
  bridge,
  getAuth: () => window.T13NE_Auth,
  getClient: () => bridge.client,
  getVoipManager: () => voipManager,
  getLiveAvatarController: () => liveAvatarController,
  getActiveCharacterId: () => activeCharacterId
};

async function initApp() {
    try {
        console.log("App Init: Starting T13 Narrative Engine (companion mode)...");
        await T13NE.start({ mode: 'companion' });

        const soundEngine = T13NE.getModule('SoundEngine');
        voipManager = new VOIPManager(P2PNetworkManager, soundEngine);
        await voipManager.init();
        voipManager.setupVAD();

        await updateLiveAvatarForCharacter(null);

        setupAuthUI();
        bridge.onRoleChange(() => syncAuthPanelFromBridge());
        setupNetworking();
        setupPlotSystem();
        setupAuthorWorkbench();
        setupCharacterCreator();
        setupVttControls();
        setupVTuberWidget();
        setupInspector();

        const vttCanvas = document.querySelector('t13-vtt-canvas');
        const cardHud = document.getElementById('cardOrdealHud');
        const refereeConsole = document.getElementById('refereeConsole');

        bridge.attachComponents({
            vttCanvas,
            characterSheet: activeCharacterSheet,
            cardHud,
            refereeConsole,
            audioDirector: T13NE_AudioDirector,
            voipManager,
            liveAvatarController
        });

        const connInfo = await bridge.connect({
            sessionId: bridge.sessionId,
            actorId: bridge.actorId,
            storedRefereeToken: storedRefToken,
            storedPlayerToken
        });

        // Seed canonical rulebook characters, descendants, locations & starter Bayou encounter into empty local host sessions
        const currentChars = Object.keys(bridge.client?.projection?.characters || {}).length;
        const currentLocs = Object.keys(bridge.client?.projection?.locations || {}).length;
        if (currentChars === 0 && currentLocs === 0 && bridge.host?.session) {
            const session = bridge.host.session;
            const refActorId = session.refereeId || 'referee';
            seedRulebookExamplesIntoSession(session, {
                actorId: refActorId,
                activeLocationId: 'loc_bayou_nest'
            });
            const proj = session.getProjection?.(refActorId);
            if (Object.keys(proj?.table?.tokens || {}).length === 0) {
                session.dispatch({
                    id: `starter-board-${Date.now()}`,
                    sessionId: session.sessionId,
                    actorId: refActorId,
                    type: 'VTT:SetBoardConfig',
                    payload: { environmentPreset: 'bayou-nest' }
                });
                session.dispatch({
                    id: `starter-darren-${Date.now()}`,
                    sessionId: session.sessionId,
                    actorId: refActorId,
                    type: 'VTT:SpawnToken',
                    payload: {
                        id: 'tok_darren_starter',
                        name: 'Darren',
                        tokenType: 'character',
                        characterId: 'char_darren',
                        ownerActorId: bridge.actorId,
                        speciesId: 'Human',
                        incarna: 'Trial',
                        allegiance: 'ally',
                        position: { x: -2, y: 0, z: 1 }
                    }
                });
                session.dispatch({
                    id: `starter-skunkape-${Date.now()}`,
                    sessionId: session.sessionId,
                    actorId: refActorId,
                    type: 'VTT:SpawnToken',
                    payload: {
                        id: 'tok_skunkape_starter',
                        name: 'Skunkape',
                        tokenType: 'creature',
                        characterId: 'char_skunkape',
                        ownerActorId: refActorId,
                        speciesId: 'Skunkape',
                        incarna: 'Burden',
                        allegiance: 'enemy',
                        position: { x: 2, y: 0, z: -2 }
                    }
                });
            }
            bridge.client?.requestSync?.();
        }

        const statusEl = document.getElementById('connectionStatus');
        if (statusEl) {
            statusEl.textContent = connInfo.transportMode === 'websocket'
                ? `Connected (${bridge.sessionId})`
                : `Local Engine (${bridge.sessionId})`;
            statusEl.style.color = "#10b981";
        }
        syncAuthPanelFromBridge();
    } catch (error) {
        console.error("App Init: Narrative Engine failed to start", error);
        const statusEl = document.getElementById('connectionStatus');
        if (statusEl) statusEl.textContent = "Init Failed";
    }
}

function syncAuthPanelFromBridge() {
    const isRef = bridge.role === 'referee';
    window.T13NE_Auth.isAuthorized = Boolean(isRef);
    window.T13NE_Auth.token = bridge.token || window.T13NE_Auth.token;
    const authStatusText = document.getElementById('authStatusText');
    const authForm = document.getElementById('authForm');
    const deElevateContainer = document.getElementById('deElevateContainer');
    const authModeLabel = document.getElementById('authModeLabel');
    const refereeConsole = document.getElementById('refereeConsole');
    const navItemReferee = document.getElementById('navItemReferee');
    const viewReferee = document.getElementById('view-referee');

    if (authModeLabel) authModeLabel.textContent = isRef ? 'referee' : window.T13NE_Auth.mode;
    if (authStatusText) {
        authStatusText.textContent = isRef ? 'Authorized (Referee Elevated)' : 'Restricted (Read-Only Player)';
        authStatusText.style.color = isRef ? '#10b981' : '#94a3b8';
    }
    if (authForm) authForm.style.display = isRef ? 'none' : 'flex';
    if (deElevateContainer) deElevateContainer.style.display = isRef ? 'block' : 'none';
    if (navItemReferee) navItemReferee.style.display = isRef ? '' : 'none';
    if (!isRef && viewReferee?.classList.contains('active')) {
        navLinks.forEach(l => l.classList.remove('active'));
        document.querySelector('#playNavLinks a[data-panel="vtt"]')?.classList.add('active');
        activatePanel('vtt');
    }
    if (refereeConsole?.setAuthorized) refereeConsole.setAuthorized(Boolean(isRef));
}

function setupAuthUI() {
  const sidebar = document.querySelector('.sidebar');
  if (!sidebar) return;

  const authPanel = document.createElement('div');
  authPanel.className = 'conn-panel';
  authPanel.style.marginTop = '15px';
  authPanel.id = 'authPanel';

  authPanel.innerHTML = `
    <div class="conn-title" style="margin-bottom: 8px;">
      Mode: <span id="authModeLabel" style="text-transform: uppercase; color: var(--text-accent);">${window.T13NE_Auth.mode}</span>
    </div>
    <div style="font-size: 0.75rem; color: #94a3b8; margin-bottom: 8px;" id="authStatusText">
      ${window.T13NE_Auth.isAuthorized ? 'Authorized (Referee Elevated)' : 'Restricted (Read-Only Player)'}
    </div>
    <div id="authForm" style="display: ${window.T13NE_Auth.isAuthorized ? 'none' : 'flex'}; flex-direction: column; gap: 6px;">
      <input type="password" id="authSecretInput" class="t13-input" placeholder="Referee Passphrase"
             style="padding: 6px 8px; font-size: 0.8rem;"
             value="">
      <button class="btn" id="btnElevateAuth" style="font-size: 0.75rem; padding: 6px;">Elevate to Referee</button>
    </div>
    <div id="deElevateContainer" style="display: ${window.T13NE_Auth.isAuthorized ? 'block' : 'none'};">
      <button class="btn btn-secondary" id="btnDeElevateAuth" style="font-size: 0.75rem; padding: 6px; width: 100%;">Relinquish Credentials</button>
    </div>
  `;

  sidebar.appendChild(authPanel);

  const btnElevate = document.getElementById('btnElevateAuth');
  const btnDeElevate = document.getElementById('btnDeElevateAuth');
  const secretInput = document.getElementById('authSecretInput');
  const authStatusText = document.getElementById('authStatusText');

  btnElevate.addEventListener('click', async () => {
    const passphrase = secretInput.value.trim();
    if (!passphrase) return alert("Please input a Referee passphrase.");
    try {
      await bridge.elevateWithPassphrase(passphrase);
      syncAuthPanelFromBridge();
    } catch (e) {
      if (authStatusText) {
        authStatusText.textContent = "Elevation Failed (Unauthorized)";
        authStatusText.style.color = "#ef4444";
      }
      alert(`PermissionService rejection: ${e.message}`);
    }
  });

  btnDeElevate.addEventListener('click', async () => {
    window.T13NE_Auth.isAuthorized = false;
    window.T13NE_Auth.token = null;
    await bridge.deElevate();
    if (secretInput) secretInput.value = '';
    syncAuthPanelFromBridge();
  });
}

function adaptPlotForWidget(plot) {
    if (!plot) return null;
    const rawQuests = Array.isArray(plot.quests) ? plot.quests : [];
    const widgetQuests = rawQuests.map((q, idx) => ({
        name: q.name || `Line ${q.line ?? idx + 1} Quest`,
        description: q.description || q.quest || 'Active changing line quest',
        reward: q.reward || '1 Chi',
        steps: Array.isArray(q.steps) ? q.steps : [{ text: q.quest || 'Complete quest step', complete: Boolean(q.completed) }]
    }));
    return {
        ...plot,
        Name: plot.Name || plot.title || 'Active Plot',
        Rank: plot.Rank || (plot.status === 'PendingConfirmation' ? 'Pending Spread' : 'Story'),
        goal: plot.goal || `Hexagram #${plot.situationHexagram ?? '?'} -> #${plot.solutionHexagram ?? '?'}`,
        tensionLevel: plot.tensionLevel ?? 1,
        Conflict: plot.Conflict || {
            NoSides: 2,
            Sides: {
                Dominant: { Expressions: [`Hexagram #${plot.situationHexagram ?? '?'}`] },
                Pressed: { Expressions: [`Hexagram #${plot.solutionHexagram ?? '?'}`] }
            }
        },
        quests: widgetQuests
    };
}

function setupPlotSystem() {
    const btnGenerate = document.getElementById('btnGeneratePlot');
    const plotOutput = document.getElementById('activePlotOutput');
    if (!btnGenerate || !plotOutput) return;

    function renderPlotsFromProjection(proj) {
        const list = Object.values(proj?.plots || {});
        if (!list.length) return;
        plotOutput.innerHTML = '';
        for (const p of list.slice().reverse()) {
            const widget = document.createElement('t13-plot-widget');
            plotOutput.appendChild(widget);
            widget.setPlot(adaptPlotForWidget(p));
        }
    }

    bridge.onSessionEvent((evt) => {
        if (evt?.type?.startsWith('Plot:') || evt?.type === 'Spread:Interpreted') {
            if (bridge.client?.projection) renderPlotsFromProjection(bridge.client.projection);
        }
    });

    btnGenerate.addEventListener('click', async () => {
        if (!window.T13NE_Auth.isAuthorized) {
          alert("PermissionService Restrict: Writing a Plot requires Referee credentials.");
          return;
        }
        if (!bridge.client) return;

        const seedBit = (Date.now() >> 2) & 1;
        const spread = {
            spreadDefinition: { id: 'quest-6-card' },
            cards: [
                { position: 'Line 1', card: { data: { Tao: [1, seedBit] } } },
                { position: 'Line 2', card: { data: { Tao: [0, 0] } } },
                { position: 'Line 3', card: { data: { Tao: [1, 1] } } },
                { position: 'Line 4', card: { data: { Tao: [seedBit, 1] } } },
                { position: 'Line 5', card: { data: { Tao: [0, 1] } } },
                { position: 'Line 6', card: { data: { Tao: [1, 1] } } }
            ]
        };

        bridge.client.sendCommand('Spread:InterpretQuest', {
            title: `Plot #${(Object.keys(bridge.client.projection?.plots || {}).length) + 1}`,
            spread,
            hexagrams: buildMinimalHexagramTable()
        });
        setTimeout(() => {
            if (bridge.client?.projection) renderPlotsFromProjection(bridge.client.projection);
        }, 120);
    });
}

function setupAuthorWorkbench() {
    const annexMount = document.getElementById('authorAnnexBuilder');
    const speciesMount = document.getElementById('authorSpeciesBuilder');
    const packageMount = document.getElementById('authorPackageStudio');
    if (!annexMount && !speciesMount && !packageMount) return;

    let draftPackage = createContentPackage(
        { packageId: 'authored-setting-pack', name: 'Authored T13 Pack', version: '1.0.0', kind: 'mixed', author: bridge.actorId || 'Author', license: 'CC-BY-4.0' },
        { speciesDescendants: [], annexes: [], characters: [], descendants: [], locations: [], proficiencies: [], ruleComponents: [], assetRefs: [] }
    );
    let loadedModelCatalog = null;
    let loadedAudioCatalog = null;

    const facetNames = [
        'Awe', 'Burden', 'Craft', 'Dominion', 'Enigma', 'Fury', 'Gossamer', 'Harmony',
        'Inertia', 'Jest', 'Karma', 'Liberty', 'Miasma', 'Nature', 'Order', 'Phoenix',
        'Quest', 'Rapture', 'Shadow', 'Trial', 'Umbra', 'Voyage', 'Wyrd', 'Zeal'
    ];

    if (annexMount) {
        annexMount.innerHTML = `
            <div style="display:flex; flex-direction:column; gap:10px; padding:14px; border:2px ridge var(--t13-brass-dim); border-radius:8px; background:rgba(10,7,26,0.85);">
                <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:10px;">
                    <label class="creator-label">Annex Name
                        <input type="text" id="wb-annex-name" class="t13-input" value="Void Conduit">
                    </label>
                    <label class="creator-label">Rank / Type
                        <select id="wb-annex-type" class="t13-select">
                            <option value="Skill">Skill</option>
                            <option value="Talent" selected>Talent</option>
                            <option value="Power">Power</option>
                            <option value="Super-Annex">Super-Annex</option>
                        </select>
                    </label>
                    <label class="creator-label">Root Facet
                        <select id="wb-annex-root" class="t13-select">${facetNames.map(f => `<option value="${f}" ${f === 'Wyrd' ? 'selected' : ''}>${f}</option>`).join('')}</select>
                    </label>
                    <label class="creator-label">Channel Facet
                        <select id="wb-annex-channel" class="t13-select">${facetNames.map(f => `<option value="${f}" ${f === 'Craft' ? 'selected' : ''}>${f}</option>`).join('')}</select>
                    </label>
                    <label class="creator-label">Umbral Facet
                        <select id="wb-annex-umbral" class="t13-select"><option value="">(None)</option>${facetNames.map(f => `<option value="${f}" ${f === 'Burden' ? 'selected' : ''}>${f}</option>`).join('')}</select>
                    </label>
                    <label class="creator-label">Nimbed Facet
                        <select id="wb-annex-nimbed" class="t13-select"><option value="">(None)</option>${facetNames.map(f => `<option value="${f}" ${f === 'Zeal' ? 'selected' : ''}>${f}</option>`).join('')}</select>
                    </label>
                </div>
                <div id="wb-annex-metrics" style="font-family:monospace; font-size:0.84rem; color:#38e8ff; background:#05030e; padding:8px 10px; border-radius:4px; border:1px solid rgba(56,232,255,0.3);"></div>
                <div style="display:flex; flex-wrap:wrap; gap:8px;">
                    <button type="button" class="btn" id="wb-add-annex-pkg">Add Annex to Package</button>
                    <button type="button" class="btn btn-secondary" id="wb-merge-annex-demo">Test Merge / Cut Transform</button>
                </div>
            </div>
        `;

        const buildDraftAnnex = () => {
            const name = document.getElementById('wb-annex-name')?.value?.trim() || 'Unnamed Annex';
            const type = document.getElementById('wb-annex-type')?.value || 'Talent';
            const root = document.getElementById('wb-annex-root')?.value || 'Wyrd';
            const channel = document.getElementById('wb-annex-channel')?.value || 'Craft';
            const umbral = document.getElementById('wb-annex-umbral')?.value || '';
            const nimbed = document.getElementById('wb-annex-nimbed')?.value || '';
            const proficiencies = [
                { name: `${root} Root Thread`, role: 'root', facet: root, knot: 16 },
                { name: `${channel} Channel Thread`, role: 'channel', facet: channel, knot: 32 },
                ...(umbral ? [{ name: `${umbral} Umbral Limit`, role: 'umbral', facet: umbral, knot: 2048 }] : []),
                ...(nimbed ? [{ name: `${nimbed} Nimbed Edge`, role: 'nimbed', facet: nimbed, knot: 4096 }] : [])
            ];
            return { id: `ax_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, name, type, rootFacet: root, channelFacet: channel, proficiencies };
        };

        const refreshMetrics = () => {
            const ax = buildDraftAnnex();
            const boonInfo = calculateAnnexBoon(ax, {});
            const timing = calculateAnnexRTandGRT(ax, { boon: boonInfo.boon });
            const chi = calculateAnnexChiCost(ax, { boon: boonInfo.boon });
            const out = document.getElementById('wb-annex-metrics');
            if (out) {
                out.textContent = `${ax.name} (${ax.type}) -> Boon ${boonInfo.boon} (Score ${boonInfo.score}, Draw ${boonInfo.draw}) | RT ${timing.rt} / GRT ${timing.grt} | Chi Cost ${chi.totalChiCost}`;
            }
        };
        annexMount.querySelectorAll('input, select').forEach(el => el.addEventListener('input', refreshMetrics));
        annexMount.querySelectorAll('select').forEach(el => el.addEventListener('change', refreshMetrics));
        refreshMetrics();

        document.getElementById('wb-add-annex-pkg')?.addEventListener('click', () => {
            draftPackage.contents.annexes.push(buildDraftAnnex());
            refreshPackageSummary();
        });
        document.getElementById('wb-merge-annex-demo')?.addEventListener('click', () => {
            const ax = buildDraftAnnex();
            const partner = { id: 'ax_partner', name: 'Aetheric Lens', type: 'Skill', rootFacet: 'Enigma', proficiencies: [{ name: 'Prism Focus', role: 'umbral', facet: 'Enigma', knot: 2048 }] };
            const merged = mergeEntities(ax, partner);
            const split = cutEntity(merged);
            const out = document.getElementById('wb-annex-metrics');
            if (out) {
                out.textContent = `Merged '${merged.name}' (${merged.proficiencies.length} profs, Boon ${merged.boon}) -> Cut Primary '${split.primary.name}' (${split.primary.proficiencies.length}) + Extracted '${split.extracted.name}' (${split.extracted.proficiencies.length})`;
            }
        });
    }

    if (speciesMount) {
        speciesMount.innerHTML = `
            <div style="display:flex; flex-direction:column; gap:12px; padding:14px; border:2px ridge var(--t13-brass-dim); border-radius:8px; background:rgba(10,7,26,0.85);">
                ${CharacterUI.renderSpeciesForm()}
                <div style="display:flex; flex-wrap:wrap; gap:8px;">
                    <button type="button" class="btn" id="wb-species-add-pkg">Validate &amp; Add to Package</button>
                    <button type="button" class="btn btn-secondary" id="wb-species-register-live">Register in Live Session</button>
                </div>
                <div id="wb-species-status" style="font-size:0.84rem; color:#38e8ff;"></div>
            </div>
        `;
        const readAndReport = () => {
            const res = CharacterUI.readSpeciesForm(speciesMount);
            const status = document.getElementById('wb-species-status');
            if (!res.valid) {
                if (status) { status.style.color = '#fca5a5'; status.textContent = res.errors.join(' | '); }
                return null;
            }
            if (status) {
                status.style.color = '#2ed59a';
                status.textContent = `Validated '${res.normalized.name}' (${res.normalized.incarna} / ${res.normalized.formationMaterial}, voice '${res.normalized.voiceProfile.preset}', body '${res.normalized.bodyPlan}')`;
            }
            return res.normalized;
        };
        document.getElementById('wb-species-add-pkg')?.addEventListener('click', () => {
            const sp = readAndReport();
            if (!sp) return;
            draftPackage.contents.speciesDescendants = [
                ...draftPackage.contents.speciesDescendants.filter(x => x.id !== sp.id),
                sp
            ];
            refreshPackageSummary();
        });
        document.getElementById('wb-species-register-live')?.addEventListener('click', async () => {
            const sp = readAndReport();
            if (!sp || !bridge.client) return;
            try {
                await bridge.client.sendCommand('Species:Register', { species: sp });
            } catch (err) {
                const status = document.getElementById('wb-species-status');
                if (status) { status.style.color = '#fca5a5'; status.textContent = err?.message || String(err); }
            }
        });
    }

    const refreshPackageSummary = () => {
        if (!packageMount) return;
        const summary = document.getElementById('wb-pkg-summary');
        if (!summary) return;
        const check = validateContentPackage(draftPackage, {
            modelCatalog: loadedModelCatalog,
            audioCatalog: loadedAudioCatalog
        });
        summary.innerHTML = `
            <div><strong>Package:</strong> ${draftPackage.name} (${draftPackage.packageId} v${draftPackage.version}) — Valid: <span style="color:${check.valid ? '#2ed59a' : '#fca5a5'}">${check.valid}</span></div>
            <div>Contents: ${check.stats.speciesDescendants} Species, ${check.stats.annexes} Annexes, ${check.stats.characters} Chars, ${check.stats.locations} Locations, ${check.stats.assetRefs} Asset Refs</div>
            ${check.errors.length ? `<div style="color:#fca5a5;">Errors: ${check.errors.join(' | ')}</div>` : ''}
            ${check.warnings.length ? `<div style="color:#f2cf66;">Warnings: ${check.warnings.join(' | ')}</div>` : ''}
        `;
    };

    if (packageMount) {
        packageMount.innerHTML = `
            <div style="display:flex; flex-direction:column; gap:12px; padding:14px; border:2px ridge var(--t13-brass-dim); border-radius:8px; background:rgba(10,7,26,0.85);">
                <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:10px;">
                    <label class="creator-label">Package Name
                        <input type="text" id="wb-pkg-name" class="t13-input" value="${draftPackage.name}">
                    </label>
                    <label class="creator-label">Package ID
                        <input type="text" id="wb-pkg-id" class="t13-input" value="${draftPackage.packageId}">
                    </label>
                    <label class="creator-label">Version
                        <input type="text" id="wb-pkg-version" class="t13-input" value="${draftPackage.version}">
                    </label>
                    <label class="creator-label">License Provenance
                        <input type="text" id="wb-pkg-license" class="t13-input" value="${draftPackage.license}">
                    </label>
                </div>
                <div id="wb-pkg-summary" style="font-size:0.82rem; background:#05030e; padding:10px; border-radius:4px; border:1px solid rgba(216,178,54,0.35);"></div>
                <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
                    <button type="button" class="btn" id="wb-pkg-validate">Validate &amp; Preview Session</button>
                    <button type="button" class="btn btn-secondary" id="wb-pkg-export">Export .t13pkg.json</button>
                    <label class="btn btn-secondary" style="cursor:pointer;">Import Package
                        <input type="file" id="wb-pkg-import" accept=".json" style="display:none;">
                    </label>
                    <button type="button" class="btn btn-secondary" id="wb-load-asset-catalogs">Load Asset Catalogs</button>
                </div>
                <div id="wb-pkg-preview-out" style="font-family:monospace; font-size:0.8rem; color:#dcf5e9;"></div>
                <div id="wb-asset-browser-host"></div>
            </div>
        `;

        const syncMeta = () => {
            draftPackage = createContentPackage({
                ...draftPackage,
                name: document.getElementById('wb-pkg-name')?.value || draftPackage.name,
                packageId: document.getElementById('wb-pkg-id')?.value || draftPackage.packageId,
                version: document.getElementById('wb-pkg-version')?.value || '1.0.0',
                license: document.getElementById('wb-pkg-license')?.value || 'CC-BY-4.0'
            }, draftPackage.contents);
            refreshPackageSummary();
        };
        packageMount.querySelectorAll('#wb-pkg-name,#wb-pkg-id,#wb-pkg-version,#wb-pkg-license')
            .forEach(inp => inp.addEventListener('change', syncMeta));

        document.getElementById('wb-pkg-validate')?.addEventListener('click', () => {
            syncMeta();
            const preview = previewPackageInIsolatedSession(draftPackage, {
                modelCatalog: loadedModelCatalog,
                audioCatalog: loadedAudioCatalog
            });
            const out = document.getElementById('wb-pkg-preview-out');
            if (out) {
                out.textContent = preview.ok
                    ? `Isolated T13Session Preview OK (revision ${preview.session.revision}): Loaded ${preview.loadedCounts.species} Species, ${preview.loadedCounts.characters} Chars, ${preview.loadedCounts.locations} Locations.`
                    : `Preview failed: ${preview.errors.join(' | ')}`;
            }
        });

        document.getElementById('wb-pkg-export')?.addEventListener('click', () => {
            syncMeta();
            try {
                const json = exportContentPackageJSON(draftPackage);
                const blob = new Blob([json], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${draftPackage.packageId}.t13pkg.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
            } catch (err) {
                const out = document.getElementById('wb-pkg-preview-out');
                if (out) out.textContent = err.message;
            }
        });

        document.getElementById('wb-pkg-import')?.addEventListener('change', (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                const res = importContentPackageJSON(String(reader.result || ''), {
                    modelCatalog: loadedModelCatalog,
                    audioCatalog: loadedAudioCatalog
                });
                const out = document.getElementById('wb-pkg-preview-out');
                if (res.ok) {
                    draftPackage = res.package;
                    document.getElementById('wb-pkg-name').value = draftPackage.name;
                    document.getElementById('wb-pkg-id').value = draftPackage.packageId;
                    document.getElementById('wb-pkg-version').value = draftPackage.version;
                    document.getElementById('wb-pkg-license').value = draftPackage.license;
                    refreshPackageSummary();
                    if (out) out.textContent = `Imported '${draftPackage.name}' (checksum verified).`;
                } else if (out) {
                    out.textContent = `Import rejected: ${res.errors.join(' | ')}`;
                }
            };
            reader.readAsText(file);
        });

        const assetBrowser = new AssetBrowser('wb-asset-browser-host', null, (id, category, item) => {
            draftPackage.contents.assetRefs.push({
                id,
                kind: category === 'models' ? 'model' : 'audio',
                path: item.path,
                license: item.provenance?.license || null
            });
            refreshPackageSummary();
            const out = document.getElementById('wb-pkg-preview-out');
            if (out) out.textContent = `Attached ${item.path} (${item.provenance?.status || 'unverified'}) to package.`;
        });

        document.getElementById('wb-load-asset-catalogs')?.addEventListener('click', async () => {
            const out = document.getElementById('wb-pkg-preview-out');
            if (out) out.textContent = 'Loading offline model and audio catalogs...';
            try {
                const [mRes, aRes] = await Promise.all([
                    fetch('./data/manifests/model-catalog.v1.json').then(r => r.ok ? r.json() : null).catch(() => null),
                    fetch('./data/manifests/audio-catalog.v1.json').then(r => r.ok ? r.json() : null).catch(() => null)
                ]);
                loadedModelCatalog = mRes;
                loadedAudioCatalog = aRes;
                assetBrowser.setCatalogs({ modelCatalog: mRes, audioCatalog: aRes });
                assetBrowser.activeKind = mRes ? 'models' : 'audio';
                assetBrowser.render();
                if (out) {
                    out.textContent = `Catalogs ready — Models: ${mRes?.summary?.totalModels ?? 0}, Audio: ${aRes?.summary?.totalFiles ?? 0}`;
                }
                refreshPackageSummary();
            } catch (err) {
                if (out) out.textContent = `Catalog load error: ${err.message}`;
            }
        });

        refreshPackageSummary();
    }

    let dawEditor = null;
    window.__T13_MOUNT_DAW__ = () => {
        if (dawEditor) return;
        const dawHost = document.getElementById('authorDawStudio');
        if (!dawHost) return;
        dawEditor = new MusicEditorUI('authorDawStudio', {
            musicModule: T13NE.getModule?.('Music') || null,
            onSaveToPackage: (track) => {
                draftPackage.contents.assetRefs.push({
                    id: `daw_track_${track.name}`,
                    kind: 'audio',
                    path: `/data/tracks/${track.name}.json`,
                    license: draftPackage.license || 'Author-Original',
                    trackData: track
                });
                refreshPackageSummary();
            }
        });
        dawEditor.initialize();
    };

    let testbenchUI = null;
    window.__T13_MOUNT_TESTBENCH__ = () => {
        if (testbenchUI) return;
        const tbHost = document.getElementById('authorTestbenchStudio');
        if (!tbHost) return;
        testbenchUI = new EngineTestbenchUI('authorTestbenchStudio', {
            onSaveToPackage: ({ componentId, settings, lastResult }) => {
                draftPackage.contents.assetRefs.push({
                    id: `calibration_${componentId}_${Date.now()}`,
                    kind: 'calibration',
                    path: `/data/calibrations/${componentId}.json`,
                    license: draftPackage.license || 'Author-Original',
                    calibrationData: { componentId, settings, lastResult }
                });
                refreshPackageSummary();
            }
        });
        testbenchUI.initialize();
    };
}

function setupInspector() {
    const inspector = document.createElement('t13-entity-inspector');
    document.body.appendChild(inspector);

    window.addEventListener('inspect-character', (e) => {
        const entityId = e.detail;
        inspector.inspect({ id: entityId, name: entityId, description: "A hooked entity in this narrative plot." });
    });
}

function buildSpeciesPreset(speciesKey) {
    switch (speciesKey) {
        case 'Insectoid':
            return createSpeciesDescendant({
                id: 't13-species-insectoid',
                name: 'Insectoid',
                incarna: 'Trial',
                bodyPlan: 'insectoid',
                scaleModifier: 0,
                voiceProfile: { preset: 'chitin-click' }
            });
        case 'Mech':
            return createSpeciesDescendant({
                id: 't13-species-mech',
                name: 'Mech',
                incarna: 'Craft',
                bodyPlan: 'humanoid',
                scaleModifier: 1,
                voiceProfile: { preset: 'synth-vocoder' }
            });
        case 'Giant':
            return createSpeciesDescendant({
                id: 't13-species-giant',
                name: 'Giant',
                incarna: 'Burden',
                bodyPlan: 'humanoid',
                scaleModifier: 4,
                voiceProfile: { preset: 'giant-kaiju' }
            });
        case 'Fae':
            return createSpeciesDescendant({
                id: 't13-species-fae',
                name: 'Fae',
                incarna: 'Gossamer',
                bodyPlan: 'winged',
                scaleModifier: -3,
                voiceProfile: { preset: 'fae-small' }
            });
        default:
            return createHumanSpeciesDescendant();
    }
}

function setupCharacterCreator() {
    const btnCalculate = document.getElementById('btnGenerateCatalyst');
    const btnShowCreator = document.getElementById('btnShowCreator');
    const creatorContent = document.getElementById('characterCreatorContent');
    const statsOutput = document.getElementById('characterStatsOutput');
    const rosterEl = document.getElementById('characterRoster');

    const mountCharacterSheet = (charData) => {
        if (!charData) return;
        activeCharacterId = charData.id;
        creatorContent.style.display = 'none';
        statsOutput.style.display = 'block';
        statsOutput.innerHTML = '';
        const sheet = document.createElement('t13-character-sheet');
        statsOutput.appendChild(sheet);
        activeCharacterSheet = sheet;
        sheet.bindSessionClient(bridge.client);
        sheet.setAudioHooks({ voipManager, liveAvatarController });
        sheet.setCharacter(charData);
        if (bridge.client?.projection) {
            sheet.setSessionState(bridge.client.projection);
        }
        bridge.attachComponents({ characterSheet: sheet });
        document.getElementById('cardOrdealHud')?.setActiveCharacterId?.(charData.id);
        document.querySelector('t13-vtt-canvas')?.setActiveCharacterId?.(charData.id);
        voipManager?.setLocalVoiceProfile?.(charData);
        updateLiveAvatarForCharacter(charData);
    };

    const renderRoster = (proj) => {
        if (!rosterEl) return;
        const chars = Object.values(proj?.characters || {});
        rosterEl.innerHTML = '';
        for (const c of chars) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `btn ${c.id === activeCharacterId ? '' : 'btn-secondary'}`;
            btn.style.cssText = 'padding:5px 10px; font-size:0.78rem;';
            btn.dataset.charRosterId = c.id;
            const cName = Array.isArray(c.name) ? c.name[0] : (c.name || c.id);
            btn.textContent = `${cName} (${c.creationModel || 'Detailed'} • ${c.species?.name || 'Human'})`;
            btn.addEventListener('click', () => mountCharacterSheet(c));
            rosterEl.appendChild(btn);
        }
        if (chars.length && !activeCharacterSheet) {
            const mine = chars.find(c => c.ownerActorId === bridge.actorId) || chars[0];
            mountCharacterSheet(mine);
        }
    };

    bridge.onSessionEvent((evt) => {
        if (evt?.type?.startsWith('Character:') && bridge.client?.projection) {
            renderRoster(bridge.client.projection);
        }
    });
    const origProjSync = bridge.client?.on?.('projection', renderRoster);
    if (!origProjSync) {
        setTimeout(() => {
            if (bridge.client?.projection) renderRoster(bridge.client.projection);
            bridge.client?.on?.('projection', renderRoster);
        }, 250);
    }

    if (btnShowCreator) {
        btnShowCreator.addEventListener('click', () => {
            creatorContent.style.display = 'block';
            statsOutput.style.display = 'none';
        });
    }

    btnCalculate.addEventListener('click', async () => {
        const name = document.getElementById('inputCharName').value.trim();
        const charType = document.getElementById('selectCharType').value;
        const creationModel = document.getElementById('selectCreationModel')?.value || 'Detailed';
        const speciesKey = document.getElementById('selectSpeciesDescendant')?.value || 'Human';

        if (!name) return alert("Enter character name.");

        try {
            const geometryModule = T13NE.getModule('T13Geometry');
            const ichingModule = T13NE.getModule('IChing');

            const fullGeo = geometryModule?.calculateFullGeo
                ? geometryModule.calculateFullGeo(name)
                : null;
            const geoVal = fullGeo?.GeometryNumber
                ?? (geometryModule?.getGeometryFromString ? geometryModule.getGeometryFromString(name) : null)
                ?? (Array.from(name).reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 13 || 7);
            const hexagramNum = (geoVal % 64) || 1;
            const hexagramData = ichingModule?.getHexagramData
                ? await ichingModule.getHexagramData(hexagramNum).catch(() => null)
                : (ichingModule?.getHexagram ? await ichingModule.getHexagram(hexagramNum).catch(() => null) : null);
            const hexagramName = hexagramData?.Hexagram?.Name || hexagramData?.name || `Hexagram ${hexagramNum}`;

            const speciesDescendant = buildSpeciesPreset(speciesKey);
            const boons = {
                Awe: 10 + (name.length % 5),
                Trial: 12 + (geoVal % 6),
                Craft: 8 + (name.charCodeAt(0) % 8),
                Wyrd: 9 + ((geoVal + name.length) % 7)
            };

            const OPPOSED_PAIRS = [
                [0, 9], [2, 13], [3, 22], [5, 16], [6, 1], [7, 14],
                [10, 4], [11, 21], [15, 12], [18, 20], [19, 17], [23, 8]
            ];
            const stats = OPPOSED_PAIRS.map(([facet, antifacet], idx) => {
                const delta = ((geoVal + idx * 7 + name.charCodeAt(idx % name.length)) % 9) - 4;
                const facetBoon = 13 + delta;
                return {
                    Facet: facet,
                    Facet_Boon: facetBoon,
                    Facet_Sway: 0,
                    Facet_Mutation_Matrix: 0,
                    Joined: true,
                    Antifacet_Mutation_Matrix: 0,
                    Antifacet: antifacet,
                    Antifacet_Boon: 26 - facetBoon,
                    AntiFacet_Sway: 0
                };
            });

            const charId = `char_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`;
            const charData = {
                id: charId,
                ownerActorId: bridge.actorId,
                name,
                charType,
                creationModel,
                speciesDescendantId: speciesDescendant.id,
                species: speciesDescendant,
                incarna: speciesDescendant.incarna || 'Nature',
                scaleModifier: speciesDescendant.scaleModifier || 0,
                ...(fullGeo ? { geometry: fullGeo } : {}),
                boons,
                facetweb: { Scale: speciesDescendant.scaleModifier || 0, Stats: stats },
                sway: { Chi: 3, 'Tao:Yin': 1, 'Tao:Yang': 1, Karma: 0, Renown: 0 },
                wounds: [],
                stressState: {},
                hexagram: { number: hexagramNum, name: hexagramName },
                significator: { name: "The Hierophant", suit: "Spades", pips: "V" },
                features: [
                    { name: "Resonant Harmony", description: "Your boons are perfectly aligned with the Cycle's current state." },
                    { name: "Unyielding Resolve", description: "Ignore 1 Stress per Act when pursuing your primary Catalyst." }
                ],
                descendants: [
                    {
                        id: `desc_${Date.now().toString(36)}`,
                        name: `${name}'s Field Gear`,
                        descendantType: 'Item',
                        incarna: 'Trial'
                    }
                ],
                annexes: [
                    {
                        name: "Astrogation System",
                        type: "Talent",
                        description: "Standard navigation and path-finding patterns.",
                        proficiencies: [
                            { name: "Void Mapping", knot: 16 },
                            { name: "Sway Compensation", knot: 32 },
                            { name: "Calculated Jump", knot: 1 }
                        ]
                    }
                ],
                proficiencies: [
                    { name: "Zero-G Combat", facet: "Trial" }
                ],
                hitches: []
            };

            if (bridge.client) {
                if (bridge.role === 'referee' && speciesKey !== 'Human') {
                    bridge.client.sendCommand('Species:Register', { species: speciesDescendant });
                }
                bridge.client.sendCommand('Character:Register', { character: charData });
            }
            mountCharacterSheet(charData);
        } catch (err) {
            console.error(err);
        }
    });
}

function setupVttControls() {
    const vttContainer = document.getElementById('vtt-canvas');
    if (!vttContainer) return;
    const vttCanvas = document.createElement('t13-vtt-canvas');
    vttContainer.appendChild(vttCanvas);
}

function mountLiveAvatarPreview(mesh, controller) {
    const canvas = document.getElementById('vtuberCanvas');
    if (!canvas || !mesh) return;
    if (_livePreviewCleanup) {
        try { _livePreviewCleanup(); } catch (_) {}
        _livePreviewCleanup = null;
    }
    try {
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x0c071c);
        scene.add(new THREE.HemisphereLight(0xf3ecd8, 0x261e47, 1.75));
        const keyLight = new THREE.DirectionalLight(0xfff4d6, 1.85);
        keyLight.position.set(1.5, 2.5, 3);
        scene.add(keyLight);
        const rimLight = new THREE.DirectionalLight(0x38e8ff, 0.7);
        rimLight.position.set(-2, 1.5, -2);
        scene.add(rimLight);
        scene.add(mesh);

        const w = canvas.clientWidth || 240;
        const h = canvas.clientHeight || 220;
        const camera = new THREE.PerspectiveCamera(34, w / h, 0.05, 30);
        frameAvatarPortraitCamera(mesh, camera);

        const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
        renderer.setSize(w, h, false);

        let rafId = null;
        let disposed = false;
        let lastTime = performance.now();
        const tick = (now) => {
            if (disposed) return;
            const dt = Math.min(0.1, (now - lastTime) / 1000);
            lastTime = now;
            controller?.blender?.update?.(dt);
            renderer.render(scene, camera);
            rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
        _livePreviewCleanup = () => {
            disposed = true;
            if (rafId) cancelAnimationFrame(rafId);
            scene.remove(mesh);
            renderer.dispose();
        };
    } catch (err) {
        console.warn('Live Avatar WebGL preview unavailable:', err?.message);
    }
}

function setupVTuberWidget() {
    const btnWebcam = document.getElementById('toggleWebcam');
    const btnVoiceSync = document.getElementById('btnVoiceSync');
    const btnCustomize = document.getElementById('btnCustomizeAvatar');
    const statusBadge = document.getElementById('vtuberStatusBadge');
    const pipEl = document.getElementById('vtuberPip');
    const widget = document.getElementById('vtuberWidget');
    const headerTitle = widget?.querySelector('.vtuber-header h3');

    if (pipEl && liveAvatarController) {
        liveAvatarController.setPipVideoElement(pipEl);
    }

    const refreshWidgetUI = (errorText = null) => {
        const mode = liveAvatarController?.mode || 'idle';
        const backend = liveAvatarController?.vtuber?.webcamBackend || 'none';
        if (btnWebcam) btnWebcam.classList.toggle('active', mode === 'webcam');
        if (btnVoiceSync) btnVoiceSync.classList.toggle('active', mode === 'audio');
        if (pipEl) {
            pipEl.style.display = mode === 'webcam' && liveAvatarController?.vtuber?._mediaStream ? 'block' : 'none';
        }
        if (statusBadge) {
            statusBadge.classList.remove('live', 'warn');
            if (errorText) {
                statusBadge.textContent = errorText;
                statusBadge.classList.add('warn');
            } else if (mode === 'webcam') {
                statusBadge.textContent = backend === 'mediapipe' ? 'Webcam (FaceMesh)' : 'Webcam (Camera)';
                statusBadge.classList.add('live');
            } else if (mode === 'audio') {
                statusBadge.textContent = 'Voice Sync';
                statusBadge.classList.add('live');
            } else {
                statusBadge.textContent = 'Idle';
            }
        }
    };

    if (headerTitle && widget) {
        headerTitle.style.cursor = 'pointer';
        headerTitle.title = 'Click to collapse/expand';
        headerTitle.addEventListener('click', () => {
            widget.classList.toggle('minimized');
        });
    }

    if (btnWebcam) {
        btnWebcam.addEventListener('click', async () => {
            if (!liveAvatarController) return;
            liveAvatarController.setPipVideoElement(pipEl);
            const nextMode = liveAvatarController.mode === 'webcam' ? 'idle' : 'webcam';
            try {
                await liveAvatarController.setMode(nextMode, voipManager);
                refreshWidgetUI();
            } catch (err) {
                console.warn('Webcam unavailable:', err?.message);
                await liveAvatarController.setMode('audio', voipManager).catch(() => {});
                refreshWidgetUI('Cam Denied • Voice');
            }
        });
    }
    if (btnVoiceSync) {
        btnVoiceSync.addEventListener('click', async () => {
            if (!liveAvatarController) return;
            const nextMode = liveAvatarController.mode === 'audio' ? 'idle' : 'audio';
            await liveAvatarController.setMode(nextMode, voipManager);
            refreshWidgetUI();
        });
    }
    if (btnCustomize) {
        btnCustomize.addEventListener('click', async () => {
            const charLink = document.querySelector('#playNavLinks a[data-panel="character"]');
            if (charLink) {
                navLinks.forEach(l => l.classList.remove('active'));
                charLink.classList.add('active');
            }
            activatePanel('character');
            const charSheet = activeCharacterSheet || document.querySelector('t13-character-sheet');
            await charSheet?.openAvatarMaker?.();
        });
    }

    refreshWidgetUI();
}

function setupNetworking() {
    const btnHost = document.getElementById('btnHostRoom');
    const btnJoin = document.getElementById('btnJoinRoom');
    const roomInput = document.getElementById('roomIdInput');
    const status = document.getElementById('connectionStatus');

    const connectRoom = async (isHost) => {
        const roomId = roomInput.value.trim();
        if (!roomId) return;
        if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem('t13ne_session_id', roomId);
        }
        status.textContent = isHost ? 'Hosting...' : 'Joining...';
        try {
            if (isHost) await P2PNetworkManager.createRoom(roomId);
            else await P2PNetworkManager.joinRoom(roomId);
        } catch (p2pErr) {
            console.warn('PeerJS signaling unavailable; continuing via WebSocket/authoritative session:', p2pErr?.message);
        }
        const info = await bridge.connect({
            sessionId: roomId,
            actorId: bridge.actorId,
            storedRefereeToken: bridge.role === 'referee' ? window.T13NE_Auth.token : null,
            storedPlayerToken: bridge.role === 'referee' ? null : window.T13NE_Auth.token
        });
        status.textContent = `${isHost ? 'Hosting' : 'Joined'}: ${roomId} (${info.transportMode})`;
        status.style.color = "#10b981";
        syncAuthPanelFromBridge();
        voipManager?.start?.();
    };

    btnHost?.addEventListener('click', () => connectRoom(true));
    btnJoin?.addEventListener('click', () => connectRoom(false));
}

initApp();
