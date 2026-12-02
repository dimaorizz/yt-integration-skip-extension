// Общие настройки: используется content script, service worker и страницей настроек.
(function (root) {
  const DEFAULT_SETTINGS = {
    // Действие для сегментов: 'auto' | 'button' | 'mark'
    sbAction: 'auto',
    geminiAction: 'button',
    categories: ['sponsor', 'selfpromo'],
    // 'off' — не использовать, 'fallback' — только если в SponsorBlock пусто, 'always' — всегда, вместе со SponsorBlock
    geminiUse: 'fallback',
    // 'button' — только по кнопке рядом с плеером, 'auto' — на каждом видео без разметки
    geminiMode: 'button',
    // Также спрашивать Gemini, где кончается вступление, и показывать кнопку «Перейти к сути»
    geminiIntro: false,
  };

  const SB_CATEGORIES = [
    { id: 'sponsor', label: 'Спонсорская интеграция (sponsor)' },
    { id: 'selfpromo', label: 'Самореклама / свои товары (selfpromo)' },
    { id: 'interaction', label: 'Просьба подписаться / лайкнуть (interaction)' },
    { id: 'intro', label: 'Заставка (intro)' },
    { id: 'outro', label: 'Концовка / титры (outro)' },
    { id: 'preview', label: 'Превью / повтор (preview)' },
    { id: 'filler', label: 'Отступление не по теме (filler)' },
    { id: 'music_offtopic', label: 'Не-музыкальная часть в клипе (music_offtopic)' },
  ];

  // Приводит сохранённые настройки к текущему формату (раньше вместо geminiUse была галочка geminiEnabled).
  function normalizeSettings(saved) {
    const s = { ...DEFAULT_SETTINGS, ...(saved || {}) };
    if (!(saved && saved.geminiUse) && saved && saved.geminiEnabled === false) s.geminiUse = 'off';
    if (!['off', 'fallback', 'always'].includes(s.geminiUse)) s.geminiUse = DEFAULT_SETTINGS.geminiUse;
    delete s.geminiEnabled;
    return s;
  }

  async function getSettings() {
    const { settings } = await chrome.storage.local.get('settings');
    return normalizeSettings(settings);
  }

  async function saveSettings(patch) {
    const current = await getSettings();
    const next = { ...current, ...patch };
    await chrome.storage.local.set({ settings: next });
    return next;
  }

  root.YTIS = root.YTIS || {};
  Object.assign(root.YTIS, { DEFAULT_SETTINGS, SB_CATEGORIES, normalizeSettings, getSettings, saveSettings });
})(globalThis);
