import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STOP_WORDS_DEFAULT,
  STOP_WORDS_MAX,
  STOP_WORD_MAX_LENGTH,
  isValidStopWords,
  normalizeStopWord,
  normalizeStopWords,
  stopWordsError,
} from '../src/speech/stop-words.validation.ts';

/**
 * Unit-тесты валидации стоп-слов голосового режима (задача 12.3, D24) — та же
 * чистая функция, которую используют DTO `PATCH /api/settings`
 * (`speech.stopWords`) и сервис настроек.
 */

test('дефолтный список: 8 фраз, русские и английские, многословная that\'s all', () => {
  assert.equal(STOP_WORDS_MAX, 20);
  assert.equal(STOP_WORD_MAX_LENGTH, 40);
  assert.deepEqual([...STOP_WORDS_DEFAULT], [
    'stop',
    'done',
    "that's all",
    'finished',
    'стоп',
    'готово',
    'хватит',
    'всё',
  ]);
  assert.equal(isValidStopWords([...STOP_WORDS_DEFAULT]), true);
  assert.deepEqual(normalizeStopWords(undefined), [...STOP_WORDS_DEFAULT]);
  assert.deepEqual(normalizeStopWords(null), [...STOP_WORDS_DEFAULT]);
});

test('валидные списки: пустой, ровно 20 фраз, фраза ровно 40 символов', () => {
  assert.equal(isValidStopWords([]), true, 'пустой список — «стоп-слов нет»');
  assert.deepEqual(normalizeStopWords([]), []);

  const twenty = Array.from({ length: 20 }, (_, i) => `phrase ${i + 1}`);
  assert.equal(isValidStopWords(twenty), true);
  assert.equal(normalizeStopWords(twenty).length, 20);

  const forty = 'a'.repeat(40);
  assert.equal(isValidStopWords([forty]), true);

  // Пробелы по краям не считаются длиной: нормализованная фраза ≤ 40.
  assert.equal(isValidStopWords([`  ${forty}  `]), true);
  assert.deepEqual(normalizeStopWords([`  stop   now  `]), ['stop now']);
});

test('невалидные списки: не массив, больше 20 фраз, пустая фраза, длиннее 40, не строка', () => {
  const many = Array.from({ length: 21 }, (_, i) => `p${i}`);
  assert.match(stopWordsError(many), /20/);
  assert.equal(isValidStopWords(many), false);

  assert.match(stopWordsError('stop, done'), /массивом/);
  assert.match(stopWordsError(null), /массивом/);
  assert.match(stopWordsError({ 0: 'stop' }), /массивом/);

  assert.match(stopWordsError(['stop', '']), /пустая фраза/);
  assert.match(stopWordsError(['stop', '   ']), /пустая фраза/);

  assert.match(stopWordsError(['a'.repeat(41)]), /40/);
  assert.match(stopWordsError(['stop', 42]), /строкой/);

  assert.equal(stopWordsError(['stop', 42]), 'stopWords: каждая фраза должна быть строкой');
});

test('нормализация: обрезка и схлопывание пробелов, битое значение → дефолт', () => {
  assert.equal(normalizeStopWord('  that\'s   all  '), "that's all");
  assert.equal(normalizeStopWord(null), '');
  assert.equal(normalizeStopWord(42), '');

  assert.deepEqual(normalizeStopWords(['  stop  ', "that's   all"]), ['stop', "that's all"]);
  assert.deepEqual(normalizeStopWords('bad'), [...STOP_WORDS_DEFAULT]);
  assert.deepEqual(normalizeStopWords(['a'.repeat(41)]), [...STOP_WORDS_DEFAULT]);
});

test('русские тексты ошибок и валидация через isValidStopWords', () => {
  assert.match(stopWordsMessageOrError(['a'.repeat(41)]), /[А-Яа-яЁё]/);
  assert.match(stopWordsMessageOrError(null), /[А-Яа-яЁё]/);
  assert.equal(isValidStopWords(['stop']), true);
  assert.equal(isValidStopWords(['stop', null]), false);
});

function stopWordsMessageOrError(value) {
  const message = stopWordsError(value);
  assert.ok(message, 'ожидалась ошибка');
  return message;
}
