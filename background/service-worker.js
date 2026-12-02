// Service worker: запросы к SponsorBlock и кэш в chrome.storage.local.
importScripts('/common/settings.js');

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const TTL = {
  sbSegments: 24 * HOUR,
  sbEmpty: 6 * HOUR,
  gmSegments: 30 * DAY,
  gmNone: 7 * DAY,
};
const KEY_PREFIX = 'v:';
const SB_API = 'https://sponsor.ajay.app/api/skipSegments/';

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handle(msg).then(sendResponse, (e) => sendResponse({ error: String(e && e.message || e) }));
  return true;
});

chrome.runtime.onStartup.addListener(prune);
chrome.runtime.onInstalled.addListener(prune);

async function handle(msg) {
  switch (msg && msg.type) {
    case 'lookup': return lookup(msg.videoId, msg.categories);
    case 'saveGemini': return saveGemini(msg.videoId, msg.segments, msg.intro, msg.introAsked);
    case 'clearCache': return clearCache();
    case 'cacheStats': return cacheStats();
    default: throw new Error('unknown message ' + (msg && msg.type));
  }
}

function sbExpired(sb, now) {
  return now - sb.ts > (sb.segments.length ? TTL.sbSegments : TTL.sbEmpty);
}
function gmExpired(gm, now) {
  return now - gm.ts > (gm.segments.length || gm.intro ? TTL.gmSegments : TTL.gmNone);
}

async function lookup(videoId, categories) {
  if (!/^[\w-]{11}$/.test(videoId || '')) throw new Error('bad videoId');
  const cats = (categories && categories.length ? categories : YTIS.DEFAULT_SETTINGS.categories).slice().sort();
  const catKey = cats.join(',');
  const key = KEY_PREFIX + videoId;
  const now = Date.now();
  const entry = (await chrome.storage.local.get(key))[key] || {};
  let dirty = false;
  let fromCache = true;

  let sb = entry.sb;
  if (!sb || sb.cat !== catKey || sbExpired(sb, now)) {
    const fetched = await fetchSponsorBlock(videoId, cats);
    if (fetched) {
      sb = { ts: now, cat: catKey, segments: fetched };
      entry.sb = sb;
      dirty = true;
      fromCache = false;
    } else if (sb && sb.cat !== catKey) {
      sb = null; // сетевая ошибка и кэш под другие категории — не используем
    }
    // при сетевой ошибке и просроченном кэше с теми же категориями используем старые данные
  }

  if (entry.gm && gmExpired(entry.gm, now)) {
    delete entry.gm;
    dirty = true;
  }
  // Результат Gemini не удаляем, даже если появилась разметка сообщества: в режиме «только если
  // в SponsorBlock пусто» content script его просто не показывает, а в режиме «всегда» он нужен.

  if (dirty) await chrome.storage.local.set({ [key]: entry });
  return { sb: sb ? sb.segments : null, gemini: entry.gm || null, fromCache };
}

// intro — {start,end} или null; introAsked — спрашивали ли про вступление (иначе при включении опции переспросим).
async function saveGemini(videoId, segments, intro, introAsked) {
  const key = KEY_PREFIX + videoId;
  const entry = (await chrome.storage.local.get(key))[key] || {};
  entry.gm = {
    ts: Date.now(),
    segments: Array.isArray(segments) ? segments : [],
    intro: intro && intro.end > intro.start ? { start: intro.start, end: intro.end } : null,
    introAsked: !!introAsked,
  };
  await chrome.storage.local.set({ [key]: entry });
  return { ok: true };
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Возвращает массив сегментов ([] — разметки нет) или null при сетевой ошибке.
async function fetchSponsorBlock(videoId, categories) {
  const prefix = (await sha256Hex(videoId)).slice(0, 4);
  const params = new URLSearchParams({
    categories: JSON.stringify(categories),
    actionTypes: JSON.stringify(['skip']),
  });
  let res;
  try {
    res = await fetch(`${SB_API}${prefix}?${params}`);
  } catch (e) {
    console.warn('[YTIS] SponsorBlock недоступен', e);
    return null;
  }
  if (res.status === 404) return [];
  if (!res.ok) {
    console.warn('[YTIS] SponsorBlock ответил', res.status);
    return null;
  }
  let data;
  try { data = await res.json(); } catch { return null; }
  const video = Array.isArray(data) ? data.find((v) => v.videoID === videoId) : null;
  if (!video || !Array.isArray(video.segments)) return [];
  return video.segments
    .filter((s) => (s.actionType || 'skip') === 'skip' && categories.includes(s.category))
    .filter((s) => Array.isArray(s.segment) && s.segment[1] > s.segment[0])
    .map((s) => ({
      start: s.segment[0],
      end: s.segment[1],
      category: s.category,
      uuid: s.UUID,
    }))
    .sort((a, b) => a.start - b.start);
}

async function allCacheKeys() {
  const all = await chrome.storage.local.get(null);
  return Object.keys(all).filter((k) => k.startsWith(KEY_PREFIX)).map((k) => [k, all[k]]);
}

async function clearCache() {
  const keys = (await allCacheKeys()).map(([k]) => k);
  if (keys.length) await chrome.storage.local.remove(keys);
  return { removed: keys.length };
}

async function cacheStats() {
  return { videos: (await allCacheKeys()).length };
}

async function prune() {
  const now = Date.now();
  const remove = [];
  const update = {};
  for (const [k, entry] of await allCacheKeys()) {
    let changed = false;
    if (entry.sb && sbExpired(entry.sb, now)) { delete entry.sb; changed = true; }
    if (entry.gm && gmExpired(entry.gm, now)) { delete entry.gm; changed = true; }
    if (!entry.sb && !entry.gm) remove.push(k);
    else if (changed) update[k] = entry;
  }
  if (remove.length) await chrome.storage.local.remove(remove);
  if (Object.keys(update).length) await chrome.storage.local.set(update);
}
