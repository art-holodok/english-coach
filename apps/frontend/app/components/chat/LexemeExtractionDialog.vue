<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import {
  candidateDrafts,
  extractionErrorText,
  hasEmptyTranslation,
  readyCandidates,
  type Lexeme,
  type LexemeCandidateDraft,
  type LexemeCandidatesEmptyReason,
  type LexemeCandidatesResponse,
} from '~/utils/lexemes';

/**
 * «Лексика из занятия»: предпросмотр слов и чанков, которые нашла модель.
 *
 * Зачем диалог, а не отдельный экран: слово надо проверить **на месте** — здесь
 * же видно, что это за фраза и в каком предложении она была. Поэтому диалог
 * открывается поверх занятия, а занятие из-под него не теряется.
 *
 * Устройство:
 *  - на телефоне `UDrawer` снизу (клавиатура не выдавливает поля за экран),
 *    на десктопе `UModal` по центру — как форма слова в словаре;
 *  - данные — `POST /api/sessions/:id/lexeme-candidates`: сервер читает занятие,
 *    зовёт «мозг программы» и возвращает кандидатов, **ничего не создавая**;
 *  - сохранение — по одному `POST /api/lexemes`: там дедупликация и карточки,
 *    поэтому повторное нажатие дублей не создаёт (ответ `existing`);
 *  - ошибки модели (`llm_unavailable`, `llm_budget_exceeded`, `llm_invalid_json`)
 *    показываются русским текстом с кнопкой «Повторить»; `loading` снимается в
 *    `finally`, поэтому интерфейс не залипает.
 *
 * Итог — тост «Добавлено N, уже было M»: без него непонятно, почему после
 * нажатия часть строк не появилась в словаре.
 */
const open = defineModel<boolean>('open', { default: false });

const props = defineProps<{ sessionId: number }>();

const api = useApi();
const toast = useToast();

/** Строки предпросмотра: серверный ответ плюс признак чекбокса. */
const candidates = ref<LexemeCandidateDraft[]>([]);
const loading = ref(false);
const errorText = ref<string | null>(null);
const emptyReason = ref<LexemeCandidatesEmptyReason | null>(null);
const saving = ref(false);
const saveError = ref<string | null>(null);

/* ───────────────────────── загрузка кандидатов ───────────────────────── */

async function load(): Promise<void> {
  if (loading.value) return;

  loading.value = true;
  errorText.value = null;
  emptyReason.value = null;
  saveError.value = null;

  try {
    const response = await api.request<LexemeCandidatesResponse>(
      `/sessions/${props.sessionId}/lexeme-candidates`,
      { method: 'POST' },
    );
    candidates.value = candidateDrafts(response);
    emptyReason.value =
      response?.emptyReason ?? (candidates.value.length === 0 ? 'nothing_found' : null);
  } catch (e: any) {
    candidates.value = [];
    errorText.value = extractionErrorText(e?.data?.code, e?.data?.message);
  } finally {
    // Самое важное место: любой исход снимает загрузку — диалог не залипает.
    loading.value = false;
  }
}

watch(open, (value) => {
  if (!value) return;
  candidates.value = [];
  void load();
});

/* ───────────────────────── сохранение ───────────────────────── */

async function save(): Promise<void> {
  if (saving.value || loading.value) return;
  // Пустой перевод — стоп: сервер такую строку отклонит (400).
  if (hasEmptyTranslation(candidates.value)) return;

  const chosen = readyCandidates(candidates.value);
  if (chosen.length === 0) return;

  saving.value = true;
  saveError.value = null;

  let added = 0;
  let existing = 0;
  let failed = 0;

  for (const candidate of chosen) {
    try {
      const item = await api.request<Lexeme>('/lexemes', {
        method: 'POST',
        body: {
          text: candidate.text,
          translation: candidate.translation.trim(),
          context: candidate.context.trim(),
        },
      });
      if (item?.existing) existing += 1;
      else added += 1;
    } catch {
      failed += 1;
    }
  }

  saving.value = false;

  if (added + existing > 0) {
    toast.add({
      title: `Добавлено ${added}, уже было ${existing}`,
      description: failed
        ? `Не сохранилось: ${failed}. Уже добавленные слова не задвоятся — просто повторите.`
        : 'Слова в словаре, карточки для повторения готовы',
      icon: 'i-lucide-book-plus',
      color: failed > 0 ? 'warning' : 'success',
    });
  }

  if (failed > 0) {
    saveError.value =
      'Часть слов не сохранилась — проверьте соединение и повторите. Уже добавленные слова не задвоятся.';
    return;
  }

  open.value = false;
}

function cancel(): void {
  if (saving.value) return;
  open.value = false;
}

/* ───────────────────────── вид на телефоне/десктопе ───────────────────────── */

/**
 * Телефон — `UDrawer` снизу, десктоп — `UModal` (`DESIGN.md` §5). Ширину окна
 * знает только браузер, поэтому обе обёртки под `ClientOnly`: иначе SSR и клиент
 * рендерили бы разные компоненты. Диалог закрыт при монтировании — разницы не
 * видно.
 */
const isPhone = ref(false);
let phoneQuery: MediaQueryList | null = null;
const onPhoneChange = (event: MediaQueryListEvent) => {
  isPhone.value = event.matches;
};

onMounted(() => {
  phoneQuery = window.matchMedia('(max-width: 1023px)');
  isPhone.value = phoneQuery.matches;
  phoneQuery.addEventListener('change', onPhoneChange);
});

onUnmounted(() => {
  phoneQuery?.removeEventListener('change', onPhoneChange);
});

/**
 * Фокус внутрь диалога при открытии (тот же приём, что в форме слова):
 * `UDrawer`/`vaul-vue` намеренно отменяет автофокус reka-ui, и без своего фокуса
 * Tab уходил бы в поля страницы за шитом. Контент живёт в портале и появляется
 * только при открытии — ждём тик и кадр.
 */
const bodyEl = ref<HTMLElement | null>(null);

watch(open, async (value) => {
  if (!value || !import.meta.client) return;
  await nextTick();
  requestAnimationFrame(() => bodyEl.value?.focus({ preventScroll: true }));
});

const title = 'Лексика из занятия';
const description =
  'Слова и короткие выражения из диалога. Проверьте переводы и контекст — лишнее снимите галочкой.';
</script>

<template>
  <ClientOnly>
    <UDrawer
      v-if="isPhone"
      v-model:open="open"
      :title="title"
      :description="description"
      :close="{ size: 'lg' }"
      :dismissible="!saving"
    >
      <template #body>
        <div ref="bodyEl" tabindex="-1" class="focus:outline-none">
          <ChatLexemeCandidates
            :candidates="candidates"
            :loading="loading"
            :error-text="errorText"
            :empty-reason="emptyReason"
            :saving="saving"
            :save-error="saveError"
            @retry="load"
            @save="save"
            @cancel="cancel"
          />
        </div>
      </template>
    </UDrawer>

    <UModal
      v-else
      v-model:open="open"
      :title="title"
      :description="description"
      :close="{ size: 'lg' }"
      :dismissible="!saving"
    >
      <template #body>
        <div ref="bodyEl" tabindex="-1" class="focus:outline-none">
          <ChatLexemeCandidates
            :candidates="candidates"
            :loading="loading"
            :error-text="errorText"
            :empty-reason="emptyReason"
            :saving="saving"
            :save-error="saveError"
            @retry="load"
            @save="save"
            @cancel="cancel"
          />
        </div>
      </template>
    </UModal>
  </ClientOnly>
</template>
