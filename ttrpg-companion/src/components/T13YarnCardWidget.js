import { SafeDOM } from '../utils/SafeDOM.js';

const SUIT_LETTER_BY_ID = { 1: 'D', 2: 'H', 3: 'C', 4: 'S' };
const SUIT_NAME_BY_ID = { 0: 'Wildcard', 1: 'Diamonds', 2: 'Hearts', 3: 'Clubs', 4: 'Spades' };
const SUIT_SYMBOL_BY_NAME = {
    Wildcard: '★',
    Diamonds: '♦',
    Hearts: '♥',
    Clubs: '♣',
    Spades: '♠'
};

let cachedCardsIndexPromise = null;

async function loadCodexCardIndex() {
    if (cachedCardsIndexPromise) return cachedCardsIndexPromise;
    cachedCardsIndexPromise = (async () => {
        try {
            const { default: CodexLoader } = await import('../../../src/t13ne/modules/codex/CodexLoader.js');
            const list = await CodexLoader.getAllCardData();
            if (!Array.isArray(list)) return null;
            const byKey = new Map();
            for (const entry of list) {
                const suitId = Number(entry.Suit);
                const pips = Number(entry.Pips);
                if (Number.isFinite(suitId) && Number.isFinite(pips)) {
                    byKey.set(`${suitId}:${pips}`, entry);
                }
                if (entry.Card && Number.isFinite(suitId)) {
                    byKey.set(`${suitId}:${String(entry.Card).toLowerCase()}`, entry);
                }
            }
            return byKey;
        } catch {
            return null;
        }
    })();
    return cachedCardsIndexPromise;
}

/**
 * Resolves the canonical static SVG asset path under `./plugins/t13ne/data/cards/images/`.
 * Node-safe pure helper.
 */
export function resolveCardSvgUrl(card = null, options = {}) {
    const faceDown = Boolean(options.faceDown ?? card?.faceDown);
    const base = './plugins/t13ne/data/cards/images';
    if (faceDown) return `${base}/cardback.svg`;
    if (!card || typeof card !== 'object') return `${base}/cardblank.svg`;

    if (typeof card.Svg === 'string' && card.Svg.trim()) {
        const file = card.Svg.trim().split('/').pop();
        if (file) return `${base}/${file}`;
    }

    const rawSuit = String(card.suit ?? card.Suit ?? '').trim();
    const lowerSuit = rawSuit.toLowerCase();
    const rawName = String(card.name ?? card.Card ?? card.rank ?? '').toLowerCase();

    if (card.isJoker || lowerSuit === 'wildcard' || rawSuit === '0' || card.suitId === 0 || rawName.includes('joker')) {
        const isShadow = rawName.includes('shadow') || rawName.includes('black') || rawName.includes('1') || String(card.id || '').endsWith('-2');
        return `${base}/${isShadow ? 'Joker1.svg' : 'Joker0.svg'}`;
    }

    let suitLetter = SUIT_LETTER_BY_ID[Number(card.suitId ?? rawSuit)] || null;
    if (!suitLetter) {
        if (lowerSuit.startsWith('d')) suitLetter = 'D';
        else if (lowerSuit.startsWith('h')) suitLetter = 'H';
        else if (lowerSuit.startsWith('c')) suitLetter = 'C';
        else if (lowerSuit.startsWith('s')) suitLetter = 'S';
    }
    if (!suitLetter) return `${base}/cardblank.svg`;

    let corner = String(card.Card_Corner ?? card.rank ?? '').trim().toUpperCase();
    if (corner === 'ACE') corner = 'A';
    else if (corner === 'KING') corner = 'K';
    else if (corner === 'QUEEN') corner = 'Q';
    else if (corner === 'JACK') corner = 'J';
    const pips = parseInt(card.pips ?? card.Pips ?? '', 10);
    if (!corner) {
        if (pips === 14 || rawName.includes('ace')) corner = 'A';
        else if (pips === 13 || rawName.includes('king')) corner = 'K';
        else if (pips === 12 || rawName.includes('queen')) corner = 'Q';
        else if (pips === 11 || rawName.includes('jack')) corner = 'J';
        else if (Number.isFinite(pips) && pips >= 2 && pips <= 10) corner = String(pips);
    }
    if (!corner) return `${base}/cardblank.svg`;

    if (corner === 'A' && suitLetter === 'D') {
        return `${base}/ad.svg`;
    }
    return `${base}/${corner}${suitLetter}.svg`;
}

/**
 * Normalizes summary metadata for card tooltips / figcaption details.
 */
export function getCardDetailSummary(card = null, codexEntry = null) {
    const merged = { ...(codexEntry || {}), ...(card || {}) };
    const suitName = card?.suit
        || SUIT_NAME_BY_ID[Number(merged.Suit)]
        || 'Wildcard';
    const pips = card?.pips ?? merged.Pips ?? '?';
    const facets = merged.Facet || '';
    const woundLevel = merged.Wound_Level ?? null;
    const yarnName = merged.Yarn?.Yarn_Name || '';
    const yarnDesc = merged.Yarn?.Yarn_Description || '';
    const meaning = card?.meaning || merged.Narrative_Meaning || '';
    const name = card?.name || (merged.Card ? `${merged.Card} of ${suitName}` : 'Card');
    return {
        name,
        suitName,
        symbol: SUIT_SYMBOL_BY_NAME[suitName] || '🃟',
        pips,
        facets,
        woundLevel,
        yarnName,
        yarnDesc,
        meaning
    };
}

const BaseElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};

export class T13YarnCardWidget extends BaseElement {
    constructor() {
        super();
        if (typeof this.attachShadow === 'function') {
            this.attachShadow({ mode: 'open' });
        }
        this.cardData = null;
        this.codexData = null;
        this.selected = false;
        this.interactive = false;
        this.compact = false;
        this.faceDown = false;
        this.showDetails = false;
    }

    connectedCallback() {
        this.interactive = this.hasAttribute('interactive') || this.interactive;
        this.compact = this.hasAttribute('compact') || this.compact;
        this.faceDown = this.hasAttribute('face-down') || this.faceDown;
        this.render();
        this._hydrateCodexDetails();
    }

    setCard(card) {
        this.cardData = card || null;
        this.codexData = null;
        this.render();
        this._hydrateCodexDetails();
    }

    setSelected(selected) {
        this.selected = Boolean(selected);
        this.render();
    }

    setInteractive(enabled) {
        this.interactive = Boolean(enabled);
        this.render();
    }

    setCompact(enabled) {
        this.compact = Boolean(enabled);
        this.render();
    }

    setFaceDown(enabled) {
        this.faceDown = Boolean(enabled);
        this.render();
    }

    async _hydrateCodexDetails() {
        if (!this.cardData || typeof window === 'undefined') return;
        const idx = await loadCodexCardIndex();
        if (!idx) return;
        const suitName = String(this.cardData.suit ?? this.cardData.Suit ?? '');
        const suitId = this.cardData.suitId ?? Object.entries(SUIT_NAME_BY_ID).find(([, n]) => n === suitName)?.[0] ?? suitName;
        const pips = Number(this.cardData.pips ?? this.cardData.Pips);
        const match = idx.get(`${suitId}:${pips}`) || null;
        if (match && match !== this.codexData) {
            this.codexData = match;
            if (this.showDetails) this.render();
        }
    }

    _emitAction(action) {
        if (!this.cardData || typeof this.dispatchEvent !== 'function' || typeof CustomEvent === 'undefined') return;
        this.dispatchEvent(new CustomEvent('card-action', {
            detail: { action, card: this.cardData },
            bubbles: true,
            composed: true
        }));
    }

