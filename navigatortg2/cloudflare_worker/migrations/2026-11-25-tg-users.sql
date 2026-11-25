-- Профили Telegram-пользователей: имя, @username и активность.
-- Нужны админке, чтобы видеть, кто смотрел маршруты и покупал папки.
--
-- Для старых просмотров и покупок создаются строки-заглушки: имя и username
-- подтянутся при следующем входе в Mini App или вручную через getChat.
--
-- Применять: wrangler d1 execute nav-db --remote --file=cloudflare_worker/migrations/2026-11-25-tg-users.sql

CREATE TABLE IF NOT EXISTS tg_users (
  user_id            TEXT PRIMARY KEY,
  username           TEXT DEFAULT '',
  first_name         TEXT DEFAULT '',
  last_name          TEXT DEFAULT '',
  language_code      TEXT DEFAULT '',
  is_premium         INTEGER DEFAULT 0,
  first_seen_at      INTEGER NOT NULL DEFAULT 0,
  last_seen_at       INTEGER NOT NULL DEFAULT 0,
  profile_updated_at INTEGER DEFAULT 0,
  profile_source     TEXT DEFAULT 'initdata'
);

CREATE INDEX IF NOT EXISTS idx_tg_users_username ON tg_users (username);
CREATE INDEX IF NOT EXISTS idx_tg_users_last_seen ON tg_users (last_seen_at);

-- Админка: топ маршрутов и последние покупки.
CREATE INDEX IF NOT EXISTS idx_route_views_m ON route_views (m);
CREATE INDEX IF NOT EXISTS idx_purchases_ts ON purchases (ts);

-- Старые просмотры: только Telegram ID, без веб-аккаунтов web:<uuid>.
INSERT OR IGNORE INTO tg_users (user_id, first_seen_at, last_seen_at)
SELECT DISTINCT user_id, 0, 0
FROM route_views
WHERE user_id NOT LIKE 'web:%';

-- Старые покупки: user_id — Telegram ID, у веб-покупок он пустой.
INSERT OR IGNORE INTO tg_users (user_id, first_seen_at, last_seen_at)
SELECT DISTINCT user_id, 0, 0
FROM purchases
WHERE user_id IS NOT NULL AND user_id <> '' AND user_id NOT LIKE 'web:%';
