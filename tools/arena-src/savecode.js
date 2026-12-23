// ── IU Arena: save codes shown and entered inside the game (no download, clipboard, file picker or reload) ──
function exportSaveCode() {
  let wrapped = '';
  try {
    wrapped = wrapSaveCode(encodeSaveCode(loadVault()));
  } catch (e) {
    uiAlert('❌ Failed to export: ' + e.message);
    return;
  }
  _uiDialog({
    title: '📋 YOUR SAVE CODE',
    text: 'Select the code and copy it (Ctrl+C, or long-press on a touch screen). Paste it into "Import Save Code" later.',
    textarea: { value: wrapped, readonly: true },
    buttons: [
      { label: 'SELECT ALL', cls: 'blue', action: area => { area.focus(); area.select(); } },
      { label: 'CLOSE', value: true },
    ],
    cancelValue: true,
  });
}

async function _doImport(text) {
  try {
    const code = unwrapSaveCode(text);
    const v = decodeSaveCode(code);
    if (!v || typeof v !== 'object') throw new Error('Decoded data is not a vault object');
    const clean = _vaultSanitize(v);
    const ok = await uiConfirm('⚠ This will OVERWRITE your current vault.\n\nEmeralds: ' + clean.emeralds + '\nTokens: ' + clean.tokens + '\n\nContinue?');
    if (!ok) return;
    _vaultReplace(clean);
    returnToMainMenu();
    await uiAlert('✅ Save imported successfully!');
  } catch (e) {
    uiAlert('❌ Import failed: ' + e.message);
  }
}

async function importSaveCode() {
  const text = await _uiDialog({
    title: '📥 IMPORT SAVE CODE',
    text: 'Paste your save code below.',
    textarea: { value: '', placeholder: 'Paste save code here' },
    buttons: [
      { label: 'IMPORT', value: 'text', cls: 'green' },
      { label: 'CANCEL', value: null, cls: 'red' },
    ],
    cancelValue: null,
  });
  if (text && text.trim()) _doImport(text);
}

