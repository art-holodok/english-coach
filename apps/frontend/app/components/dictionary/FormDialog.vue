<script setup lang="ts">
import type { Lexeme } from '~/utils/lexemes';

/**
 * Диалог формы слова: `UDrawer` снизу на телефоне, `UModal` на десктопе.
 *
 * Почему два вида: на телефоне модальное окно с полями упирается в клавиатуру и
 * уезжает за экран, а выдвижная панель снизу остаётся удобной; на десктопе
 * привычнее модальное окно по центру (`DESIGN.md` §5 — формы из Nuxt UI, свои не
 * пишем). Внутри — одна и та же форма (`DictionaryLexemeForm`), поэтому поля,
 * валидация и кнопки не расходятся между видами.
 *
 * `ClientOnly`: ширина окна известна только в браузере — иначе SSR и клиент
 * рендерили бы разные обёртки. Диалог закрыт при монтировании, так что
 * пользователь разницы не видит.
 */
const open = defineModel<boolean>('open', { default: false });

const props = withDefaults(
  defineProps<{
    mode?: 'create' | 'edit';
    /** Слово, которое правим. */
    lexeme?: Lexeme | null;
    saving?: boolean;
    error?: string | null;
  }>(),
  { mode: 'create', lexeme: null, saving: false, error: null },
);

const emit = defineEmits<{
  submit: [payload: { text: string; translation: string; context: string }];
  cancel: [];
}>();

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

const title = computed(() =>
  props.mode === 'edit' ? 'Изменить слово' : 'Добавить слово',
);

const description = computed(() =>
  props.mode === 'edit'
    ? 'Перевод и контекст. Само слово остаётся прежним'
    : 'Слово или фраза с переводом — карточки для повторения появятся сами',
);

/**
 * Перенос фокуса внутрь диалога при открытии.
 *
 * `UDrawer` построен на `vaul-vue`, а тот намеренно отменяет автофокус reka-ui
 * (чтобы на телефоне не выезжала клавиатура) — без своего фокуса `activeElement`
 * остаётся на кнопке-триггере за оверлеем, и Tab уводит в поля страницы за
 * шитом. Поэтому фокусируем тело диалога (`tabindex="-1"`): дальше Tab идёт по
 * его полям, а диктор читает заголовок. Тот же приём — в `pages/reading/[id].vue`.
 *
 * Для `UModal` фокус уходит в диалог штатно (FocusScope reka-ui), но ставим его
 * сами в обоих случаях — поведение не должно зависеть от внутренностей слоя.
 *
 * Контент живёт в портале и монтируется только при открытии — ждём тик и кадр,
 * чтобы элемент уже был в DOM (иначе фокус улетает на `BODY`).
 */
const bodyEl = ref<HTMLElement | null>(null);

watch(open, async (value) => {
  if (!value || !import.meta.client) return;
  await nextTick();
  requestAnimationFrame(() => bodyEl.value?.focus({ preventScroll: true }));
});
</script>

<template>
  <ClientOnly>
    <UDrawer
      v-if="isPhone"
      v-model:open="open"
      :title="title"
      :description="description"
      :close="{ size: 'lg' }"
    >
      <template #body>
        <div ref="bodyEl" tabindex="-1" class="focus:outline-none">
          <DictionaryLexemeForm
            :mode="mode"
            :lexeme="lexeme"
            :saving="saving"
            :error="error"
            @submit="emit('submit', $event)"
            @cancel="emit('cancel')"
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
    >
      <template #body>
        <div ref="bodyEl" tabindex="-1" class="focus:outline-none">
          <DictionaryLexemeForm
            :mode="mode"
            :lexeme="lexeme"
            :saving="saving"
            :error="error"
            @submit="emit('submit', $event)"
            @cancel="emit('cancel')"
          />
        </div>
      </template>
    </UModal>
  </ClientOnly>
</template>
