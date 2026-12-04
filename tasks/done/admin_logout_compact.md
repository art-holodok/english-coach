# Админка: маленькая иконка выхода рядом с логином, без подписи

Владелец (2026-12-04): «значок выхода из админ панели сделать меньше и поставить сбоку от
надписи admin без подписи».

---

## Контекст (анализ кода)

`app/layouts/admin.vue`, низ сайдбара (~109–127):

```vue
<div class="shrink-0 border-t border-default px-3 py-3">
  <div class="mb-2 flex items-center justify-between gap-2">
    <span class="truncate text-xs text-muted">{{ user?.login }}</span>
    <ThemeToggle />
  </div>
  <UButton icon="i-lucide-log-out" color="error" variant="soft" block @click="logout">
    Выйти
  </UButton>
</div>
```

То есть логин и тема — в одной строке, а под ними крупная кнопка «Выйти» на всю ширину.
Действие `logout()` — из `useAuth()`.

## Acceptance criteria

- В строке профиля: `login` слева, рядом (сбоку, не под ним) маленькая ghost-иконка выхода
  `i-lucide-log-out`; текстовой кнопки «Выйти» на всю ширину нет.
- Кликабельная зона иконки ≥ 36×36 на ≤768 (визуально маленькая, зона — нет);
  `aria-label="Выйти"` (видимого текста нет — имя даёт `aria-label`).
- `ThemeToggle` остаётся в той же строке и не сжимается; при длинном логине строка не
  переполняется (`truncate`).
- Клик по иконке разлогинивает и уводит на `/login` (поведение `logout()` не меняется).
- `title`/тултип «Выйти» (мышь), focus-visible виден, axe 0 critical/serious.

## Подсказки по реализации

- Один файл: `app/layouts/admin.vue`. `UButton` с `icon`, `color="neutral"` (или `error` —
  если хотите сохранить акцент выхода, но без заливки: `variant="ghost"`), `size="sm"`,
  без слота с текстом, `aria-label="Выйти"`, `@click="logout"`.
- Не переносить тему и профиль в другие места, не трогать навигацию сайдбара.

## Объём для выбора маршрута

Fast lane: один файл, 5–10 строк, без новых компонентов, токены/сетка не меняются.

## Проверка

```bash
cd apps/frontend && npx vue-tsc --noEmit
NO_PROXY='localhost,127.0.0.1,::1' node scripts/design-check.mjs --label fast \
  --out screenshots/test --widths 390,768,1440 --themes light \
  --url http://localhost:3000/admin
```

```js
// замер зоны клика (после логина админом)
// [...document.querySelectorAll('aside button')].map(b => b.getAttribute('aria-label') + ':'
//   + Math.round(b.getBoundingClientRect().width) + 'x' + Math.round(b.getBoundingClientRect().height))
```

E2E: не требуется (размер и подпись), поведение выхода покрыто существующими сценариями
админки, если они есть; иначе — замер + клик вручную.

---

## Реализация (batch, 2026-12-04)

- **Что сделано**: в сайдбаре админки убрана широкая текстовая кнопка «Выйти»; в строке профиля логин (`truncate`) + маленькая ghost-иконка `i-lucide-log-out` (`aria-label`/`title` «Выйти», зона 36×36) + `ThemeToggle` в `shrink-0`-обёртке; `logout()` не менялся.
- **Файлы**: `apps/frontend/app/layouts/admin.vue`, `e2e/tests/basic.spec.ts`, `docs/testing.md`, `docs/tutor/90-state.md`.
- **E2E**: `e2e/tests/basic.spec.ts` — 4 кейса зелёно (новый: выход иконкой → `/login`, повторный `/admin` редиректит); регрессия `shell-rail`, `today-home`, `page-titles` — зелёно.
- **Docs**: обновлены (`testing`, `90-state`).
- **Коммит**: `78fb526`.
- **Проверка**: `vue-tsc` OK; приёмка вида PASS (fast lane, 390/768/1440: иконка 36×36, логин с ellipsis, axe 0, focus-visible виден, клик разлогинивает).
