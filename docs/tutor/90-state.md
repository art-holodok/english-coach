# 90 · Текущее состояние и следующий шаг

> Обновлён: **2026-11-26 (вечер)**. Это «эстафетная палочка»: читать первым после `README.md`, чтобы понять, где мы остановились.
> Правило: при каждом существенном сдвиге обновлять этот файл, а не только `50-risks-and-questions.md`.

## Где мы находимся

| Этап | Статус |
|---|---|
| Проектирование (D17–D27, архитектура, скоуп) | ✅ завершено |
| Этап 1 «Фундамент» — инфраструктура (compose, Caddy/DNS-01, бэкап) | ✅ **развёрнуто на LXC: стек поднят, сертификат выпущен, бэкап по cron** |
| Этап 1 «Фундамент» — ZeroTier (доступ с Mac/Android) | ✅ сеть поднята, A-запись переключена на ZT-IP |
| Этап 1 «Фундамент» — UI-оболочка (shadcn-токены, Cmd+K, вход, счётчик открытий) | ⬜ не начато |
| Этапы 2–9 | ⬜ не начаты |

Кода приложения ещё нет: в стеке крутится шаблон `vibecode-setup` (страница-заглушка с заголовком «English Coach», `/api/health`). Задача этапа 1 — доказать, что инфраструктура работает, а не наполнить её.

## Развёртывание: факты (2026-11-26)

| Параметр | Значение |
|---|---|
| Хост | Proxmox `pve`, **CT 108 `en-coach-app`**, unprivileged |
| ОС / ядро | Debian 13.6 (trixie), kernel `7.0.14-19-pve` |
| Ресурсы | 2 vCPU, 4096 МБ RAM, swap 4 ГБ (**виртуальный**, учёт cgroup), диск 30 ГБ **ext4** (не ZFS) |
| Сеть | **`192.168.9.165/24`**, gw `192.168.9.1` — сегмент, где живёт агент, **не** домашняя лаба |
| Доступ агента | `ssh tutor` → `192.168.9.165`, напрямую (ProxyJump не нужен), ключ `~/.ssh/id_ed25519` |
| Код | `/srv/tutor` (rsync рабочей копии, `.git` на сервер не переносится) |
| Секреты | `/srv/tutor/docker/env` (права 600): `DUCKDNS_TOKEN`, `JWT_SECRET`, `APP_ENCRYPTION_KEY`, `ADMIN_PASSWORD`, `LLM_PROXY_URL` |
| Docker | 29.10.1, compose v5.8.0, overlayfs, cgroup v2/systemd → **Q5 закрыт** |
| Пакеты хоста | git, curl, rsync, sqlite3, jq, less, htop |
| Стек | `english-tutor-caddy/frontend/backend` — все `healthy`, `restart: unless-stopped` |
| Сертификат | Let's Encrypt **DNS-01** (DuckDNS), выпущен 2026-11-26 14:14 UTC, действует до 2027-02-24 |
| Проверено | `/healthz` → `ok`, `/` → 200 («English Coach»), `/api/health` → `{"status":"ok"}`, TLS-цепочка валидна с внешней машины |
| Бэкап | `scripts/backup-sqlite.sh` прогнан вручную, `integrity_check` = ok, восстановление проверено; cron `15 4 * * *` |
| ZeroTier | 1.16.2, узел **`2287d3a154`**, сеть `8d1c…994f` (Private), интерфейс `ztu7tixm5v`, **ZT-IP `10.36.28.40/24`**, статус `OK` |
| A-запись | `en-coach.duckdns.org` → **`10.36.28.40`** (обновлена через DuckDNS API 2026-11-26) |
| HTTPS через ZT | `curl https://en-coach.duckdns.org/healthz` изнутри ZT → `200`, `remote_ip=10.36.28.40`, `tls_verify=0` |

Запуск стека (с `--env-file`, иначе compose падает на `${DUCKDNS_TOKEN:?}`):

```bash
cd /srv/tutor/docker
docker compose --env-file env -f compose.tutor.yml up -d --build
docker compose --env-file env -f compose.tutor.yml logs -f caddy | head -50   # ждём certificate obtained successfully
```

## Топология (фактическая)

