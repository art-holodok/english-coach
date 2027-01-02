<script setup lang="ts">
import { useBranding } from '~/composables/useBranding';
import { useAuth } from '~/composables/useAuth';
import { emptySettings, type AppSettings } from '~/utils/cards';

/**
 * /settings — «Настройки»: всё, что владелец решает сам.
 *
 * Шесть блоков в одной странице (задачи `settings_page_llm_model`,
 * `settings_chat_model_in_lessons`, `12.2_speech_tts`):
 *   - **Повторение** — новый лимит карточек в день (та же настройка, что на `/cards`);
 *   - **Занятия** — «Разбор» / «Свободный разговор» (тот же тумблер, что в чате) и
 *     модель для общения (`llm.chat`) — она отвечает в занятии, поэтому живёт здесь;
 *   - **Голос** — скорость озвучки ответов репетитора (`speech.ttsSpeed`, 0.7..1.3);
 *   - **Модели** — только «мозг программы» (`llm.brain`): разбор ошибок и лексика;
 *   - **Аккаунт** — логин, роль и смена пароля;
 *   - **Внешний вид** — короткая сводка текущего вида (`SettingsAppearanceSummary`)
 *     и кнопка, которая открывает штатную панель вида (`ThemePanel`).
 *
 * Контрол модели общения **один на страницу** — в «Занятиях»; в «Моделях» его нет,
 * иначе два селекта одной настройки разъезжались бы по значению.
 *
 * Почему единый экран, а не разбросанные панели: настройки — это данные
 * владельца в таблице `settings`, и их удобно видеть вместе. Дублей в БД при
 * этом нет: блоки читают и пишут те же ключи (`cards`, `chat`, `llm`), поэтому
 * смена здесь и на профильных экранах — одна и та же запись.
 *
 * Контролы вида **не копируются**: панель одна на приложение (кнопка в шапке),
 * а здесь только сводка (чтение состояния) и вход в неё — `themePanelOpen`
 * (useState, общий с `ThemePanel`).
 *
 * Данные — один `useAsyncData` (SSR): сервер отдаёт полный объект, а `PATCH`
 * возвращает его же, поэтому после сохранения любой блок просто заменяет
 * `data` — блоки не расходятся между собой. Если ответ пришёл неполным (старый
 * бэкенд без секции `llm`), страница не падает: недостающее добирается из
 * `emptySettings()`, а блоки «Модели» и «Занятия» вместо селектов показывают
 * пояснение (в «Моделях» — с «Повторить»).
 */
definePageMeta({ middleware: ['auth', 'shell'] });

/**
 * Заголовок вкладки: «Раздел · бренд». Бренд не хардкодим — в проде он
 * настраивается (`BRAND_TITLE`) и приходит из `useBranding()`.
 */
const { title: brandTitle } = useBranding();
useHead({ title: computed(() => `Настройки · ${brandTitle.value}`) });

const api = useApi();
const { user, isAdmin } = useAuth();

/** Панель вида (та же, что кнопка в шапке) — контролы здесь не дублируются. */
const themePanelOpen = useState<boolean>('theme:panel-open', () => false);

const { data, status, refresh, error: fetchError } = await useAsyncData<AppSettings>(
  'app-settings',
  () => api.request<AppSettings>('/settings'),
  { default: emptySettings },
);

const settings = computed<AppSettings>(() => {
  const raw = (data.value ?? null) as Partial<AppSettings> | null;
  if (!raw) return emptySettings();

  const fallback = emptySettings();
  const llm = raw.llm;
  const catalog = llm?.catalog;

  return {
    cards: { ...fallback.cards, ...raw.cards },
    chat: { ...fallback.chat, ...raw.chat },
    drills: { ...fallback.drills, ...raw.drills },
    llm: {
      brain: llm?.brain ?? fallback.llm.brain,
      chat: llm?.chat ?? fallback.llm.chat,
      catalog: Array.isArray(catalog) ? catalog : fallback.llm.catalog,
    },
    // Цель «Плана» этой страницей не правится (у неё своя ручка и свой экран `/plan`),
    // но в ответе `GET /api/settings` она есть — добираем мягко, чтобы не терять тип.
    planner: {
      dailyIntensity: raw.planner?.dailyIntensity ?? fallback.planner.dailyIntensity,
      mix: { ...fallback.planner.mix, ...raw.planner?.mix },
    },
    // Голос (этапы 12.2/12.3): битое/отсутствующее значение — дефолт.
    speech: {
      ttsSpeed: raw.speech?.ttsSpeed ?? fallback.speech.ttsSpeed,
      stopWords: Array.isArray(raw.speech?.stopWords)
        ? raw.speech.stopWords
        : fallback.speech.stopWords,
    },
  };
});

