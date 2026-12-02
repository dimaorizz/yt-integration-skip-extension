// Content script: отслеживание видео, загрузка сегментов, пропуск, запуск Gemini.
(function (root) {
  const Y = root.YTIS;
  const MIN_GEMINI_DURATION = 180;
  const RETURN_WINDOW_MS = 6000;

  const state = {
    videoId: null,
    token: 0,
    settings: { ...Y.DEFAULT_SETTINGS },
    sbStatus: 'idle',              // idle | loading | done
    gmStatus: 'untried',           // untried | busy | has | none | failed
    raw: { sb: [], gemini: [], intro: null }, // данные источников без учёта настроек
    introAsked: false,             // спрашивали ли Gemini про вступление для этого видео
    segments: [],                  // активные сегменты {id,start,end,source,action,label,category}
    returned: new Set(),           // «Вернуть» — больше не пропускать до конца просмотра
    suppressed: new Set(),         // пользователь сам перемотал внутрь — не выбрасывать, пока не выйдет
    ownSeek: false,
    pendingUserSeek: false,
  };

  const player = () => document.querySelector('#movie_player');
  const video = () => document.querySelector('#movie_player video.html5-main-video') || document.querySelector('#movie_player video');
  const isAd = () => !!player() && player().classList.contains('ad-showing');
  const isMainVideo = (el) => el && el.tagName === 'VIDEO' && el === video();

  function currentVideoId() {
    if (location.pathname !== '/watch') return null;
    const v = new URLSearchParams(location.search).get('v');
    return /^[\w-]{11}$/.test(v || '') ? v : null;
  }

  function isLive() {
    const p = player(), v = video();
    if (v && v.duration === Infinity) return true;
    return !!(p && p.classList.contains('ytp-live'));
  }

  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
          else resolve(res || {});
        });
      } catch (e) {
        resolve({ error: String(e) }); // контекст расширения потерян после перезагрузки
      }
    });
  }

  // ---------- какие источники показывать ----------

  const hasSb = () => state.raw.sb.length > 0;

  const introWanted = () => state.settings.geminiIntro && state.settings.geminiUse !== 'off';

  // Показывать ли отрезки рекламы от Gemini.
  function showGeminiAds() {
    const use = state.settings.geminiUse;
    if (use === 'always') return true;
    if (use === 'fallback') return state.sbStatus === 'done' && !hasSb();
    return false;
  }

  // Можно ли спрашивать Gemini на этом видео. Ради вступления спрашиваем и тогда,
  // когда рекламу уже разметил SponsorBlock (его отрезки Gemini при этом не показываются).
  function geminiAllowed() {
    if (state.settings.geminiUse === 'off') return false;
    return showGeminiAds() || (introWanted() && state.sbStatus === 'done');
  }

  function overlaps(seg, list) {
    const end = seg.end == null ? seg.start : seg.end;
    return list.some((o) => seg.start <= o.end && end >= o.start);
  }

  function buildSegments() {
    const s = state.settings;
    const mk = (source, action) => (seg, i) => ({
      id: `${source}:${seg.uuid || i}:${seg.start}`,
      start: seg.start,
      end: seg.end == null ? null : seg.end,
      source,
      category: seg.category,
      label: seg.label,
      action: seg.end == null ? 'mark' : action, // точки никогда не пропускаются
    });
    const sb = state.raw.sb.map(mk('sb', s.sbAction));
    let gm = [];
    if (showGeminiAds()) {
      gm = state.raw.gemini.map(mk('gemini', s.geminiAction));
      // Где есть отрезок SponsorBlock, его границы точнее — дубль от Gemini не показываем.
      if (sb.length) gm = gm.filter((g) => !overlaps(g, sb));
    }
    const intro = [];
    if (introWanted() && state.raw.intro) {
      // Вступление никогда не пропускается автоматически — только кнопкой «Перейти к сути».
      intro.push({ id: 'intro', kind: 'intro', source: 'gemini', label: 'Вступление',
        start: state.raw.intro.start, end: state.raw.intro.end, action: 'button' });
    }
    state.segments = [...intro, ...sb, ...gm].sort((a, b) => a.start - b.start);
  }

  const adSegments = () => state.segments.filter((x) => x.kind !== 'intro');
  const introSegment = () => state.segments.find((x) => x.kind === 'intro');

  function render() {
    const v = video();
    Y.ui.renderBar(state.segments, v ? v.duration : 0, isAd());
    updateButton();
  }

  function refreshSegments() {
    buildSegments();
    // Если видео открыто по ссылке с таймкодом внутри сегмента — считаем это перемоткой пользователя.
    const v = video();
    if (v && v.currentTime > 2) {
      for (const seg of state.segments) if (inside(seg, v.currentTime)) state.suppressed.add(seg.id);
    }
    render();
  }

  // ---------- кнопка в плеере ----------

  function canAskGemini() {
    return geminiAllowed() && ['untried', 'none', 'failed'].includes(state.gmStatus);
  }

  function updateButton() {
    const ads = adSegments();
    const nSb = ads.filter((x) => x.source === 'sb').length;
    const nGm = ads.filter((x) => x.source === 'gemini').length;
    const n = nSb + nGm;
    const busy = state.sbStatus === 'loading' || state.gmStatus === 'busy';
    const askable = geminiAllowed() && state.gmStatus === 'untried';

    let label = n ? `AD ${n}` : 'AD';
    if (busy) label += '…';
    else if (askable) label += ' ?';
    else if (!n) label += state.gmStatus === 'none' ? ' 0' : ' –';

    const kind = busy ? 'busy' : nSb ? 'sb' : nGm ? 'gemini' : 'none';

    const parts = [];
    if (state.sbStatus === 'loading') parts.push('Загрузка разметки SponsorBlock…');
    else if (state.sbStatus === 'done') parts.push(nSb ? `SponsorBlock: отрезков — ${nSb}` : 'SponsorBlock: разметки нет');
    if (state.gmStatus === 'busy') parts.push('Спрашиваю Gemini через «Задать вопрос»…');
    else if (state.gmStatus === 'has' && showGeminiAds()) {
      const hidden = state.raw.gemini.length - nGm;
      parts.push(`Gemini: отрезков — ${nGm} (границы приблизительные)` +
        (hidden > 0 ? `, ещё ${hidden} совпадают со SponsorBlock` : ''));
    } else if (state.gmStatus === 'none' && showGeminiAds()) parts.push('Gemini: рекламы не найдено');
    else if (state.gmStatus === 'failed') parts.push('Gemini: нет данных');
    const intro = introSegment();
    if (intro) parts.push(`Вступление: до ${Y.parse.formatTime(intro.end)}`);
    else if (introWanted() && state.introAsked) parts.push('Вступление: не найдено');
    if (canAskGemini()) parts.push(state.gmStatus === 'untried' ? 'Нажмите, чтобы спросить Gemini' : 'Нажмите, чтобы спросить Gemini ещё раз');

    Y.ui.setButton({ label, kind, title: parts.join('\n') }, onButtonClick);
  }

  function onButtonClick() {
    if (state.sbStatus === 'loading' || state.gmStatus === 'busy') return;
    if (canAskGemini()) { runGemini('button'); return; }
    const n = adSegments().length;
    const intro = introSegment();
    const msg = (n ? `Отрезков с рекламой: ${n}` : 'Нет данных о рекламе') +
      (intro ? ` · вступление до ${Y.parse.formatTime(intro.end)}` : '');
    Y.ui.toast(msg, null, null, 2500);
  }

  // ---------- пропуск ----------

  function inside(seg, t) {
    return seg.end != null && t >= seg.start && t < seg.end - 0.3;
  }

  function seekTo(v, t) {
    state.ownSeek = true;
    v.currentTime = t;
  }

  function doSkip(v, seg, manual) {
    seekTo(v, Math.min(seg.end, v.duration || seg.end));
    Y.ui.showSkipButton(null);
    const text = seg.kind === 'intro' ? 'Вступление пропущено'
      : manual ? 'Интеграция пропущена' : 'Пропущена интеграция';
    Y.ui.toast(text, 'Вернуть', () => {
      state.returned.add(seg.id);
      seekTo(v, seg.start);
    }, RETURN_WINDOW_MS);
  }

  function markUserSeek(v) {
    for (const seg of state.segments) if (inside(seg, v.currentTime)) state.suppressed.add(seg.id);
  }

  function onTimeUpdate(e) {
    const v = e.target;
    if (!isMainVideo(v)) return;
    if (isAd() || !state.segments.length) { Y.ui.showSkipButton(null); return; }
    if (state.pendingUserSeek) markUserSeek(v);
    const t = v.currentTime;
    let buttonSeg = null;
    for (const seg of state.segments) {
      if (seg.end == null) continue;
      if (!inside(seg, t)) { state.suppressed.delete(seg.id); continue; }
      if (state.returned.has(seg.id)) continue;
      if (seg.action === 'auto' && !state.suppressed.has(seg.id) && !v.paused) {
        doSkip(v, seg, false);
        return;
      }
      // Если отрезки пересекаются (вступление и реклама в нём), кнопка ведёт дальше — к более позднему концу.
      if ((seg.action === 'button' || seg.action === 'auto') && (!buttonSeg || seg.end > buttonSeg.end)) buttonSeg = seg;
    }
    Y.ui.showSkipButton(buttonSeg, (seg) => doSkip(v, seg, true));
  }

  function onSeeking(e) {
    if (!isMainVideo(e.target)) return;
    if (!state.ownSeek) state.pendingUserSeek = true;
  }

  function onSeeked(e) {
    const v = e.target;
    if (!isMainVideo(v)) return;
    if (state.ownSeek) { state.ownSeek = false; return; }
    markUserSeek(v);
    state.pendingUserSeek = false;
  }

  function onDurationChange(e) {
    if (isMainVideo(e.target)) render();
  }

  // ---------- Gemini ----------

  function geminiEligible() {
    const v = video();
    if (!geminiAllowed()) return { ok: false, reason: 'Gemini выключен в настройках' };
    if (!v || !(v.duration > 0)) return { ok: false, reason: 'Видео ещё не загрузилось' };
    if (isAd()) return { ok: false, reason: 'Идёт реклама YouTube, попробуйте после неё' };
    if (isLive()) return { ok: false, reason: 'Прямые эфиры не поддерживаются' };
    if (v.duration < MIN_GEMINI_DURATION) return { ok: false, reason: 'Видео короче 3 минут' };
    return { ok: true };
  }

  async function runGemini(trigger) {
    if (state.gmStatus === 'busy') return;
    const elig = geminiEligible();
    if (!elig.ok) {
      if (trigger === 'button') Y.ui.toast(elig.reason, null, null, 3000);
      return;
    }
    if (!Y.askPanel) return;
    const token = state.token;
    const videoId = state.videoId;
    const prevStatus = state.gmStatus;
    const withIntro = introWanted();
    const lang = document.documentElement.lang || navigator.language;
    const question = Y.parse.buildQuestion(lang, { intro: withIntro });
    state.gmStatus = 'busy';
    updateButton();
    let result = null;
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const ans = await Y.askPanel.ask(question, { videoId, isStale: () => token !== state.token });
        if (token !== state.token) return;
        if (ans.status !== 'ok') { result = { status: ans.status, reason: ans.reason }; break; }
        const parsed = Y.parse.parseAnswer(ans.text, video() ? video().duration : NaN, { intro: withIntro });
        console.debug('[YTIS] Ответ Gemini:', ans.text, parsed);
        result = parsed;
        if (parsed.status !== 'unparsed') break; // один повторный запрос, не больше
      }
    } catch (e) {
      console.warn('[YTIS] Ошибка панели «Задать вопрос»', e);
      result = { status: 'error' };
    }
    if (token !== state.token) return;

    if (result.status === 'segments' || result.status === 'none') {
      const segments = result.status === 'segments' ? result.segments : [];
      const intro = withIntro ? result.intro : state.raw.intro;
      const introAsked = withIntro || state.introAsked;
      await send({ type: 'saveGemini', videoId, segments, intro, introAsked });
      if (token !== state.token) return;
      state.raw.gemini = segments;
      state.raw.intro = intro || null;
      state.introAsked = introAsked;
      state.gmStatus = segments.length ? 'has' : 'none';
      refreshSegments();
      if (trigger === 'button') {
        const parts = [];
        if (showGeminiAds()) {
          const shown = adSegments().filter((x) => x.source === 'gemini').length;
          if (!segments.length) parts.push('Gemini: рекламы не найдено');
          else if (!shown) parts.push('Gemini: найденная реклама уже есть в SponsorBlock');
        }
        if (withIntro) parts.push(intro ? `Вступление до ${Y.parse.formatTime(intro.end)}` : 'Вступление не найдено');
        if (parts.length) Y.ui.toast(parts.join(' · '), null, null, 3000);
      }
    } else {
      // unparsed / unavailable / error — нет данных, тихо
      state.gmStatus = prevStatus === 'none' ? 'none' : 'failed';
      render();
      if (trigger === 'button') {
        const msg = result.status === 'unavailable'
          ? 'На этом видео нет блока «Задать вопрос»'
          : 'Не удалось получить ответ Gemini';
        Y.ui.toast(msg, null, null, 3000);
      }
    }
  }

  async function maybeAutoGemini(token) {
    if (state.settings.geminiMode !== 'auto' || !geminiAllowed() || state.gmStatus !== 'untried') return;
    // ждём, пока видео загрузится и закончится реклама YouTube
    for (let i = 0; i < 60; i++) {
      if (token !== state.token) return;
      const v = video();
      if (v && v.readyState >= 1 && v.duration > 0 && !isAd()) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    await new Promise((r) => setTimeout(r, 2500)); // даём панели и метаданным прогрузиться
    if (token !== state.token || state.gmStatus !== 'untried') return;
    if (geminiEligible().ok) runGemini('auto');
  }

  // В кэше есть ответ Gemini, но без вступления, а оно теперь нужно — разрешаем спросить ещё раз.
  function markIntroUntried() {
    if (introWanted() && !state.introAsked && (state.gmStatus === 'has' || state.gmStatus === 'none')) {
      state.gmStatus = 'untried';
    }
  }

  // ---------- навигация ----------

  function reset() {
    state.token++;
    state.sbStatus = 'idle';
    state.gmStatus = 'untried';
    state.raw = { sb: [], gemini: [], intro: null };
    state.introAsked = false;
    state.segments = [];
    state.returned = new Set();
    state.suppressed = new Set();
    state.ownSeek = false;
    state.pendingUserSeek = false;
    Y.ui.clear();
    if (Y.askPanel && Y.askPanel.reset) Y.askPanel.reset();
  }

  async function onNavigate() {
    const id = currentVideoId();
    if (id === state.videoId) return;
    reset();
    state.videoId = id;
    if (!id) return;
    const token = state.token;
    state.sbStatus = 'loading';
    updateButton();

    state.settings = await Y.getSettings();
    const res = await send({ type: 'lookup', videoId: id, categories: state.settings.categories });
    if (token !== state.token) return;
    if (res.error) console.warn('[YTIS] lookup', res.error);

    state.sbStatus = 'done';
    state.raw.sb = res.sb || [];
    if (res.gemini) {
      state.raw.gemini = res.gemini.segments;
      state.raw.intro = res.gemini.intro || null;
      state.introAsked = !!res.gemini.introAsked;
      state.gmStatus = res.gemini.segments.length ? 'has' : 'none';
    }
    markIntroUntried();
    refreshSegments();
    maybeAutoGemini(token);
  }

  // ---------- подписки ----------

  document.addEventListener('yt-navigate-finish', onNavigate);
  // Медиа-события не всплывают, но проходят фазу перехвата — ловим их на document.
  document.addEventListener('timeupdate', onTimeUpdate, true);
  document.addEventListener('seeking', onSeeking, true);
  document.addEventListener('seeked', onSeeked, true);
  document.addEventListener('durationchange', onDurationChange, true);
  document.addEventListener('loadedmetadata', onDurationChange, true);

  // Реклама YouTube началась/закончилась — перерисовать (скрыть/показать отрезки).
  let adObserver = null;
  let observedPlayer = null;
  function watchPlayer() {
    const p = player();
    if (p && p !== observedPlayer) {
      observedPlayer = p;
      if (adObserver) adObserver.disconnect();
      let wasAd = isAd();
      adObserver = new MutationObserver(() => {
        const nowAd = isAd();
        if (nowAd !== wasAd) { wasAd = nowAd; render(); }
      });
      adObserver.observe(p, { attributes: true, attributeFilter: ['class'] });
    }
    if (state.videoId) {
      Y.ui.ensureBar();
      Y.ui.ensureButton();
    }
  }
  setInterval(watchPlayer, 1000);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    const prev = state.settings;
    state.settings = Y.normalizeSettings(changes.settings.newValue);
    if (prev.categories.join() !== state.settings.categories.join()) {
      state.videoId = null; // перезапросить с новыми категориями
      onNavigate();
    } else {
      markIntroUntried();
      buildSegments();
      render();
      if (prev.geminiUse !== state.settings.geminiUse || prev.geminiMode !== state.settings.geminiMode ||
          prev.geminiIntro !== state.settings.geminiIntro) {
        maybeAutoGemini(state.token);
      }
    }
  });

  onNavigate();
})(globalThis);
