import '../env';
import { LlmClient } from '../llm/llm.client';
import { describeLlmConfig, loadLlmConfigFromEnv } from '../llm/llm.config';

/**
 * Модели, которые на этом прогоне получили `429` и «остывают» минуту.
 * Печатаем в конце, чтобы было видно, какая из моделей списка занята
 * (иначе она просто молча пропускалась бы следующими вызовами).
 */
function reportCooling(client: LlmClient): void {
  const cooling = client.coolingModels();
  if (cooling.length > 0) console.error(`warn: в кулдауне после 429: ${cooling.join(', ')}`);
}

/**
 * Проверка связи с LLM с сервера (и из контейнера):
 *
 *   npm run llm:ping --workspace=apps/backend
 *
 * Печатает `ok`/`err`, модель, миллисекунды и расход токенов. Ключ не
 * печатается никогда — конфиг выводится строкой `describeLlmConfig`
 * (`proxy=<есть/нет>, models=..., budget=...`), ошибки проходят через маску
 * внутри клиента. БД не нужна: скрипт работает без Nest и без SQLite.
 */
async function main(): Promise<void> {
  const config = loadLlmConfigFromEnv();
  const client = new LlmClient(config);

  try {
    console.log(describeLlmConfig(config));

    if (!config.apiKey) {
      console.error('err code=llm_unavailable: OPENROUTER_API_KEY не задан');
      process.exitCode = 2;
      return;
    }

    const startedAt = Date.now();
    const result = await client.complete({
      messages: [{ role: 'user', content: 'ping' }],
      temperature: 0,
      maxTokens: 1,
      purpose: 'ping',
    });

    if (result.ok === true) {
      console.log(
        `ok model=${result.model} ms=${result.ms} tokens=${result.usage.tokensIn}/${result.usage.tokensOut}`,
      );
      reportCooling(client);
      process.exitCode = 0;
      return;
    }

    const ms = result.ms ?? Date.now() - startedAt;
    console.error(
      `err code=${result.code} model=${result.model ?? '—'} ms=${ms} ${result.message}`,
    );
    reportCooling(client);
    process.exitCode = 1;
  } finally {
    await client.close();
  }
}

main().catch((error: any) => {
  console.error(`err ${error?.message ?? error}`);
  process.exit(1);
});
