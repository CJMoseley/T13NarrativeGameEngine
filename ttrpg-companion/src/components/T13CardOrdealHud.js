import { SafeDOM } from '../utils/SafeDOM.js';
import './T13YarnCardWidget.js';

const BaseElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};

export function formatSessionLogEntry(evt) {
    if (!evt || !evt.type) return '';
    const p = evt.payload || {};
    switch (evt.type) {
        case 'Test:Resolved': {
            const r = p.result || {};
            const rolls = r.diceRolls || r.rolls;
            return `Test (${r.facet || 'Facet'}): ${r.outcome ?? r.successLevel ?? 'Resolved'} Total=${r.total ?? r.score ?? '-'}${rolls ? ` [${rolls.join(', ')}]` : ''}`;
        }
        case 'Card:DrawnPrivate':
            return `Dealt ${p.cards?.length ?? 1} card(s) to ${p.targetActorId || 'Player'} (${p.cardContext || 'Ordeal'})`;
        case 'Card:Played':
            return `${p.ownerId || 'Player'} played ${p.card?.name || 'Card'}`;
        case 'Card:Prepared':
            return `${p.ownerId || 'Player'} prepared ${p.card?.name || 'Card'} (${p.reserveType || 'prepared'})`;
        case 'Card:Discarded':
            return `${p.ownerId || 'Player'} discarded ${p.discarded?.length ?? 1} card(s)`;
        case 'Ordeal:Started':
            return `Ordeal Started: ${p.ordeal?.stakes || 'Low'} Stakes (${p.ordeal?.terrain || 'Closed'})`;
        case 'Ordeal:StageDrawn': {
            const ratio = Number.isFinite(p.stage?.difficultyRatio)
                ? p.stage.difficultyRatio.toFixed(2)
                : '';
            return `Stage ${(p.stageIndex ?? 0) + 1} Drawn: Difficulty ${p.stage?.difficulty ?? '?'}${ratio ? ` (${ratio})` : ''}`;
        }
        case 'Ordeal:CardsPlayed':
            return `${p.actorId} ${p.actionType} action: ${p.actionPips} action pips (RT:${p.rt}, GRT:${p.grt})${p.tricks?.length ? ` Tricks: ${p.tricks.map(t => t.name || t).join(', ')}` : ''}`;
        case 'Ordeal:DefenseResolved':
            return `Defense resolved for ${p.defenderId}: ${p.effect?.summary || p.effect?.mode || 'Parry'}`;
        case 'Ordeal:Resolved':
            return `Ordeal Resolved: ${p.outcome || 'Completed'}`;
        case 'Drama:DieAdded':
            return `Drama Die (${p.die?.type || 'Atmospheric'}) added${p.latentDrama ? ' — Latent Drama' : ''}`;
        case 'Drama:PoolRolled':
            return `Drama Pool rolled (${p.rolledDice?.length ?? 0} dice)${p.triggered?.length ? ` — ${p.triggered.length} Drama triggered` : ''}`;
        case 'Hitch:Evaluated':
            return `Hitch (${p.hitch?.facet}): ${p.hitch?.tier} Marks=${p.hitch?.marks} Ruins=${p.hitch?.ruins}`;
        case 'Wound:Applied':
            return `Wound Applied: ${p.wound?.name} (Lvl ${p.wound?.level})`;
        case 'Sway:Adjusted':
            return `Sway ${String(p.currency || '').replace(/^Tao:/, '')} adjusted (${p.delta > 0 ? '+' : ''}${p.delta}, Balance ${p.balance})`;
        case 'Drama:StressRelieved':
            return `Stress Relieved: -${p.relievedTotal} (${p.dramaType})`;
        case 'Plot:CreatedFromQuestSpread':
        case 'Plot:Confirmed':
            return `Plot ${evt.type === 'Plot:Confirmed' ? 'Confirmed' : 'Created'}: ${p.plot?.title || p.plot?.id}`;
        case 'Deck:Initialized':
            return `Deck shuffled (${p.cardCount ?? 54} cards ready)`;
        case 'Card:HandCountChanged':
            return `Hand count updated (${p.totalHandCount ?? '?'} cards)`;
        case 'VTT:TokenSpawned':
            return `Token placed on tabletop: ${p.token?.name || 'Entity'}`;
        case 'VTT:TokenMoved':
            return `Token moved: ${p.tokenId || 'Entity'}`;
        case 'Character:Registered':
        case 'Character:Updated': {
            const cName = Array.isArray(p.character?.name) ? p.character.name[0] : (p.character?.name || 'Character');
            return `Character ${evt.type === 'Character:Updated' ? 'updated' : 'joined'}: ${cName}`;
        }
        case 'Species:Registered':
            return `Species loaded: ${p.species?.name || 'Species'}`;
        case 'Referee:SecretNoteUpdated':
            return `Referee recorded a private note (${String(p.key || 'Note').replace(/[_:]+/g, ' ')})`;
        case 'Session:ActorJoined':
            return `${p.name || p.actorId || 'Participant'} connected (${p.role || 'player'})`;
        default:
            return String(evt.type).replace(/[:_]+/g, ' ');
    }
}

