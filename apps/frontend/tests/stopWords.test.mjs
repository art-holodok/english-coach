import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STOP_WORDS_DEFAULT,
  STOP_WORDS_MAX,
  STOP_WORD_MAX_LENGTH,
  findStopPhrase,
  formatStopWordsText,
  hasStopPhrase,
  normalizeSpeechText,
  normalizeStopWord,
  normalizeStopWords,
  parseStopWordsText,
  removeStopPhrases,
  stopWordsError,
} from '../app/utils/speech.ts';

/**
 * Unit-тесты стоп-слов голосового режима (задача 12.3, D24): регистр,
 * пунктуация, границы слов, ru/en, многословные фразы, вырезание фразы и
 * валидация списка (та же, что на сервере).
 */

const LIST = [...STOP_WORDS_DEFAULT];

test('дефолтный список и валидация: ≤20 фраз, каждая ≤40 символов, пустой список допустим', () => {
  assert.equal(STOP_WORDS_MAX, 20);
  assert.equal(STOP_WORD_MAX_LENGTH, 40);
  assert.deepEqual(LIST, [
    'stop',
    'done',
    "that's all",
    'finished',
    'стоп',
    'готово',
    'хватит',
    'всё',
  ]);
  assert.equal(stopWordsError([]), null);
  assert.equal(stopWordsError(LIST), null);

  const twenty = Array.from({ length: 20 }, (_, i) => `phrase ${i}`);
  assert.equal(stopWordsError(twenty), null);
  assert.match(stopWordsError([...twenty, 'extra']), /20/);

  const forty = 'a'.repeat(40);
  assert.equal(stopWordsError([forty]), null);
  assert.match(stopWordsError(['a'.repeat(41)]), /40/);

  assert.match(stopWordsError('stop, done'), /списком/);
  assert.match(stopWordsError(['']), /пустая/i);
  assert.match(stopWordsError(['stop', 42]), /текстом/);
});

test('нормализация текста и списка: регистр, ё/е, пунктуация, пробелы', () => {
  assert.equal(normalizeSpeechText("  That’s   ALL!!!  "), "that's all");
  assert.equal(normalizeSpeechText('Всё, готово!'), 'все готово');
  assert.equal(normalizeStopWord('  that\'s   all  '), "that's all");
  assert.equal(normalizeStopWord(null), '');

  assert.deepEqual(normalizeStopWords(['  stop ', "that's   all"]), ['stop', "that's all"]);
  assert.deepEqual(normalizeStopWords(undefined), LIST);
  assert.deepEqual(normalizeStopWords(['a'.repeat(41)]), LIST);
  assert.deepEqual(normalizeStopWords([]), []);

  assert.deepEqual(parseStopWordsText(" stop, done,\nthat's all,  "), ['stop', 'done', "that's all"]);
  assert.equal(formatStopWordsText(['stop', 'done']), 'stop, done');
});

test('поиск стоп-фразы: регистр и пунктуация не важны', () => {
  assert.ok(findStopPhrase('Please STOP!', LIST));
  assert.equal(findStopPhrase('Please STOP!', LIST).phrase, 'stop');
  assert.ok(findStopPhrase('Okay, DONE.', LIST));
  assert.ok(findStopPhrase('That’s all.', LIST), 'фигурный апостроф');
  assert.ok(findStopPhrase('That\'s all!', LIST));
  assert.ok(findStopPhrase('Я закончил, ФИНИШ? Нет — finished!', LIST));
  assert.ok(findStopPhrase('ХВАТИТ!!!', LIST));
  assert.ok(findStopPhrase('Ну всё.', LIST), 'русское всё в нижнем регистре');
  assert.ok(findStopPhrase('Ну ВСЕ!', LIST), 'ё и е считаются одной буквой');
  assert.ok(findStopPhrase('Готово, спасибо', LIST));
});

test('границы слов: подстроки не срабатывают', () => {
  assert.equal(hasStopPhrase('nonstop', LIST), false);
  assert.equal(hasStopPhrase('I am stopping here', LIST), false);
  assert.equal(hasStopPhrase('stopwatch', LIST), false);
  assert.equal(hasStopPhrase('donee', LIST), false);
  assert.equal(hasStopPhrase('unfinished', LIST), false);
  assert.equal(hasStopPhrase('готовность', LIST), false);
  assert.equal(hasStopPhrase('всё-таки', LIST), false, 'дефисное слово — не стоп-фраза');
  assert.equal(hasStopPhrase('Nothing to see here', LIST), false);
});

test('многословные фразы: that\'s all в любом месте и с пунктуацией', () => {
  const match = findStopPhrase('Well, that\'s all folks!', LIST);
  assert.ok(match);
  assert.equal(match.phrase, "that's all");
  assert.equal('Well, that\'s all folks!'.slice(match.index, match.end), "that's all");

  assert.ok(findStopPhrase('That’s, all.', LIST), 'пунктуация между словами фразы');
  assert.equal(findStopPhrase('That\'s alligator', LIST), null, 'граница второго слова');
  assert.equal(findStopPhrase('that all', LIST), null, 'апостроф обязателен');

  const custom = ['thank you very much'];
  assert.ok(findStopPhrase('Well, thank you very much!', custom));
  assert.equal(hasStopPhrase('thank you', custom), false);
});

test('вырезание фразы: в конце, в начале, в середине, несколько фраз', () => {
  assert.equal(removeStopPhrases("I like apples, that's all.", LIST), 'I like apples');
  assert.equal(removeStopPhrases('Stop. I want to talk', LIST), 'I want to talk');
  assert.equal(removeStopPhrases('Хватит! Давай дальше', LIST), 'Давай дальше');
  assert.equal(removeStopPhrases('Okay, done', LIST), 'Okay');
  assert.equal(removeStopPhrases('Okay, done.', LIST), 'Okay');
  assert.equal(removeStopPhrases('Well, that\'s all folks!', LIST), 'Well, folks!');
  assert.equal(removeStopPhrases('Всё.', LIST), '');
  assert.equal(removeStopPhrases('Скажи это ещё раз, стоп, и всё', LIST), 'Скажи это ещё раз, и');
  assert.equal(removeStopPhrases('Nothing to remove here', LIST), 'Nothing to remove here');
  assert.equal(removeStopPhrases('Done done done', LIST), '');
  assert.equal(removeStopPhrases('  stop  ', []), 'stop', 'пустой список — текст не меняется');
});

test('разные языки и пользовательский список', () => {
  const custom = ['окей', 'enough', 'all right'];
  assert.ok(findStopPhrase('Ладно, ОКЕЙ!', custom));
  assert.ok(findStopPhrase('That is enough for today.', custom));
  assert.ok(findStopPhrase('All right, let us go on.', custom));
  assert.equal(removeStopPhrases('That is enough for today.', custom), 'That is for today.');
  assert.equal(removeStopPhrases('All right, let us go on.', custom), 'let us go on.');
  assert.equal(hasStopPhrase('Enough is enough', custom), true);
});