```
агент 192.168.9.155 ──LAN──► en-coach-app 192.168.9.165 (CT 108 на pve)
                                  │ default gw 192.168.9.1 → интернет есть
VPN-gateway 192.168.9.50: HTTP CONNECT :10809 (LLM-egress, D27)
                   eth0 192.168.100.2 → домашняя лаба 192.168.100.0/24 (Proxmox 192.168.100.1)
```

Отличие от первоначального плана: контейнер создан в сегменте агента `192.168.9.0/24`, а не в домашней лабе `192.168.100.0/24`. Принято осознанно:

- интернет здесь есть (проверено), ACME и apt работают;
- агент подключается напрямую, без хрупкого `ProxyJump`;
- устройства владельца всё равно ходят через ZeroTier (D19) — сегмент на это не влияет.

Цена: с домашнего Wi-Fi доступ идёт через ZT, а не по локальной сети. Если это станет мешать — переезд на бридж `192.168.100.0/24` = `pct set 108 -net0 ...` + reboot, репозиторий и compose от этого не зависят.

## Приёмка §4 runbook: статус

| Проверка | Статус |
|---|---|
| Сертификат Let's Encrypt | ✅ выпущен, валиден до 2027-02-24 |
| `/healthz` | ✅ `200 ok` |
| `/` и `/api/health` | ✅ `200`, `{"status":"ok"}` |
| HTTPS через ZT-интерфейс | ✅ `remote_ip=10.36.28.40`, цепочка валидна |
| A-запись DuckDNS → ZT-IP | ✅ `10.36.28.40` |
| Бэкап + восстановление | ✅ `integrity_check = ok` |
| Автозапуск после reboot | ✅ стек поднялся сам (`restart: unless-stopped`), сертификат сохранился в `caddy_data` |
| Mac / Android вручную | ⬜ за владельцем |
| Установка PWA | ⬜ нужен manifest + service worker (UI-оболочка) |

## Что исправлено по ходу развёртывания (грабли на будущее)

| Проблема | Решение |
|---|---|
| Ключ агента не принимался: `authorized_keys` 106 байт вместо 104 | вставка добавила CRLF/перенос строки; перезаписать `printf '%s\n' '<ключ>' > ~/.ssh/authorized_keys` и сверить `ssh-keygen -lf` |
| Контейнер получил IP `192.168.9.0/24` и шлюз `192.168.9.165` (перепутаны) | `.0` — адрес сети, шлюза `.165` не существует; правильные значения: `192.168.9.165/24` + gw `192.168.9.1` |
| Caddy отдавал дефолтную заглушку и слушал только `:80` | в `docker/caddy/Dockerfile` не было `COPY Caddyfile /etc/caddy/Caddyfile` — базовый образ запускал свой конфиг |
| `docker compose` падал: `required variable DOMAIN is missing a value` | нужен `--env-file env`: секреты лежат в `docker/env`, а не в `.env` |
| `scripts/backup-sqlite.sh` падал на интерполяции | добавлен `ENV_FILE` и `--env-file` в обёртку `compose()` |
| `curl` к своему домену отдавал `000` | в окружении задан `https_proxy`; для локальных проверок `--noproxy '*'` |
| `E: Unable to locate package zerotier-one` | в Debian 13 пакета нет в main; ставить официальным скриптом `https://install.zerotier.com/` (он сам добавляет репозиторий) |

## Домен и сертификаты

| Параметр | Значение |
|---|---|
| Домен | **`en-coach.duckdns.org`** (DuckDNS, бесплатно) |
| Проверка ACME | DNS-01 (TXT `_acme-challenge`), Caddy + модуль `caddy-dns/duckdns` |
| A-запись | **`10.36.28.40`** (ZeroTier-IP контейнера; переключена с публичного `103.126.50.74` 2026-11-26) |
| Почему не deSEC | форма Managed DNS требует домен с TLD, ветка `dedyn.io` была недоступна |
| Устройства | публичный сертификат → ничего не устанавливать на Mac/Android |

Ограничения DuckDNS (учтены в Caddyfile и runbook): одна TXT-запись на домен (apex и wildcard одновременно не запрашивать), нет вложенных зон, аккаунт удаляется при неактивности ~30 дней, **никаких DDNS-апдейтеров** — они перезапишут A-запись публичным IP.

## LLM-egress (D27, закрывает Q9)

Провайдеры геоблокируют РФ (проверено из контейнера: `api.openai.com` → `403 unsupported_country_region_territory`, `openrouter.ai` → `403 security policy`). Российские реселлеры — отклонены владельцем.

