-- D1 schema для API маршрутов (порт YDB таблиц roads/users из backend/handler.py).
-- Применять: wrangler d1 execute nav-db --file=cloudflare_worker/schema.sql
-- TTS-кэш (tts_cache) сюда НЕ переносим — TTS остаётся на Yandex.

-- Реальные папки (иерархия, parent_id для вложенности).
-- visible — показывать ли папку в списках (1/0).
-- price — цена доступа в звёздах Telegram Stars (0 = бесплатно).
CREATE TABLE IF NOT EXISTS folders (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL,
  parent_id INTEGER REFERENCES folders(id),
  owner_tg_id TEXT DEFAULT '',
  visible   INTEGER DEFAULT 1,
  price     INTEGER DEFAULT 0,
  created_at INTEGER DEFAULT (strftime('%s', 'now'))
);

-- Маршруты. id — исторический дискриминатор (всегда 'shared'); составной ключ
-- (id, m) оставлен ради совместимости. folder_id NULL = маршрут в корне.
CREATE TABLE IF NOT EXISTS roads (
  id           TEXT NOT NULL,
  m            TEXT NOT NULL,
  json         TEXT,
  name         TEXT,
  description  TEXT DEFAULT '',
  visible      INTEGER DEFAULT 0,
  creator_name TEXT DEFAULT '',
  folder_id    INTEGER REFERENCES folders(id),
  owner_tg_id  TEXT DEFAULT '',
  PRIMARY KEY (id, m)
);

CREATE INDEX IF NOT EXISTS idx_folders_owner ON folders (owner_tg_id);
CREATE INDEX IF NOT EXISTS idx_roads_visible ON roads (visible);
CREATE INDEX IF NOT EXISTS idx_roads_creator ON roads (id);
CREATE INDEX IF NOT EXISTS idx_roads_folder ON roads (folder_id);
CREATE INDEX IF NOT EXISTS idx_roads_owner ON roads (owner_tg_id);

-- Купленные доступы: user_id — Telegram user id, product_id — путь к папке/продукту.
-- Поддерживает разные типы продуктов (folder_access, premium, donate) и полную историю покупок.
CREATE TABLE IF NOT EXISTS purchases (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         TEXT NOT NULL,
  product_type    TEXT NOT NULL DEFAULT 'folder_access',
  product_id      TEXT NOT NULL,
  charge_id       TEXT UNIQUE,
  payload         TEXT,
  stars           INTEGER NOT NULL DEFAULT 0,
  currency        TEXT DEFAULT 'XTR',
  status          TEXT NOT NULL DEFAULT 'active',
  ts              INTEGER NOT NULL,
  expires_at      INTEGER,
  refunded_at     INTEGER,
  refund_reason   TEXT,
  raw_response    TEXT
);
CREATE INDEX IF NOT EXISTS idx_purchases_user_status ON purchases (user_id, status);
CREATE INDEX IF NOT EXISTS idx_purchases_expires ON purchases (expires_at);
CREATE INDEX IF NOT EXISTS idx_purchases_user_product ON purchases (user_id, product_type, product_id);
-- charge_id уже UNIQUE в определении таблицы — отдельный индекс не нужен.

-- Личная сцена дорожных знаков владельца (формат редактора/PAD).
CREATE TABLE IF NOT EXISTS owner_signs (
  owner_tg_id TEXT PRIMARY KEY,
  data        TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);

-- Корневая папка владельца: одна на Telegram-аккаунт.
CREATE TABLE IF NOT EXISTS owner_roots (
  owner_tg_id TEXT PRIMARY KEY,
  folder_id   INTEGER NOT NULL,
  owner_name  TEXT DEFAULT '',
  owner_avatar TEXT DEFAULT '',
  owner_username TEXT DEFAULT '',
  owner_info  TEXT DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_owner_roots_folder ON owner_roots (folder_id);

-- Просмотренные маршруты пользователя (Telegram ID).
CREATE TABLE IF NOT EXISTS route_views (
  user_id         TEXT NOT NULL,
  m               TEXT NOT NULL,
  first_viewed_at INTEGER NOT NULL,
  last_viewed_at  INTEGER NOT NULL,
  view_count      INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, m)
);
CREATE INDEX IF NOT EXISTS idx_route_views_user ON route_views (user_id);

-- Профили Telegram-пользователей для админки: имя, @username, активность.
-- Заполняется из подписанного initData Mini App и вебхука бота.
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
CREATE INDEX IF NOT EXISTS idx_route_views_m ON route_views (m);
CREATE INDEX IF NOT EXISTS idx_purchases_ts ON purchases (ts);
