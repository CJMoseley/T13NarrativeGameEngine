/**
 * CodeJsonEditorPanel.js
 *
 * Adapted from Phantasm's `editor/src/components/codeEditorComponent.js`.
 * Zero-dependency multi-tab line-numbered JSON/Markdown editor with live
 * syntax validation reporting to the studio diagnostics callback.
 */

export function mountCodeJsonEditorPanel(container, ctx = {}) {
  const tabs = [
    {
      id: 'manifest',
      label: 'game.manifest.json',
      content: JSON.stringify({
        name: 'New T13 Project',
        version: '0.1.0',
        t13RulesVersion: 'author-2.0',
        aiProfile: 't13-grace-optional',
      }, null, 2),
    },
    {
      id: 'skill',
      label: 'archetype.skill.md',
      content: '---\ntitle: Void Navigator\ninherits: [base_spacer]\n---\nFavor calm Weft beats and orbital metaphors.\n',
    },
  ];
  let activeId = tabs[0].id;

  container.innerHTML = '';
  const tabBar = document.createElement('div');
  tabBar.style.cssText = 'display:flex;gap:6px;margin-bottom:6px;flex-wrap:wrap;';
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex;border:1px solid #334155;border-radius:6px;overflow:hidden;background:#0b1220;';
  const gutter = document.createElement('pre');
  gutter.style.cssText = 'margin:0;padding:10px 8px;background:#0f172a;color:#64748b;font:12px/1.5 ui-monospace,monospace;text-align:right;user-select:none;min-width:36px;';
  const editor = document.createElement('textarea');
  editor.spellcheck = false;
  editor.style.cssText = 'flex:1;min-height:260px;margin:0;padding:10px;background:#0b1220;color:#e2e8f0;border:none;outline:none;font:12px/1.5 ui-monospace,monospace;resize:vertical;';
  const status = document.createElement('div');
  status.style.cssText = 'margin-top:6px;font-size:12px;color:#94a3b8;';

  const updateLinesAndValidate = () => {
    const count = Math.max(1, editor.value.split('\n').length);
    gutter.textContent = Array.from({ length: count }, (_, i) => i + 1).join('\n');
    const tab = tabs.find((t) => t.id === activeId);
    if (!tab) return;
    tab.content = editor.value;
    if (tab.label.endsWith('.json')) {
      try {
        JSON.parse(editor.value);
        status.style.color = '#34d399';
        status.textContent = `${tab.label}: Valid JSON`;
        if (ctx.onDiagnostic) ctx.onDiagnostic({ severity: 'info', filePath: tab.label, message: 'Valid JSON', line: 1 });
      } catch (err) {
        status.style.color = '#f87171';
        status.textContent = `${tab.label}: ${err.message}`;
        if (ctx.onDiagnostic) ctx.onDiagnostic({ severity: 'error', filePath: tab.label, message: err.message, line: 1 });
      }
    } else {
      status.style.color = '#94a3b8';
      status.textContent = `${tab.label}: ${count} line(s)`;
    }
  };

  const renderTabs = () => {
    tabBar.innerHTML = '';
    for (const tab of tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = tab.label;
      btn.style.cssText = `padding:4px 10px;border-radius:4px;border:1px solid ${tab.id === activeId ? '#38bdf8' : '#475569'};background:${tab.id === activeId ? '#1e3a5f' : '#1e293b'};color:#e2e8f0;cursor:pointer;font-size:12px;`;
      btn.addEventListener('click', () => {
        activeId = tab.id;
        editor.value = tab.content;
        renderTabs();
        updateLinesAndValidate();
      });
      tabBar.appendChild(btn);
    }
  };

  editor.addEventListener('input', updateLinesAndValidate);
  editor.addEventListener('scroll', () => {
    gutter.scrollTop = editor.scrollTop;
  });

  wrap.append(gutter, editor);
  container.append(tabBar, wrap, status);
  editor.value = tabs[0].content;
  renderTabs();
  updateLinesAndValidate();

  return { editor, tabs };
}

export default mountCodeJsonEditorPanel;
