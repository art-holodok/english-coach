import { test, expect } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';

// Визуальный эталон вида: попиксельное сравнение экранов (`toHaveScreenshot`).
// Задача — `tasks/todo/03_design_visual_baseline.md`.
//
// Зачем: числовые проверки (`design-check.mjs` — axe/консоль/раскладка, e2e по
// ролям и текстам) не видят «съехавший на 4px отступ» или «радиус 28px → 16px»:
// DOM тот же, тексты те же. Пиксельный эталон держит именно это — оболочку,
// панели, отступы, ритм; когда меняется вид, картинка расходится и тест падает
// с diff-изображением. Эталон не заменяет `design-check` и e2e, а добавляет
// третий слой (см. `docs/testing.md`).
//
// Что покрыто (6 снимков):
//   1. `/` вошедшим — 390 и 1440, светлая и тёмная (`fullPage: true` на 390 —
//      страница длиннее экрана; на 1440 — вьюпорт: шапка+показатели+панель);
//   2. `/cards` вошедшим — 1440, светлая;
//   3. `/design` гостем — 1440, светлая (витрина дизайн-системы).
//
// ПОЧЕМУ так:
//   * маски закрывают **только динамический контент** (числа, даты, названия
//     занятий и слов — они живые в dev-БД владельца и меняются без правок вида).
//     Оболочка, отступы, панели, кнопки и заголовки не маскируются: иначе тест
//     перестал бы ловить регрессию вида. Локаторы масок — по ролям и тексту
//     (`getByRole`/`getByText`), не по CSS-классам: классы меняются при
//     редизайне, роли и подписи — нет. Маска, которой на экране нет (другое
//     состояние данных), просто ничего не закрывает — это не ошибка;
//   * `animations: 'disabled'` и `caret: 'hide'` — без них кадр ловится
//     посередине CSS-перехода (`surface-hover` 150мс, `transition-[width]`
//     рейла 200мс) и эталон получается случайным;
//   * допуск на рендер: `maxDiffPixelRatio: 0.01` (сглаживание шрифтов: у Rubik
//     кириллица рендерится субпиксельно) **и** жёсткий потолок `maxDiffPixels: 100`
//     — Playwright берёт меньшее из двух. Без потолка 1% от 1440×900 = 12 960
//     пикселей: смена радиуса панели (углы — 0.01–0.08% картинки) проглатывалась
//     бы целиком. Измерено на этом стенде: между двумя прогонами расходится 0–1
//     пиксель, а при `--radius-panel: 1.75rem → 1rem` — 112–1073 пикселя
//     (`/` 1440 светлая 309, тёмная 1073; `/` 390 светлая 224, тёмная 782; `/cards` 112)
//     — потолок их разделяет;
//   * `threshold: 0.05` — порог цвета на пиксель. Дефолтные 0.2 слишком грубые:
//     граница панели в светлой теме почти белая, и сдвинувшееся скругление
//     (28px → 16px) в каждый отдельный пиксель отличается меньше чем на 0.2 →
//     без этого порога регрессия радиуса не видна вообще;
//   * тема ставится cookie `nuxt-color-mode` до первого `goto`, а не кнопкой:
//     тогда тему отрисует уже SSR и в кадре не будет «переключения» (как в
//     `design-surfaces.spec.ts`);
//   * вход — `POST /api/auth/login` через `context.request` (общая cookie-jar с
//     браузерным контекстом), а не форма: проверяется вид экрана, а не вход.
//     Креды — из окружения (`ADMIN_LOGIN`/`ADMIN_PASSWORD`), как в
//     `shell-rail.spec.ts`;
//   * ждём гидрацию и шрифты (`document.fonts.ready`): Rubik самохостится через
//     `@nuxt/fonts`, и первый кадр до подгрузки шрифта даёт другой рендер;
//   * спек самостоятельный: он не берёт фикстуры из `../fixtures` (там режим
//     CDP/headless по `E2E_USE_BROWSER`), поэтому `E2E_USE_BROWSER` не нужен —
//     используется обычная фикстура `browser` из конфига (headless chromium,
//     `--no-proxy-server` уже в `launchOptions`).
//
// Эталоны (`e2e/tests/design-visual.spec.ts-snapshots/`) создаются первым
// прогоном и коммитятся:
//   npm run test:visual:update   # осознанно: перезаписать эталон
//   npm run test:visual          # сравнение (так тест идёт в общем прогоне)

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';

