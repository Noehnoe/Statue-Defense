// ── IU Arena: vault stored as validated JSON under 'progress.v1' ──
// Format: {"v":1,"vault":{"emeralds":int,"tokens":int,"weapons":{key:int},"perks":{id:int}}}
let _vaultCache = null;
const _VAULT_MAX = 1e9;

function _vaultEmpty() { return { emeralds: 0, tokens: 0, weapons: {}, perks: {} }; }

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

function _vaultParse(str) {
  if (typeof str !== 'string' || str.length > 65536) return null;
  try {
    const o = JSON.parse(str);
    if (!o || typeof o !== 'object' || o.v !== 1 || !o.vault || typeof o.vault !== 'object') return null;
    return _vaultSanitize(o.vault);
  } catch (e) { return null; }
}

function saveVault(v) {
  _vaultCache = _vaultSanitize(v);
  _storeWrite(PROGRESS_KEY, JSON.stringify({ v: 1, vault: _vaultCache }));
}

function loadVault() {
  if (!_vaultCache) _vaultCache = _vaultEmpty();
  return JSON.parse(JSON.stringify(_vaultCache));
}

function _vaultSummary() {
  const v = loadVault();
  const w = Object.keys(v.weapons).sort().map(k => k + ':' + v.weapons[k]).join(',');
  const p = Object.keys(v.perks).sort().map(k => k + ':' + v.perks[k]).join(',');
  return `e${v.emeralds}|t${v.tokens}|w[${w}]|p[${p}]`;
}

