# =============================================================================
# Caddy с DNS-плагином DuckDNS — для ACME DNS-01 challenge.
#
# Зачем кастомная сборка: стандартный образ Caddy не умеет править DNS-записи,
# а нам нужен именно DNS-01 (сервер закрыт, HTTP-01 недоступен) — см. D19 в
# docs/tutor/10-decisions.md.
#
# Модуль: github.com/caddy-dns/duckdns (провайдер `duckdns` в Caddyfile).
# Обновление Caddy: пересобрать образ (`docker compose build caddy`).
# =============================================================================

FROM caddy:2-builder AS builder

RUN xcaddy build \
    --with github.com/caddy-dns/duckdns

FROM caddy:2

COPY --from=builder /usr/bin/caddy /usr/bin/caddy

# Проверка, что плагин действительно вкомпилирован (полезно в логах сборки).
RUN caddy list-modules | grep -q dns.providers.duckdns

# Наш Caddyfile. Без этой строки образ запускает дефолтный /etc/caddy/Caddyfile
# из базового образа (заглушка на :80) — и никакого ACME не происходит.
COPY Caddyfile /etc/caddy/Caddyfile
