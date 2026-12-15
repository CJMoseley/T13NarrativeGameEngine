import { SafeDOM } from '../utils/SafeDOM.js';
import { calculateAnnexBoon, calculateAnnexRTandGRT, evaluateNimbedProgression } from '../../../src/t13ne/modules/mechanics/T13AnnexRules.js';
import { defaultDiceForBoon } from '../../../src/t13ne/modules/mechanics/T13TestRules.js';

const BaseElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};

export class T13AnnexWidget extends BaseElement {
    constructor() {
        super();
        if (typeof this.attachShadow === 'function') {
            this.attachShadow({ mode: 'open' });
        }
        this.annexData = null;
    }

    connectedCallback() {
        this.render();
    }

    setAnnex(data) {
        this.annexData = data;
        this.render();
    }

    render() {
        if (!this.shadowRoot) return;
        this.shadowRoot.innerHTML = '';
        if (!this.annexData) return;

        const { name, type, annexType, description, proficiencies = [], rootFacet, channelFacet } = this.annexData;
        const resolvedType = annexType || type;
        const boonInfo = calculateAnnexBoon(this.annexData, {});
        const timing = calculateAnnexRTandGRT(this.annexData, { boon: boonInfo.boon });
        const dieStr = defaultDiceForBoon(boonInfo.boon);

        const nimbeds = proficiencies.filter(p => p.role === 'nimbed' || (!p.role && typeof p.knot === 'number' && (p.knot & 4096) !== 0));
        const umbrals = proficiencies.filter(p => p.role === 'umbral' || (!p.role && typeof p.knot === 'number' && (p.knot & 2048) !== 0));
        const resolvedRoot = rootFacet || boonInfo.rootFacet || proficiencies.find(p => p.role === 'root' || (!p.role && (p.knot & 16)))?.facet || null;
        const resolvedChannel = channelFacet || boonInfo.channelFacet || proficiencies.find(p => p.role === 'channel' || (!p.role && (p.knot & 32)))?.facet || resolvedRoot;
        const nimbedProg = evaluateNimbedProgression(
            nimbeds.map(p => p.facet).filter(Boolean),
            umbrals.length,
            'Intrepid',
            {
                isSuperAnnex: String(resolvedType || '').startsWith('Super'),
                rootFacet: resolvedRoot,
                channelFacet: resolvedChannel,
                umbralFacets: umbrals.map(p => p.facet).filter(Boolean)
            }
        );

        const style = SafeDOM.el('style', {}, `
            :host {
                display: block; margin-bottom: 12px;
                border: 3px double rgba(216, 178, 54, 0.45);
                border-radius: 8px; overflow: hidden;
                background: rgba(12, 8, 30, 0.9);
            }
            .header {
                background:
                    linear-gradient(90deg, rgba(216, 178, 54, 0.15), rgba(22, 22, 66, 0.9)),
                    url('./media/images/background-swirl1.png') center/cover no-repeat;
                padding: 10px 14px;
                border-bottom: 2px ridge rgba(216, 178, 54, 0.38);
                display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;
            }
            .title {
                font-family: 'Cinzel', 'Jura', Georgia, serif;
                font-weight: 800; font-size: 0.92rem; font-variant: small-caps;
                letter-spacing: 1px; color: #f2cf66;
            }
            .badges { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
            .type { font-size: 0.7rem; font-weight: 700; color: #38e8ff; background: rgba(16, 30, 56, 0.9); border: 1px solid rgba(56, 232, 255, 0.45); padding: 2px 8px; border-radius: 4px; }
            .stat { font-size: 0.7rem; font-weight: 700; color: #f3ecd8; background: rgba(22, 18, 52, 0.9); border: 1px solid rgba(216, 178, 54, 0.35); padding: 2px 7px; border-radius: 4px; }
            .roll-btn {
                font-size: 0.72rem; font-weight: 700; color: #130b04;
                background: linear-gradient(180deg, #e7c65a 0%, #b38922 100%);
                border: 1px outset #e7c65a; border-radius: 4px; padding: 3px 9px; cursor: pointer;
                font-variant: small-caps;
            }
            .roll-btn:hover { background: linear-gradient(180deg, #f7db7a 0%, #c89c2e 100%); }
            .content { padding: 12px 14px; background: rgba(10, 7, 26, 0.92); color: #f3ecd8; }
            .desc { font-size: 0.82rem; color: #dcdcf4; margin-bottom: 10px; line-height: 1.45; }
            .meta-row { font-size: 0.76rem; color: #b6aac8; margin-bottom: 8px; display: flex; flex-wrap: wrap; gap: 10px; }
            .prof-list { display: flex; flex-wrap: wrap; gap: 6px; }
            .prof-item {
                font-size: 0.75rem; background: rgba(22, 22, 66, 0.85);
                padding: 4px 8px; border-radius: 4px; border-left: 3px solid rgba(216, 178, 54, 0.6); color: #f3ecd8;
            }
            .knot-root { border-left-color: #e04848; }
            .knot-channel { border-left-color: #38e8ff; }
            .knot-umbral { border-left-color: #a78bfa; }
            .knot-nimbed { border-left-color: #f2cf66; }
        `);

        const rollBtn = SafeDOM.el('button', {
            type: 'button',
            class: 'roll-btn',
            onclick: () => {
                if (typeof this.dispatchEvent === 'function' && typeof CustomEvent !== 'undefined') {
                    this.dispatchEvent(new CustomEvent('test-annex', {
                        detail: { name, type: resolvedType, annexType: resolvedType, boon: boonInfo.boon, rootFacet: resolvedRoot, channelFacet: resolvedChannel },
                        bubbles: true,
                        composed: true
                    }));
                }
            }
        }, `Roll (${dieStr})`);

        const edgeSummary = nimbedProg.grants
            .filter(g => g.hasNimbed)
            .map(g => `${g.facet}:${g.autoSuccessLevels ? `+${g.autoSuccessLevels}SL` : g.hasGlow ? 'Glow' : g.hasEdge ? 'Edge' : 'Nimbed'}`)
            .join(', ');

        const container = SafeDOM.el('div', { class: 'annex-card' }, [
            SafeDOM.el('div', { class: 'header' }, [
                SafeDOM.el('span', { class: 'title' }, SafeDOM.escape(name)),
                SafeDOM.el('div', { class: 'badges' }, [
                    SafeDOM.el('span', { class: 'type' }, SafeDOM.escape(resolvedType || 'Annex')),
                    SafeDOM.el('span', { class: 'stat' }, `Boon ${boonInfo.boon} • Score ${boonInfo.score} • Draw ${boonInfo.draw}`),
                    SafeDOM.el('span', { class: 'stat' }, `RT ${timing.rt} • GRT ${timing.grt}`),
                    rollBtn
                ])
            ]),
            SafeDOM.el('div', { class: 'content' }, [
                ...(description ? [SafeDOM.el('div', { class: 'desc' }, SafeDOM.escape(description))] : []),
                SafeDOM.el('div', { class: 'meta-row' }, [
                    SafeDOM.el('span', {}, `Root: ${resolvedRoot || '—'}`),
                    SafeDOM.el('span', {}, `Channel: ${resolvedChannel || '—'}`),
                    ...(edgeSummary ? [SafeDOM.el('span', {}, `Nimbeds: ${edgeSummary}`)] : [])
                ]),
                SafeDOM.el('div', { class: 'prof-list' }, proficiencies.map(p => {
                    let knotClass = '';
                    if (p.role === 'root' || (p.knot & 16)) knotClass = 'knot-root';
                    else if (p.role === 'channel' || (p.knot & 32)) knotClass = 'knot-channel';
                    else if (p.role === 'umbral' || (p.knot & 2048)) knotClass = 'knot-umbral';
                    else if (p.role === 'nimbed' || (p.knot & 4096)) knotClass = 'knot-nimbed';
                    const suffix = p.facet ? ` (${p.facet})` : '';
                    return SafeDOM.el('div', { class: `prof-item ${knotClass}` }, SafeDOM.escape(`${p.name}${suffix}`));
                }))
            ])
        ]);

        this.shadowRoot.appendChild(style);
        this.shadowRoot.appendChild(container);
    }
}

if (typeof customElements !== 'undefined' && !customElements.get('t13-annex')) {
    customElements.define('t13-annex', T13AnnexWidget);
}
