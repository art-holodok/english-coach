import { test, expect } from '@playwright/test';
import axios from 'axios';

// API-спека счётчика открытий приложения. Браузер не нужен: только axios к backend.
// Адреса — как в basic.spec.ts. В окружении агента заданы http(s)_proxy, поэтому
// для localhost-API прокси отключаем явно (иначе 503 от прокси-гейтвея).
const API_URL = process.env.E2E_API_URL || 'http://localhost:3001/api';
const API = { baseURL: API_URL, proxy: false as const, validateStatus: () => true };

test.describe('App opens counter (API)', () => {
  // ── POST /api/app-opens → 201 { ok: true } ─────────────────────────
  test('should record app open', async () => {
    const res = await axios.post('/app-opens', {}, API);

    expect(res.status).toBe(201);
    expect(res.data).toEqual({ ok: true });
  });

  // ── Статистика после записи открытия ──────────────────────────────
  // Спека самодостаточна: сначала пишем открытие, потом читаем агрегаты —
  // от других тестов и их порядка не зависит.
  test('should return stats with 7 days after recording an open', async () => {
    const openRes = await axios.post('/app-opens', {}, API);
    expect(openRes.status).toBe(201);

    const res = await axios.get('/app-opens/stats', API);
    expect(res.status).toBe(200);

    const { total, week, today, days } = res.data;

    expect(total).toBeGreaterThanOrEqual(1);
    expect(today).toBeGreaterThanOrEqual(1);
    expect(week).toBeGreaterThanOrEqual(today);

    // Ровно 7 календарных дней: от 6 дней назад до сегодня.
    expect(Array.isArray(days)).toBe(true);
    expect(days).toHaveLength(7);

    for (const day of days) {
      expect(day.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(typeof day.count).toBe('number');
      expect(day.count).toBeGreaterThanOrEqual(0);
    }

    // Дни идут по возрастанию даты, последний — сегодня (по сумме дней = неделя).
    const dates = days.map((d: { date: string }) => d.date);
    expect([...dates].sort()).toEqual(dates);

    const sumOfDays = days.reduce((acc: number, d: { count: number }) => acc + d.count, 0);
    expect(sumOfDays).toBe(week);

    // Сегодня — последний элемент списка, его счётчик совпадает с `today`.
    expect(days[6].count).toBe(today);
  });
});
