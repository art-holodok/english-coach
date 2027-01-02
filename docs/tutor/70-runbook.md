# 70 · Runbook: развёртывание и эксплуатация

Технический чек-лист этапа 1. Пишется для агента (и для владельца, который выполняет команды по подсказке).
Связанные решения: D7 (SQLite), D8 (сети), D15 (бэкапы), D16 (эксплуатация), D19 (HTTPS/DNS-01).

## 0. Что должно быть готово

| Что | Где взять |
|---|---|
| Домен `en-coach.duckdns.org` | DuckDNS, бесплатно (уже зарегистрирован) |
| `DUCKDNS_TOKEN` | личный кабинет DuckDNS |
| ZeroTier-IP LXC | `zerotier-cli listnetworks` внутри LXC |
| Файлы этапа 1 | `docker/compose.tutor.yml`, `docker/caddy/`, `scripts/backup-sqlite.sh` |
| Прокси для LLM (этап 2) | `http://192.168.9.50:10809` — HTTP CONNECT на VPN-gateway (D27); используется модулем `llm` бэкенда |

## 0.1. Стенд: фактические параметры (проверено 2026-11-26…29)

| Параметр | Значение |
|---|---|
| Хост | Proxmox `pve`, **CT 108 `en-coach-app`**, unprivileged |
| ОС / ядро | Debian 13.6 (trixie), kernel `7.0.14-19-pve` |
| Ресурсы | 2 vCPU, 4096 МБ RAM, swap 4 ГБ (учёт cgroup; на хосте `pve` есть swap 4 ГБ — Q4 закрыт 2026-11-30), диск 30 ГБ **ext4** |
| Сеть | **`192.168.9.165/24`**, gw `192.168.9.1` — сегмент агента, **не** домашняя лаба |
| Доступ агента | `ssh tutor` → `192.168.9.165` напрямую, ключ `~/.ssh/id_ed25519` |
| Код | `/srv/tutor` (rsync рабочей копии, `.git` на сервер не переносится) |
| Секреты | `/srv/tutor/docker/env` (600): `DUCKDNS_TOKEN`, `JWT_SECRET`, `APP_ENCRYPTION_KEY`, `ADMIN_PASSWORD`, `LLM_PROXY_URL` |
| Docker | 29.10.1, compose v5.8.0, overlayfs, cgroup v2/systemd → Q5 закрыт |
| Пакеты хоста | git, curl, rsync, sqlite3, jq, less, htop, restic 0.18.0 |
| Стек | `english-tutor-caddy/frontend/backend` — все `healthy`, `restart: unless-stopped` |
| Сертификат | Let's Encrypt **DNS-01** (DuckDNS), выпущен 2026-11-26 14:14 UTC, действует до 2027-02-24 |
| Бэкап | SQLite-копии (`scripts/backup-sqlite.sh`, cron `15 4 * * *`) + restic по SFTP на `pi-agent` (`scripts/backup-restic.sh`, cron `30 4 * * *`); тест восстановления — `scripts/restore-test.sh` (`0 5 1 * *`). Параметры и процедуры — §5–§6 |
| ZeroTier | 1.16.2, узел **`2287d3a154`**, сеть `8d1c…994f` (Private), интерфейс `ztu7tixm5v`, ZT-IP **`10.36.28.40/24`** |
| A-запись | `en-coach.duckdns.org` → **`10.36.28.40`** (ZT-IP) |
| Устройства (ZT) | Mac `8233efe0b8` → `10.36.28.84`; Pixel 7 `6db69a6b2d` → `10.36.28.89` |
| Домашний интернет | за **CGNAT** (`100.106.201.68`, `100.64/10`) → входящие извне невозможны (R19) |

Отличие от исходного плана: контейнер стоит в сегменте агента `192.168.9.0/24`, а не в домашней лабе `192.168.100.0/24`. Принято осознанно: интернет есть (ACME/apt работают), агент подключается напрямую без `ProxyJump`, устройства владельца всё равно ходят через ZeroTier. Цена: с домашнего Wi-Fi доступ идёт через ZT, а не по LAN. Переезд на бридж — `pct set 108 -net0 ...` + reboot, репозиторий и compose от этого не зависят.

