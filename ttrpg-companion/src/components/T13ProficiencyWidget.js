import { SafeDOM } from '../utils/SafeDOM.js';

const BaseElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};

export class T13ProficiencyWidget extends BaseElement {
    constructor() {
        super();
        if (typeof this.attachShadow === 'function') {
            this.attachShadow({ mode: 'open' });
        }
        this.data = null;
    }

    connectedCallback() {
        this.render();
    }

    setProficiency(data) {
        this.data = data;
        this.render();
    }

    render() {
        if (!this.shadowRoot || !this.data) return;
        let name = '';
        let source = '';
        let synonyms = '';
        let description = '';

        if (Array.isArray(this.data)) {
            [name = '', source = '', synonyms = '', description = ''] = this.data;
        } else if (typeof this.data === 'object') {
            const p = this.data.prof && typeof this.data.prof === 'object' ? this.data.prof : this.data;
            name = p.name || p.title || p.id || '';
            source = p.source || p.sourceMetadata?.source || '';
            synonyms = Array.isArray(p.synonyms) ? p.synonyms.join(', ') : (p.synonyms || '');
            description = p.description || p.desc || '';
        } else {
            name = String(this.data);
        }

        const descText = description || `Knowledge of ${String(name).toLowerCase()} and its applications.`;

        const style = SafeDOM.el('style', {}, `
            :host { display: inline-block; }
            .prof-chip {
                background: linear-gradient(180deg, rgba(22, 46, 52, 0.9), rgba(10, 22, 34, 0.94));
                border: 1px solid rgba(46, 213, 154, 0.45);
                color: #dcf5e9;
                padding: 4px 10px;
                border-radius: 6px;
                font-size: 0.8rem;
                font-weight: 600;
                cursor: help;
                position: relative;
            }
            .prof-chip:hover { border-color: #38e8ff; }
            .prof-chip:hover .tooltip { display: block; }
            .tooltip {
                display: none;
                position: absolute;
                bottom: 120%;
                left: 50%;
                transform: translateX(-50%);
                width: 210px;
                background: rgba(9, 6, 24, 0.97);
                border: 2px ridge rgba(216, 178, 54, 0.55);
                color: #f3ecd8;
                padding: 10px 12px;
                border-radius: 6px;
                font-size: 0.75rem;
                z-index: 100;
                box-shadow: 0 10px 24px rgba(0, 0, 0, 0.75);
            }
            .source { color: #f2cf66; margin-bottom: 4px; display: block; text-transform: uppercase; font-size: 0.68rem; letter-spacing: 0.8px; }
            .synonyms { color: #b6aac8; font-style: italic; display: block; margin-top: 4px; border-top: 1px solid rgba(216, 178, 54, 0.3); padding-top: 4px; }
        `);

        const chip = SafeDOM.el('div', { class: 'prof-chip' }, [
            SafeDOM.escape(name),
            SafeDOM.el('div', { class: 'tooltip' }, [
                SafeDOM.el('span', { class: 'source' }, SafeDOM.escape(source)),
                SafeDOM.el('div', {}, SafeDOM.escape(descText)),
                SafeDOM.el('span', { class: 'synonyms' }, SafeDOM.escape(synonyms))
            ])
        ]);

        this.shadowRoot.innerHTML = '';
        this.shadowRoot.appendChild(style);
        this.shadowRoot.appendChild(chip);
    }
}

if (typeof customElements !== 'undefined' && !customElements.get('t13-proficiency')) {
    customElements.define('t13-proficiency', T13ProficiencyWidget);
}
