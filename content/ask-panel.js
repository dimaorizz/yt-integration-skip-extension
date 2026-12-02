// Автоматизация панели «Задать вопрос». Поведение описано в docs/ask-panel-notes.md, селекторы — в selectors.js.
// Любая ошибка здесь возвращается как статус и не ломает часть со SponsorBlock.
(function (root) {
  const Y = root.YTIS;
  const S = () => Y.SEL;
  const HIDE_STYLE_ID = 'ytis-hide-ask-panel';

  const ENTRY_WAIT_MS = 8000;
  const OPEN_WAIT_MS = 4000;
  const SEND_CONFIRM_MS = 2500;
  const ANSWER_TIMEOUT_MS = 45000;
  const STABLE_MS = 1500;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let running = false;

  async function waitFor(fn, timeout, isStale, step = 150) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (isStale && isStale()) return null;
      const v = fn();
      if (v) return v;
      await sleep(step);
    }
    return null;
  }

  function findEntry() {
    const all = [...document.querySelectorAll(S().entryButton)];
    const list = all.length ? all : [...document.querySelectorAll(S().entryButtonFallback)];
    return list.find((b) => b.offsetParent !== null) || list[0] || null;
  }

  const panel = () => document.querySelector(S().panel);
  const isExpanded = (p) => p && p.getAttribute(S().panelVisibilityAttr) === S().panelExpanded;

  function hidePanel(on) {
    let st = document.getElementById(HIDE_STYLE_ID);
    if (on && !st) {
      st = document.createElement('style');
      st.id = HIDE_STYLE_ID;
      st.textContent = `${S().panel}{position:fixed!important;left:-10000px!important;top:0!important;` +
        `opacity:0!important;pointer-events:none!important}`;
      (document.head || document.documentElement).appendChild(st);
    } else if (!on && st) {
      st.remove();
    }
  }

  function sendQuestion(ta, text) {
    ta.focus({ preventScroll: true });
    ta.value = text;
    ta.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    // Кнопка «Отправить» остаётся disabled — отправляем через Enter.
    const o = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    ta.dispatchEvent(new KeyboardEvent('keydown', o));
    ta.dispatchEvent(new KeyboardEvent('keypress', o));
    ta.dispatchEvent(new KeyboardEvent('keyup', o));
  }

  // Текст ответа; ссылки-таймкоды, чей текст не похож на время, заменяются временем из data-time/href.
  function extractText(md) {
    const clone = md.cloneNode(true);
    for (const a of clone.querySelectorAll(S().timestampLink)) {
      if (/\d:\d\d/.test(a.textContent)) continue;
      const sec = a.dataset.time != null ? +a.dataset.time : Y.parse.secondsFromHref(a.getAttribute('href'));
      if (Number.isFinite(sec)) a.textContent = Y.parse.formatTime(sec);
    }
    // innerText у отсоединённого узла не учитывает разметку блоков — расставим переводы строк сами.
    for (const el of clone.querySelectorAll('p, li, br, div, h1, h2, h3, h4')) {
      el.insertAdjacentText(el.tagName === 'BR' ? 'afterend' : 'beforeend', '\n');
    }
    return clone.textContent.replace(/\n{2,}/g, '\n').trim();
  }

  async function waitAnswer(p, n0, isStale) {
    const t0 = Date.now();
    let lastLen = -1;
    let stableSince = Date.now();
    while (Date.now() - t0 < ANSWER_TIMEOUT_MS) {
      if (isStale()) return null;
      await sleep(250);
      const mds = p.querySelectorAll(S().answer);
      if (mds.length <= n0) continue;
      const md = mds[mds.length - 1];
      const len = md.textContent.length;
      if (len !== lastLen) { lastLen = len; stableSince = Date.now(); }
      const busy = !!p.querySelector(S().busy);
      if (!busy && len > 0 && Date.now() - stableSince >= STABLE_MS) return md;
    }
    return null;
  }

  /**
   * @returns {Promise<{status:'ok', text:string} | {status:'unavailable'|'error'|'stale', reason?:string}>}
   */
  async function ask(question, { isStale = () => false } = {}) {
    if (running) return { status: 'error', reason: 'already running' };
    running = true;
    const prevFocus = document.activeElement;
    let p = null;
    let wasOpen = false;
    let ta = null;
    try {
      const entry = await waitFor(findEntry, ENTRY_WAIT_MS, isStale, 250);
      if (isStale()) return { status: 'stale' };
      if (!entry) return { status: 'unavailable', reason: 'no entry button' };

      p = panel();
      wasOpen = isExpanded(p);
      if (wasOpen) {
        // Панель открыта пользователем: не трогаем его ввод и не мешаем идущему ответу.
        const userTa = p.querySelector(S().input);
        if (userTa && userTa.value.trim()) return { status: 'error', reason: 'user is typing' };
        if (p.querySelector(S().busy)) return { status: 'error', reason: 'panel busy' };
      } else {
        hidePanel(true);
        entry.click();
        p = await waitFor(() => { const x = panel(); return isExpanded(x) ? x : null; }, OPEN_WAIT_MS, isStale);
        if (!p) return { status: isStale() ? 'stale' : 'unavailable', reason: 'panel did not open' };
      }

      ta = await waitFor(() => p.querySelector(S().input), 3000, isStale);
      if (!ta) return { status: 'unavailable', reason: 'no input' };
      await sleep(300);

      const n0 = p.querySelectorAll(S().answer).length;
      sendQuestion(ta, question);
      const sent = await waitFor(() => ta.value === '', SEND_CONFIRM_MS, isStale, 100);
      if (!sent) {
        if (ta.value === question) ta.value = '';
        return { status: isStale() ? 'stale' : 'error', reason: 'question not sent' };
      }

      const md = await waitAnswer(p, n0, isStale);
      if (isStale()) return { status: 'stale' };
      if (!md) return { status: 'error', reason: 'answer timeout' };
      return { status: 'ok', text: extractText(md) };
    } catch (e) {
      return { status: 'error', reason: String(e && e.message || e) };
    } finally {
      try {
        if (ta && document.activeElement === ta) ta.blur();
        if (p && !wasOpen && isExpanded(p)) {
          const close = p.querySelector(S().closeButton);
          if (close) close.click();
          await sleep(300);
        }
        if (prevFocus && prevFocus !== document.body && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
          prevFocus.focus({ preventScroll: true });
        }
      } catch { /* ignore */ }
      hidePanel(false);
      running = false;
    }
  }

  function reset() {
    // Состояние живёт только внутри ask(); стиль скрытия убираем на всякий случай.
    if (!running) hidePanel(false);
  }

  Y.askPanel = { ask, reset, _extractText: extractText };
})(globalThis);