/**
 * Есть ли в ответе секция `llm` с каталогом.
 *
 * Старый бэкенд (или частичный ответ) может прийти вовсе без `llm` — раньше
 * страница падала в 500 на SSR, потому что шаблон читал `settings.llm.brain`.
 * Теперь блок «Модели» в таком случае показывает пояснение и «Повторить», а
 * Остальные блоки рендерятся как обычно (у них есть мягкий добор из
 * `emptySettings()`), а в «Занятиях» вместо селекта модели общения появляется
 * короткое пояснение.
 */
const llmMissing = computed(() => {
  const raw = (data.value ?? null) as Partial<AppSettings> | null;
  const catalog = raw?.llm?.catalog;
  return !Array.isArray(catalog) || catalog.length === 0;
});

/** Скелетоны — только на первой загрузке: сохранение не должно «мигать» экраном. */
const loaded = ref(status.value === 'success');
watch(status, (value) => {
  if (value === 'success') loaded.value = true;
});

const loadError = computed(() => {
  if (status.value !== 'error') return null;
  return (fetchError.value as any)?.data?.message || 'Не удалось загрузить настройки';
});

/** Подпись роли — та же, что в профиле рейла (`layouts/app.vue`). */
const roleLabel = computed(() => (isAdmin.value ? 'Администратор' : 'Ученик'));

/**
 * Сохранение одного блока: сервер вернул полный объект настроек — заменяем его
 * целиком, чтобы остальные блоки показывали ровно то, что лежит в БД.
 */
function onSaved(next: AppSettings): void {
  data.value = next;
}
</script>

