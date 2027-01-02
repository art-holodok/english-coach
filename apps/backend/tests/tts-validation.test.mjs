import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TTS_ERROR_TEXTS,
  TTS_SPEED_MAX,
  TTS_SPEED_MIN,
  TTS_SPEED_STEP,
  TTS_TEXT_MAX,
  isValidTtsSpeed,
  normalizeTtsSpeed,
  ttsSpeedMessage,
} from '../src/speech/tts.validation.ts';

/**
 * Unit-тесты валидации скорости/текста озвучки (задача 12.2) — та же чистая
 * функция, которую используют DTO `POST /api/speech/tts` и
 * `PATCH /api/settings` (`speech.ttsSpeed`), поэтому правила совпадают.
 */

test('скорость 0.7..1.3 с шагом 0.05: допустимы все 13 значений', () => {
  assert.equal(TTS_SPEED_MIN, 0.7);
  assert.equal(TTS_SPEED_MAX, 1.3);
  assert.equal(TTS_SPEED_STEP, 0.05);

  for (let cents = 70; cents <= 130; cents += 5) {
    const value = cents / 100;
    assert.equal(isValidTtsSpeed(value), true, `${value} должна быть допустима`);
    assert.equal(normalizeTtsSpeed(value), value);
  }
  // Плавающая точка: 1.05 * 100 !== 105.00000000000001 ровно.
  assert.equal(isValidTtsSpeed(1.05), true);
  assert.equal(isValidTtsSpeed(1.15), true);
});

test('скорость вне границ, не кратная 0.05 и не число — отклоняется', () => {
  for (const bad of [
    0.69,
    0.7 - 0.001,
    1.3 + 0.001,
    1.35,
    0.72,
    0.73,
    1.03,
    1.07,
    0,
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    '1.0',
    null,
    undefined,
  ]) {
    assert.equal(isValidTtsSpeed(bad), false, `${String(bad)} должна отклоняться`);
    assert.equal(normalizeTtsSpeed(bad), 1, 'битое значение настроек → дефолт 1.0');
  }
});

test('тексты ошибок русские и объясняют причину', () => {
  assert.equal(TTS_ERROR_TEXTS.disabled, 'Озвучка недоступна');
  assert.match(TTS_ERROR_TEXTS.empty, /[А-Яа-яЁё]/);
  assert.match(TTS_ERROR_TEXTS.tooLong, new RegExp(String(TTS_TEXT_MAX)));
  assert.match(TTS_ERROR_TEXTS.failed, /[А-Яа-яЁё]/);
  assert.match(TTS_ERROR_TEXTS.timeout, /[А-Яа-яЁё]/);

  assert.match(ttsSpeedMessage(0.5), /от 0\.7 до 1\.3/);
  assert.match(ttsSpeedMessage(1.4), /от 0\.7 до 1\.3/);
  assert.match(ttsSpeedMessage(0.72), /кратна 0\.05/);
  assert.match(ttsSpeedMessage('fast'), /[А-Яа-яЁё]/);
  assert.equal(TTS_TEXT_MAX, 2000);
});
