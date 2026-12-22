/**
 * T13NE Author Mode Integrated Code Editor (Unreal/Godot-style IDE)
 * Provides a 3-pane IDE for authoring, validating, and running T13NE scripts
 * and JSON character specifications directly against the live engine.
 */

const STORAGE_KEY = 'T13NE_IDE_SCRIPTS';

const BUILTIN_TEMPLATES = [
    {
        id: 'tpl-shopkeeper-npc',
        name: 'Procedural Shopkeeper NPC',
        lang: 'js',
        builtin: true,
        code: `// Procedural Shopkeeper NPC
// Generates a role-based NPC using T13CharacterCreator
const npc = await T13CharacterCreator.generateRoleNPC({
  role: 'shopkeeper',
  archetype: 'cunning_merchant',
  location: 'Crossroads Bazaar',
  tier: 'notable'
});

console.log('Generated Shopkeeper:', npc);
return npc;`
    },
    {
        id: 'tpl-character-spinner',
        name: 'Author Character Spinner',
        lang: 'js',
        builtin: true,
        code: `// Author Character Spinner
// Rapidly spin up randomized character concepts for authorial selection
const spinner = new T13CharacterCreator.T13CharacterSpinner({
  seed: Date.now(),
  count: 3
});

const candidates = await spinner.spin();
console.log('Spinner Candidates:', candidates);
return candidates;`
    },
    {
        id: 'tpl-plot-monster',
        name: 'Plot Embodiment Monster',
        lang: 'js',
        builtin: true,
        code: `// Plot Embodiment Monster
// Transforms a narrative conflict or entity into a Plot Embodiment Monster
const monster = await T13CharacterCreator.transformIntoMonster({
  name: 'The Debt Collector',
  originKnot: 'knot_unpaid_oath',
  corruptionLevel: 3,
  traits: ['relentless', 'echo_bound']
});

console.log('Plot Embodiment Monster:', monster);
return monster;`
    },
    {
        id: 'tpl-guided-builder',
        name: 'Guided Character Builder',
        lang: 'js',
        builtin: true,
        code: `// Guided Character Builder
// Starts an interactive guided character creation session
const session = T13CharacterCreator.createGuidedCharacterSession({
  authorMode: true,
  startingPrompt: 'A weathered cartographer seeking a lost sea'
});

console.log('Guided Session:', session);
return session;`
    },
    {
        id: 'tpl-custom-json-spec',
        name: 'Custom Character JSON Spec',
        lang: 'json',
        builtin: true,
        code: `{
  "mode": "specified",
  "name": "Vespera Vance",
  "role": "Archivist",
  "archetype": "Relic Keeper",
  "traits": ["observant", "guarded", "scholarly"],
  "stats": {
    "resolve": 14,
    "wit": 16,
    "presence": 11
  },
  "hooks": [
    "Guards the sealed vault beneath the Observatory"
  ]
}`
    }
];

const API_REFERENCE = [
    {
        name: 'createCharacter',
        sig: 'createCharacter(options)',
        desc: 'Create or hydrate a character from a mode/spec.',
        snippet: `const char = await T13CharacterCreator.createCharacter({\n  mode: 'specified',\n  name: 'New Character'\n});`
    },
    {
        name: 'generateRoleNPC',
        sig: 'generateRoleNPC(config)',
        desc: 'Procedurally generate an NPC for a specific narrative role.',
        snippet: `const npc = await T13CharacterCreator.generateRoleNPC({\n  role: 'guard',\n  tier: 'standard'\n});`
    },
    {
        name: 'transformIntoMonster',
        sig: 'transformIntoMonster(entity)',
        desc: 'Transform an entity or plot thread into a Plot Embodiment Monster.',
        snippet: `const monster = await T13CharacterCreator.transformIntoMonster({\n  name: 'Hollow Echo',\n  corruptionLevel: 2\n});`
    },
    {
        name: 'T13CharacterSpinner',
        sig: 'new T13CharacterSpinner(opts)',
        desc: 'Spin up multiple randomized character candidates.',
        snippet: `const spinner = new T13CharacterCreator.T13CharacterSpinner({ count: 3 });\nconst results = await spinner.spin();`
    },
    {
        name: 'createGuidedCharacterSession',
        sig: 'createGuidedCharacterSession(opts)',
        desc: 'Initialize a step-by-step guided character creation session.',
        snippet: `const session = T13CharacterCreator.createGuidedCharacterSession({\n  authorMode: true\n});`
    }
];

