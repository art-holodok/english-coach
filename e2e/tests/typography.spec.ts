import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import axios from 'axios';

// Шкала текста и одна форма у одинаковых по роли элементов (DESIGN.md §3, §5).
//
// Зачем: «высота текста у похожих элементов разная» — главная причина ощущения
// неровности вида. Пока размеры задавались на каждом экране отдельно, метаданные
// строки списка были то 12px, то 14px, заголовок то 14px, то 16px, а заголовки
// секций — 14 / 16 / 18px. Теперь правило одно и оно проверяется числом
// (вычисленный `font-size`), а не на глаз:
//   1. шкала — 20 / 16 / 14 / 12px: нижняя граница читаемого текста 14px;
//      12px — только у меток-надзаголовков (`text-transform: uppercase`), бейджей
//      (`UBadge`) и клавиш (`<kbd>`); 10px в контенте нет вовсе;
//   2. заголовки секций и блоков (`h2`/`h3` в `<main>`) — 16px, вес 500;
//   3. строка списка (`.surface-row` на `/essays`, `/chat`, `/dictionary`,
//      `/progress`) — заголовок 16px/500, метаданные 14px.
//
// ПОЧЕМУ так:
//   * меряем `getComputedStyle`, а не классы: `text-sm` в Tailwind — это 0.875rem,
//     и проверка классов не поймала бы, например, `text-[13px]` или `text-xs`
//     на `text-sm`-экране;
//   * скрытые элементы (`display: none`, `short:hidden`, `sr-only` 1×1) пропускаем
//     по геометрии: у них нет ни бокса, ни видимого текста;
//   * бейдж опознаём по его разметке (`span[data-slot="base"]` — корень `UBadge`):
//     это метка-слово («в фокусе», «Новое», «EPUB»), а не читаемый текст, и её
//     12px — правило, а не отклонение. `UKbd` — тоже украшение-клавиша;
//   * строки списков проверяем на живых данных: занятие создаётся через API
//     (`POST /api/sessions`) и убирается в `finally`, чтобы тест не зависел от
//     того, что уже лежит в dev-БД.

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';

const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

const USE_BROWSER = (process.env.E2E_USE_BROWSER ?? 'true').toLowerCase() !== 'false';
const uiDescribe = USE_BROWSER ? test.describe : test.describe.skip;

const DESKTOP = { width: 1440, height: 900 };

/** Читаемый текст — 14px; метка/бейдж/клавиша — 12px, мельче в контенте нет. */
const READABLE_MIN = 14;
const LABEL_MIN = 12;
/** Заголовок секции — `text-base`. */
const SECTION_TITLE = 16;

/** Разделы приложения, где проверяется шкала (все — под входом). */
const PAGES: ReadonlyArray<{ path: string; label: string }> = [
  { path: '/', label: 'Дашборд' },
  { path: '/cards', label: 'Карточки' },
  { path: '/dictionary', label: 'Словарь' },
  { path: '/reading', label: 'Чтение' },
  { path: '/essays', label: 'Сочинения' },
  { path: '/chat', label: 'Занятия' },
  { path: '/exercises', label: 'Упражнения' },
  { path: '/plan', label: 'План' },
  { path: '/progress', label: 'Прогресс' },
  { path: '/settings', label: 'Настройки' },
];

async function waitForHydration(page: Page) {
  await page.waitForFunction(() => Boolean((document.querySelector('#__nuxt') as any)?.__vue_app__));
}

/** Вход через форму: httpOnly cookie от backend Playwright-контекст хранит сам. */
async function loginInBrowser(page: Page) {
  await page.goto(`${BASE_URL}/login`);
  await page.getByPlaceholder('admin').waitFor({ state: 'visible', timeout: 10_000 });
  await waitForHydration(page);
  await page.getByPlaceholder('admin').fill(ADMIN_LOGIN);
  await page.getByPlaceholder('••••••••').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL(/\/admin$/, { timeout: 15_000 });
}

/** Токен админа для API. */
async function adminToken(): Promise<string> {
  const res = await axios.post('/auth/login', { login: ADMIN_LOGIN, password: ADMIN_PASSWORD }, API);
  expect(res.status, 'POST /api/auth/login').toBe(200);
  return res.data.access_token;
}

