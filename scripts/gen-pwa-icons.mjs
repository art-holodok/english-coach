#!/usr/bin/env node
/**
 * gen-pwa-icons.mjs — генерация PNG-иконок для PWA без внешних зависимостей.
 *
 * Зачем: манифесту установки на Android/iOS нужны растровые иконки 192/512 px
 * (по спецификации — PNG). В репозитории нет sharp/imagemagick, поэтому рисуем
 * сами: те же формы, что в public/favicon.svg (скруглённый квадрат + три линии),
 * через SDF-функции и суперсэмплинг 3×3 (сглаживание), и пишем PNG вручную
 * (IHDR + IDAT(zlib) + IEND).
 *
 * Запуск: node scripts/gen-pwa-icons.mjs
 * Результат: apps/frontend/public/icons/*.png
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = resolve(ROOT, 'apps/frontend/public/icons');

const BRAND = [0x4f, 0x46, 0xe5]; // #4f46e5 (brand-600)
const WHITE = [0xff, 0xff, 0xff];

// ---- PNG encoder -----------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- geometry (в нормализованных координатах 0..32, как во favicon.svg) -----

/** SDF скруглённого прямоугольника: <0 внутри. */
function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
}

/** SDF отрезка (капсула): <0 внутри полосы толщиной 2*radius. */
function sdSegment(px, py, x1, y1, x2, y2, radius) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t)) - radius;
}

// Дизайн берём из favicon.svg, но в координатах 0..32 с запасом по краям.
const LINES = [
  [9, 11, 23, 11],
  [9, 16, 23, 16],
  [9, 21, 18, 21],
];
const STROKE = 2.2;
const CORNER = 7;

/**
 * @param {number} size
 * @param {{bleed: boolean, glyphScale: number}} opts
 *   bleed — фон на весь холст без прозрачных краёв (maskable / apple-touch);
 *   glyphScale — масштаб содержимого (для maskable — 0.8 = safe zone).
 */
function render(size, { bleed, glyphScale }) {
  const rgba = Buffer.alloc(size * size * 4);
  const SS = 3; // суперсэмплинг 3×3
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0;
      let fg = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          // координата в системе 0..32 с учётом масштаба глифа
          const u = ((x + (sx + 0.5) / SS) / size) * 32;
          const v = ((y + (sy + 0.5) / SS) / size) * 32;
          const gx = 16 + (u - 16) / glyphScale;
          const gy = 16 + (v - 16) / glyphScale;

          const bgSdf = bleed
            ? -1 // фон на весь холст
            : sdRoundRect(u, v, 16, 16, 16, 16, CORNER);
          if (bgSdf < 0) bg++;
          for (const [x1, y1, x2, y2] of LINES) {
            if (sdSegment(gx, gy, x1, y1, x2, y2, STROKE / 2) < 0) {
              fg++;
              break;
            }
          }
        }
      }
      const total = SS * SS;
      const bgA = bg / total;
      const fgA = fg / total;
      const i = (y * size + x) * 4;
      // белая линия поверх брендового фона; вне фона — прозрачно
      rgba[i] = Math.round(BRAND[0] * (1 - fgA) + WHITE[0] * fgA);
      rgba[i + 1] = Math.round(BRAND[1] * (1 - fgA) + WHITE[1] * fgA);
      rgba[i + 2] = Math.round(BRAND[2] * (1 - fgA) + WHITE[2] * fgA);
      rgba[i + 3] = Math.round(bgA * 255);
    }
  }
  return encodePng(size, size, rgba);
}

mkdirSync(OUT_DIR, { recursive: true });

const targets = [
  // обычные иконки: скруглённый квадрат с прозрачными углами
  ['icon-192.png', 192, { bleed: false, glyphScale: 1 }],
  ['icon-512.png', 512, { bleed: false, glyphScale: 1 }],
  // maskable: Android сам обрезает под форму лаунчера → нужен запас (safe zone)
  ['icon-maskable-192.png', 192, { bleed: true, glyphScale: 0.8 }],
  ['icon-maskable-512.png', 512, { bleed: true, glyphScale: 0.8 }],
  // iOS не читает manifest-иконки, берёт apple-touch-icon (без прозрачности)
  ['apple-touch-icon.png', 180, { bleed: true, glyphScale: 0.85 }],
];

for (const [name, size, opts] of targets) {
  const png = render(size, opts);
  writeFileSync(resolve(OUT_DIR, name), png);
  console.log(`✓ ${name} (${size}×${size}, ${(png.length / 1024).toFixed(1)} KB)`);
}
