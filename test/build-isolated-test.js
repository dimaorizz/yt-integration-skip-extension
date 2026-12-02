// Сборка тестов для Playwright MCP (browser_run_code_unsafe { filename: <out.js> }).
//   node test/build-isolated-test.js test/isolated-world.tpl.js <out.js> <url> [url...]  — только панель «Задать вопрос»
//   node test/build-isolated-test.js test/e2e.tpl.js <out.js>                          — всё расширение с заглушкой chrome.*
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const [tplPath, out, ...urls] = process.argv.slice(2);
const isE2E = path.basename(tplPath).startsWith('e2e');
const files = isE2E
  ? ['common/settings.js', 'background/service-worker.js', 'content/selectors.js', 'content/parse.js',
     'content/ask-panel.js', 'content/ui.js', 'content/main.js']
  : ['content/selectors.js', 'content/parse.js', 'content/ask-panel.js'];
let src = files.map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n;\n');
if (isE2E) {
  // В изолированном мире каждый файл расширения живёт в своей области — заворачиваем в блоки,
  // а CSS подключаем тегом <style>.
  const css = fs.readFileSync(path.join(root, 'content/content.css'), 'utf8');
  src = files.map((f) => `{\n${fs.readFileSync(path.join(root, f), 'utf8')}\n}`).join('\n') +
    `\n;{ const st = document.createElement('style'); st.textContent = ${JSON.stringify(css)}; document.head.appendChild(st); }`;
}
const tpl = fs.readFileSync(path.resolve(tplPath), 'utf8');
fs.writeFileSync(out, tpl.replace('__SRC__', () => JSON.stringify(src)).replace('__URLS__', () => JSON.stringify(urls)));