export class T13CardOrdealHud extends BaseElement {
    constructor() {
        super();
        if (typeof this.attachShadow === 'function') {
            this.attachShadow({ mode: 'open' });
        }
        this.sessionClient = null;
        this.sessionState = null;
        this.viewerActorId = null;
        this.viewerRole = 'player';
        this.voipManager = null;
        this.vttCanvas = null;
        this.activeCharacterId = null;
        this.selectedPoolCardIds = new Set();
        this.selectedWildCardIds = new Set();
        this.eventLog = [];
        this._activeTab = null; // null keeps VTT 100% unobstructed; 'hand' | 'ordeal' | 'drama' | 'voice' | 'log'
        this._clientUnsubs = [];
        this._hudError = null;
        this._voipTimer = null;
    }

    connectedCallback() {
        this.render();
        if (typeof setInterval === 'function' && !this._voipTimer) {
            this._voipTimer = setInterval(() => {
                if (this.voipManager && this.shadowRoot) this._refreshVoipBadges();
            }, 400);
            if (typeof this._voipTimer?.unref === 'function') this._voipTimer.unref();
        }
    }

    disconnectedCallback() {
        this._unbind();
        if (this._voipTimer) {
            clearInterval(this._voipTimer);
            this._voipTimer = null;
        }
    }

    _unbind() {
        while (this._clientUnsubs.length) {
            try { this._clientUnsubs.pop()?.(); } catch (_) {}
        }
    }

    bindSessionClient(client, viewerActorId = null) {
        this._unbind();
        this.sessionClient = client || null;
        if (viewerActorId) this.viewerActorId = viewerActorId;
        if (!client || typeof client.on !== 'function') return;

        const u1 = client.on('projection', (proj) => {
            this.setSessionState(proj, this.viewerActorId || client.actorId || proj?.viewerActorId);
        });
        const u2 = client.on('event', (evt) => {
            if (evt.seq && this.eventLog.some(item => item.id === evt.seq)) return;
            const line = formatSessionLogEntry(evt);
            if (line) {
                this.eventLog.unshift({ id: evt.seq || Date.now(), text: line, type: evt.type });
                if (this.eventLog.length > 40) this.eventLog.length = 40;
                this.render();
            }
        });
        const u3 = client.on('error', (err) => {
            this._hudError = err?.message || String(err);
            this.render();
        });
        if (typeof u1 === 'function') this._clientUnsubs.push(u1);
        if (typeof u2 === 'function') this._clientUnsubs.push(u2);
        if (typeof u3 === 'function') this._clientUnsubs.push(u3);
    }

    setSessionState(projection, viewerActorId = null) {
        this.sessionState = projection || null;
        if (viewerActorId) this.viewerActorId = viewerActorId;
        this.render();
    }

    setViewerRole(role = 'player') {
        this.viewerRole = role === 'referee' ? 'referee' : 'player';
        if (this.viewerRole === 'player' && this._activeTab === 'drama') {
            this._activeTab = null;
        }
        if (this.viewerRole === 'referee' && this._activeTab === 'wyrd') {
            this._activeTab = null;
        }
        this.render();
    }

    setVOIPManager(voipManager) {
        this.voipManager = voipManager || null;
        this.render();
    }

    setVttCanvas(vttCanvas) {
        this.vttCanvas = vttCanvas || null;
    }

