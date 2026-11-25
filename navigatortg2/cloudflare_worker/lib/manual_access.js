// Ручной доступ ко всем платным папкам.
//
// Полностью обратимая функция: не добавляет таблиц и колонок, использует
// только существующие поля purchases. Одна строка на пользователя:
//   product_type = 'all_folders'
//   product_id   = '*'
//   provider     = 'admin'
//   stars        = 0
//
// Удаление функции:
//   1. откатить код;
//   2. DELETE FROM purchases WHERE product_type = 'all_folders';
//
// Уведомления и записи в tg_users не создаются.

export const ALL_FOLDERS = 'all_folders';
export const MAX_DAYS = 3650;

const DAY = 24 * 3600;

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function normalizeUserId(value) {
  const id = String(value == null ? '' : value).trim();
  return /^\d+$/.test(id) ? id : '';
}

// Текущее состояние ручного доступа по Telegram ID.
export async function getAllFoldersAccess(env, userId) {
  const id = normalizeUserId(userId);
  if (!id) return null;

  const row = await env.DB.prepare(
    `SELECT id, user_id, status, ts, expires_at, charge_id, provider
       FROM purchases
      WHERE user_id = ? AND product_type = ?
      ORDER BY ts DESC, id DESC
      LIMIT 1`
  ).bind(id, ALL_FOLDERS).first();

  if (!row) {
    return {
      user_id: id,
      active: false,
      status: '',
      ts: 0,
      expires_at: 0,
      charge_id: '',
      provider: '',
    };
  }

  return {
    user_id: id,
    active: row.status === 'active' && Number(row.expires_at) > nowSec(),
    status: row.status || '',
    ts: Number(row.ts) || 0,
    expires_at: Number(row.expires_at) || 0,
    charge_id: row.charge_id || '',
    provider: row.provider || '',
  };
}

// Выдать доступ на N дней. Повторная выдача заменяет срок: одна строка
// на пользователя, без дублей.
export async function grantAllFolders(env, userId, days) {
  const id = normalizeUserId(userId);
  if (!id) return { ok: false, error: 'bad_user_id' };

  const count = Math.floor(Number(days));
  if (!Number.isFinite(count) || count < 1 || count > MAX_DAYS) {
    return { ok: false, error: 'bad_days' };
  }

  const now = nowSec();
  const expiresAt = now + count * DAY;
  const chargeId = `admin:all:${id}`;

  await env.DB.batch([
    env.DB.prepare(
      'DELETE FROM purchases WHERE user_id = ? AND product_type = ?'
    ).bind(id, ALL_FOLDERS),
    env.DB.prepare(
      `INSERT INTO purchases
         (user_id, product_type, product_id, charge_id, payload, stars, currency,
          status, ts, expires_at, provider, folder_name, folder_path,
          price_stars, owner_snapshot_ts)
       VALUES (?, ?, '*', ?, 'admin', 0, 'XTR', 'active', ?, ?, 'admin',
               'Все платные папки', '', 0, ?)`
    ).bind(id, ALL_FOLDERS, chargeId, now, expiresAt, now),
  ]);

  return {
    ok: true,
    access: {
      user_id: id,
      active: true,
      status: 'active',
      ts: now,
      expires_at: expiresAt,
      charge_id: chargeId,
      provider: 'admin',
    },
  };
}

// Снять доступ: удаляем строку, чтобы не оставалось следов.
export async function revokeAllFolders(env, userId) {
  const id = normalizeUserId(userId);
  if (!id) return { ok: false, error: 'bad_user_id' };

  const res = await env.DB.prepare(
    'DELETE FROM purchases WHERE user_id = ? AND product_type = ?'
  ).bind(id, ALL_FOLDERS).run();

  return { ok: true, revoked: !!(res.meta && res.meta.changes) };
}

// Максимальный срок активного глобального доступа (0 — нет).
export async function allFoldersExpiry(env, userId) {
  const id = normalizeUserId(userId);
  if (!id) return 0;
  const row = await env.DB.prepare(
    `SELECT MAX(expires_at) AS expires_at
       FROM purchases
      WHERE user_id = ? AND product_type = ?
        AND status = 'active' AND expires_at > ?`
  ).bind(id, ALL_FOLDERS, nowSec()).first();
  return Number(row && row.expires_at) || 0;
}

// id всех платных папок: глобальный доступ раскрывается в них.
export async function paidFolderIds(env) {
  const rows = (await env.DB.prepare(
    'SELECT id FROM folders WHERE price > 0'
  ).all()).results || [];
  return rows.map((row) => String(row.id));
}
