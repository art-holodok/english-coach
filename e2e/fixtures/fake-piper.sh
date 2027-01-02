#!/bin/sh
# fake-piper.sh — заглушка Piper для e2e озвучки (задача 12.2, D24).
#
# Зачем: живой Piper (120 МБ модели, ~2-3 с на фразу) в e2e не нужен и
# недетерминирован. Заглушка разбирает те же аргументы, что шлёт TtsService
# (-m/-c/-i/-f/--length-scale), пишет валидный RIFF/WAV 22050 Гц mono 16 бит
# (0.10 с тишины) и считает вызовы в файлах состояния.
#
# Состояние (каталог E2E_FAKE_PIPER_STATE_DIR, по умолчанию /tmp/ec-fake-piper):
#   mode        — ok (дефолт) | fail (выход 1, файл не пишется) | slow (спит 30 с → таймаут)
#   count       — сколько раз запускали (растёт на каждый вызов)
#   last-input  — текст последнего запроса (файл -i)
#   last-scale  — --length-scale последнего вызова
#
# Устройство: spec `e2e/tests/tts.spec.ts` пишет mode и читает count; backend
# направляется на заглушку через PIPER_BIN в apps/backend/.env.local
# (docs/areas/speech.md).

set -u

STATE_DIR="${E2E_FAKE_PIPER_STATE_DIR:-/tmp/ec-fake-piper}"
mkdir -p "$STATE_DIR" 2>/dev/null || true

in=""
out=""
scale=""

while [ $# -gt 0 ]; do
  case "$1" in
    -i|--input-file|--input_file)
      in="${2:-}"
      shift 2
      ;;
    -f|--output-file|--output_file)
      out="${2:-}"
      shift 2
      ;;
    --length-scale|--length_scale)
      scale="${2:-}"
      shift 2
      ;;
    -m|--model|-c|--config)
      shift 2
      ;;
    *)
      shift
      ;;
  esac
done

mode="ok"
if [ -f "$STATE_DIR/mode" ]; then
  mode="$(cat "$STATE_DIR/mode" 2>/dev/null || echo ok)"
fi

count=0
if [ -f "$STATE_DIR/count" ]; then
  count="$(cat "$STATE_DIR/count" 2>/dev/null || echo 0)"
fi
case "$count" in
  ''|*[!0-9]*) count=0 ;;
esac
count=$((count + 1))
printf '%s\n' "$count" > "$STATE_DIR/count"

if [ -n "$scale" ]; then
  printf '%s\n' "$scale" > "$STATE_DIR/last-scale"
fi
if [ -n "$in" ] && [ -f "$in" ]; then
  cat "$in" > "$STATE_DIR/last-input"
fi

case "$mode" in
  fail)
    echo "fake-piper: принудительная ошибка (mode=fail)" >&2
    exit 1
    ;;
  slow)
    i=0
    while [ "$i" -lt 30 ]; do
      sleep 1
      i=$((i + 1))
    done
    ;;
esac

if [ -z "$out" ]; then
  echo "fake-piper: не передан -f" >&2
  exit 2
fi

# RIFF/WAVE, PCM 16-bit mono 22050 Hz, 0.10 c данных (2205 сэмплов = 4410 байт).
# Заголовок записан восьмеричными escape-последовательностями (переносимо в dash).
printf '\122\111\106\106\136\021\000\000\127\101\126\105\146\155\164\040\020\000\000\000\001\000\001\000\042\126\000\000\104\254\000\000\002\000\020\000\144\141\164\141\072\021\000\000' > "$out" || exit 3
dd if=/dev/zero bs=4410 count=1 2>/dev/null >> "$out" || exit 4

exit 0
