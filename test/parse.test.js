// Запуск: node --test test/
const test = require('node:test');
const assert = require('node:assert');
const { parseAnswer, secondsFromHref, formatTime } = require('../content/parse.js');

test('диапазоны ММ:СС-ММ:СС', () => {
  const r = parseAnswer('01:20-02:45 NordVPN\n10:00-10:40 Skillbox', 900);
  assert.equal(r.status, 'segments');
  assert.deepEqual(r.segments.map((s) => [s.start, s.end, s.label]), [
    [80, 165, 'NordVPN'],
    [600, 640, 'Skillbox'],
  ]);
});

test('Ч:ММ:СС и тире разных видов', () => {
  const r = parseAnswer('• 1:02:03 – 1:03:00 — Squarespace', 4000);
  assert.deepEqual(r.segments.map((s) => [s.start, s.end]), [[3723, 3780]]);
});

test('НЕТ / NO', () => {
  assert.equal(parseAnswer('НЕТ', 600).status, 'none');
  assert.equal(parseAnswer('No.', 600).status, 'none');
  assert.equal(parseAnswer('В этом видео рекламы нет.', 600).status, 'none');
  assert.equal(parseAnswer("This video doesn't contain any sponsored segments.", 600).status, 'none');
});

test('мусор — unparsed', () => {
  assert.equal(parseAnswer('Видео рассказывает о путешествии в Японию.', 600).status, 'unparsed');
  assert.equal(parseAnswer('', 600).status, 'unparsed');
});

test('проверки: начало < конца, конец ≤ длительности, 5 с … 10 мин', () => {
  const r = parseAnswer([
    '2:00-1:00 обратный',
    '0:10-0:12 короткий',
    '0:00-15:00 длинный',
    '9:00-12:00 за концом',
    '3:00-3:30 норм',
  ].join('\n'), 600);
  assert.deepEqual(r.segments.map((s) => [s.start, s.end]), [[180, 210]]);
});

test('все сегменты отброшены — unparsed', () => {
  assert.equal(parseAnswer('0:10-0:12 Brand', 600).status, 'unparsed');
});

test('пересечения объединяются', () => {
  const r = parseAnswer('1:00-2:00 A\n1:30-2:30 B\n5:00-5:30 C', 600);
  assert.deepEqual(r.segments.map((s) => [s.start, s.end, s.label]), [[60, 150, 'A, B'], [300, 330, 'C']]);
});

test('только начало — точка', () => {
  const r = parseAnswer('Реклама начинается на 4:15 (Яндекс Плюс)', 600);
  assert.equal(r.status, 'segments');
  assert.deepEqual(r.segments.map((s) => [s.start, s.end]), [[255, null]]);
});

test('не путает с числами вроде 2024 или 3:1', () => {
  const r = parseAnswer('В 2024 году счёт 3:1. 1:00-1:40 Brand', 600);
  assert.deepEqual(r.segments.map((s) => [s.start, s.end]), [[60, 100]]);
});

test('ссылки на время', () => {
  assert.equal(secondsFromHref('/watch?v=abc&t=125s'), 125);
  assert.equal(secondsFromHref('https://www.youtube.com/watch?v=abc&t=1m5s'), 65);
  assert.equal(secondsFromHref('/watch?v=abc'), null);
  assert.equal(formatTime(3725), '1:02:05');
  assert.equal(formatTime(65), '1:05');
});

// ---------- вступление ----------
const { buildQuestion } = require('../content/parse.js');

test('вопрос: язык и вариант со вступлением', () => {
  assert.match(buildQuestion('ru-RU'), /ответь одним словом: НЕТ\.$/);
  assert.match(buildQuestion('ru-RU', { intro: true }), /ВСТУПЛЕНИЕ ММ:СС-ММ:СС$/);
  assert.match(buildQuestion('en-US', { intro: true }), /INTRO MM:SS-MM:SS$/);
  assert.match(buildQuestion('uk'), /^Есть ли/);
});

test('реклама + вступление', () => {
  const r = parseAnswer('06:13-06:56 — Avito\nВСТУПЛЕНИЕ 00:00-01:20', 1092, { intro: true });
  assert.equal(r.status, 'segments');
  assert.deepEqual(r.segments.map((s) => [s.start, s.end]), [[373, 416]]);
  assert.deepEqual(r.intro, { start: 0, end: 80 });
});

test('НЕТ + вступление → none с вступлением', () => {
  const r = parseAnswer('НЕТ\nВСТУПЛЕНИЕ: 00:00-00:45', 600, { intro: true });
  assert.equal(r.status, 'none');
  assert.deepEqual(r.intro, { start: 0, end: 45 });
});

test('вступление без рекламы и без НЕТ — ответ по формату, рекламы нет', () => {
  const r = parseAnswer('**INTRO** 0:00 - 1:05', 600, { intro: true });
  assert.equal(r.status, 'none');
  assert.deepEqual(r.intro, { start: 0, end: 65 });
});

test('вступление: только конец, сдвиг начала к нулю, проверки', () => {
  assert.deepEqual(parseAnswer('НЕТ\nВступление 1:30', 600, { intro: true }).intro, { start: 0, end: 90 });
  assert.deepEqual(parseAnswer('НЕТ\nВСТУПЛЕНИЕ 00:10-01:00', 600, { intro: true }).intro, { start: 0, end: 60 });
  assert.equal(parseAnswer('НЕТ\nВСТУПЛЕНИЕ 02:00-03:00', 600, { intro: true }).intro, null, 'начинается не с начала');
  assert.equal(parseAnswer('НЕТ\nВСТУПЛЕНИЕ 00:00-00:03', 600, { intro: true }).intro, null, 'короче 5 с');
  assert.equal(parseAnswer('НЕТ\nВСТУПЛЕНИЕ 00:00-06:00', 600, { intro: true }).intro, null, 'больше половины видео');
});

test('строка вступления не считается рекламой, а без опции — считается', () => {
  const text = '01:00-02:00 Brand\nВСТУПЛЕНИЕ 00:00-00:40';
  assert.deepEqual(parseAnswer(text, 600, { intro: true }).segments.map((s) => [s.start, s.end]), [[60, 120]]);
  assert.equal(parseAnswer(text, 600).segments.length, 2);
  assert.equal(parseAnswer(text, 600).intro, null);
});