export class CodeEditorUI {
    constructor(containerId = 'view-code-editor') {
        this.containerId = containerId;
        this.container = null;
        this.userScripts = [];
        this.activeScriptId = BUILTIN_TEMPLATES[0].id;
        this.consoleEntries = [];
    }

    async initialize() {
        this.container = document.getElementById(this.containerId);
        if (!this.container) return;

        this._loadUserScripts();
        this._injectStyles();
        this._render();
        this._bindEvents();
        this._loadScriptIntoEditor(this.activeScriptId);
    }

    _loadUserScripts() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            this.userScripts = raw ? JSON.parse(raw) : [];
        } catch {
            this.userScripts = [];
        }
    }

    _saveUserScripts() {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.userScripts));
    }

    _getAllScripts() {
        return [...BUILTIN_TEMPLATES, ...this.userScripts];
    }

    _getActiveScript() {
        return this._getAllScripts().find(s => s.id === this.activeScriptId) || BUILTIN_TEMPLATES[0];
    }

    _injectStyles() {
        if (document.getElementById('t13ne-code-editor-styles')) return;
        const style = document.createElement('style');
        style.id = 't13ne-code-editor-styles';
        style.textContent = `
            .t13-ide {
                display: grid;
                grid-template-columns: 240px 1fr 340px;
                gap: 12px;
                height: calc(100vh - 110px);
                min-height: 520px;
                color: #e2e8f0;
            }
            .t13-ide-pane {
                background: rgba(15, 23, 42, 0.85);
                border: 1px solid rgba(148, 163, 184, 0.18);
                border-radius: 10px;
                display: flex;
                flex-direction: column;
                overflow: hidden;
            }
            .t13-ide-header {
                padding: 10px 12px;
                background: rgba(30, 41, 59, 0.9);
                border-bottom: 1px solid rgba(148, 163, 184, 0.15);
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                font-size: 0.82rem;
                font-weight: 600;
                letter-spacing: 0.03em;
                text-transform: uppercase;
                color: #94a3b8;
            }
            .t13-ide-explorer-list {
                flex: 1;
                overflow-y: auto;
                padding: 8px;
            }
            .t13-ide-section-label {
                font-size: 0.7rem;
                text-transform: uppercase;
                color: #64748b;
                padding: 6px 8px 4px;
                letter-spacing: 0.06em;
            }
            .t13-ide-script-item {
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: 7px 10px;
                border-radius: 6px;
                cursor: pointer;
                font-size: 0.84rem;
                color: #cbd5e1;
                margin-bottom: 2px;
                transition: background 0.15s;
            }
            .t13-ide-script-item:hover {
                background: rgba(51, 65, 85, 0.55);
            }
            .t13-ide-script-item.active {
                background: rgba(99, 102, 241, 0.25);
                color: #fff;
                border-left: 3px solid #818cf8;
            }
            .t13-ide-badge {
                font-size: 0.65rem;
                padding: 1px 5px;
                border-radius: 4px;
                background: rgba(148, 163, 184, 0.15);
                color: #94a3b8;
                text-transform: uppercase;
            }
            .t13-ide-toolbar {
                display: flex;
                align-items: center;
                gap: 6px;
                flex-wrap: wrap;
            }
            .t13-ide-btn {
                background: rgba(51, 65, 85, 0.8);
                color: #e2e8f0;
                border: 1px solid rgba(148, 163, 184, 0.2);
                border-radius: 6px;
                padding: 5px 10px;
                font-size: 0.78rem;
                cursor: pointer;
                transition: background 0.15s, border-color 0.15s;
            }
            .t13-ide-btn:hover {
                background: rgba(71, 85, 105, 0.9);
            }
            .t13-ide-btn.primary {
                background: #4f46e5;
                border-color: #6366f1;
                color: #fff;
                font-weight: 600;
            }
            .t13-ide-btn.primary:hover {
                background: #4338ca;
            }
            .t13-ide-btn.danger {
                color: #fca5a5;
            }
            .t13-ide-editor-wrap {
                flex: 1;
                display: flex;
                position: relative;
                overflow: hidden;
                background: #0b1120;
            }
            .t13-ide-gutter {
                width: 46px;
                padding: 12px 8px 12px 4px;
                background: #0f172a;
                border-right: 1px solid rgba(148, 163, 184, 0.12);
                color: #475569;
                font-family: 'Fira Code', monospace;
                font-size: 13px;
                line-height: 1.55;
                text-align: right;
                user-select: none;
                overflow: hidden;
                white-space: pre;
            }
            .t13-ide-textarea {
                flex: 1;
                background: transparent;
                color: #e2e8f0;
                border: none;
                outline: none;
                resize: none;
                padding: 12px;
                font-family: 'Fira Code', monospace;
                font-size: 13px;
                line-height: 1.55;
                tab-size: 2;
                overflow: auto;
                white-space: pre;
            }
            .t13-ide-right-split {
                display: flex;
                flex-direction: column;
                height: 100%;
            }
            .t13-ide-console {
                flex: 1;
                overflow-y: auto;
                padding: 10px;
                font-family: 'Fira Code', monospace;
                font-size: 12px;
                background: #090d16;
                border-bottom: 1px solid rgba(148, 163, 184, 0.15);
            }
            .t13-ide-log {
                margin-bottom: 8px;
                padding: 6px 8px;
                border-radius: 6px;
                background: rgba(30, 41, 59, 0.5);
                border-left: 3px solid #64748b;
                white-space: pre-wrap;
                word-break: break-word;
            }
            .t13-ide-log.success { border-left-color: #22c55e; }
            .t13-ide-log.error { border-left-color: #ef4444; color: #fca5a5; }
            .t13-ide-log.warn { border-left-color: #f59e0b; color: #fde68a; }
            .t13-ide-api-list {
                max-height: 240px;
                overflow-y: auto;
                padding: 8px;
            }
            .t13-ide-api-item {
                padding: 7px 9px;
                border-radius: 6px;
                background: rgba(30, 41, 59, 0.45);
                margin-bottom: 6px;
                cursor: pointer;
                border: 1px solid transparent;
            }
            .t13-ide-api-item:hover {
                border-color: rgba(99, 102, 241, 0.5);
                background: rgba(30, 41, 59, 0.8);
            }
            .t13-ide-api-sig {
                font-family: 'Fira Code', monospace;
                font-size: 0.76rem;
                color: #93c5fd;
            }
            .t13-ide-api-desc {
                font-size: 0.74rem;
                color: #94a3b8;
                margin-top: 2px;
            }
        `;
        document.head.appendChild(style);
    }

    _render() {
        this.container.innerHTML = `
            <div class="t13-ide">
                <!-- Left Pane: Script Explorer -->
                <div class="t13-ide-pane">
                    <div class="t13-ide-header">
                        <span>Script Explorer</span>
                        <div style="display:flex;gap:4px;">
                            <button class="t13-ide-btn" id="ide-new-btn" title="New Script">+ New</button>
                            <button class="t13-ide-btn danger" id="ide-del-btn" title="Delete User Script">Delete</button>
                        </div>
                    </div>
                    <div class="t13-ide-explorer-list" id="ide-explorer-list"></div>
                </div>

                <!-- Center Pane: Code Editor -->
                <div class="t13-ide-pane">
                    <div class="t13-ide-header">
                        <span id="ide-active-title">Editor</span>
                        <div class="t13-ide-toolbar">
                            <button class="t13-ide-btn" id="ide-check-btn">✓ Check</button>
                            <button class="t13-ide-btn" id="ide-save-btn">Save</button>
                            <button class="t13-ide-btn" id="ide-download-btn">Download</button>
                            <button class="t13-ide-btn primary" id="ide-run-btn">▶ Run in T13 Engine</button>
                        </div>
                    </div>
                    <div class="t13-ide-editor-wrap">
                        <div class="t13-ide-gutter" id="ide-gutter">1</div>
                        <textarea class="t13-ide-textarea" id="ide-textarea" spellcheck="false"></textarea>
                    </div>
                </div>

                <!-- Right Pane: Console & API Reference -->
                <div class="t13-ide-pane">
                    <div class="t13-ide-right-split">
                        <div class="t13-ide-header">
                            <span>Engine Console</span>
                            <button class="t13-ide-btn" id="ide-clear-console-btn">Clear</button>
                        </div>
                        <div class="t13-ide-console" id="ide-console"></div>
                        <div class="t13-ide-header">
                            <span>Engine API Reference (Click to Insert)</span>
                        </div>
                        <div class="t13-ide-api-list" id="ide-api-list">
                            ${API_REFERENCE.map((api, idx) => `
                                <div class="t13-ide-api-item" data-api-idx="${idx}">
                                    <div class="t13-ide-api-sig">${api.sig}</div>
                                    <div class="t13-ide-api-desc">${api.desc}</div>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                </div>
            </div>
        `;
        this._renderExplorer();
    }

    _renderExplorer() {
        const listEl = this.container.querySelector('#ide-explorer-list');
        if (!listEl) return;

        const renderItem = (s) => `
            <div class="t13-ide-script-item ${s.id === this.activeScriptId ? 'active' : ''}" data-script-id="${s.id}">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${s.name}</span>
                <span class="t13-ide-badge">${s.lang}</span>
            </div>
        `;

        listEl.innerHTML = `
            <div class="t13-ide-section-label">Built-in T13 Templates</div>
            ${BUILTIN_TEMPLATES.map(renderItem).join('')}
            <div class="t13-ide-section-label" style="margin-top:8px;">Saved Scripts (${this.userScripts.length})</div>
            ${this.userScripts.length ? this.userScripts.map(renderItem).join('') : '<div style="padding:6px 10px;font-size:0.78rem;color:#64748b;">No saved scripts yet</div>'}
        `;
    }

    _bindEvents() {
        const textarea = this.container.querySelector('#ide-textarea');
        const gutter = this.container.querySelector('#ide-gutter');

        textarea.addEventListener('input', () => this._syncGutter());
        textarea.addEventListener('scroll', () => {
            gutter.scrollTop = textarea.scrollTop;
        });
        textarea.addEventListener('keydown', (e) => {
            if (e.key === 'Tab') {
                e.preventDefault();
                const start = textarea.selectionStart;
                const end = textarea.selectionEnd;
                textarea.value = textarea.value.substring(0, start) + '  ' + textarea.value.substring(end);
                textarea.selectionStart = textarea.selectionEnd = start + 2;
                this._syncGutter();
            }
        });

        this.container.querySelector('#ide-explorer-list').addEventListener('click', (e) => {
            const item = e.target.closest('.t13-ide-script-item');
            if (item) {
                this._loadScriptIntoEditor(item.dataset.scriptId);
            }
        });

        this.container.querySelector('#ide-new-btn').addEventListener('click', () => this._createNewScript());
        this.container.querySelector('#ide-del-btn').addEventListener('click', () => this._deleteActiveScript());
        this.container.querySelector('#ide-save-btn').addEventListener('click', () => this._saveActiveScript());
        this.container.querySelector('#ide-download-btn').addEventListener('click', () => this._downloadActiveScript());
        this.container.querySelector('#ide-check-btn').addEventListener('click', () => this._checkSyntax());
        this.container.querySelector('#ide-run-btn').addEventListener('click', () => this._runInEngine());
        this.container.querySelector('#ide-clear-console-btn').addEventListener('click', () => {
            this.consoleEntries = [];
            this._renderConsole();
        });

        this.container.querySelector('#ide-api-list').addEventListener('click', (e) => {
            const item = e.target.closest('.t13-ide-api-item');
            if (!item) return;
            const api = API_REFERENCE[Number(item.dataset.apiIdx)];
            if (api) this._insertAtCursor(api.snippet);
        });
    }

    _loadScriptIntoEditor(id) {
        this.activeScriptId = id;
        const script = this._getActiveScript();
        const textarea = this.container.querySelector('#ide-textarea');
        const titleEl = this.container.querySelector('#ide-active-title');
        textarea.value = script.code;
        titleEl.textContent = `${script.name} (${script.lang.toUpperCase()})`;
        this._syncGutter();
        this._renderExplorer();
    }

    _syncGutter() {
        const textarea = this.container.querySelector('#ide-textarea');
        const gutter = this.container.querySelector('#ide-gutter');
        const lines = textarea.value.split('\n').length;
        gutter.textContent = Array.from({ length: lines }, (_, i) => i + 1).join('\n');
    }

    _insertAtCursor(text) {
        const textarea = this.container.querySelector('#ide-textarea');
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const before = textarea.value.substring(0, start);
        const after = textarea.value.substring(end);
        const prefix = before && !before.endsWith('\n') ? '\n' : '';
        textarea.value = before + prefix + text + '\n' + after;
        textarea.focus();
        this._syncGutter();
    }

    _createNewScript() {
        const name = prompt('New script name:', `Custom Script ${this.userScripts.length + 1}`);
        if (!name) return;
        const isJson = name.trim().toLowerCase().endsWith('.json');
        const newScript = {
            id: 'usr-' + Date.now(),
            name: name.trim(),
            lang: isJson ? 'json' : 'js',
            builtin: false,
            code: isJson ? '{\n  "mode": "specified",\n  "name": "New Character"\n}' : '// T13NE Author Script\n'
        };
        this.userScripts.push(newScript);
        this._saveUserScripts();
        this._loadScriptIntoEditor(newScript.id);
        this._log(`Created script "${newScript.name}"`, 'success');
    }

    _deleteActiveScript() {
        const script = this._getActiveScript();
        if (script.builtin) {
            this._log('Built-in templates cannot be deleted.', 'warn');
            return;
        }
        this.userScripts = this.userScripts.filter(s => s.id !== script.id);
        this._saveUserScripts();
        this._loadScriptIntoEditor(BUILTIN_TEMPLATES[0].id);
        this._log(`Deleted script "${script.name}"`, 'info');
    }

    _saveActiveScript() {
        const code = this.container.querySelector('#ide-textarea').value;
        const script = this._getActiveScript();
        if (script.builtin) {
            const copyName = prompt('Save copy of template as:', `${script.name} (Custom)`);
            if (!copyName) return;
            const newScript = {
                id: 'usr-' + Date.now(),
                name: copyName.trim(),
                lang: script.lang,
                builtin: false,
                code
            };
            this.userScripts.push(newScript);
            this._saveUserScripts();
            this._loadScriptIntoEditor(newScript.id);
            this._log(`Saved as "${newScript.name}"`, 'success');
            return;
        }
        script.code = code;
        this._saveUserScripts();
        this._log(`Saved "${script.name}" to localStorage.`, 'success');
    }

    _downloadActiveScript() {
        const script = this._getActiveScript();
        const code = this.container.querySelector('#ide-textarea').value;
        const ext = script.lang === 'json' ? 'json' : 'js';
        const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${script.name.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase()}.${ext}`;
        a.click();
        URL.revokeObjectURL(url);
    }

    _checkSyntax() {
        const script = this._getActiveScript();
        const code = this.container.querySelector('#ide-textarea').value.trim();
        if (script.lang === 'json' || code.startsWith('{') || code.startsWith('[')) {
            try {
                JSON.parse(code);
                this._log('JSON syntax valid.', 'success');
                return true;
            } catch (err) {
                this._log(`JSON Syntax Error: ${err.message}`, 'error');
                return false;
            }
        }
        try {
            const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
            new AsyncFunction('T13CharacterCreator', 'T13NE', 'console', code);
            this._log('JavaScript syntax valid.', 'success');
            return true;
        } catch (err) {
            this._log(`JS Syntax Error: ${err.message}`, 'error');
            return false;
        }
    }

    async _runInEngine() {
        const script = this._getActiveScript();
        const code = this.container.querySelector('#ide-textarea').value.trim();
        const T13NE = window.T13NE || null;
        const T13CharacterCreator = window.T13CharacterCreator || T13NE?.getModule?.('CharacterCreator') || null;

        if (script.lang === 'json' || code.startsWith('{') || code.startsWith('[')) {
            try {
                const spec = JSON.parse(code);
                this._log('JSON parsed. Hydrating character spec...', 'info');
                if (T13CharacterCreator?.createCharacter) {
                    const result = await T13CharacterCreator.createCharacter({ mode: 'specified', ...spec });
                    this._log(result, 'success');
                } else {
                    this._log('Validated JSON spec (T13CharacterCreator not active in window):', 'warn');
                    this._log(spec, 'info');
                }
            } catch (err) {
                this._log(`Execution Error: ${err.message}`, 'error');
            }
            return;
        }

        const ideConsole = {
            log: (...args) => args.forEach(a => this._log(a, 'info')),
            warn: (...args) => args.forEach(a => this._log(a, 'warn')),
            error: (...args) => args.forEach(a => this._log(a, 'error'))
        };

        try {
            const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
            const fn = new AsyncFunction('T13CharacterCreator', 'T13NE', 'console', code);
            const result = await fn(T13CharacterCreator, T13NE, ideConsole);
            if (result !== undefined) {
                this._log(result, 'success');
            } else {
                this._log('Script executed.', 'success');
            }
        } catch (err) {
            this._log(`Runtime Error: ${err.message}`, 'error');
        }
    }

    _log(payload, level = 'info') {
        const time = new Date().toLocaleTimeString();
        const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
        this.consoleEntries.push({ time, text, level });
        this._renderConsole();
    }

    _renderConsole() {
        const el = this.container?.querySelector('#ide-console');
        if (!el) return;
        el.innerHTML = this.consoleEntries.map(e => `
            <div class="t13-ide-log ${e.level}">
                <span style="color:#64748b;">[${e.time}]</span> ${this._escapeHtml(e.text)}
            </div>
        `).join('');
        el.scrollTop = el.scrollHeight;
    }

    _escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }
}

export default CodeEditorUI;
