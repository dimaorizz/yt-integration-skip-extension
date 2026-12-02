// Шаблон для Playwright MCP (browser_run_code_unsafe): выполняет модуль панели в изолированном мире,
// как content script, на списке видео и сравнивает с SponsorBlock.
// Собирается скриптом test/build-isolated-test.js (подставляет исходники и список URL).
async (page) => {
  const src = __SRC__;
  // Последний аргумент 'intro' — спрашивать и про вступление.
  const args = __URLS__;
  const intro = args[args.length - 1] === 'intro';
  const urls = intro ? args.slice(0, -1) : args;
  const results = [];
  for (const url of urls) {
    await page.goto(url);
    await page.waitForTimeout(4000);
    const cdp = await page.context().newCDPSession(page);
    const { frameTree } = await cdp.send('Page.getFrameTree');
    const { executionContextId } = await cdp.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'ytis-test' });
    await cdp.send('Runtime.evaluate', { contextId: executionContextId, expression: src });
    const r = await cdp.send('Runtime.evaluate', {
      contextId: executionContextId, awaitPromise: true, returnByValue: true,
      expression: `(async () => {
        const INTRO = ${JSON.stringify(intro)};
        const q = YTIS.parse.buildQuestion(document.documentElement.lang, { intro: INTRO });
        const t0 = Date.now();
        const ans = await YTIS.askPanel.ask(q);
        const v = document.querySelector('video');
        const id = new URLSearchParams(location.search).get('v');
        let sb = null;
        try {
          const res = await fetch('https://sponsor.ajay.app/api/skipSegments?videoID=' + id + '&categories=' + encodeURIComponent('["sponsor","selfpromo"]'));
          sb = res.status === 200 ? (await res.json()).map(s => s.segment.map(Math.round)) : res.status;
        } catch (e) { sb = 'err'; }
        return { id, title: document.title.slice(0, 70), ms: Date.now() - t0, status: ans.status, reason: ans.reason,
          text: (ans.text || '').slice(0, 300),
          parsed: ans.status === 'ok' ? (() => { const p = YTIS.parse.parseAnswer(ans.text, v.duration, { intro: INTRO }); return { status: p.status, ads: p.segments.map(s => [s.start, s.end]), intro: p.intro && [p.intro.start, p.intro.end] }; })() : null,
          sb, panelClosed: document.querySelector(YTIS.SEL.panel).getAttribute('visibility').endsWith('HIDDEN'),
          hideStyleLeft: !!document.getElementById('ytis-hide-ask-panel') };
      })()`,
    });
    results.push(r.result.value || r.exceptionDetails || r);
    await cdp.detach();
  }
  return results;
}
