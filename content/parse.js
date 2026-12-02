// Разбор ответа Gemini в сегменты. Чистые функции, без DOM — тестируются в Node (test/parse.test.js).
(function (root) {
  const MIN_LEN = 5;
  const MAX_LEN = 600;
  const DURATION_SLACK = 2; // секунд допуска на «конец не больше длительности»

  // Ч:ММ:СС, М:СС, ММ:СС. Не цепляемся за цифры внутри других чисел.
  const TIME_RE = /(?<![\d:])(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(?![\d:])/g;

  function toSeconds(m) {
    const a = +m[1], b = +m[2];
    return m[3] !== undefined ? a * 3600 + b * 60 + +m[3] : a * 60 + b;
  }

  function findTimes(line) {
    const out = [];
    TIME_RE.lastIndex = 0;
    let m;
    while ((m = TIME_RE.exec(line))) out.push({ t: toSeconds(m), index: m.index, len: m[0].length });
    return out;
  }

  function formatTime(sec) {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  // Время из ссылки вида ...&t=123s / t=1m2s / t=123
  function secondsFromHref(href) {
    const m = /[?&#]t=([\dhms]+)/.exec(href || '');
    if (!m) return null;
    const v = m[1];
    if (/^\d+s?$/.test(v)) return parseInt(v, 10);
    const hm = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(v);
    if (!hm) return null;
    return (+hm[1] || 0) * 3600 + (+hm[2] || 0) * 60 + (+hm[3] || 0);
  }

  // ---------- вопрос ----------

  const QUESTIONS = {
    ru: {
      base: 'Есть ли в этом видео спонсорская интеграция или реклама от автора? ' +
        'Перечисли каждую отдельной строкой строго в формате ММ:СС-ММ:СС название спонсора.',
      none: 'Если рекламы нет, ответь одним словом: НЕТ.',
      noneWithIntro: 'Если рекламы нет, напиши строку: НЕТ.',
      intro: 'Последней строкой отдельно укажи вступление — часть от начала видео до момента, ' +
        'когда автор переходит к основной теме, — строго в формате: ВСТУПЛЕНИЕ ММ:СС-ММ:СС',
    },
    en: {
      base: 'Does this video contain a sponsored segment or an ad read by the creator? ' +
        'List each one on a separate line strictly in the format MM:SS-MM:SS sponsor name.',
      none: 'If there are no ads, answer with one word: NO.',
      noneWithIntro: 'If there are no ads, write the line: NO.',
      intro: 'On the last separate line, give the intro — from the start of the video to the moment ' +
        'the creator gets to the main topic — strictly in the format: INTRO MM:SS-MM:SS',
    },
  };

  // Язык вопроса — язык интерфейса YouTube.
  function buildQuestion(lang, { intro = false } = {}) {
    const l = String(lang || 'en').toLowerCase();
    const q = /^(ru|uk|be)/.test(l) ? QUESTIONS.ru : QUESTIONS.en;
    return intro ? `${q.base} ${q.noneWithIntro} ${q.intro}` : `${q.base} ${q.none}`;
  }

  // ---------- разбор ----------

  // \b не работает с кириллицей, поэтому граница слова задана явно.
  const INTRO_LINE_RE = /^[\s*_#•\-–—]*(вступление|intro)(?=[\s:.\-–—*]|$)/i;
  const INTRO_MAX_START = 30;   // вступление должно начинаться в самом начале видео
  const NONE_RE = /^\W*(нет|no|none)\W*$/i;
  const NONE_PHRASE_RE = /(рекламы|интеграци\S*|спонсор\S*)\s+(в\s+этом\s+видео\s+)?(нет|не\s+(найдено|обнаружено|упоминается))|(no|not\s+any)\s+(sponsor|advert|ad\b|promotion|integration)|does\s?n[o']t\s+(contain|include|have)\s+(any\s+)?(sponsor|advert|ad\b|promotion)/i;

  function validIntro(raw, dur) {
    if (!raw) return null;
    let { start, end } = raw;
    if (start > INTRO_MAX_START) return null;
    start = 0; // от начала видео
    if (end > dur) return null;
    if (end - start < MIN_LEN) return null;
    if (end > MAX_LEN || (Number.isFinite(dur) && end > dur * 0.5)) return null;
    return { start, end };
  }

  /**
   * @param {string} text  текст ответа (ссылки на таймкоды уже заменены на текст времени)
   * @param {number} duration длительность видео в секундах
   * @param {{intro?: boolean}} [opts] intro — в ответе ожидается строка «ВСТУПЛЕНИЕ ММ:СС-ММ:СС»
   * @returns {{status:'segments'|'none'|'unparsed',
   *            segments:Array<{start:number,end:number|null,label:string}>,
   *            intro:{start:number,end:number}|null}}
   */
  function parseAnswer(text, duration, opts = {}) {
    const clean = String(text || '').replace(/ /g, ' ').trim();
    if (!clean) return { status: 'unparsed', segments: [], intro: null };
    const dur = Number.isFinite(duration) && duration > 0 ? duration : Infinity;

    const ranges = [];
    const points = [];
    let sawTime = false;
    let sawNoneLine = false;
    let rawIntro = null;

    for (const rawLine of clean.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (NONE_RE.test(line)) { sawNoneLine = true; continue; }
      const times = findTimes(line);
      if (opts.intro && INTRO_LINE_RE.test(line)) {
        // «ВСТУПЛЕНИЕ 00:00-01:20» или только «ВСТУПЛЕНИЕ 01:20» (конец вступления)
        if (times.length >= 2) rawIntro = { start: times[0].t, end: times[1].t };
        else if (times.length === 1) rawIntro = { start: 0, end: times[0].t };
        continue;
      }
      if (!times.length) continue;
      sawTime = true;
      const label = line
        .slice(times[Math.min(times.length, 2) - 1].index + times[Math.min(times.length, 2) - 1].len)
        .replace(/^[\s\-–—:.,)\]*]+/, '')
        .trim()
        .slice(0, 80);
      if (times.length >= 2) {
        ranges.push({ start: times[0].t, end: times[1].t, label });
      } else {
        points.push({ start: times[0].t, end: null, label });
      }
    }

    const intro = validIntro(rawIntro, dur);

    if (!sawTime) {
      // Явное «нет», фраза об отсутствии рекламы или ответ по формату со строкой вступления.
      if (sawNoneLine || NONE_PHRASE_RE.test(clean) || intro) return { status: 'none', segments: [], intro };
      return { status: 'unparsed', segments: [], intro: null };
    }

    const valid = ranges
      .filter((s) => s.start < s.end)
      .filter((s) => s.end <= dur + DURATION_SLACK)
      .map((s) => ({ ...s, end: Math.min(s.end, dur) }))
      .filter((s) => s.end - s.start >= MIN_LEN && s.end - s.start <= MAX_LEN)
      .sort((a, b) => a.start - b.start);

    const merged = [];
    for (const s of valid) {
      const last = merged[merged.length - 1];
      if (last && s.start <= last.end) {
        last.end = Math.max(last.end, s.end);
        if (s.label && !last.label.includes(s.label)) last.label = [last.label, s.label].filter(Boolean).join(', ');
      } else {
        merged.push({ ...s });
      }
    }

    const validPoints = points
      .filter((p) => p.start < dur)
      .filter((p) => !merged.some((s) => p.start >= s.start && p.start <= s.end));
    // убираем дубли точек
    const uniqPoints = [];
    for (const p of validPoints.sort((a, b) => a.start - b.start)) {
      if (!uniqPoints.some((q) => Math.abs(q.start - p.start) < 3)) uniqPoints.push(p);
    }

    const segments = [...merged, ...uniqPoints].sort((a, b) => a.start - b.start);
    if (!segments.length) {
      // Таймкоды были, но ни один не прошёл проверку — данных о рекламе нет.
      // Если вступление разобрано, ответ по формату — считаем, что рекламы нет.
      return intro ? { status: 'none', segments: [], intro } : { status: 'unparsed', segments: [], intro: null };
    }
    return { status: 'segments', segments, intro };
  }

  const api = { parseAnswer, buildQuestion, findTimes, formatTime, secondsFromHref };
  root.YTIS = root.YTIS || {};
  root.YTIS.parse = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
