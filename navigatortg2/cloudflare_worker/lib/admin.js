// Админка nav-api-v2: пользователи, просмотры маршрутов и покупки.
//
// Доступ только для Telegram ID из ADMIN_IDS. Проверка подписи initData и
// isAdmin выполняются в api.js до вызова handleAdminAction.
//
// Все ответы отдаются с no-store: это персональные данные.

import { json } from './http.js';
import { tgApi } from './telegram.js';
import { loadFolderIndex, folderPathIn } from './db.js';
import { updateTgProfile } from './users.js';
import {
  grantAllFolders,
  revokeAllFolders,
  getAllFoldersAccess,
} from './manual_access.js';

export const ADMIN_ACTIONS = new Set([
  'admin_check',
  'admin_users',
  'admin_user',
  'admin_web_users',
  'admin_web_user',
  'admin_stats',
  'admin_backfill',
  'admin_grant_all',
  'admin_revoke_all',
  'admin_grant_status',
]);

const NO_STORE = { 'Cache-Control': 'no-store, must-revalidate' };
const DAY = 24 * 3600;

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function textParam(bodyData, url, name) {
  const fromBody = bodyData && bodyData[name] !== undefined ? bodyData[name] : null;
  if (fromBody !== null) return String(fromBody);
  return String(url.searchParams.get(name) || '');
}