Решение: LLM-трафик только через **HTTP CONNECT-прокси VPN-gateway `http://192.168.9.50:10809`** (`LLM_PROXY_URL` в `docker/env`). Проверено: через прокси OpenRouter отдаёт `200` и список моделей, OpenAI/Anthropic — `401` (нужен только ключ). Прозрачно для этапа 1: сейчас переменная не используется.

Правила: прокси применяется только к LLM-клиенту (не глобальный `HTTPS_PROXY`); ZeroTier и ACME идут напрямую; при недоступности прокси recognition-повторение продолжает работать офлайн (D23), продукция деградирует явной ошибкой. Риск — R18.

## Что лежит в репозитории (этап 1)

| Файл | Назначение |
|---|---|
| `docker/compose.tutor.yml` | caddy + frontend + backend (SQLite); лимиты RAM; `pi-worker` закомментирован до этапа 6; без `docker.sock` |
| `docker/caddy/{Dockerfile,Caddyfile}` | Caddy 2 + `caddy-dns/duckdns`, DNS-01, `/healthz`, стриминг, логи |
| `docker/env.tutor.example` | шаблон секретов (`DOMAIN`, `DUCKDNS_TOKEN`, `ACME_EMAIL`, `JWT_SECRET`, `APP_ENCRYPTION_KEY`, `OPENROUTER_API_KEY`, `LLM_PROXY_URL`) |
| `docker/Dockerfile.backend`, `Dockerfile.frontend` | из шаблона; backend собирается с SQLite-драйвером |
| `scripts/backup-sqlite.sh` | `.backup` + `integrity_check` + gzip + ротация 14 дней |
| `docs/tutor/70-runbook.md` | проверка LXC, DuckDNS, первый запуск, приёмка, траблшутинг |

Git: `origin` → **`git@github.com:art-holodok/english-coach.git`** (private), `upstream` → шаблон `vibecode-setup` (fetch-only, push отключён).
Ветка `master` в синхроне с `origin/master`; последние коммиты: `d63a6a8` (ZeroTier + приёмка) → `4bd12b8` (Caddyfile в образ + факты развёртывания) → `7230190` (D27 + `--env-file`) → `e6d92d5` (90-state).

## Что осталось до приёмки этапа 1

Инфраструктура готова. Осталось три пункта, ни один не блокирует следующий шаг:

1. **Приёмка с устройств владельца** (единственное, что агент не может проверить сам):
   - Mac: `zerotier-cli join <NETWORK_ID>` (полный ID — в кабинете или `/root/zt-network-id` на сервере, в git **не коммитим**), авторизовать узел в Members кабинета;
   - Android: то же; помнить, что мобильные держат **только одну ZT-сеть** за раз — игровую придётся выключить;
   - открыть `https://en-coach.duckdns.org/` → зелёный замок, заголовок «English Coach».
2. **UI-оболочка этапа 1** (не зависит ни от сети, ни от ZT): shadcn-токены, рейл/сайдбар, Cmd+K, вход, счётчик `app_opens` (D25).
   Там же — **PWA**: шаблон не отдаёт `manifest.webmanifest` и service worker (проверено: все 404), поэтому пункт «установка на Android» из §4 runbook пока не проходится. Это часть UI-оболочки, а не инфраструктуры.
3. **Q4** — `free -m` на хосте `pve`: в контейнере «4 ГБ swap» — учёт cgroup (`swapon --show` → `none virtual`), а не гарантия, что хосту есть куда свопиться (R4).

## Открытые вопросы

| # | Вопрос | Блокирует |
|---|---|---|
| Q3 | Готов ли владелец к платному LLM для голоса (позже), в каком бюджете? | этап голоса (v2) |
| Q4 | Есть ли на хосте Proxmox swap (можно ли реально дать контейнеру 2–4 ГБ)? | стабильность dev (R4) |
| Q6 | Точные описания упражнений лексического подхода (владелец опишет на этапе 7) | какие примитивы-рендереры строить |

Закрыты: Q1 (импорт Quizlet не нужен), Q2/Q7/Q8 (DuckDNS + `en-coach.duckdns.org`), **Q5 (Docker в LXC — работает)**, **Q9 (LLM-egress через прокси VPN-gateway, D27)**. ZeroTier-инфраструктура доступна: `PLANET` — DIRECT 194 ms, контроллер сети — DIRECT 215 ms, UDP не режется.