/** Запись о нарушении шкалы: что за текст и какой у него размер. */
interface ScaleViolation {
  text: string;
  size: number;
  tag: string;
  cls: string;
}

/** Замер шкалы в текущем окне: один обход `<main>`. */
interface ScaleReport {
  /** Читаемый текст мельче 14px (не метка, не бейдж, не клавиша). */
  belowReadable: ScaleViolation[];
  /** Любой текст мельче 12px (бейджи и метки — не меньше 12px). */
  belowLabel: ScaleViolation[];
  /** Заголовки `h2`/`h3` — размер и вес. */
  headings: Array<{ tag: string; text: string; size: string; weight: string }>;
}

async function measureScale(page: Page): Promise<ScaleReport> {
  return page.evaluate(
    ({ readableMin, labelMin }) => {
      const main = document.querySelector('main');
      const belowReadable: Array<{ text: string; size: number; tag: string; cls: string }> = [];
      const belowLabel: Array<{ text: string; size: number; tag: string; cls: string }> = [];
      const headings: Array<{ tag: string; text: string; size: string; weight: string }> = [];
      if (!main) return { belowReadable, belowLabel, headings };

      for (const el of Array.from(main.querySelectorAll('*'))) {
        const html = el as HTMLElement;
        const own = Array.from(html.childNodes)
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => (n.textContent || '').trim())
          .join(' ')
          .trim();
        if (!own) continue;

        const cs = window.getComputedStyle(html);
        const rect = html.getBoundingClientRect();
        // Скрытое (display:none, short:hidden) и `sr-only` 1×1 — не видимый текст.
        if (rect.width <= 1 || rect.height <= 1) continue;
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;

        const size = Number.parseFloat(cs.fontSize);
        const tag = html.tagName.toLowerCase();

        if (tag === 'h2' || tag === 'h3') {
          headings.push({ tag, text: own.slice(0, 48), size: cs.fontSize, weight: cs.fontWeight });
        }

        // Клавиша — украшение (`UKbd`), у неё свой размер.
        if (html.closest('kbd')) continue;

        const isLabel = cs.textTransform === 'uppercase';
        const isBadge = Boolean(html.closest('span[data-slot="base"]'));

        if (size < labelMin) {
          belowLabel.push({ text: own.slice(0, 48), size, tag, cls: html.className.slice(0, 80) });
          continue;
        }
        if (size < readableMin && !isLabel && !isBadge) {
          belowReadable.push({ text: own.slice(0, 48), size, tag, cls: html.className.slice(0, 80) });
        }
      }
      return { belowReadable, belowLabel, headings };
    },
    { readableMin: READABLE_MIN, labelMin: LABEL_MIN },
  );
}

