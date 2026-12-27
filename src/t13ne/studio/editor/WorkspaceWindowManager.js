/**
 * WorkspaceWindowManager.js
 *
 * Adapted from Phantasm's `editor/src/components/workspaceWindowManager.js`.
 * Zero Electron dependencies. Supports draggable/resizable floating windows,
 * dock bar, z-index focus stacking, pub/sub event bus, and `localStorage`
 * layout persistence. Headless-safe when `document` is unavailable.
 */

export class WorkspaceWindowManager {
  constructor({ storageKey = 't13_studio_windows_v1' } = {}) {
    this.storageKey = storageKey;
    this.windows = new Map();
    this.listeners = new Map();
    this.zCounter = 100;
    this.active = false;
    this.hostEl = null;
    this.dockEl = null;
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }

  emit(event, payload) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      try {
        fn(payload);
      } catch {
        // Keep bus resilient to subscriber errors.
      }
    }
  }

  registerWindow({ id, title, x = 40, y = 40, width = 560, height = 400, minimized = false, contentEl = null }) {
    const entry = {
      id: String(id),
      title: String(title || id),
      x,
      y,
      width,
      height,
      minimized: Boolean(minimized),
      zIndex: ++this.zCounter,
      contentEl,
      domEl: null,
    };
    this.windows.set(entry.id, entry);
    this._saveLayout();
    this.emit('window:registered', { id: entry.id, title: entry.title });
    return entry;
  }

  focusWindow(id) {
    const entry = this.windows.get(id);
    if (!entry) return false;
    entry.minimized = false;
    entry.zIndex = ++this.zCounter;
    if (entry.domEl) {
      entry.domEl.style.display = 'flex';
      entry.domEl.style.zIndex = String(entry.zIndex);
    }
    this._saveLayout();
    this.emit('window:focused', { id });
    return true;
  }

  toggleMinimize(id) {
    const entry = this.windows.get(id);
    if (!entry) return false;
    entry.minimized = !entry.minimized;
    if (entry.domEl) {
      entry.domEl.style.display = entry.minimized ? 'none' : 'flex';
    }
    this._saveLayout();
    this.emit('window:minimized', { id, minimized: entry.minimized });
    return entry.minimized;
  }

  mountFloatingLayer(parentEl) {
    if (typeof document === 'undefined' || !parentEl) return;
    this.hostEl = document.createElement('div');
    this.hostEl.className = 't13-floating-workspace';
    this.hostEl.style.cssText = 'position:relative;width:100%;min-height:620px;border:1px solid #334155;border-radius:8px;background:#0b1220;overflow:hidden;';

    this.dockEl = document.createElement('div');
    this.dockEl.className = 't13-floating-dock';
    this.dockEl.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;padding:6px 8px;background:#111827;border-bottom:1px solid #334155;';
    this.hostEl.appendChild(this.dockEl);

    parentEl.appendChild(this.hostEl);
    this.renderFloatingWindows();
    this.active = true;
  }

  renderFloatingWindows() {
    if (typeof document === 'undefined' || !this.hostEl || !this.dockEl) return;
    this.dockEl.innerHTML = '';
    for (const old of [...this.hostEl.querySelectorAll('.t13-float-win')]) {
      old.remove();
    }

    for (const entry of this.windows.values()) {
      const dockBtn = document.createElement('button');
      dockBtn.type = 'button';
      dockBtn.textContent = entry.title;
      dockBtn.style.cssText = 'padding:4px 10px;border-radius:4px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;cursor:pointer;font-size:12px;';
      dockBtn.addEventListener('click', () => this.focusWindow(entry.id));
      this.dockEl.appendChild(dockBtn);

      const win = document.createElement('div');
      win.className = 't13-float-win';
      win.style.cssText = `position:absolute;left:${entry.x}px;top:${entry.y + 38}px;width:${entry.width}px;height:${entry.height}px;z-index:${entry.zIndex};display:${entry.minimized ? 'none' : 'flex'};flex-direction:column;background:#0f172a;border:1px solid #475569;border-radius:6px;box-shadow:0 10px 28px rgba(0,0,0,0.45);resize:both;overflow:hidden;`;

      const bar = document.createElement('div');
      bar.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:6px 10px;background:#1e293b;border-bottom:1px solid #334155;cursor:move;user-select:none;font-size:12px;font-weight:600;color:#e2e8f0;';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = entry.title;
      const minBtn = document.createElement('button');
      minBtn.type = 'button';
      minBtn.textContent = '—';
      minBtn.style.cssText = 'background:transparent;border:none;color:#94a3b8;cursor:pointer;font-size:13px;';
      minBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.toggleMinimize(entry.id);
      });
      bar.append(titleSpan, minBtn);

      let dragging = false;
      let startX = 0;
      let startY = 0;
      let origX = entry.x;
      let origY = entry.y;
      bar.addEventListener('mousedown', (ev) => {
        this.focusWindow(entry.id);
        dragging = true;
        startX = ev.clientX;
        startY = ev.clientY;
        origX = entry.x;
        origY = entry.y;
      });
      window.addEventListener('mousemove', (ev) => {
        if (!dragging) return;
        entry.x = Math.max(0, origX + (ev.clientX - startX));
        entry.y = Math.max(0, origY + (ev.clientY - startY));
        win.style.left = `${entry.x}px`;
        win.style.top = `${entry.y + 38}px`;
      });
      window.addEventListener('mouseup', () => {
        if (dragging) {
          dragging = false;
          this._saveLayout();
        }
      });

      const body = document.createElement('div');
      body.style.cssText = 'flex:1;overflow:auto;padding:8px;';
      if (entry.contentEl) body.appendChild(entry.contentEl);

      win.append(bar, body);
      win.addEventListener('mousedown', () => this.focusWindow(entry.id));
      entry.domEl = win;
      this.hostEl.appendChild(win);
    }
  }

  _saveLayout() {
    try {
      if (typeof localStorage === 'undefined') return;
      const layout = [...this.windows.values()].map(({ id, x, y, width, height, minimized }) => ({
        id, x, y, width, height, minimized,
      }));
      localStorage.setItem(this.storageKey, JSON.stringify(layout));
    } catch {
      // Ignore storage errors.
    }
  }
}

export default WorkspaceWindowManager;