    render() {
        if (!this.shadowRoot) return;
        this.shadowRoot.innerHTML = '';
        if (!this.cardData) {
            this.shadowRoot.appendChild(SafeDOM.el('div', { style: 'color:#94a3b8; font-size:0.8rem;' }, 'No card'));
            return;
        }

        const svgUrl = resolveCardSvgUrl(this.cardData, { faceDown: this.faceDown });
        const details = getCardDetailSummary(this.cardData, this.codexData);
        const imgWidth = this.compact ? '74px' : '100px';
        const imgHeight = this.compact ? '107px' : '145px';

        const style = SafeDOM.el('style', {}, `
            :host { display: inline-block; position: relative; }
            figure.t13ne-card-figure[t13card] {
                position: relative;
                margin: 0;
                padding: 3px;
                display: inline-flex;
                flex-direction: column;
                align-items: center;
                gap: 4px;
                border-radius: 9px;
                background: ${this.selected ? 'rgba(30, 58, 138, 0.92)' : 'rgba(15, 23, 42, 0.86)'};
                border: 2px solid ${this.selected ? '#38bdf8' : 'rgba(148, 163, 184, 0.45)'};
                box-shadow: ${this.selected ? '0 0 0 2px rgba(56, 189, 248, 0.35), 0 8px 18px rgba(0, 0, 0, 0.5)' : '0 4px 10px rgba(0, 0, 0, 0.4)'};
                cursor: pointer;
                transition: transform 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
                font-family: 'Inter', sans-serif;
            }
            figure.t13ne-card-figure[t13card]:hover {
                transform: translateY(-6px);
                border-color: #60a5fa;
                z-index: 20;
            }
            img.t13ne-svgcard {
                width: ${imgWidth};
                height: ${imgHeight};
                display: block;
                border-radius: 5px;
                background: #fff;
                object-fit: contain;
            }
            .t13ne-card-badge {
                font-size: 0.68rem;
                font-weight: 700;
                color: #e2e8f0;
                text-align: center;
                max-width: ${imgWidth};
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .t13ne-card-info-btn {
                position: absolute;
                top: 4px;
                right: 4px;
                width: 18px;
                height: 18px;
                border-radius: 50%;
                border: 1px solid rgba(255,255,255,0.45);
                background: rgba(15, 23, 42, 0.82);
                color: #f8fafc;
                font-size: 0.65rem;
                font-weight: 800;
                line-height: 16px;
                padding: 0;
                cursor: pointer;
            }
            figcaption.t13ne-card-details {
                display: ${this.showDetails ? 'block' : 'none'};
                position: absolute;
                bottom: calc(100% + 6px);
                left: 0;
                min-width: 220px;
                max-width: 270px;
                padding: 10px;
                border-radius: 8px;
                background: rgba(15, 23, 42, 0.96);
                border: 1px solid #475569;
                color: #f1f5f9;
                font-size: 0.75rem;
                line-height: 1.35;
                box-shadow: 0 10px 24px rgba(0, 0, 0, 0.65);
                z-index: 60;
            }
            .t13ne-card-details-title { font-weight: 800; color: #93c5fd; margin-bottom: 4px; }
            .t13ne-card-details-row { color: #cbd5e1; margin-top: 3px; }
            .card-actions {
                display: ${this.interactive ? 'grid' : 'none'};
                grid-template-columns: repeat(2, 1fr);
                gap: 3px;
                width: 100%;
            }
            .card-btn {
                border: none;
                border-radius: 4px;
                padding: 3px 4px;
                font-size: 0.64rem;
                font-weight: 700;
                cursor: pointer;
                background: #1e293b;
                color: #fff;
            }
            .card-btn.play { background: #16a34a; }
            .card-btn.prep { background: #0284c7; }
            .card-btn.sig { background: #7c3aed; }
            .card-btn.disc { background: #b91c1c; }
        `);

        const imgEl = SafeDOM.el('img', {
            class: 't13ne-svgcard',
            src: svgUrl,
            alt: SafeDOM.escape(details.name),
            draggable: 'false'
        });

        const infoBtn = SafeDOM.el('button', {
            type: 'button',
            class: 't13ne-card-info-btn',
            title: 'Card details',
            onclick: (e) => {
                e.stopPropagation();
                this.showDetails = !this.showDetails;
                this.render();
            }
        }, 'i');

        const detailsChildren = [
            SafeDOM.el('div', { class: 't13ne-card-details-title' }, `${details.symbol} ${SafeDOM.escape(details.name)} • Pips: ${details.pips}`),
            ...(details.facets ? [SafeDOM.el('div', { class: 't13ne-card-details-row' }, `Facets: ${SafeDOM.escape(details.facets)}`)] : []),
            ...(details.woundLevel != null ? [SafeDOM.el('div', { class: 't13ne-card-details-row' }, `Wound Level: ${details.woundLevel}`)] : []),
            ...(details.yarnName ? [SafeDOM.el('div', { class: 't13ne-card-details-row' }, `Yarn: ${SafeDOM.escape(details.yarnName)}`)] : []),
            ...(details.meaning ? [SafeDOM.el('div', { class: 't13ne-card-details-row' }, SafeDOM.escape(details.meaning))] : []),
            ...(details.yarnDesc ? [SafeDOM.el('div', { class: 't13ne-card-details-row' }, SafeDOM.escape(details.yarnDesc))] : [])
        ];

        const figCaption = SafeDOM.el('figcaption', {
            class: 't13ne-card-figure t13ne-card t13ne-cardwrap-jsvg-figcaption t13ne-card-details'
        }, detailsChildren);

        const figEl = SafeDOM.el('figure', {
            class: 't13ne-card-figure draggable t13ne-card t13ne-cardwrap-jsvg',
            'data-mode': 'jsvg',
            t13card: String(this.cardData.id ?? '0'),
            'data-t13nefaceup': this.faceDown ? 'facedown' : 'faceup',
            'data-card-id': this.cardData.id || '',
            tabindex: '0',
            onclick: () => {
                this.selected = !this.selected;
                if (typeof this.dispatchEvent === 'function' && typeof CustomEvent !== 'undefined') {
                    this.dispatchEvent(new CustomEvent('card-select', {
                        detail: { selected: this.selected, card: this.cardData },
                        bubbles: true,
                        composed: true
                    }));
                }
                this.render();
            }
        }, [
            imgEl,
            infoBtn,
            SafeDOM.el('div', { class: 't13ne-card-badge' }, SafeDOM.escape(details.name)),
            figCaption
        ]);

        if (this.interactive) {
            const btn = (label, cls, action) => SafeDOM.el('button', {
                type: 'button',
                class: `card-btn ${cls}`,
                'data-card-action': action,
                onclick: (e) => {
                    e.stopPropagation();
                    this._emitAction(action);
                }
            }, label);

            figEl.appendChild(SafeDOM.el('div', { class: 'card-actions' }, [
                btn('Play', 'play', 'play'),
                btn('Prep', 'prep', 'prepare'),
                btn('Sig', 'sig', 'significator'),
                btn('Disc', 'disc', 'discard')
            ]));
        }

        this.shadowRoot.appendChild(style);
        this.shadowRoot.appendChild(figEl);
    }
}

if (typeof customElements !== 'undefined' && !customElements.get('t13-yarn-card')) {
    customElements.define('t13-yarn-card', T13YarnCardWidget);
}