LLM-egress (D27, этап 2): провайдеры геоблокируют РФ (`api.openai.com`/`openrouter.ai` → `403`), поэтому LLM-трафик — только через HTTP CONNECT-прокси VPN-gateway `http://192.168.9.50:10809` (`LLM_PROXY_URL`). Прокси — только для LLM-клиента, не глобальный `HTTPS_PROXY`; ZeroTier и ACME идут напрямую. Проверка связи после выкладки: `GET /api/llm/health` под JWT (кэш 60 с); в `prod`-образе едут только `dist/` и prod-зависимости, поэтому `npm run llm:ping --workspace=apps/backend` (ts-node) — для стенда разработки, не для контейнера; в логах бэкенда при старте — `LLM: proxy=<есть/нет>, models=..., budget=.../день`. `403`/`llm_unavailable` — прежде всего проверять `LLM_PROXY_URL` и доступность VPN-gateway, а не ключ. `llm_model_unavailable` — это другое: выбранную в `/settings` модель сняли с производства; код уже повторил вызов на дефолтной модели каталога, а владельцу нужно выбрать живую модель в `/settings` (список правится в `apps/backend/src/llm/llm-catalog.ts`).

## 1. Проверка LXC (закрывает Q4/Q5)

Выполнить **на хосте Proxmox**:

```bash
# Q5: работает ли Docker в контейнере (nesting)?
pct config <CTID> | grep -E 'features|unprivileged|memory|swap'
pct exec <CTID> -- docker version --format '{{.Server.Version}}'
pct exec <CTID> -- docker run --rm hello-world | tail -3

# Q4: swap
pct exec <CTID> -- free -m
pct exec <CTID> -- swapon --show

# ZeroTier внутри LXC: есть ли tun и IP в сети
pct exec <CTID> -- ls -l /dev/net/tun
pct exec <CTID> -- zerotier-cli listnetworks
```

Ожидаемо и как исправить:

| Симптом | Причина / действие |
|---|---|
| `docker: not found` или ошибка overlay | в `/etc/pve/lxc/<CTID>.conf` нужно `features: nesting=1,keyctl=1` |
| `swapon` пусто, swap 0 | добавить `swap: 4096` в конфиг LXC и перезапустить контейнер |
| Контейнеру не хватило памяти, хотя swap «есть» | swap контейнера — обещание хоста: проверить `free -m` / `swapon --show` **на хосте** `pve` (Q4) |
| нет `/dev/net/tun` | добавить в конфиг: `lxc.cgroup2.devices.allow: c 10:200 rwm` и `lxc.mount.entry: /dev/net/tun dev/net/tun none bind,create=file` |
| Docker медленный/падает | `/var/lib/docker` должен лежать на ext4-томе, не на ZFS-overlay |

## 2. DuckDNS: домен, A-запись, токен

Домен `en-coach.duckdns.org` уже зарегистрирован (2026-11-26). Остаётся:

1. **A-запись → ZeroTier-IP**: в кабинете DuckDNS поле `current ip` заменить на ZT-IP контейнера (например `10.147.20.5`) и нажать `update ip`.
   Публичный IP дома указывать **нельзя** — сервер наружу не публикуется.
   Важно: не запускать на роутере/в LXC никакой DuckDNS-апдейтер — он перезапишет A-запись публичным IP, и доступ по домену сломается.
2. **Токен**: строка `token` вверху страницы кабинета → в `docker/env` как `DUCKDNS_TOKEN`.
   Отдельных прав настраивать не нужно: токен правит A- и TXT-записи этой зоны.
3. Проверка: `curl -sS "https://dns.google/resolve?name=en-coach.duckdns.org&type=A"` (или `dig +short`) → должен вернуть ZT-IP.

Особенности DuckDNS, которые влияют на конфиг:

| Ограничение | Следствие |
|---|---|
| Только **одна** TXT-запись (`_acme-challenge`) на домен | Сертификат на apex и на wildcard одновременно не запрашивать — они перезапишут друг друга (Caddyfile это уже учитывает) |
| Аккаунт удаляется при неактивности (вход ≈ раз в 30 дней) | Раз в месяц заходить в кабинет; это же время — проверка бэкапа (§6) |
| Нет вложенных зон/поддоменов | A-запись ровно на apex `en-coach.duckdns.org`; поддомены не нужны |