// Креды админа: backend сеет admin/admin, global-setup нормализует пароль к admin123.
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

/** Ширины из критериев задачи: телефон 390 и десктоп 1440. */
const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

/** Допуск на антиалиасинг шрифтов (меньшее из двух значений берёт Playwright). */
const DIFF_RATIO = 0.01;
/** Потолок расхождения в пикселях: между прогонами 0–1, смена радиуса — 112–1073. */
const DIFF_PIXELS = 100;
/** Порог цвета на пиксель: дефолтные 0.2 не видят сдвиг бледной границы панели. */
const DIFF_THRESHOLD = 0.05;

type Theme = 'light' | 'dark';

/** Один снимок: страница, ширина, тема, режим прокрутки и маски динамики. */
interface Shot {
  /** Имя файла эталона — сразу говорит, что на картинке. */
  name: string;
  path: string;
  viewport: { width: number; height: number };
  theme: Theme;
  /** `true` — снимаем страницу целиком (телефон), `false` — только экран. */
  fullPage: boolean;
  /** Нужен вход: логин выполняется до `goto`. */
  authorized?: boolean;
  /** Динамические блоки, которые закрываются маской (`mask`). */
  masks?: (page: Page) => Locator[];
}

/* ───────────────────────── маски динамики ───────────────────────── */

/**
 * Главная «Сегодня»: маскируются значения, а не раскладка.
 *
 * Закрыто: приветствие (`h1` — «Доброе утро, Admin» зависит от времени суток),
 * подзаголовок со счётчиками («24 слова к повторению…»), полоса показателей,
 * списки плана и последних занятий (счётчики, названия, «Вчера / 3 дня назад»),
 * «Слово дня», «Что подтянуть» и «Активность за неделю» (число открытий растёт
 * при каждом заходе на страницу — `app-opens.client.ts`).
 *
 * Не закрыто: рейл, панели и их радиусы, границы, отступы, кнопки, заголовки
 * разделов — всё, что и есть вид.
 */
function homeMasks(page: Page): Locator[] {
  const main = page.getByRole('main');

  return [
    // Приветствие: имя и время суток.
    page.getByRole('heading', { level: 1 }),
    // Строка под приветствием — счётчики слов к повторению.
    page.getByText(/к повторению, в плане|Повторений нет — в плане/),
    // Полоса показателей: «дней подряд», «слова к повторению», «слов в словаре», «занятия за неделю».
    page.getByRole('region', { name: 'Показатели дня' }),
    // «План на сегодня» и «Последние занятия» — списки с числами, названиями и датами.
    main.getByRole('list'),
    // «Слово дня» — слово, перевод, контекст, метка части речи (блок целиком, от `h2` вверх).
    page.getByRole('heading', { name: 'Слово дня' }).locator('..'),
    // «Что подтянуть» — темы, частоты «N / 100 слов», ширина полосок.
    page.getByRole('heading', { name: 'Что подтянуть' }).locator('..'),
    // «Активность за неделю» — число открытий и высота столбиков.
    page.getByRole('region', { name: 'Активность за неделю' }),
  ];
}

/**
 * `/cards`: карточка дня и счётчики повторения — данные, а не вид.
 *
 * Закрыто: три плитки счётчиков, полоса «Прогресс дня», кнопка «Новых в день: N»,
 * сама карточка (слово/перевод/контекст), кнопки оценки с интервалами FSRS и
 * варианты перевода, а также итог дня («На сегодня всё» + «Следующее
 * повторение» + «Новые карточки: ещё N»). В зависимости от состояния очереди
 * часть этих блоков отсутствует — маска, которой нет, ничего не закрывает.
 *
 * Не закрыто: заголовок раздела с описанием, переключатель режима, «Определение
 * своими словами», панели и отступы — то есть вид экрана.
 */
