// Отрисовка: слой отрезков на прогресс-баре, плашка «Вернуть», кнопка «Пропустить», кнопка расширения.
(function (root) {
  const Y = root.YTIS;
  const LAYER_ID = 'ytis-layer';
  const TOAST_ID = 'ytis-toast';
  const SKIP_ID = 'ytis-skip';
  const BTN_ID = 'ytis-btn';

  const player = () => document.querySelector('#movie_player');

  function progressBar() {
    const p = player();
    return p && (p.querySelector('.ytp-progress-bar') || p.querySelector('.ytp-progress-bar-container'));
  }

  let lastRender = { segments: [], duration: 0, hidden: false };

  function renderBar(segments, duration, hidden) {
    lastRender = { segments, duration, hidden };
    const bar = progressBar();
    let layer = document.getElementById(LAYER_ID);
    if (!bar) { if (layer) layer.remove(); return; }
    if (!layer || layer.parentElement !== bar) {
      if (layer) layer.remove();
      layer = document.createElement('div');
      layer.id = LAYER_ID;
      bar.appendChild(layer);
    }
    layer.textContent = '';
    layer.style.display = hidden ? 'none' : '';
    if (hidden || !(duration > 0) || !Number.isFinite(duration)) return;
    for (const s of segments) {
      const el = document.createElement('div');
      const left = Math.max(0, Math.min(100, (s.start / duration) * 100));
      el.style.left = left + '%';
      if (s.end == null) {
        el.className = `ytis-point ${srcClass(s)}`;
      } else {
        const right = Math.max(0, Math.min(100, (s.end / duration) * 100));
        el.className = `ytis-seg ${srcClass(s)}`;
        el.style.width = Math.max(0.2, right - left) + '%';
      }
      el.title = segmentTitle(s);
      layer.appendChild(el);
    }
  }

  const srcClass = (s) => (s.kind === 'intro' ? 'ytis-src-intro' : `ytis-src-${s.source}`);

  function segmentTitle(s) {
    const src = s.source === 'sb' ? 'SponsorBlock' : 'Gemini';
    const time = s.end == null ? Y.parse.formatTime(s.start) : `${Y.parse.formatTime(s.start)}–${Y.parse.formatTime(s.end)}`;
    if (s.kind === 'intro') return `${src}: вступление ${time}`;
    return `${src}: ${time}${s.label ? ' · ' + s.label : s.category ? ' · ' + s.category : ''}`;
  }

  // Слой может быть удалён при перерисовке плеера — восстанавливаем.
  function ensureBar() {
    const layer = document.getElementById(LAYER_ID);
    const bar = progressBar();
    if (bar && (!layer || layer.parentElement !== bar) && lastRender.segments.length) {
      renderBar(lastRender.segments, lastRender.duration, lastRender.hidden);
    }
  }

  let toastTimer = null;
  function toast(text, actionLabel, onAction, ms = 6000) {
    const p = player();
    if (!p) return;
    hideToast();
    const el = document.createElement('div');
    el.id = TOAST_ID;
    const span = document.createElement('span');
    span.textContent = text;
    el.appendChild(span);
    if (actionLabel) {
      const b = document.createElement('button');
      b.textContent = actionLabel;
      b.addEventListener('click', (e) => { e.stopPropagation(); hideToast(); onAction && onAction(); });
      el.appendChild(b);
    }
    el.addEventListener('click', (e) => e.stopPropagation());
    p.appendChild(el);
    toastTimer = setTimeout(hideToast, ms);
  }
  function hideToast() {
    clearTimeout(toastTimer);
    const el = document.getElementById(TOAST_ID);
    if (el) el.remove();
  }

  let skipFor = null;
  function showSkipButton(segment, onSkip) {
    const p = player();
    let el = document.getElementById(SKIP_ID);
    if (!segment || !p) { if (el) el.remove(); skipFor = null; return; }
    if (el && skipFor === segment.id) return;
    if (el) el.remove();
    el = document.createElement('button');
    el.id = SKIP_ID;
    el.className = srcClass(segment);
    el.textContent = segment.kind === 'intro' ? 'Перейти к сути ⏭' : 'Пропустить интеграцию ⏭';
    el.title = segmentTitle(segment);
    el.addEventListener('click', (e) => { e.stopPropagation(); onSkip(segment); });
    p.appendChild(el);
    skipFor = segment.id;
  }

  // Кнопка расширения в правой части панели управления плеера.
  let btnHandler = null;
  let btnState = { label: '', title: '', kind: 'idle' };
  function setButton(state, onClick) {
    btnState = { ...btnState, ...state };
    if (onClick !== undefined) btnHandler = onClick;
    ensureButton();
  }
  function ensureButton() {
    const p = player();
    if (!p) return;
    let el = document.getElementById(BTN_ID);
    if (!el || !p.contains(el)) {
      if (el) el.remove();
      el = document.createElement('button');
      el.id = BTN_ID;
      el.className = 'ytp-button';
      el.addEventListener('click', (e) => { e.stopPropagation(); btnHandler && btnHandler(); });
      const right = p.querySelector('.ytp-right-controls');
      if (right) right.prepend(el);
      else { el.classList.add('ytis-floating'); p.appendChild(el); }
    }
    el.dataset.kind = btnState.kind;
    el.textContent = btnState.label || 'AD';
    el.title = btnState.title || '';
    el.setAttribute('aria-label', btnState.title || 'YT Integration Skipper');
  }

  function clear() {
    lastRender = { segments: [], duration: 0, hidden: false };
    const layer = document.getElementById(LAYER_ID);
    if (layer) layer.remove();
    hideToast();
    showSkipButton(null);
  }

  Y.ui = { renderBar, ensureBar, toast, hideToast, showSkipButton, setButton, ensureButton, clear };
})(globalThis);