## 2.1. ZeroTier: доступ с устройств

Сеть **отдельная** от игровой/других проектов (R11): Access Control = Private, свой диапазон auto-assign, без managed-маршрутов.
ID сети — секрет: в git и доки **не коммитим**, храним в кабинете и на сервере (`/root/zt-network-id`, `600`).

```bash
# в контейнере: пакета нет в Debian main, только официальный скрипт (он добавляет репозиторий+ключ)
curl -fsSL https://install.zerotier.com/ -o /tmp/zt.sh && bash /tmp/zt.sh

zerotier-cli info                    # узел online, 10-символьный адрес
zerotier-cli join <NETWORK_ID>
zerotier-cli listnetworks            # OK PRIVATE, <ZT-IP>/24  (ACCESS_DENIED → авторизовать в Members)
zerotier-cli peers                   # PLANET и контроллер сети должны быть DIRECT с латентностью
```

Требуется `/dev/net/tun` в LXC (см. §1); без него в журнале `unable to configure virtual network port: could not open TUN/TAP device`.

После получения ZT-IP — A-запись DuckDNS на него (§2):

```bash
TOKEN=$(grep '^DUCKDNS_TOKEN=' /srv/tutor/docker/env | cut -d= -f2-)
curl -sS "https://www.duckdns.org/update?domains=en-coach&token=$TOKEN&ip=<ZT-IP>"
```

Устройства владельца: в приложении ZeroTier `join` тот же ID, затем авторизовать узел в кабинете. Ограничения: десктоп держит сколько угодно сетей одновременно, **мобильные — только одну**; подсети разных сетей не должны совпадать, managed-маршрута `0.0.0.0/0` быть не должно.

### Мобильный интернет (LTE/5G): что знать

Домашний интернет сервера — **за CGNAT оператора** (`100.64.0.0/10`), входящие извне невозможны.
Поэтому с мобильных данных путь идёт через NAT-punching ZeroTier и поднимается **не сразу: ~40–60 с**
после смены сети (Wi-Fi → LTE). Первое открытие страницы может дать таймаут — просто открыть ещё раз.

Что проверить, если с мобильного не открывается:

```bash
zerotier-cli peers | grep <ZT-адрес-телефона>   # ждём LEAF DIRECT/RELAY с латентностью и свежим lastRX
```

- В приложении ZT на Android должно быть включено **«Allow mobile data»** (иначе VPN выпускает только Wi-Fi);
- Android разрешает **один VPN за раз** — AdGuard/другой VPN/Always-on VPN от чужого приложения надо выключить;
- отключить battery optimization для ZeroTier (Pixel агрессивно усыпляет VPN);
- в access-логе Caddy должен быть `client_ip` телефона: `docker exec english-tutor-caddy-1 grep <ZT-IP> /data/access.log`.

Если узел не появляется в `peers` вообще — оператор режет UDP: тогда рабочий путь только через релей ZT,
а для постоянной работы без Wi-Fi потребуется другой канал (публичный хост/туннель) — это архитектурное решение, не правка конфига (R19).

## 3. Первый запуск

```bash
cd /srv/tutor/docker
cp env.tutor.example env          # вписать DUCKDNS_TOKEN, ACME_EMAIL, JWT_SECRET, APP_ENCRYPTION_KEY
mkdir -p volumes/data volumes/backups
chmod 600 env

# --env-file обязателен: compose ищет .env, а файл называется env.
docker compose --env-file env -f compose.tutor.yml up -d --build
docker compose --env-file env -f compose.tutor.yml ps
docker compose --env-file env -f compose.tutor.yml logs -f caddy | head -50
```

В логах Caddy должно появиться `certificate obtained successfully` для `en-coach.duckdns.org`; первый выпуск занимает 1–3 минуты (DNS-01 + `propagation_delay 15s`).

## 4. Приёмка этапа 1

Статус на 2026-11-29: все пункты ниже — ✅ (включая HTTPS через ZT с Mac и Pixel 7 и автозапуск после `pct reboot`).
Открыт один пункт: нажать «Установить приложение» на Android (сам PWA уже выкачен и работает: SW `active`, манифест читается, офлайн-страница открывается).