function cardsMasks(page: Page): Locator[] {
  return [
    // Три плитки показателей: подпись + число в одной плитке.
    page.getByText(/^(К повторению|Новых осталось|Сделано сегодня)$/).locator('..'),
    // «Прогресс дня» — процент в строке подписи, полоса — отдельным элементом.
    // У самой полосы доступное имя — это процент (`aria-label="88%"` в `UProgress`),
    // поэтому она ищется по `aria-label` обёртки, а не по роли с именем.
    page.getByText('Прогресс дня').locator('..'),
    page.getByLabel('Прогресс дня'),
    // Лимит новых карточек в подписи кнопки настроек.
    page.getByRole('button', { name: /Новых в день/ }),
    // Карточка повторения: слово, перевод, контекст.
    page.getByLabel(/^Карточка: /),
    // Оценки с интервалами FSRS и варианты перевода (зависят от слова).
    page.getByRole('group', { name: 'Оценка карточки' }),
    page.getByRole('group', { name: 'Варианты перевода' }),
    // Итог дня: дата следующего повторения и остаток новых карточек.
    page.getByText('На сегодня всё').locator('..'),
  ];
}

/* ───────────────────────── помощники ───────────────────────── */

/** Вход через API: `context.request` делит cookie-jar с браузерным контекстом. */
async function login(page: Page): Promise<void> {
  const response = await page.context().request.post('/api/auth/login', {
    data: { login: ADMIN_LOGIN, password: ADMIN_PASSWORD },
  });
  expect(response.ok(), `логин ${ADMIN_LOGIN}: ${response.status()}`).toBeTruthy();
}

/**
 * Дождаться готового кадра: SSR-разметка → гидрация → шрифты → затихание сети.
 *
 * Без этого первый прогон снимает «полуготовую» страницу: иконки в dev
 * подставляются после гидрации, Rubik подгружается самохостингом, а переходы
 * рейла (`transition-[width]`) ещё идут.
 */