function intParam(bodyData, url, name, fallback, min, max) {
  const raw = textParam(bodyData, url, name).trim();
  const value = raw === '' ? fallback : Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function displayName(row) {
  if (!row) return '';
  const full = [row.first_name, row.last_name]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(' ');
  if (full) return full;
  const username = String(row.username || '').trim();
  return username ? '@' + username : '';
}

function mapTgUser(row, now) {
  return {
    kind: 'tg',
    user_id: String(row.user_id),
    username: row.username || '',
    first_name: row.first_name || '',
    last_name: row.last_name || '',
    name: displayName(row),
    language_code: row.language_code || '',
    is_premium: Number(row.is_premium) === 1,
    first_seen_at: Number(row.first_seen_at) || 0,
    last_seen_at: Number(row.last_seen_at) || 0,
    routes: Number(row.routes) || 0,
    views: Number(row.views) || 0,
    last_view: Number(row.last_view) || 0,
    purchases: Number(row.purchases) || 0,
    active_purchases: Number(row.active_purchases) || 0,
    stars: Number(row.stars) || 0,
    last_purchase: Number(row.last_purchase) || 0,
    last_activity: Number(row.last_activity) || 0,
    active_30d: (Number(row.last_activity) || 0) >= now - 30 * DAY,
  };
}

function mapWebUser(row) {
  return {
    kind: 'web',
    id: String(row.id),
    email: row.email || '',
    name: row.email || 'Без email',
    status: row.status || 'active',
    email_verified_at: Number(row.email_verified_at) || 0,
    created_at: Number(row.created_at) || 0,
    routes: Number(row.routes) || 0,
    views: Number(row.views) || 0,
    last_view: Number(row.last_view) || 0,
    purchases: Number(row.purchases) || 0,
    stars: Number(row.stars) || 0,
    last_purchase: Number(row.last_purchase) || 0,
    last_activity: Math.max(
      Number(row.created_at) || 0,
      Number(row.last_view) || 0,
      Number(row.last_purchase) || 0
    ),
  };
}

// Названия и папки для списка просмотров. Удалённые маршруты остаются в
// route_views, поэтому LEFT JOIN и флаг deleted.
async function routeDetails(env, routeIds) {
  const ids = [...new Set((routeIds || []).filter(Boolean))];
  const byM = new Map();
  if (!ids.length) return { byM, folders: new Map() };
  const placeholders = ids.map(() => '?').join(',');
  const rows = (await env.DB.prepare(
    `SELECT m, name, folder_id FROM roads WHERE m IN (${placeholders})`
  ).bind(...ids).all()).results || [];
  for (const row of rows) byM.set(String(row.m), row);
  return { byM, folders: await loadFolderIndex(env) };
}

function mapViews(viewRows, details) {
  return (viewRows || []).map((row) => {
    const road = details.byM.get(String(row.m)) || null;
    return {
      m: String(row.m),
      name: road && road.name ? road.name : '',
      folder: road && road.folder_id !== null && road.folder_id !== undefined
        ? folderPathIn(details.folders, road.folder_id)
        : '',
      deleted: !road,
      view_count: Number(row.view_count) || 0,
      first_viewed_at: Number(row.first_viewed_at) || 0,
      last_viewed_at: Number(row.last_viewed_at) || 0,
    };
  });
}

function mapPurchases(rows) {
  return (rows || []).map((row) => ({
    id: row.id,
    product_type: row.product_type || '',
    product_id: row.product_id || '',
    charge_id: row.charge_id || '',
    stars: Number(row.stars) || 0,
    currency: row.currency || 'XTR',
    status: row.status || '',
    ts: Number(row.ts) || 0,
    expires_at: Number(row.expires_at) || 0,
    refunded_at: Number(row.refunded_at) || 0,
    refund_reason: row.refund_reason || '',
    folder_name: row.folder_name || '',
    folder_path: row.folder_path || '',
    owner_username: row.owner_username || '',
    provider: row.provider || 'stars',
  }));
}

async function adminUsers(env, bodyData, url) {
  const q = textParam(bodyData, url, 'q').trim();
  const filter = textParam(bodyData, url, 'filter').trim();
  const limit = intParam(bodyData, url, 'limit', 50, 1, 200);
  const offset = intParam(bodyData, url, 'offset', 0, 0, 1000000);
  const now = nowSec();

  const where = ['1 = 1'];
  const params = [now];

  if (q) {
    where.push('(u.username LIKE ? OR u.first_name LIKE ? OR u.last_name LIKE ? OR u.user_id LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  if (filter === 'buyers') {
    where.push('COALESCE(p.purchases, 0) > 0');
  } else if (filter === 'active') {
    where.push('MAX(u.last_seen_at, COALESCE(v.last_view, 0), COALESCE(p.last_purchase, 0)) >= ?');
    params.push(now - 30 * DAY);
  }

  params.push(limit + 1, offset);

  const rows = (await env.DB.prepare(
    `SELECT u.user_id, u.username, u.first_name, u.last_name, u.language_code, u.is_premium,
            u.first_seen_at, u.last_seen_at,
            COALESCE(v.routes, 0) AS routes,
            COALESCE(v.views, 0) AS views,
            COALESCE(v.last_view, 0) AS last_view,
            COALESCE(p.purchases, 0) AS purchases,
            COALESCE(p.active_purchases, 0) AS active_purchases,
            COALESCE(p.stars, 0) AS stars,
            COALESCE(p.last_purchase, 0) AS last_purchase,
            MAX(u.last_seen_at, COALESCE(v.last_view, 0), COALESCE(p.last_purchase, 0)) AS last_activity
       FROM tg_users u
       LEFT JOIN (
         SELECT user_id, COUNT(DISTINCT m) AS routes, SUM(view_count) AS views,
                MAX(last_viewed_at) AS last_view
           FROM route_views
          WHERE user_id NOT LIKE 'web:%'
          GROUP BY user_id
       ) v ON v.user_id = u.user_id
       LEFT JOIN (
         SELECT user_id, COUNT(*) AS purchases,
                SUM(CASE WHEN status = 'active' AND (expires_at IS NULL OR expires_at > ?)
                         THEN 1 ELSE 0 END) AS active_purchases,
                COALESCE(SUM(stars), 0) AS stars,
                MAX(ts) AS last_purchase
           FROM purchases
          WHERE user_id IS NOT NULL AND user_id <> '' AND user_id NOT LIKE 'web:%'
          GROUP BY user_id
       ) p ON p.user_id = u.user_id
      WHERE ${where.join(' AND ')}
      ORDER BY last_activity DESC
      LIMIT ? OFFSET ?`
  ).bind(...params).all()).results || [];

  const hasMore = rows.length > limit;
  return json({
    ok: true,
    users: rows.slice(0, limit).map((row) => mapTgUser(row, now)),
    has_more: hasMore,
    offset,
    limit,
  }, 200, NO_STORE);
}

async function adminUser(env, bodyData, url) {
  const id = textParam(bodyData, url, 'id').trim();
  if (!id) return json({ error: 'missing_user_id' }, 400, NO_STORE);

  const user = await env.DB.prepare('SELECT * FROM tg_users WHERE user_id = ?').bind(id).first();
  if (!user) return json({ error: 'user_not_found' }, 404, NO_STORE);

  const viewRows = (await env.DB.prepare(
    `SELECT m, first_viewed_at, last_viewed_at, view_count
       FROM route_views
      WHERE user_id = ?
      ORDER BY last_viewed_at DESC
      LIMIT 500`
  ).bind(id).all()).results || [];

  const details = await routeDetails(env, viewRows.map((row) => row.m));
  const purchases = (await env.DB.prepare(
    `SELECT id, product_type, product_id, charge_id, stars, currency, status, ts,
            expires_at, refunded_at, refund_reason, folder_name, folder_path,
            owner_username, provider
       FROM purchases
      WHERE user_id = ?
      ORDER BY ts DESC`
  ).bind(id).all()).results || [];

  const now = nowSec();
  const viewCount = viewRows.reduce((sum, row) => sum + (Number(row.view_count) || 0), 0);
  const lastView = viewRows.reduce((max, row) => Math.max(max, Number(row.last_viewed_at) || 0), 0);
  const lastPurchase = purchases.reduce((max, row) => Math.max(max, Number(row.ts) || 0), 0);
  return json({
    ok: true,
    user: mapTgUser(Object.assign({}, user, {
      routes: new Set(viewRows.map((row) => row.m)).size,
      views: viewCount,
      last_view: lastView,
      purchases: purchases.length,
      active_purchases: purchases.filter((row) => row.status === 'active' &&
        (!row.expires_at || Number(row.expires_at) > now)).length,
      stars: purchases.reduce((sum, row) => sum + (Number(row.stars) || 0), 0),
      last_purchase: lastPurchase,
      last_activity: Math.max(Number(user.last_seen_at) || 0, lastView, lastPurchase),
    }), now),
    views: mapViews(viewRows, details),
    purchases: mapPurchases(purchases),
  }, 200, NO_STORE);
}

async function adminWebUsers(env, bodyData, url) {
  const q = textParam(bodyData, url, 'q').trim();
  const limit = intParam(bodyData, url, 'limit', 50, 1, 200);
  const offset = intParam(bodyData, url, 'offset', 0, 0, 1000000);

  const where = ['1 = 1'];
  const params = [];
  if (q) {
    where.push('(a.email LIKE ? OR a.id LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like);
  }
  params.push(limit + 1, offset);

  const rows = (await env.DB.prepare(
    `SELECT a.id, a.email, a.email_verified_at, a.created_at, a.status,
            COALESCE(v.routes, 0) AS routes,
            COALESCE(v.views, 0) AS views,
            COALESCE(v.last_view, 0) AS last_view,
            COALESCE(p.purchases, 0) AS purchases,
            COALESCE(p.stars, 0) AS stars,
            COALESCE(p.last_purchase, 0) AS last_purchase
       FROM web_accounts a
       LEFT JOIN (
         SELECT user_id, COUNT(DISTINCT m) AS routes, SUM(view_count) AS views,
                MAX(last_viewed_at) AS last_view
           FROM route_views
          WHERE user_id LIKE 'web:%'
          GROUP BY user_id
       ) v ON v.user_id = 'web:' || a.id
       LEFT JOIN (
         SELECT account_id, COUNT(*) AS purchases, COALESCE(SUM(stars), 0) AS stars,
                MAX(ts) AS last_purchase
           FROM purchases
          WHERE account_id IS NOT NULL AND account_id <> ''
          GROUP BY account_id
       ) p ON p.account_id = a.id
      WHERE ${where.join(' AND ')}
      ORDER BY MAX(a.created_at, COALESCE(v.last_view, 0), COALESCE(p.last_purchase, 0)) DESC
      LIMIT ? OFFSET ?`
  ).bind(...params).all()).results || [];

  const hasMore = rows.length > limit;
  return json({
    ok: true,
    users: rows.slice(0, limit).map(mapWebUser),
    has_more: hasMore,
    offset,
    limit,
  }, 200, NO_STORE);
}

async function adminWebUser(env, bodyData, url) {
  const id = textParam(bodyData, url, 'id').trim();
  if (!id) return json({ error: 'missing_account_id' }, 400, NO_STORE);

  const account = await env.DB.prepare(
    'SELECT id, email, email_verified_at, created_at, status FROM web_accounts WHERE id = ?'
  ).bind(id).first();
  if (!account) return json({ error: 'account_not_found' }, 404, NO_STORE);

  const viewRows = (await env.DB.prepare(
    `SELECT m, first_viewed_at, last_viewed_at, view_count
       FROM route_views
      WHERE user_id = ?
      ORDER BY last_viewed_at DESC
      LIMIT 500`
  ).bind('web:' + id).all()).results || [];

  const details = await routeDetails(env, viewRows.map((row) => row.m));
  const purchases = (await env.DB.prepare(
    `SELECT id, product_type, product_id, charge_id, stars, currency, status, ts,
            expires_at, refunded_at, refund_reason, folder_name, folder_path,
            owner_username, provider
       FROM purchases
      WHERE account_id = ?
      ORDER BY ts DESC`
  ).bind(id).all()).results || [];

  return json({
    ok: true,
    user: mapWebUser(Object.assign({}, account, {
      routes: new Set(viewRows.map((row) => row.m)).size,
      views: viewRows.reduce((sum, row) => sum + (Number(row.view_count) || 0), 0),
      last_view: viewRows.reduce((max, row) => Math.max(max, Number(row.last_viewed_at) || 0), 0),
      purchases: purchases.length,
      stars: purchases.reduce((sum, row) => sum + (Number(row.stars) || 0), 0),
      last_purchase: purchases.reduce((max, row) => Math.max(max, Number(row.ts) || 0), 0),
    })),
    views: mapViews(viewRows, details),
    purchases: mapPurchases(purchases),
  }, 200, NO_STORE);
}

async function adminStats(env) {
  const now = nowSec();
  const tgUsers = await env.DB.prepare('SELECT COUNT(*) AS n FROM tg_users').first();
  const active = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM (
       SELECT u.user_id,
              MAX(u.last_seen_at, COALESCE(MAX(v.last_viewed_at), 0), COALESCE(MAX(p.ts), 0)) AS last_activity
         FROM tg_users u
         LEFT JOIN route_views v ON v.user_id = u.user_id AND v.user_id NOT LIKE 'web:%'
         LEFT JOIN purchases p ON p.user_id = u.user_id AND p.user_id <> '' AND p.user_id NOT LIKE 'web:%'
        GROUP BY u.user_id
     ) WHERE last_activity >= ?`
  ).bind(now - 30 * DAY).first();
  const webUsers = await env.DB.prepare('SELECT COUNT(*) AS n FROM web_accounts').first();
  const views = await env.DB.prepare(
    `SELECT COUNT(DISTINCT user_id) AS users, COUNT(DISTINCT m) AS routes,
            COALESCE(SUM(view_count), 0) AS views
       FROM route_views`
  ).first();
  const purchases = await env.DB.prepare(
    `SELECT COUNT(*) AS n, COALESCE(SUM(stars), 0) AS stars FROM purchases`
  ).first();
  const activePurchases = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM purchases
      WHERE status = 'active' AND (expires_at IS NULL OR expires_at > ?)`
  ).bind(now).first();

  const top = (await env.DB.prepare(
    `SELECT v.m, SUM(v.view_count) AS views, COUNT(DISTINCT v.user_id) AS users,
            r.name
       FROM route_views v
       LEFT JOIN roads r ON r.m = v.m
      GROUP BY v.m
      ORDER BY views DESC
      LIMIT 10`
  ).all()).results || [];

  return json({
    ok: true,
    stats: {
      tg_users: Number(tgUsers && tgUsers.n) || 0,
      web_users: Number(webUsers && webUsers.n) || 0,
      active_30d: Number(active && active.n) || 0,
      viewers: Number(views && views.users) || 0,
      viewed_routes: Number(views && views.routes) || 0,
      views: Number(views && views.views) || 0,
      purchases: Number(purchases && purchases.n) || 0,
      active_purchases: Number(activePurchases && activePurchases.n) || 0,
      stars: Number(purchases && purchases.stars) || 0,
    },
    top_routes: top.map((row) => ({
      m: String(row.m),
      name: row.name || '',
      views: Number(row.views) || 0,
      users: Number(row.users) || 0,
    })),
  }, 200, NO_STORE);
}

async function adminBackfill(env, bodyData, url) {
  const limit = intParam(bodyData, url, 'limit', 20, 1, 50);
  const id = textParam(bodyData, url, 'id').trim();
  const missing = `(username IS NULL OR username = '')
        AND (first_name IS NULL OR first_name = '')
        AND (last_name IS NULL OR last_name = '')`;
  const listStmt = env.DB.prepare(
    id
      ? `SELECT user_id FROM tg_users WHERE user_id = ? AND ${missing} LIMIT 1`
      : `SELECT user_id FROM tg_users WHERE ${missing}
          ORDER BY last_seen_at DESC LIMIT ?`
  );
  const rows = (await (id ? listStmt.bind(id) : listStmt.bind(limit)).all()).results || [];

  let updated = 0;
  let skipped = 0;
  let rateLimited = false;

  for (const row of rows) {
    const res = await tgApi(env, 'getChat', { chat_id: String(row.user_id) });
    if (res && res.ok && res.result && res.result.id) {
      const saved = await updateTgProfile(env, res.result, 'getchat');
      if (saved) updated += 1;
      else skipped += 1;
    } else {
      skipped += 1;
      if (res && (res.error_code === 429 || res.error_code === 403)) {
        rateLimited = true;
        break;
      }
    }
  }

  const remainStmt = env.DB.prepare(
    id
      ? `SELECT COUNT(*) AS n FROM tg_users WHERE user_id = ? AND ${missing}`
      : `SELECT COUNT(*) AS n FROM tg_users WHERE ${missing}`
  );
  const remaining = await (id ? remainStmt.bind(id) : remainStmt).first();

  return json({
    ok: true,
    updated,
    skipped,
    remaining: Number(remaining && remaining.n) || 0,
    rate_limited: rateLimited,
  }, 200, NO_STORE);
}

async function adminGrantStatus(env, bodyData, url) {
  const userId = textParam(bodyData, url, 'id').trim();
  if (!/^\d+$/.test(userId)) {
    return json({ error: 'bad_user_id' }, 400, NO_STORE);
  }
  const access = await getAllFoldersAccess(env, userId);
  return json({ ok: true, access }, 200, NO_STORE);
}

async function adminGrantAll(env, bodyData, url) {
  const userId = textParam(bodyData, url, 'id').trim();
  if (!/^\d+$/.test(userId)) {
    return json({ error: 'bad_user_id' }, 400, NO_STORE);
  }

  const rawDays = textParam(bodyData, url, 'days').trim();
  const days = rawDays === '' ? 30 : Math.floor(Number(rawDays));
  if (!Number.isFinite(days) || days < 1 || days > 3650) {
    return json({ error: 'bad_days' }, 400, NO_STORE);
  }

  const result = await grantAllFolders(env, userId, days);
  if (!result.ok) return json({ error: result.error }, 400, NO_STORE);
  return json({ ok: true, access: result.access }, 200, NO_STORE);
}

async function adminRevokeAll(env, bodyData, url) {
  const userId = textParam(bodyData, url, 'id').trim();
  if (!/^\d+$/.test(userId)) {
    return json({ error: 'bad_user_id' }, 400, NO_STORE);
  }
  const result = await revokeAllFolders(env, userId);
  if (!result.ok) return json({ error: result.error }, 400, NO_STORE);
  return json({ ok: true, revoked: result.revoked }, 200, NO_STORE);
}

export async function handleAdminAction(action, ctx) {
  const { env, bodyData, url } = ctx;
  if (action === 'admin_check') {
    return json({ ok: true, allowed: true, uid: ctx.uid }, 200, NO_STORE);
  }
  if (action === 'admin_users') return adminUsers(env, bodyData, url);
  if (action === 'admin_user') return adminUser(env, bodyData, url);
  if (action === 'admin_web_users') return adminWebUsers(env, bodyData, url);
  if (action === 'admin_web_user') return adminWebUser(env, bodyData, url);
  if (action === 'admin_stats') return adminStats(env);
  if (action === 'admin_backfill') return adminBackfill(env, bodyData, url);
  if (action === 'admin_grant_status') return adminGrantStatus(env, bodyData, url);
  if (action === 'admin_grant_all') return adminGrantAll(env, bodyData, url);
  if (action === 'admin_revoke_all') return adminRevokeAll(env, bodyData, url);
  return json({ error: 'unknown_action' }, 400, NO_STORE);
}