| Проверка | Команда / действие | Ожидание |
|---|---|---|
| HTTPS из LAN | `curl -sS --noproxy '*' https://en-coach.duckdns.org/healthz` (с Mac/телефона в ZT-сети) | `ok`, без предупреждений о сертификате |
| HTTPS через ZeroTier | то же с телефона в мобильной сети + ZT | `ok` |
| Сертификат публичный | открыть сайт на Android | нет предупреждения, замок |
| PWA-установка | Chrome на Android → «Установить приложение» | иконка на рабочем столе |
| Вход | залогиниться | редирект на главную, сессия живёт после перезапуска контейнеров |
| Автозапуск | `pct reboot 108`, затем `docker compose ... ps` | все сервисы снова `healthy`, сертификат на месте (`caddy_data`) |
| Бэкап | `cd /srv/tutor && ./scripts/backup-sqlite.sh` | `OK: tutor-*.sqlite.gz`, `integrity_check` = ok |
| Восстановление | см. §6 | данные на месте |

## 5. Cron: бэкапы

```bash
15 4 * * * cd /srv/tutor && ./scripts/backup-sqlite.sh >> docker/volumes/backups/backup.log 2>&1
30 4 * * * cd /srv/tutor && ./scripts/backup-restic.sh >> docker/volumes/backups/restic.log 2>&1
0 5 1 * *  cd /srv/tutor && ./scripts/restore-test.sh >> docker/volumes/backups/restore-test.log 2>&1
```

| Слой | Что делает | Куда |
|---|---|---|
| Локальный | `backup-sqlite.sh`: `sqlite3 .backup` → `tutor-*.sqlite.gz`, ротация 14 дней | `docker/volumes/backups` (тот же диск, что и БД) |
| Внешний (этап 9) | `backup-restic.sh`: restic 0.18.0 по SFTP, шифрованный репозиторий, retention 14 дней / 8 недель / 12 месяцев + `prune` | `pi-agent` (второй LXC, другой диск): `sftp:piagent@192.168.9.155:/home/piagent/backups/tutor-restic` |

Restic: конфиг `/root/.tutor-backup/restic.env`, пароль `/root/.tutor-backup/restic-password` (копия рядом с репозиторием на `pi-agent`, 600), ключ `/root/.ssh/id_restic_backup` — в `authorized_keys` на `pi-agent` ограничен: `restrict,from="192.168.9.165,10.36.28.40",command="/usr/lib/openssh/sftp-server"`. В снимок входят `docker/volumes/backups`, `docker/volumes/data/uploads` (живой `tutor.sqlite*` исключён) и `docker/env`. `restic init` — автоматически при первом запуске; сменить цель (USB/папка хоста) — `RESTIC_REPOSITORY` в `restic.env`. Проверено 2026-12-24: снимок 18 файлов / 249.7 KiB, репозиторий 1.3M.

Файлы книг читалки (`/data/books`, тот же том `volumes/data`, `BOOKS_DIR`) в бэкап не входят: текст глав — в БД (`book_chapters`), оригиналы EPUB/FB2 переносятся с `volumes/data` (`docs/areas/books.md`). Словарь читалки — артефакт сборки (`dict:fetch`), в бэкап не нужен.

## 6. Тест восстановления (раз в месяц, обязательно)

На сервере: `cd /srv/tutor && ./scripts/restore-test.sh` (cron `0 5 1 * *`). Скрипт забирает последний restic-снимок во временный каталог, находит свежий `tutor-*.sqlite.gz`, распаковывает, проверяет `PRAGMA integrity_check` и счётчики ключевых таблиц (`lexemes`, `cards`, `reviews`, `essays`, `error_events`, `migrations`), поднимает временный backend на чистом томе (`--network none`, порт не публикуется) и ждёт `GET /api/health`; за собой чистит. Успех — `OK: восстановление из внешнего бэкапа проверено`, лог — `docker/volumes/backups/restore-test.log`.

Проверено вживую 2026-12-24 (снимок `dd83c1b1`): `integrity_check=ok`, `migrations=16`, `error_events=12`, `/api/health` на чистом томе — `{"status":"ok"}`.

## 7. Типовые проблемы

