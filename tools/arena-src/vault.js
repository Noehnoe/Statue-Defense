// ── IU Arena: vault stored as validated JSON under 'progress.v1' ──
// Format: {"v":1,"seq":int,"vault":{"emeralds":int,"tokens":int,"weapons":{key:int},"perks":{id:int}}}
// Older Arena saves without "seq" are read as seq 0 (no progress is lost).
//
// Stale tabs: every change is stored as a delta (e.g. tokens −4, emeralds +2) and applied on top of
// the newest checkpoint in storage, never on top of an old copy. If another window already spent
// the currency, the change is cancelled instead of going below zero. Works with synchronous and
// Promise-based storage.
let _vaultCache = null;                 // what the UI shows: stored + pending changes
let _vaultStored = null;                // last checkpoint read from / written to storage
let _vaultSeq = -1;                     // its sequence number (-1 = nothing read yet; old saves have 0)
let _vaultPending = [];                 // deltas not yet committed (only with async storage)
let _vaultChain = Promise.resolve();
const _VAULT_MAX = 1e9;

function _vaultEmpty() { return { emeralds: 0, tokens: 0, weapons: {}, perks: {} }; }
function _vaultClone(v) { return JSON.parse(JSON.stringify(v)); }

function _vaultInt(n, max) {
  return (typeof n === 'number' && Number.isFinite(n)) ? Math.max(0, Math.min(max, Math.floor(n))) : 0;
}

function _vaultSanitize(raw) {
  const out = _vaultEmpty();
  if (!raw || typeof raw !== 'object') return out;
  out.emeralds = _vaultInt(raw.emeralds, _VAULT_MAX);
  out.tokens   = _vaultInt(raw.tokens, _VAULT_MAX);
  if (raw.weapons && typeof raw.weapons === 'object') {
    for (const key of Object.keys(CRATE_WD)) {
      const n = _vaultInt(raw.weapons[key], 1e6);
      if (n > 0) out.weapons[key] = n;
    }
  }
  if (raw.perks && typeof raw.perks === 'object') {
    for (const perk of PERK_DEFS) {
      const n = _vaultInt(raw.perks[perk.id], perk.maxLv);
      if (n > 0) out.perks[perk.id] = n;
    }
  }
  return out;
}

// Parse a stored checkpoint → {seq, vault} or null
function _vaultRecord(str) {
  if (typeof str !== 'string' || str.length > 65536) return null;
  try {
    const o = JSON.parse(str);
    if (!o || typeof o !== 'object' || o.v !== 1 || !o.vault || typeof o.vault !== 'object') return null;
    return { seq: _vaultInt(o.seq, Number.MAX_SAFE_INTEGER), vault: _vaultSanitize(o.vault) };
  } catch (e) { return null; }
}
function _vaultParse(str) { const r = _vaultRecord(str); return r ? r.vault : null; }

function _vaultDelta(a, b) {
  const d = { emeralds: b.emeralds - a.emeralds, tokens: b.tokens - a.tokens, weapons: {}, perks: {} };
  for (const k of new Set([...Object.keys(a.weapons), ...Object.keys(b.weapons)])) {
    const n = (b.weapons[k] || 0) - (a.weapons[k] || 0); if (n) d.weapons[k] = n;
  }
  for (const k of new Set([...Object.keys(a.perks), ...Object.keys(b.perks)])) {
    const n = (b.perks[k] || 0) - (a.perks[k] || 0); if (n) d.perks[k] = n;
  }
  return d;
}

// base + delta, or null if the result would be impossible (negative currency, perk above max)
function _vaultApply(base, d) {
  const r = _vaultClone(base);
  r.emeralds += d.emeralds; r.tokens += d.tokens;
  if (r.emeralds < 0 || r.tokens < 0 || r.emeralds > _VAULT_MAX || r.tokens > _VAULT_MAX) return null;
  for (const [k, n] of Object.entries(d.weapons)) {
    r.weapons[k] = (r.weapons[k] || 0) + n;
    if (r.weapons[k] < 0) return null;
    if (r.weapons[k] === 0) delete r.weapons[k];
  }
  for (const [k, n] of Object.entries(d.perks)) {
    r.perks[k] = (r.perks[k] || 0) + n;
    const def = PERK_DEFS.find(p => p.id === k);
    if (!def || r.perks[k] < 0 || r.perks[k] > def.maxLv) return null;
    if (r.perks[k] === 0) delete r.perks[k];
  }
  return _vaultSanitize(r);
}

function _vaultAdopt(raw) {
  const rec = _vaultRecord(raw);
  if (rec && rec.seq > _vaultSeq) { _vaultStored = rec.vault; _vaultSeq = rec.seq; return true; }
  return false;
}

function _vaultRecompute() {
  let v = _vaultStored || _vaultEmpty();
  const keep = [];
  for (const d of _vaultPending) { const n = _vaultApply(v, d); if (n) { v = n; keep.push(d); } }
  _vaultPending = keep;
  _vaultCache = v;
}

function _vaultConflict() {
  try { showBanner('Progress changed in another window — action cancelled'); } catch (e) {}
  try {
    const ms = document.getElementById('meta-shop-overlay');
    if (ms && ms.style.display && ms.style.display !== 'none') renderMetaShop();
  } catch (e) {}
}

function _vaultWrite(vault) {
  _vaultSeq = Math.max(_vaultSeq, 0) + 1;
  _vaultStored = vault;
  _storeWrite(PROGRESS_KEY, JSON.stringify({ v: 1, seq: _vaultSeq, vault }));
}

// Read storage (sync or Promise) and run fn with the raw value.
function _vaultWithLatest(fn) {
  const raw = _storeRead(PROGRESS_KEY);
  if (raw && typeof raw.then === 'function') {
    _vaultChain = _vaultChain.then(() => raw).then(fn, () => fn(null)).catch(() => {});
  } else {
    fn(raw);
  }
}

function saveVault(v) {
  if (!_vaultCache) _vaultRecompute();
  const delta = _vaultDelta(_vaultCache, _vaultSanitize(v));
  _vaultPending.push(delta);
  _vaultRecompute();                       // the UI updates at once
  _vaultWithLatest(raw => {
    _vaultAdopt(raw);                      // a newer checkpoint from another window wins as the base
    const i = _vaultPending.indexOf(delta);
    if (i >= 0) _vaultPending.splice(i, 1);
    const next = _vaultApply(_vaultStored || _vaultEmpty(), delta);
    if (next) _vaultWrite(next);
    else _vaultConflict();
    _vaultRecompute();
  });
}

// Replace the whole vault on purpose (importing a save code)
function _vaultReplace(v) {
  const clean = _vaultSanitize(v);
  _vaultPending = [];
  _vaultWithLatest(raw => { _vaultAdopt(raw); _vaultWrite(clean); _vaultRecompute(); });
  _vaultCache = clean;
}

function loadVault() {
  if (_vaultPending.length === 0) {
    const raw = _storeRead(PROGRESS_KEY);   // pick up saves made in another window
    if (typeof raw === 'string') _vaultAdopt(raw);
    else if (raw && typeof raw.catch === 'function') raw.catch(() => {});
  }
  _vaultRecompute();
  return _vaultClone(_vaultCache);
}

function _vaultSummary() {
  const v = _vaultCache || _vaultEmpty();
  const w = Object.keys(v.weapons).sort().map(k => k + ':' + v.weapons[k]).join(',');
  const p = Object.keys(v.perks).sort().map(k => k + ':' + v.perks[k]).join(',');
  return `e${v.emeralds}|t${v.tokens}|w[${w}]|p[${p}]`;
}