    setActiveCharacterId(characterId) {
        this.activeCharacterId = characterId || null;
    }

    setActiveTab(tab) {
        this._activeTab = this._activeTab === tab ? null : tab;
        this.render();
    }

    async _sendCommand(type, payload) {
        if (!this.sessionClient?.sendCommand) {
            this._hudError = 'Not connected to a live session.';
            this.render();
            return null;
        }
        try {
            this._hudError = null;
            return await this.sessionClient.sendCommand(type, payload);
        } catch (err) {
            this._hudError = err?.message || String(err);
            this.render();
            return null;
        }
    }

    _refreshVoipBadges() {
        const localBadge = this.shadowRoot?.querySelector('[data-voip-local]');
        if (localBadge && this.voipManager) {
            localBadge.textContent = this.voipManager.isSpeaking ? 'Speaking' : (this.voipManager.isMuted ? 'Muted' : 'Idle');
            localBadge.dataset.speaking = String(Boolean(this.voipManager.isSpeaking));
        }
    }

    async _handleCardAction(detail) {
        const { action, card } = detail || {};
        if (!card?.id) return;
        const ownerId = this.viewerActorId || this.sessionClient?.actorId || this.sessionState?.viewerActorId;
        if (action === 'play') {
            await this._sendCommand('Card:Play', { ownerId, cardId: card.id, cardContext: 'Ordeal' });
        } else if (action === 'prepare') {
            await this._sendCommand('Card:Prepare', { ownerId, cardId: card.id, reserveType: 'prepared', cardContext: 'Ordeal' });
        } else if (action === 'significator') {
            await this._sendCommand('Card:Prepare', { ownerId, cardId: card.id, reserveType: 'style', styleName: 'Significator', cardContext: 'Ordeal' });
        } else if (action === 'discard') {
            await this._sendCommand('Card:Discard', { ownerId, cardId: card.id, cardContext: 'Ordeal' });
        }
    }

    _makeSvgCardChip(card, kind, selected, onToggle) {
        const wrap = SafeDOM.el('div', {
            class: 'fanned-card',
            'data-pool-kind': kind
        });
        const w = SafeDOM.el('t13-yarn-card', {
            compact: 'true',
            'data-pool-kind': kind
        });
        w.setCompact(true);
        w.setSelected(selected);
        w.setCard(card);
        w.addEventListener('card-select', () => onToggle());
        wrap.appendChild(w);
        return wrap;
    }