| Симптом | Что проверить |
|---|---|
| Caddy: `no solvers available for remaining challenges` | не собран образ с DuckDNS-плагином (`docker compose build caddy`), либо DNS-01 не сконфигурирован |
| Caddy: `401`/`403`/`KO` от DuckDNS | неверный или просроченный токен; токен от другого аккаунта |
| Caddy: `propagation timeout` | `propagation_delay 15s` + `resolver 8.8.8.8:53`; проверить, что LXC вообще имеет DNS-egress (ACME без него не работает) |
| SSH: ключ агента не принимается | `~/.ssh/authorized_keys` на сервере содержит CRLF/лишний перевод строки (106 байт вместо 104): перезаписать `printf '%s\n' '<ключ>' > ~/.ssh/authorized_keys` и сверить отпечаток `ssh-keygen -lf` |
| Контейнер не имеет сети / странный шлюз | перепутаны адрес сети и шлюз: правильно `192.168.9.165/24` + gw `192.168.9.1` (`.0` — адрес сети, шлюза `.165` не существует) |
| `scripts/backup-sqlite.sh` падает на интерполяции | в обёртке `compose()` нужны `ENV_FILE` и `--env-file` (секреты в `docker/env`, а не в `.env`) |
| `E: Unable to locate package zerotier-one` | в Debian 13 пакета нет в main: ставить официальным скриптом `https://install.zerotier.com/` (сам добавляет репозиторий) |
| Обновление PWA/манифеста не доезжает до клиента | `/sw.js` и `/manifest.webmanifest` должны отдаваться с `Cache-Control: no-cache` (правило в `docker/caddy/Caddyfile`) |
| Caddy: TXT-запись не создалась при втором домене | у DuckDNS одна TXT-запись; не запрашивать wildcard и apex одновременно |
| Домен перестал открываться, хотя локально всё работает | A-запись в DuckDNS перезаписана на публичный IP (апдейтер, автозаполнение в кабинете) — вернуть ZT-IP |
| Браузер: сертификат невалиден | открывается не тот домен; либо A-запись указывает не туда |
| Caddy отвечает заглушкой «Welcome to caddy» / слушает только `:80` | образ собран базовым: в `docker/caddy/Dockerfile` нет `COPY Caddyfile /etc/caddy/Caddyfile` (грабля, поймана 2026-11-26) |
| compose: `required variable DOMAIN is missing a value` | забыт `--env-file env` (compose ищет `.env`, а секреты лежат в `docker/env`) |
| `curl` к домену изнутри своей же сети идёт мимо и отдаёт `000` | в окружении задан `https_proxy` — добавить `--noproxy '*'` (или `--resolve ... :<LAN-IP>` вместе с `--noproxy`) |
| `502` от Caddy | frontend не поднялся: `docker compose logs frontend`, `curl frontend:3000` изнутри app-net |
| PWA не устанавливается | открыт `http://`, а не `https://`; либо сертификат невалиден |
| С телефона по мобильным данным сайт не открывается, по Wi-Fi — открывается | норма для первого захода: путь поднимается ~40–60 с (CGNAT дома, punching через ZT). Повторить открытие; проверить «Allow mobile data» в ZT, отсутствие второго VPN, battery optimization, и узел в `zerotier-cli peers` (§2.1) |
| Телефона нет в `zerotier-cli peers` с мобильного | узел не авторизован в Members, либо ZT не получил VPN-слот (другой VPN), либо оператор режет UDP 9993/443 |
| Сайт открылся на Mac, но не на телефоне | сравнивать не «работает/нет», а `client_ip` в `/data/access.log`: если запросов с ZT-IP телефона нет — проблема в ZT-пути, а не в Caddy |
| Продление не пришло | `docker compose logs caddy | grep -i renew`; срок: `openssl s_client -connect en-coach.duckdns.org:443 -servername en-coach.duckdns.org </dev/null 2>/dev/null | openssl x509 -noout -dates` (R16) |

## 8. Обновление приложения (rsync с машины разработчика)

**На сервере нет git-репозитория**: в `/srv/tutor` отсутствует `.git` (код переносится rsync-ом, см. §0.1), поэтому `git pull` на сервере невыполним — источник правды по коду остаётся рабочая копия на машине разработчика.

Выкладка целиком — две команды **с машины разработчика** (проверено 2026-12-02 и 2026-12-11, exit 0):

