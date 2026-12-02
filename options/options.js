(async function () {
  const Y = globalThis.YTIS;
  const $ = (s) => document.querySelector(s);

  const catBox = $('#categories');
  for (const c of Y.SB_CATEGORIES) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'category';
    input.value = c.id;
    label.append(input, ' ', c.label);
    catBox.appendChild(label);
  }

  function load(s) {
    for (const name of ['sbAction', 'geminiAction', 'geminiMode', 'geminiUse']) {
      const el = document.querySelector(`input[name="${name}"][value="${s[name]}"]`);
      if (el) el.checked = true;
    }
    for (const el of document.querySelectorAll('input[name="category"]')) el.checked = s.categories.includes(el.value);
    $('#geminiIntro').checked = s.geminiIntro;
    $('#geminiBlock').classList.toggle('disabled', s.geminiUse === 'off');
  }

  let savedTimer;
  async function save() {
    const val = (name) => (document.querySelector(`input[name="${name}"]:checked`) || {}).value;
    let categories = [...document.querySelectorAll('input[name="category"]:checked')].map((e) => e.value);
    if (!categories.length) categories = Y.DEFAULT_SETTINGS.categories.slice();
    const s = await Y.saveSettings({
      sbAction: val('sbAction'),
      geminiAction: val('geminiAction'),
      geminiMode: val('geminiMode'),
      geminiUse: val('geminiUse'),
      geminiIntro: $('#geminiIntro').checked,
      categories,
    });
    load(s);
    $('#saved').textContent = 'Сохранено';
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => ($('#saved').textContent = ''), 1500);
  }

  async function refreshCache() {
    const r = await chrome.runtime.sendMessage({ type: 'cacheStats' });
    $('#cacheInfo').textContent = `Видео в кэше: ${r && r.videos != null ? r.videos : '?'}`;
  }

  document.addEventListener('change', (e) => { if (e.target.matches('input')) save(); });
  $('#clearCache').addEventListener('click', async () => {
    const r = await chrome.runtime.sendMessage({ type: 'clearCache' });
    $('#cacheInfo').textContent = `Удалено записей: ${r.removed}`;
    setTimeout(refreshCache, 1500);
  });

  load(await Y.getSettings());
  refreshCache();
})();
