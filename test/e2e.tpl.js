// Сквозной тест для Playwright MCP: всё расширение (service worker + content scripts) в изолированном мире
// с заглушкой chrome.*. Собирается: node test/build-isolated-test.js test/e2e.tpl.js <out.js>
async (page) => {
  const src = __SRC__;
  const shim = `
    globalThis.importScripts = () => {};
    const __mem = {}; const __l = { msg: null, changed: [] };
    globalThis.chrome = {
      runtime: {
        lastError: null,
        onMessage: { addListener(f) { __l.msg = f; } },
        onStartup: { addListener() {} }, onInstalled: { addListener() {} },
        sendMessage(msg, cb) {
          const p = new Promise((res) => __l.msg(JSON.parse(JSON.stringify(msg)), {}, res));
          if (cb) p.then(cb); else return p;
        },
      },
      storage: {
        local: {
          async get(k) { if (k == null) return structuredClone(__mem); const o = {}; for (const x of [].concat(k)) if (x in __mem) o[x] = structuredClone(__mem[x]); return o; },
          async set(o) { Object.assign(__mem, structuredClone(o)); },
          async remove(k) { for (const x of [].concat(k)) delete __mem[x]; },
        },
        onChanged: { addListener(f) { __l.changed.push(f); } },
      },
    };
    globalThis.__ytisMem = __mem;
  `;
  const log = [];
  let cdp, ctx;
  // Аргументы: [стартовый URL, 'gemini'] — во втором режиме SponsorBlock «пуст» (категория music_offtopic) и проверяется только Gemini.
  const ARGS = __URLS__;
  const START = ARGS[0] || 'https://www.youtube.com/watch?v=QrpGGGmIrgI';
  // 'always' — режим «Gemini всегда»: проверяется, что оба источника показываются вместе.
  // 'intro' — опция «помечать вступление»: проверяется кнопка «Перейти к сути».
  const GEMINI_ONLY = ARGS[1] === 'gemini' || ARGS[1] === 'always' || ARGS[1] === 'intro';
  const sleep = (ms) => page.waitForTimeout(ms);

  try {
  await page.goto(START);
  await sleep(3000);
  cdp = await page.context().newCDPSession(page);
  const { frameTree } = await cdp.send('Page.getFrameTree');
  ctx = (await cdp.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'ytis-e2e' })).executionContextId;
  const ev = async (expr) => {
    const r = await cdp.send('Runtime.evaluate', { contextId: ctx, expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
    return r.result.value;
  };
  await ev(shim);
  if (ARGS[1] === 'gemini') await ev("__ytisMem.settings = { categories: ['music_offtopic'] }");
  if (ARGS[1] === 'always') await ev("__ytisMem.settings = { geminiUse: 'always' }");
  if (ARGS[1] === 'intro') await ev("__ytisMem.settings = { geminiIntro: true }");
  await ev(src);
  await sleep(2500);

  const snap = () => ev(`(() => { const v = document.querySelector('#movie_player video'); const L = document.getElementById('ytis-layer');
    return { url: location.search, t: v && Math.round(v.currentTime * 10) / 10, dur: v && Math.round(v.duration), ad: document.querySelector('#movie_player').classList.contains('ad-showing'),
      layer: L ? [...L.children].map(c => c.className + ' ' + c.style.left + '/' + c.style.width) : null,
      layerParent: L && L.parentElement.className.slice(0, 40),
      btn: document.getElementById('ytis-btn') && [document.getElementById('ytis-btn').textContent, document.getElementById('ytis-btn').dataset.kind, document.getElementById('ytis-btn').parentElement.className.slice(0, 30)],
      toast: document.getElementById('ytis-toast') && document.getElementById('ytis-toast').textContent,
      skipBtn: !!document.getElementById('ytis-skip') }; })()`);

  // Ждём окончания рекламы YouTube, если есть
  for (let i = 0; i < 40; i++) { const s = await snap(); if (!s.ad && s.dur > 0) break; await sleep(1000); }
  log.push(['loaded', await snap()]);

  // 1. Видео без разметки: кнопка «AD ?» → Gemini через панель
  await ev(`document.getElementById('ytis-btn').click()`);
  await sleep(2000);
  log.push(['gemini-busy', await snap()]);
  await sleep(12000);
  log.push(['after-gemini', await snap()]);
  log.push(['cache', await ev(`JSON.stringify(globalThis.__ytisMem).slice(0, 500)`)]);

  if (ARGS[1] === 'intro') {
    // Встаём в начало вступления и играем: должна появиться кнопка «Перейти к сути».
    await ev(`(() => { const v = document.querySelector('#movie_player video'); v.muted = true; v.currentTime = 3; v.play(); })()`);
    await sleep(2500);
    log.push(['in-intro', await snap(), await ev(`(document.getElementById('ytis-skip') || {}).textContent || null`)]);
    await ev(`(() => { const b = document.getElementById('ytis-skip'); if (b) b.click(); })()`);
    await sleep(1500);
    log.push(['after-jump', await snap()]);
  }
  if (GEMINI_ONLY) { await cdp.detach(); return log; }

  // 2. SPA-переход по рекомендации (предпочтительно на видео со SponsorBlock)
  const href = await page.evaluate(() => {
    const links = [...document.querySelectorAll('ytd-watch-next-secondary-results-renderer a[href^="/watch"]')].filter((a) => a.offsetParent);
    const pref = links.find((a) => a.getAttribute('href').includes('4yyDGDfx4dA'));
    return (pref || links[0]).getAttribute('href');
  });
  await page.locator(`ytd-watch-next-secondary-results-renderer a[href="${href}"]`).first().click();
  await sleep(5000);
  for (let i = 0; i < 40; i++) { const s = await snap(); if (!s.ad && s.dur > 0) break; await sleep(1000); }
  log.push(['spa-nav', href, await snap()]);

  // 3. Автопропуск: встаём перед первым сегментом и играем
  const segStart = await ev(`(() => { const L = document.getElementById('ytis-layer'); const c = L && L.querySelector('.ytis-seg'); if (!c) return null; return parseFloat(c.style.left) / 100 * document.querySelector('#movie_player video').duration; })()`);
  if (segStart != null) {
    await ev(`(() => { const v = document.querySelector('#movie_player video'); v.muted = true; v.currentTime = ${Math.max(0, segStart - 3)}; v.play(); })()`);
    await sleep(5000);
    log.push(['autoskip', Math.round(segStart), await snap()]);
    await ev(`(() => { const b = document.querySelector('#ytis-toast button'); if (b) b.click(); })()`);
    await sleep(4000);
    log.push(['after-return', await snap()]);
    await ev(`(() => { const v = document.querySelector('#movie_player video'); v.currentTime = ${segStart + 15}; })()`);
    await sleep(3000);
    log.push(['user-seek-inside', await snap()]);
  }

  // 4. Назад — отметки Gemini из кэша, без новых запросов к SponsorBlock
  await ev(`(() => { globalThis.__fetches = 0; const of = globalThis.fetch; globalThis.fetch = (...a) => { globalThis.__fetches++; return of(...a); }; })()`);
  await page.goBack();
  await sleep(4000);
  log.push(['back', await snap(), 'fetches', await ev('globalThis.__fetches')]);

  await cdp.detach();
  } catch (e) { log.push(["ERROR", String(e).slice(0, 300)]); }
  return log;
}