```bash
cd /srv/projects/english-coach
rsync -az --delete --exclude .git --exclude node_modules --exclude docker/env \
  --exclude docker/volumes --exclude logs --exclude screenshots --exclude test-results \
  --exclude playwright-report --exclude .nuxt --exclude 'apps/frontend/.nuxt' \
  --exclude 'apps/frontend/.output' --exclude 'apps/backend/dist' \
  --exclude 'apps/backend/data' --exclude 'apps/backend/.env.local' \
  -e 'ssh -o BatchMode=yes' ./ tutor:/srv/tutor/
ssh tutor 'cd /srv/tutor/docker && docker compose --env-file env -f compose.tutor.yml up -d --build'
```

**Выкладка 2026-12-24** (этапы 6–9 целиком: сочинения, упражнения на чанках, план 8.1/8.2/8.3, чтение в плане, приоритеты навыков, бэкапы restic): миграции `AddExercises`, `AddPlanner`, `AddReadingEvents` накатились (всего 16, последняя `AddReadingEvents`), контейнеры `healthy`, `/healthz` = `ok`. Если сборка зависает с ошибкой buildkit `only one connection allowed` — помогает перезапуск команды с `setsid nohup docker compose --env-file env -f compose.tutor.yml up -d --build >/tmp/deploy-build.log 2>&1 &` (результат — в `/tmp/deploy-build.log`).

Почему именно так: `--delete` синхронизирует удаления, поэтому исключения обязательны — `docker/env` (секреты) и `docker/volumes` (данные SQLite, бэкапы) **нельзя** перетирать, они живут только на сервере; `node_modules`, `.nuxt`, `.output`, `dist`, логи, скриншоты и отчёты Playwright — артефакты сборки/прогонов, они собираются в образе; `apps/backend/data` (дев-БД, книги, загрузки) и `apps/backend/.env.local` (локальный ключ Groq) — только dev, на прод не едут (иначе `--delete` подменяет прод-каталог дев-данными); `.git` не переносится сознательно — сервер только рантайм, история версий в репозитории разработчика.

**Правка только бэкенда** (срочный фикс шлюза и т.п.) — пересобирается один сервис, frontend и Caddy не трогаются (так выложен `bf95036` с отключением рассуждений моделей, 2026-12-11):

```bash
ssh tutor 'cd /srv/tutor/docker && docker compose --env-file env -f compose.tutor.yml up -d --build backend'
```

**Переменные окружения — только на сервере.** `docker/env` не приезжает rsync-ом: `LLM_MODELS` / `LLM_DAILY_TOKEN_LIMIT` дописываются вручную (файл 600, перед правкой — копия `env.bak.<дата>-<время>`), после правки нужен `up -d`, иначе контейнер живёт со старым окружением.

**Сборка frontend тянет словарь из интернета.** `docker/Dockerfile.frontend` перед `nuxi build` вызывает `scripts/fetch-dict.mjs` и качает запиненный zip словаря с github.com (≈ 6 МБ, sha256): сборке нужен egress к github.com, локальный `public/dict` в образ не едет (`.dockerignore`), билд дольше на ~10–20 с. В рантайме внешних запросов нет (`docs/areas/lexemes.md`).

**Сборка backend тянет Piper и голос (озвучка, 12.2).** `docker/Dockerfile.backend` ставит `piper-tts==1.9.3` (Debian-база: у onnxruntime/numpy нет musl-колёс) и на этапе сборки качает голос `en_US-ryan-high.onnx` + `.onnx.json` в `/app/apps/backend/data/tts` через `scripts/fetch-piper-voice.mjs` (~120 МБ с huggingface.co — сборке нужен egress; в git голос не лежит). В `docker/env` добавить `TTS_ENABLED=true` (остальное задаёт `compose.tutor.yml`: `PIPER_MODEL_PATH`, `TTS_CACHE_DIR=/data/tts` — кэш wav на томе данных). Синтез локальный, в рантайме внешняя сеть не нужна; лицензии (piper-tts GPL-3.0, голос CC BY-NC-SA 4.0) — `docs/areas/speech.md`.

### Миграции БД — автоматически, руками не запускать

При старте контейнера backend (`DB_SYNCHRONIZE=false` → `migrationsRun: true`) TypeORM сам применяет неприменённые миграции; отдельного шага «накатить миграции» в процедуре выкладки нет. Проверка — внутри контейнера backend:

```bash
cd /srv/tutor/docker
docker compose --env-file env -f compose.tutor.yml exec -T backend \
  sqlite3 /data/tutor.sqlite 'select name from migrations;'
```

Если ожидаемой миграции в списке нет — смотреть `docker compose logs backend`: ошибка наката (как правило, конфликт схемы) видна там же, и контейнер не переходит в `healthy`. Проверено 2026-12-11: накатились все ожидаемые (`AddCards`, `AddLexemeManualSource`, `AddLlmCalls`, `AddChatSessionsProfile`, `AddErrorTracking`, `AddDrillAttempts`, `AddThemeProfiles`, `AddTranslations` — всего 13 записей), ошибок наката в логах нет.

### Что ожидать в логах backend

При старте — одна строка состояния LLM: `LLM: proxy=есть, models=nvidia/nemotron-3.5-super-vl:free, nvidia/nemotron-3.5-lightning:free, … budget=200000/день`. `proxy=нет` или пустой `models` — сразу смотреть `docker/env` (`LLM_PROXY_URL`, `LLM_MODELS`). На каждый вызов — строка с `model`, `purpose`, `tokens`, `ms`, `status`; текстов владельца и промптов там быть не должно (`docker compose logs backend | grep -c excerpt` → `0`).

### 429 и «думающие» модели — не ошибка выкладки

- `429 temporarily rate-limited upstream` — лимит провайдера, а не шлюза. Шлюз сам переходит к следующей модели (`resolveModels`: явная из `/settings` → остальные `LLM_MODELS`) и пишет по одной `warn`-строке на модель; чат и перевод работают, ответ даёт другая модель. У первой модели 429 повторяется только один раз (короткая пауза ≤ 0.5 с), поэтому ответ приходит быстро, а не через 5–6 с. Модель, получившая 429, следующие ~60 с не перебирается (кулдаун) — если в логах видно, что она пропускается, это норма. Если 429 у всех моделей списка — шлюз всё равно перебирает полный список и лишь потом отдаёт `llm_unavailable`: ждать или сменить модель в `/settings`.
- Модель с обязательными рассуждениями в каталог не попадает: шлюз всегда отключает reasoning, такую модель провайдер отвергает с `400` (так выбыл `meta/muse-ember-1.1:free`). Если после смены модели в `/settings` каждый ответ — `llm_unavailable` без `429` в логах, смотреть `GET /api/llm/health`: секция `catalog` показывает, какие модели каталога реально отвечают.
- Пустой ответ при малом `max_tokens` (`finish_reason=length`) — «думающая» модель ушла в reasoning. Шлюз отключает рассуждения в каждом запросе (`reasoning: { enabled: false }`); если пустые ответы вернулись — проверить, что в контейнере свежий образ backend, и пересобрать его.

### Проверка после выкладки

```bash
# 1. smoke: домен должен отвечать ok
curl -sS --noproxy '*' https://en-coach.duckdns.org/healthz

# 2. код в браузере: скриншоты + ошибки консоли/запросов (из корня репо)
npm run ui:check:prod

# 3. дизайн-система и a11y (18 конфигураций, ожидается 0 критичных)
npm run design:check:prod

# 4. LLM со стороны API (под JWT): ok: true и реальная модель из списка
curl -sS --noproxy '*' -H "Cookie: <сессия из браузера>" https://en-coach.duckdns.org/api/llm/health
```

Важно про DNS: **изнутри LXC** домен `en-coach.duckdns.org` резолвится, **с машины разработчика — нет** (в домашней сети имя не разрешается). Скрипты `ui:check:prod`/`design:check:prod` решают это сами (`design:check:prod` передаёт `--resolve en-coach.duckdns.org:192.168.9.165`); при ручных `curl` с машины разработчика нужен `--resolve en-coach.duckdns.org:443:192.168.9.165`.

Без blue-green и CI (D16): короткий простой при пересборке принят.

## 9. Что нельзя делать

- Не пробрасывать 80/443 наружу и не публиковать A-запись на публичный IP.
- Не монтировать `/var/run/docker.sock` ни в один контейнер (D19).
- Не копировать `.sqlite` через `cp` при работающем сервисе (только `.backup`).
- Не класть `volumes/data` в Syncthing/облако.
- Не коммитить `docker/env`.