## Чего не делать на этом шаге

- Не начинать этапы 2+ (профиль, LLM, карточки) до приёмки этапа 1.
- Не строить конструктор упражнений и не добавлять «пока заодно» финансы/заметки (R2).
- Не публиковать сервер наружу и не пробрасывать 80/443 на публичный IP; A-запись — только на ZT-IP.
- Не монтировать `docker.sock` ни в один контейнер.
- Не коммитить `docker/env`, `docker/volumes/`, ID ZeroTier-сети.

## Журнал сессии 2026-11-26

1. Доступ к LXC налажен (ключ, `ssh tutor`), проверены ресурсы и Docker → **Q5 закрыт**.
2. Исправлена сеть контейнера (`.0`/`.165` → `192.168.9.165/24`, gw `.1`).
3. Поставлены базовые пакеты, Docker Engine 29.10.1 + compose v5.8.0.
4. Код перенесён в `/srv/tutor`; создан `docker/env` (600) со сгенерированными секретами.
5. Собраны три образа, поднят стек, **выпущен сертификат** DNS-01 (до 2027-02-24).
6. Исправлены три бага: `COPY Caddyfile` в образе Caddy, `--env-file env` в compose и в бэкап-скрипте.
7. Бэкап прогнан, восстановление проверено, cron `15 4 * * *` установлен.
8. Зафиксировано решение **D27** (LLM только через прокси VPN-gateway; Q9 закрыт, риск R18).
9. ZeroTier 1.16.2 установлен, сеть `8d1c…994f` поднята, ZT-IP `10.36.28.40`.
10. A-запись DuckDNS переключена на ZT-IP; HTTPS через ZT-интерфейс проверен.
11. Проект привязан к своему репозиторию: `origin` → `github.com:art-holodok/english-coach` (private), история запушена; шаблон остался как `upstream` (fetch-only). `docker/env` выведен из индекса, паттерн `.gitignore` исправлен (ведущий слеш матчил только корень).

## Как продолжить завтра

```bash
ssh tutor                                                       # доступ (192.168.9.165)
cd /srv/tutor/docker && docker compose --env-file env -f compose.tutor.yml ps
curl -sS --noproxy '*' https://en-coach.duckdns.org/healthz      # ok
docker compose --env-file env -f compose.tutor.yml logs --tail=30 caddy | grep -i cert
```

Приоритет: (1) приёмка с Mac/Android, (2) UI-оболочка этапа 1 + PWA (manifest, service worker, офлайн-шелл), (3) ответ на Q4. Этапы 2+ не начинать до приёмки этапа 1.

Выкладка правок из репозитория на сервер:

```bash
cd /srv/projects/english-coach
rsync -az --exclude .git --exclude node_modules --exclude docker/env --exclude docker/volumes \
  -e 'ssh -o BatchMode=yes' ./ tutor:/srv/tutor/
ssh tutor 'cd /srv/tutor/docker && docker compose --env-file env -f compose.tutor.yml up -d --build'
```

## Промпт для нового чата

```
Проект lifespace_manager — персональный репетитор английского.
Прочитай docs/tutor/README.md, затем 90-state.md (текущее состояние), 10-decisions.md,
20-architecture.md, 70-runbook.md. Этап 1 «Фундамент»: инфраструктура развёрнута и проверена —
CT 108 en-coach-app (192.168.9.165), стек healthy, сертификат Let's Encrypt (DNS-01),
ZeroTier поднят (ZT-IP 10.36.28.40, A-запись DuckDNS на него), бэкап по cron + проверенное восстановление.
Осталось: приёмка с Mac/Android, UI-оболочка этапа 1 (shadcn-токены, рейл, Cmd+K, вход,
счётчик app_opens) + PWA (manifest и service worker — сейчас 404), ответ на Q4 (swap хоста).
Доступ: ssh tutor (192.168.9.165, напрямую).
Продолжи с разделов «Что осталось до приёмки этапа 1» и «Как продолжить завтра».
По завершении обнови 90-state.md и 50-risks-and-questions.md. Не начинай этапы 2+ до приёмки этапа 1.
LLM-трафик — только через прокси 192.168.9.50:10809 (D27), РФ-посредники запрещены.
```