async function settle(page: Page): Promise<void> {
  // Ключевой элемент есть — SSR-разметка пришла (заголовок раздела).
  // `h1` раздела теперь визуально скрыт (`sr-only`, `section_remove_visible_title.md`),
  // поэтому ждём его в состоянии `attached`: видимость `sr-only`-элемента — вопрос
  // эвристики Playwright, а здесь важно только, что разметка отрисована.
  await page.getByRole('heading', { level: 1 }).first().waitFor({ state: 'attached' });

  // Гидрация Vue: до неё иконки — пустые заглушки, а состояния из cookie дорисованы не все.
  await page.waitForFunction(() => Boolean((document.querySelector('#__nuxt') as any)?.__vue_app__));

  // Шрифты (Rubik самохостится через `@nuxt/fonts`) — иначе первый кадр другой.
  await page.evaluate(() => document.fonts.ready.then(() => null));

  // Иконки: в SSR это `<span class="iconify">`, после гидрации — `<svg>`; ждём именно
  // готовые картинки, иначе в кадр попадёт пустой прямоугольник.
  await page
    .waitForFunction(() => document.querySelectorAll('svg').length > 5, null, { timeout: 10_000 })
    .catch(() => {});

  // Пауза на докрутку переходов (150–200мс по `DESIGN.md`) и фоновую дорисовку.
  await page.waitForTimeout(300);

  // Два кадра: к этому моменту Vue дописал классы и переходы завершены.
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

/** Один снимок: свежий контекст → логин (если нужен) → загрузка → сравнение с эталоном. */
async function capture(browser: Browser, shot: Shot): Promise<void> {
  const context = await browser.newContext({ viewport: shot.viewport, baseURL: BASE_URL });

  try {
    // Тема — cookie до первой загрузки: её видит и SSR, и клиент (как в `design-surfaces.spec.ts`).
    await context.addCookies([{ name: 'nuxt-color-mode', value: shot.theme, url: BASE_URL }]);

    const page = await context.newPage();
    if (shot.authorized) await login(page);

    // В dev Nuxt подсовывает плавающую кнопку онбординга DevTools (`/__devtools/embedded.js`):
    // в проде её нет, а в кадре она была бы «частью вида» — и, вися в углу вьюпорта,
    // на снимке целой страницы оказалась бы посередине контента. Запросы этого
    // пути блокируем, а не прячем стилем: виджет рисуется в своём фрейме/тени,
    // и до его узлов снаружи не добраться.
    await page.route('**/__devtools/**', (route) => route.abort());

    await page.goto(`${BASE_URL}${shot.path}`);
    await settle(page);

    // Проверка, что открыт запрошенный экран, а не `/login`: иначе эталоном стала бы форма входа.
    expect(new URL(page.url()).pathname, `открыт ${shot.path}`).toBe(shot.path);

    await expect(page).toHaveScreenshot(shot.name, {
      animations: 'disabled',
      caret: 'hide',
      maxDiffPixelRatio: DIFF_RATIO,
      maxDiffPixels: DIFF_PIXELS,
      threshold: DIFF_THRESHOLD,
      fullPage: shot.fullPage,
      mask: shot.masks?.(page) ?? [],
      timeout: 20_000,
    });
  } finally {
    await context.close();
  }
}

/* ───────────────────────── тесты ───────────────────────── */

// Предупреждение при обновлении: эталон — это «как выглядит приложение сейчас»,
// и перезапись без причины означает «принять любую правку вида молча».
// Без флага Playwright работает в режиме `missing` (дописывает только новые
// снимки), а осознанное обновление — это `all`/`changed` (`npm run test:visual:update`).
test.beforeEach(() => {
  const mode = test.info().config.updateSnapshots;
  if (mode === 'all' || mode === 'changed') {
    console.warn(
      '\n⚠️  ОБНОВЛЕНИЕ ВИЗУАЛЬНЫХ ЭТАЛОНОВ: новые картинки станут «правильным видом».\n' +
        '   Убедитесь, что изменение вида осознанное, и просмотрите diff перед коммитом.\n',
    );
  }
});

test.describe('визуальный эталон вида', () => {
  test('главная: 1440, светлая', async ({ browser }) => {
    await capture(browser, {
      name: 'home-1440-light.png',
      path: '/',
      viewport: DESKTOP,
      theme: 'light',
      fullPage: false,
      authorized: true,
      masks: homeMasks,
    });
  });

  test('главная: 1440, тёмная', async ({ browser }) => {
    await capture(browser, {
      name: 'home-1440-dark.png',
      path: '/',
      viewport: DESKTOP,
      theme: 'dark',
      fullPage: false,
      authorized: true,
      masks: homeMasks,
    });
  });

  test('главная: 390, светлая', async ({ browser }) => {
    await capture(browser, {
      name: 'home-390-light.png',
      path: '/',
      viewport: MOBILE,
      theme: 'light',
      // Телефон: страница длиннее экрана — сверяем её целиком.
      fullPage: true,
      authorized: true,
      masks: homeMasks,
    });
  });

  test('главная: 390, тёмная', async ({ browser }) => {
    await capture(browser, {
      name: 'home-390-dark.png',
      path: '/',
      viewport: MOBILE,
      theme: 'dark',
      fullPage: true,
      authorized: true,
      masks: homeMasks,
    });
  });

  test('карточки: 1440, светлая', async ({ browser }) => {
    await capture(browser, {
      name: 'cards-1440-light.png',
      path: '/cards',
      viewport: DESKTOP,
      theme: 'light',
      fullPage: false,
      authorized: true,
      masks: cardsMasks,
    });
  });

  test('витрина /design: 1440, светлая', async ({ browser }) => {
    await capture(browser, {
      name: 'design-1440-light.png',
      path: '/design',
      viewport: DESKTOP,
      theme: 'light',
      fullPage: false,
      // Гость: витрина публична, демо-данные статичны — масок нет.
      authorized: false,
    });
  });
});
