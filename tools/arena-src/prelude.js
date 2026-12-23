'use strict';
// ============================================================
// IU ARENA RUNTIME — prelude (added by tools/build-arena.mjs)
// Only the Arena build (arena/) contains this file's code.
// The GitHub Pages game (root index.html) is not changed by the build.
// ============================================================

// Recording mode: only when the recorder sets the flag before startup.
const _IU_REC = globalThis.IUArenaRecording === true;
// Personal progress API. Absent on GitHub Pages and in preview, ignored in recording mode.
const _iu = _IU_REC ? null : (globalThis.IUArena || null);

// Seeded randomness for the recording mode, so two recordings match frame for frame.
let _demoSeed = 1;
function _demoReseed(seed) { _demoSeed = seed >>> 0; }
if (_IU_REC) {
  Math.random = function seededRandom() {
    let t = (_demoSeed = (_demoSeed + 0x6D2B79F5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------
// Storage: IUArena.storage when published, temporary memory otherwise.
// Recording mode never writes.
// ------------------------------------------------------------
const PROGRESS_KEY = 'progress.v1';
const _memStore = new Map();
let _iuSavedRev = null;

function _storeRead(key) {
  try {
    if (_iu && _iu.storage) return _iu.storage.getItem(key);
    return _memStore.has(key) ? _memStore.get(key) : null;
  } catch (e) { return null; }
}

function _storeWrite(key, value) {
  if (_IU_REC) return;
  try {
    if (_iu && _iu.storage) {
      const r = _iu.storage.setItem(key, value);
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } else {
      _memStore.set(key, value);
    }
  } catch (e) {}
}

if (_iu && typeof _iu.on === 'function') {
  try { _iu.on('saved', (info) => { _iuSavedRev = info && info.rev; }); } catch (e) {}
}

// ------------------------------------------------------------
// In-game dialogs (replace alert / confirm / prompt — no browser dialogs)
// ------------------------------------------------------------
function _uiDialog(opts) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'iu-dialog';
    const box = document.createElement('div');
    box.className = 'iu-dialog-box';
    if (opts.title) {
      const h = document.createElement('h2');
      h.textContent = opts.title;
      box.appendChild(h);
    }
    if (opts.text) {
      const p = document.createElement('p');
      p.textContent = opts.text;
      box.appendChild(p);
    }
    let area = null;
    if (opts.textarea) {
      area = document.createElement('textarea');
      area.className = 'iu-dialog-text';
      area.spellcheck = false;
      area.setAttribute('autocomplete', 'off');
      area.maxLength = 32768;               // save codes are a few KB
      area.value = opts.textarea.value || '';
      area.readOnly = !!opts.textarea.readonly;
      if (opts.textarea.placeholder) area.placeholder = opts.textarea.placeholder;
      box.appendChild(area);
    }
    const row = document.createElement('div');
    row.className = 'iu-dialog-buttons';
    const finish = value => {
      wrap.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(value);
    };
    for (const b of opts.buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-btn' + (b.cls ? ' ' + b.cls : '');
      btn.textContent = b.label;
      btn.onclick = () => {
        if (b.action) { b.action(area); return; }
        finish(b.value === 'text' ? (area ? area.value : '') : b.value);
      };
      row.appendChild(btn);
    }
    box.appendChild(row);
    wrap.appendChild(box);
    document.body.appendChild(wrap);
    function onKey(e) {
      if (e.code === 'Escape') { e.stopPropagation(); e.preventDefault(); finish(opts.cancelValue); }
    }
    document.addEventListener('keydown', onKey, true);
    const focusEl = area && !area.readOnly ? area : row.querySelector('button');
    if (focusEl) setTimeout(() => focusEl.focus(), 0);
  });
}

function uiAlert(text) {
  return _uiDialog({ text, buttons: [{ label: 'OK', value: true, cls: 'green' }], cancelValue: true });
}

function uiConfirm(text) {
  return _uiDialog({
    text,
    buttons: [{ label: 'YES', value: true, cls: 'green' }, { label: 'CANCEL', value: false, cls: 'red' }],
    cancelValue: false,
  });
}