uiDescribe('Шкала текста: 20 / 16 / 14 / 12 (UI)', () => {
  test('в контенте нет читаемого текста мельче 14px, а 12px — только метки, бейджи и клавиши', async ({
    connectedPage,
  }) => {
    test.setTimeout(240_000);

    const page = connectedPage;
    await page.setViewportSize(DESKTOP);
    await loginInBrowser(page);

    for (const { path, label } of PAGES) {
      await test.step(`${label} (${path})`, async () => {
        await page.goto(`${BASE_URL}${path}`);
        const main = page.getByRole('main');
        await expect(main, `${label}: контент отрисован`).toBeVisible({ timeout: 20_000 });
        await waitForHydration(page);
        // Данные страницы (useAsyncData) догружаются после гидрации.
        await page.waitForTimeout(600);

        const report = await measureScale(page);

        expect(
          report.belowReadable,
          `${label}: читаемый текст мельче ${READABLE_MIN}px — ${JSON.stringify(report.belowReadable)}`,
        ).toEqual([]);
        expect(
          report.belowLabel,
          `${label}: текст мельче ${LABEL_MIN}px в контенте — ${JSON.stringify(report.belowLabel)}`,
        ).toEqual([]);
      });
    }
  });

  test('заголовки секций и блоков (h2/h3 в контенте) — 16px, вес 500', async ({ connectedPage }) => {
    test.setTimeout(240_000);

    const page = connectedPage;
    await page.setViewportSize(DESKTOP);
    await loginInBrowser(page);

    for (const { path, label } of PAGES) {
      await test.step(`${label} (${path})`, async () => {
        await page.goto(`${BASE_URL}${path}`);
        await expect(page.getByRole('main'), `${label}: контент отрисован`).toBeVisible({
          timeout: 20_000,
        });
        await waitForHydration(page);
        await page.waitForTimeout(600);

        const report = await measureScale(page);
        for (const heading of report.headings) {
          expect(
            heading.size,
            `${label}: <${heading.tag}> «${heading.text}» — ${SECTION_TITLE}px (сейчас ${heading.size})`,
          ).toBe(`${SECTION_TITLE}px`);
          expect(
            heading.weight,
            `${label}: <${heading.tag}> «${heading.text}» — font-medium (500)`,
          ).toBe('500');
        }
      });
    }
  });

  test('строка списка одна: заголовок 16px/500, метаданные 14px', async ({ connectedPage }) => {
    test.setTimeout(180_000);

    const page = connectedPage;
    const token = await adminToken();
    await page.setViewportSize(DESKTOP);

    // Своё занятие, чтобы список на `/chat` не зависел от dev-БД.
    const created = await axios.post(
      '/sessions',
      { title: 'Проверка шкалы: строка списка' },
      { ...API, headers: { Authorization: `Bearer ${token}` } },
    );
    expect(created.status, 'POST /api/sessions').toBe(201);
    const sessionId: number = created.data.id;

    try {
      await loginInBrowser(page);

      for (const { path, label } of [
        { path: '/chat', label: 'Занятия' },
        { path: '/essays', label: 'Сочинения' },
        { path: '/dictionary', label: 'Словарь' },
        { path: '/progress', label: 'Прогресс' },
      ]) {
        await test.step(`${label} (${path}): строки списка`, async () => {
          await page.goto(`${BASE_URL}${path}`);
          await expect(page.getByRole('main'), `${label}: контент отрисован`).toBeVisible({
            timeout: 20_000,
          });
          await waitForHydration(page);
          await page.waitForTimeout(800);

          const rows = await page.evaluate(() => {
            return Array.from(document.querySelectorAll('main .surface-row')).map((row) => {
              const items = Array.from(row.querySelectorAll('*'))
                .filter((el) => {
                  const own = Array.from(el.childNodes)
                    .filter((n) => n.nodeType === Node.TEXT_NODE)
                    .map((n) => (n.textContent || '').trim())
                    .join(' ')
                    .trim();
                  if (!own) return false;
                  const rect = el.getBoundingClientRect();
                  return rect.width > 1 && rect.height > 1;
                })
                .map((el) => {
                  const cs = window.getComputedStyle(el);
                  return {
                    text: (el.textContent || '').trim().slice(0, 40),
                    size: Number.parseFloat(cs.fontSize),
                    weight: Number.parseInt(cs.fontWeight, 10),
                    label: cs.textTransform === 'uppercase' || Boolean(el.closest('kbd')),
                  };
                });
              return items;
            });
          });

          expect(rows.length, `${label}: в списке есть хотя бы одна строка`).toBeGreaterThan(0);

          for (const items of rows) {
            const title = items.find((i) => i.size === 16);
            expect(
              title,
              `${label}: у строки есть заголовок 16px — ${JSON.stringify(items.map((i) => [i.text, i.size]))}`,
            ).toBeTruthy();
            expect(
              title!.weight,
              `${label}: заголовок строки — font-medium (500), «${title!.text}»`,
            ).toBe(500);
            expect(
              items.some((i) => i.size === 14),
              `${label}: у строки есть метаданные 14px — ${JSON.stringify(items.map((i) => [i.text, i.size]))}`,
            ).toBe(true);
          }
        });
      }
    } finally {
      await axios
        .delete(`/sessions/${sessionId}`, { ...API, headers: { Authorization: `Bearer ${token}` } })
        .catch(() => {});
    }
  });
});