    render() {
        if (!this.shadowRoot) return;
        this.shadowRoot.innerHTML = '';

        const state = this.sessionState || {};
        const actorId = this.viewerActorId || this.sessionClient?.actorId || state.viewerActorId || 'local';
        const isReferee = this.viewerRole
            ? this.viewerRole === 'referee'
            : state.actors?.[actorId]?.role === 'referee';
        const privateHand = Array.isArray(state.privateHand) ? state.privateHand : [];
        const wyrdHand = Array.isArray(state.wyrdTarotHand) ? state.wyrdTarotHand : [];
        const prepared = Array.isArray(state.preparedReserves?.[actorId]) ? state.preparedReserves[actorId] : [];
        const styleReserves = state.styleReserves?.[actorId] && typeof state.styleReserves[actorId] === 'object'
            ? state.styleReserves[actorId]
            : {};
        const plots = Object.values(state.plots || {});
        const plotCards = plots.flatMap(p => Array.isArray(p.hand) ? p.hand : []);
        const ordeal = state.table?.activeOrdeal || null;
        const participant = ordeal?.participants?.[actorId] || null;
        const myPool = Array.isArray(participant?.ordealPool) ? participant.ordealPool : [];
        const wildPool = Array.isArray(ordeal?.wildPool) ? ordeal.wildPool : [];
        const stage = ordeal?.stages?.[ordeal?.currentStageIndex ?? 0] || null;
        const dramaPool = Array.isArray(state.drama?.pool) ? state.drama.pool : [];
        const sessionActors = Object.values(state.actors || {}).filter(
            (a) => a.role !== 'system' && !(a.id === 'referee' && a.joinedAtRevision === 0 && a.id !== actorId)
        );
        const connectedCount = Math.max(1, sessionActors.length);

        const style = SafeDOM.el('style', {}, `
            :host { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; font-family: 'Inter', sans-serif; color: #e2e8f0; pointer-events: none; }
            .drawer {
                pointer-events: auto;
                width: min(760px, 100%);
                max-height: 290px;
                overflow-y: auto;
                background: rgba(11, 15, 28, 0.94);
                border: 1px solid rgba(96, 165, 250, 0.35);
                border-radius: 12px;
                padding: 12px 14px;
                backdrop-filter: blur(12px);
                box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);
                display: flex;
                flex-direction: column;
                gap: 10px;
            }
            .drawer-header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #1e293b; padding-bottom: 6px; }
            .drawer-title { font-size: 0.8rem; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; color: #93c5fd; }
            .drawer-close { background: transparent; color: #94a3b8; border: 1px solid #334155; border-radius: 5px; padding: 2px 8px; cursor: pointer; font-size: 0.72rem; }
            .dock {
                pointer-events: auto;
                display: flex;
                flex-wrap: wrap;
                gap: 6px;
                padding: 6px 8px;
                background: rgba(11, 15, 28, 0.88);
                border: 1px solid rgba(148, 163, 184, 0.3);
                border-radius: 10px;
                backdrop-filter: blur(10px);
                box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
            }
            .dock-pill {
                background: #1e293b;
                color: #e2e8f0;
                border: 1px solid #334155;
                border-radius: 7px;
                padding: 6px 11px;
                font-size: 0.76rem;
                font-weight: 700;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: 6px;
                transition: background 0.15s, border-color 0.15s;
            }
            .dock-pill:hover { border-color: #60a5fa; background: #263449; }
            .dock-pill.active { background: #2563eb; border-color: #93c5fd; color: #fff; }
            .fanned-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: flex-end; padding-top: 4px; }
            .fanned-row.compact-fan { gap: 0; padding-left: 14px; }
            .fanned-row.compact-fan > * { margin-left: -14px; transition: margin 0.15s; }
            .fanned-row.compact-fan > *:hover { margin-right: 12px; z-index: 25; }
            .pool-label { font-size: 0.74rem; color: #cbd5e1; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; margin-top: 2px; }
            .reserve-chip { background: #1e293b; color: #f8fafc; border: 1px solid #475569; border-radius: 6px; padding: 5px 9px; font-size: 0.76rem; display: inline-flex; align-items: center; gap: 8px; }
            .action-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
            .hud-btn { background: #2563eb; color: #fff; border: none; border-radius: 6px; padding: 6px 10px; font-size: 0.76rem; font-weight: 700; cursor: pointer; }
            .hud-btn.secondary { background: #475569; }
            .hud-btn.warn { background: #d97706; }
            .voip-peer { display: flex; justify-content: space-between; align-items: center; gap: 6px; background: #1e293b; border-radius: 6px; padding: 6px 10px; font-size: 0.78rem; }
            .speaking-dot { width: 8px; height: 8px; border-radius: 50%; background: #64748b; display: inline-block; }
            .speaking-dot[data-speaking="true"] { background: #22c55e; box-shadow: 0 0 8px #22c55e; }
            .log-list { max-height: 170px; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; font-size: 0.78rem; color: #cbd5e1; }
            .log-item { padding: 4px 8px; background: rgba(30,41,59,0.75); border-left: 3px solid #38bdf8; border-radius: 3px; }
            .hud-error { pointer-events: auto; background: #450a0a; border: 1px solid #ef4444; color: #fecaca; padding: 6px 10px; border-radius: 6px; font-size: 0.78rem; }
        `);

        const renderDrawerContent = () => {
            if (!this._activeTab) return null;

            if (this._activeTab === 'hand') {
                if (isReferee) {
                    const countRows = Object.entries(state.publicHandCounts || {}).filter(([id]) => state.actors?.[id]?.role === 'player');
                    const cardRow = SafeDOM.el('div', { class: 'fanned-row compact-fan', 'data-role': 'plot-hand' });
                    if (plotCards.length) {
                        for (const c of plotCards) {
                            const w = SafeDOM.el('t13-yarn-card', { compact: 'true' });
                            w.setCompact(true);
                            w.setCard(c);
                            cardRow.appendChild(w);
                        }
                    } else {
                        cardRow.appendChild(SafeDOM.el('span', { style: 'color:#94a3b8; font-size:0.8rem;' }, 'Active Plot Daemons have no cards drawn yet.'));
                    }
                    return {
                        title: `Plot Hand (${plotCards.length})`,
                        body: [
                            cardRow,
                            SafeDOM.el('div', { class: 'action-row' },
                                countRows.length
                                    ? countRows.map(([pid, cnt]) => SafeDOM.el('div', { class: 'reserve-chip' }, `${state.actors?.[pid]?.name || pid}: ${cnt} card(s)`))
                                    : [SafeDOM.el('span', { style: 'color:#94a3b8; font-size:0.76rem;' }, 'No Players in hand yet (deal private cards from Referee Console).')]
                            )
                        ]
                    };
                }

                const handStrip = SafeDOM.el('div', { class: 'fanned-row', 'data-role': 'private-hand' });
                handStrip.addEventListener('card-action', (e) => this._handleCardAction(e.detail));
                if (privateHand.length) {
                    for (const card of privateHand) {
                        const w = SafeDOM.el('t13-yarn-card', { interactive: 'true', compact: 'true' });
                        w.setInteractive(true);
                        w.setCompact(true);
                        w.setCard(card);
                        handStrip.appendChild(w);
                    }
                } else {
                    handStrip.appendChild(SafeDOM.el('span', { style: 'color:#94a3b8; font-size:0.8rem;' }, 'Your hand is empty.'));
                }

                const reserveChips = [];
                for (const card of prepared) {
                    reserveChips.push(SafeDOM.el('div', { class: 'reserve-chip' }, [
                        SafeDOM.el('span', {}, `Prepared: ${card.name} (${card.pips})`),
                        SafeDOM.el('button', {
                            class: 'hud-btn',
                            type: 'button',
                            onclick: () => this._sendCommand('Card:Play', { ownerId: actorId, cardId: card.id })
                        }, 'Play')
                    ]));
                }
                for (const [styleName, cards] of Object.entries(styleReserves)) {
                    for (const card of (cards || [])) {
                        reserveChips.push(SafeDOM.el('div', { class: 'reserve-chip' }, [
                            SafeDOM.el('span', {}, `${styleName}: ${card.name} (${card.pips})`),
                            SafeDOM.el('button', {
                                class: 'hud-btn',
                                type: 'button',
                                onclick: () => this._sendCommand('Card:Play', { ownerId: actorId, cardId: card.id })
                            }, 'Play')
                        ]));
                    }
                }

                return {
                    title: `Your Hand (${privateHand.length}) • Reserves (${reserveChips.length})`,
                    body: [
                        handStrip,
                        ...(reserveChips.length ? [SafeDOM.el('div', { class: 'action-row' }, reserveChips)] : [])
                    ]
                };
            }

            if (this._activeTab === 'wyrd' && !isReferee) {
                const wyrdStrip = SafeDOM.el('div', { class: 'fanned-row', 'data-role': 'wyrd-tarot-hand' });
                if (wyrdHand.length) {
                    for (const entry of wyrdHand) {
                        const cardObj = entry?.card || entry;
                        const w = SafeDOM.el('t13-yarn-card', { compact: 'true' });
                        w.setCompact(true);
                        w.setCard(cardObj);
                        wyrdStrip.appendChild(w);
                    }
                } else {
                    wyrdStrip.appendChild(SafeDOM.el('span', { style: 'color:#94a3b8; font-size:0.8rem;' }, 'No Wyrd Tarot cards in hand yet.'));
                }
                return {
                    title: `Wyrd Tarot (${wyrdHand.length})`,
                    body: [wyrdStrip]
                };
            }

            if (this._activeTab === 'ordeal') {
                const body = [];
                if (isReferee) {
                    if (ordeal) {
                        const ratio = Number.isFinite(stage?.difficultyRatio) ? ` • Ratio ${stage.difficultyRatio.toFixed(2)}` : '';
                        body.push(SafeDOM.el('div', { style: 'font-size:0.82rem; color:#fde68a; font-weight:600;' },
                            `Stakes: ${ordeal.stakes} • Round ${ordeal.roundNumber} / Phase ${ordeal.phaseNumber} • Stage ${(ordeal.currentStageIndex ?? 0) + 1} (${stage?.progress ?? 0}/${stage?.difficulty ?? '?'} pips${ratio})`
                        ));
                        if (wildPool.length) {
                            body.push(SafeDOM.el('div', { class: 'pool-label' }, `Wild Pool (${wildPool.length})`));
                            body.push(SafeDOM.el('div', { class: 'fanned-row compact-fan' }, wildPool.map(wc => {
                                const w = SafeDOM.el('t13-yarn-card', { compact: 'true' });
                                w.setCompact(true);
                                w.setCard(wc);
                                return w;
                            })));
                        }
                        const pList = Object.entries(ordeal.participants || {});
                        body.push(SafeDOM.el('div', { class: 'action-row' }, pList.map(([pid, p]) =>
                            SafeDOM.el('div', { class: 'reserve-chip' }, `${state.actors?.[pid]?.name || pid}: Pool ${p.ordealPool?.length ?? 0} • RT ${p.rt} • GRT ${p.grt}`)
                        )));
                    } else {
                        body.push(SafeDOM.el('span', { style: 'color:#94a3b8; font-size:0.8rem;' }, 'No active Ordeal.'));
                    }
                    return { title: `Active Ordeal (${ordeal ? ordeal.status : 'Standby'})`, body };
                }

                // Player Ordeal Pool
                if (ordeal && participant) {
                    if (wildPool.length) {
                        body.push(SafeDOM.el('div', { class: 'pool-label' }, `Wild Pool (${wildPool.length})`));
                        body.push(SafeDOM.el('div', { class: 'fanned-row compact-fan' }, wildPool.map(wc => {
                            const checked = this.selectedWildCardIds.has(wc.id);
                            return this._makeSvgCardChip(wc, 'wild', checked, () => {
                                if (checked) this.selectedWildCardIds.delete(wc.id);
                                else this.selectedWildCardIds.add(wc.id);
                                this.render();
                            });
                        })));
                    }

                    body.push(SafeDOM.el('div', { class: 'pool-label' },
                        `Ordeal Pool (${myPool.length}) • ${ordeal.stakes} Stakes • RT: ${participant.rt} • GRT: ${participant.grt}`
                    ));
                    body.push(SafeDOM.el('div', { class: 'fanned-row compact-fan' }, myPool.map(pc => {
                        const checked = this.selectedPoolCardIds.has(pc.id);
                        return this._makeSvgCardChip(pc, 'ordeal', checked, () => {
                            if (checked) this.selectedPoolCardIds.delete(pc.id);
                            else this.selectedPoolCardIds.add(pc.id);
                            this.render();
                        });
                    })));
                    const playOrdealAction = (actionType) => this._sendCommand('Ordeal:PlayCards', {
                        actorId,
                        characterId: this.activeCharacterId,
                        actionType,
                        playCardIds: Array.from(this.selectedPoolCardIds),
                        wildCardIds: Array.from(this.selectedWildCardIds)
                    }).then((res) => {
                        if (res) {
                            this.selectedPoolCardIds.clear();
                            this.selectedWildCardIds.clear();
                        }
                    });
                    body.push(SafeDOM.el('div', { class: 'action-row' }, [
                        SafeDOM.el('button', { class: 'hud-btn', type: 'button', 'data-ordeal-action': 'full', onclick: () => playOrdealAction('full') }, 'Full Action'),
                        SafeDOM.el('button', { class: 'hud-btn secondary', type: 'button', 'data-ordeal-action': 'half-wait', onclick: () => playOrdealAction('half-wait') }, 'Half-Wait (Draw)'),
                        SafeDOM.el('button', { class: 'hud-btn secondary', type: 'button', 'data-ordeal-action': 'half-quick', onclick: () => playOrdealAction('half-quick') }, 'Half-Quick'),
                        SafeDOM.el('button', {
                            class: 'hud-btn warn',
                            type: 'button',
                            'data-ordeal-action': 'defend',
                            onclick: () => this._sendCommand('Ordeal:Defend', {
                                defenderId: actorId,
                                defenseCardIds: Array.from(this.selectedPoolCardIds),
                                mode: 'Parry'
                            })
                        }, 'Defend (Parry)')
                    ]));
                } else {
                    body.push(SafeDOM.el('span', { style: 'color:#94a3b8; font-size:0.8rem;' }, 'No Ordeal Pool dealt to you yet.'));
                }
                return { title: `Ordeal Pool (${myPool.length})${ordeal ? ` • ${ordeal.stakes} Stakes` : ''}`, body };
            }

            if (this._activeTab === 'drama' && isReferee) {
                return {
                    title: `Drama Pool (${dramaPool.length} Dice)`,
                    body: [
                        SafeDOM.el('div', { class: 'action-row' },
                            dramaPool.length
                                ? dramaPool.map((d, i) => SafeDOM.el('div', { class: 'reserve-chip' }, `d${d.sides || 6} (${d.type || 'Atmospheric'} #${i + 1})`))
                                : [SafeDOM.el('span', { style: 'color:#94a3b8; font-size:0.8rem;' }, 'Drama Pool is currently empty.')]
                        ),
                        SafeDOM.el('div', { class: 'action-row' }, [
                            SafeDOM.el('button', {
                                class: 'hud-btn',
                                type: 'button',
                                'data-drama-action': 'add-atmospheric',
                                onclick: () => this._sendCommand('Drama:AddDie', { type: 'Atmospheric', source: actorId })
                            }, 'Add Atmospheric Die'),
                            ...(isReferee ? [
                                SafeDOM.el('button', {
                                    class: 'hud-btn secondary',
                                    type: 'button',
                                    'data-drama-action': 'add-dramatic',
                                    onclick: () => this._sendCommand('Drama:AddDie', { type: 'Dramatic', source: 'Plot' })
                                }, 'Add Dramatic Die (d6)'),
                                SafeDOM.el('button', {
                                    class: 'hud-btn warn',
                                    type: 'button',
                                    'data-drama-action': 'roll-pool',
                                    onclick: () => this._sendCommand('Drama:RollPool', {})
                                }, 'Roll Drama Pool')
                            ] : []),
                            SafeDOM.el('button', {
                                class: 'hud-btn secondary',
                                type: 'button',
                                'data-drama-action': 'clear-dice',
                                onclick: () => this.vttCanvas?.clearDice?.()
                            }, 'Clear Table Dice')
                        ])
                    ]
                };
            }

            if (this._activeTab === 'voice') {
                const voipPeers = this.voipManager?.remoteStreams instanceof Map
                    ? Array.from(this.voipManager.remoteStreams.entries())
                    : [];
                const rows = [
                    SafeDOM.el('div', { class: 'voip-peer' }, [
                        SafeDOM.el('span', {}, [
                            SafeDOM.el('span', { class: 'speaking-dot', 'data-speaking': String(Boolean(this.voipManager?.isSpeaking)) }),
                            ` You (${isReferee ? 'Referee' : 'Player'}) — `,
                            SafeDOM.el('strong', { 'data-voip-local': 'true' }, this.voipManager?.isSpeaking ? 'Speaking' : (this.voipManager?.isMuted ? 'Muted' : 'Idle'))
                        ]),
                        SafeDOM.el('div', { style: 'display:flex; gap:4px;' }, [
                            SafeDOM.el('button', {
                                class: 'hud-btn secondary',
                                type: 'button',
                                onclick: () => {
                                    if (!this.voipManager) return;
                                    this.voipManager.setMuted(!this.voipManager.isMuted);
                                    this.render();
                                }
                            }, this.voipManager?.isMuted ? 'Unmute Mic' : 'Mute Mic'),
                            SafeDOM.el('button', {
                                class: 'hud-btn secondary',
                                type: 'button',
                                onclick: () => {
                                    if (!this.voipManager) return;
                                    this.voipManager.setAccessibilityBypass(!this.voipManager.accessibilityBypass);
                                    this.render();
                                }
                            }, this.voipManager?.accessibilityBypass ? 'FX: Dry Bypass ON' : 'FX: Active')
                        ])
                    ])
                ];
                for (const [peerId, info] of voipPeers) {
                    rows.push(SafeDOM.el('div', { class: 'voip-peer', 'data-peer-id': peerId }, [
                        SafeDOM.el('span', {}, [
                            SafeDOM.el('span', { class: 'speaking-dot', 'data-speaking': String(Boolean(info.isSpeaking)) }),
                            ` ${peerId}`
                        ]),
                        SafeDOM.el('button', {
                            class: 'hud-btn secondary',
                            type: 'button',
                            onclick: () => {
                                this.voipManager?.setPeerMuted?.(peerId, !info.muted);
                                this.render();
                            }
                        }, info.muted ? 'Unmute Peer' : 'Mute Peer')
                    ]));
                }
                if (voipPeers.length === 0 && sessionActors.length > 0) {
                    for (const act of sessionActors) {
                        if (act.id === actorId) continue;
                        rows.push(SafeDOM.el('div', { class: 'voip-peer' }, [
                            SafeDOM.el('span', {}, `${act.label || act.id} (${act.role})`),
                            SafeDOM.el('span', { style: 'color:#94a3b8;' }, 'Connected')
                        ]));
                    }
                }
                return { title: `Voice & Effects (${connectedCount} Connected)`, body: rows };
            }

            if (this._activeTab === 'log') {
                return {
                    title: `Session Log (${this.eventLog.length} Events)`,
                    body: [
                        SafeDOM.el('div', { class: 'log-list' },
                            this.eventLog.length
                                ? this.eventLog.map(item => SafeDOM.el('div', { class: 'log-item' }, item.text))
                                : [SafeDOM.el('span', { style: 'color:#94a3b8;' }, 'No session events yet.')]
                        )
                    ]
                };
            }

            return null;
        };

        const drawerContent = renderDrawerContent();
        const tabPill = (id, label, panelAttr = null) => SafeDOM.el('button', {
            type: 'button',
            class: `dock-pill${this._activeTab === id ? ' active' : ''}`,
            'data-dock-tab': id,
            ...(panelAttr ? { 'data-panel-tab': panelAttr } : {}),
            onclick: () => this.setActiveTab(id)
        }, label);

        const dockTabs = isReferee
            ? [
                tabPill('hand', `Plot Hand (${plotCards.length})`),
                tabPill('ordeal', `Active Ordeal (${ordeal ? `${ordeal.stakes} • ${stage?.progress ?? 0}/${stage?.difficulty ?? '?'}` : 'Standby'})`),
                tabPill('drama', `Drama Pool (${dramaPool.length})`),
                tabPill('voice', `Voice & Effects (${connectedCount})`),
                tabPill('log', `Session Log (${this.eventLog.length})`)
            ]
            : [
                tabPill('hand', `Your Hand (${privateHand.length})`),
                tabPill('wyrd', `Wyrd Tarot (${wyrdHand.length})`),
                tabPill('ordeal', `Ordeal Pool (${myPool.length})`),
                tabPill('voice', `Voice & Effects (${connectedCount})`),
                tabPill('log', `Session Log (${this.eventLog.length})`)
            ];

        const dock = SafeDOM.el('div', { class: 'dock', 'data-role': 'vtt-dock' }, dockTabs);

        this.shadowRoot.appendChild(style);
        if (this._hudError) {
            this.shadowRoot.appendChild(SafeDOM.el('div', { class: 'hud-error' }, this._hudError));
        }
        if (drawerContent) {
            const panelDataAttr = this._activeTab === 'ordeal' ? 'active-ordeal'
                : this._activeTab === 'hand' ? 'hand-drawer'
                : this._activeTab === 'wyrd' ? 'wyrd-tarot'
                : this._activeTab === 'voice' ? 'voip-strip'
                : this._activeTab === 'log' ? 'session-log'
                : 'drama-pool';
            this.shadowRoot.appendChild(SafeDOM.el('div', { class: 'drawer', 'data-panel': panelDataAttr }, [
                SafeDOM.el('div', { class: 'drawer-header' }, [
                    SafeDOM.el('div', { class: 'drawer-title' }, drawerContent.title),
                    SafeDOM.el('button', {
                        type: 'button',
                        class: 'drawer-close',
                        onclick: () => this.setActiveTab(null)
                    }, 'Close')
                ]),
                ...drawerContent.body
            ]));
        }
        this.shadowRoot.appendChild(dock);
    }
}

if (typeof customElements !== 'undefined' && !customElements.get('t13-card-ordeal-hud')) {
    customElements.define('t13-card-ordeal-hud', T13CardOrdealHud);
}