<template>
  <div class="w-full space-y-4">
    <!-- Название и описание раздела живут в шапке оболочки (подсказка у названия):
         в контенте остаётся только скрытый `h1` для структуры и скринридера. -->
    <h1 class="sr-only">Настройки</h1>

    <!-- Загрузка: скелетоны той же формы, что и блоки -->
    <div v-if="status === 'pending' && !loaded" class="grid gap-3 lg:grid-cols-2" aria-hidden="true">
      <USkeleton v-for="i in 5" :key="`settings-skeleton-${i}`" class="h-40 rounded-xl" />
    </div>

    <UAlert
      v-else-if="loadError"
      color="error"
      variant="outline"
      icon="i-lucide-circle-alert"
      title="Настройки не открылись"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refresh() },
      ]"
    />

    <div v-else class="grid gap-3 lg:grid-cols-2">
      <!-- ─── Повторение ─── -->
      <section class="surface-panel min-w-0 space-y-3 p-4" aria-labelledby="settings-cards-title">
        <div>
          <h2 id="settings-cards-title" class="text-base font-medium text-highlighted">Повторение</h2>
          <p class="mt-1 text-sm text-muted">
            Сколько новых слов брать за день. Расписание повторений считает алгоритм — оно одно и
            на телефоне, и на ноутбуке.
          </p>
        </div>
        <SettingsCardsLimit :new-per-day="settings.cards.newPerDay" @saved="onSaved" />
      </section>

      <!-- ─── Занятия ─── -->
      <section class="surface-panel min-w-0 space-y-3 p-4" aria-labelledby="settings-chat-title">
        <div>
          <h2 id="settings-chat-title" class="text-base font-medium text-highlighted">Занятия</h2>
          <p class="mt-1 text-sm text-muted">
            Как ведёт себя репетитор и какая модель отвечает в занятии: мягко поправляет или просто
            разговаривает. Режим переключается и в самом занятии.
          </p>
        </div>
        <SettingsChatMode
          :coaching="settings.chat.coaching"
          :chat="settings.llm.chat"
          :catalog="settings.llm.catalog"
          @saved="onSaved"
        />
      </section>

      <!-- ─── Голос ─── -->
      <section
        class="surface-panel min-w-0 space-y-3 p-4 lg:col-span-2"
        aria-labelledby="settings-speech-title"
      >
        <div>
          <h2 id="settings-speech-title" class="text-base font-medium text-highlighted">Голос</h2>
          <p class="mt-1 text-sm text-muted">
            Как звучит озвучка ответов репетитора: скорость речи общая для всех устройств.
            Кнопка «Озвучить» есть у каждого ответа в занятии, а переключатель «Озвучка» в
            шапке занятия включает автопроигрывание.
          </p>
        </div>
        <SettingsSpeechSpeed :tts-speed="settings.speech.ttsSpeed" @saved="onSaved" />
      </section>

      <!-- ─── Модели ─── -->
      <section
        class="surface-panel min-w-0 space-y-3 p-4 lg:col-span-2"
        aria-labelledby="settings-llm-title"
      >
        <div>
          <h2 id="settings-llm-title" class="text-base font-medium text-highlighted">Модели</h2>
          <p class="mt-1 text-sm text-muted">
            «Мозг программы» разбирает ошибки и собирает лексику. Модель для общения выбирается
            выше, в блоке «Занятия». Выбранное сохраняется на сервере — на всех устройствах
            одинаково.
          </p>
        </div>
        <SettingsLlmModels
          v-if="!llmMissing"
          :brain="settings.llm.brain"
          :catalog="settings.llm.catalog"
          @saved="onSaved"
        />
        <UAlert
          v-else
          color="warning"
          variant="outline"
          icon="i-lucide-triangle-alert"
          title="Список моделей не пришёл"
          description="Сервер не прислал список доступных моделей. Остальные настройки работают как обычно — нажмите «Повторить», чтобы запросить список ещё раз."
          :actions="[
            { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refresh() },
          ]"
        />
      </section>

      <!-- ─── Аккаунт ─── -->
      <section class="surface-panel min-w-0 space-y-3 p-4" aria-labelledby="settings-account-title">
        <div>
          <h2 id="settings-account-title" class="text-base font-medium text-highlighted">Аккаунт</h2>
          <p class="mt-1 text-sm text-muted">
            Ваша учётная запись: логин меняется в админке, пароль — здесь.
          </p>
        </div>

        <div class="space-y-2">
          <div class="surface-row flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-base">
            <span class="text-muted">Логин</span>
            <span class="font-medium text-highlighted">{{ user?.login || '—' }}</span>
          </div>
          <div class="surface-row flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-base">
            <span class="text-muted">Роль</span>
            <span class="font-medium text-highlighted">{{ roleLabel }}</span>
          </div>
        </div>

        <SettingsPasswordForm />
      </section>

      <!-- ─── Внешний вид ─── -->
      <!--
        Сводка + вход в панель, без дублей контролов: сводка только читает
        состояние (`useThemeProfile` → `useState`, заполнен SSR), а менять вид
        по-прежнему можно лишь в штатной `ThemePanel` (D30). Описание — одна
        строка: блок должен остаться компактным (≤ ~180px на 1440).

        `self-start` — чтобы панель не растягивалась по высоте соседней ячейки
        («Аккаунт» выше): раньше пустое место внутри блока и было жалобой.
      -->
      <section
        class="surface-panel min-w-0 space-y-3 self-start p-4"
        aria-labelledby="settings-appearance-title"
      >
        <div>
          <h2 id="settings-appearance-title" class="text-base font-medium text-highlighted">
            Внешний вид
          </h2>
          <p class="mt-1 text-sm text-muted">
            Тема, акцент, заливка, фон и шрифт. Панель одна на всё приложение.
          </p>
        </div>

        <!-- Компактная живая сводка: профиль, тема, акцент, заливка + плотность,
             фон, шрифт и пометка «черновик» при несохранённых правках. -->
        <SettingsAppearanceSummary />

        <UButton
          color="neutral"
          size="md"
          class="max-lg:min-h-9"
          icon="i-lucide-sliders-horizontal"
          label="Открыть настройки вида"
          @click="themePanelOpen = true"
        />
      </section>
    </div>
  </div>
</template>
