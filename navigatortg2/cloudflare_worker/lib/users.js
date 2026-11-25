// Профили Telegram-пользователей.
//
// Имя и @username приходят в подписанном initData Mini App или в update
// вебхука. Храним их отдельно от route_views и purchases, чтобы не дублировать
// профиль в каждой строке просмотра/покупки.
//
// Ошибки записи не должны ломать просмотр маршрута или оплату, поэтому
// функции ниже глотают исключения и только пишут их в лог.

function text(value) {
  return String(value == null ? '' : value).trim();
}

function normalizeUsername(value) {
  return text(value).replace(/^@+/, '');
}

function isTelegramId(value) {
  return /^\d+$/.test(String(value || ''));
}

// Сохранить профиль и отметить активность пользователя.
// authDate — auth_date из initData или message.date; он нужен только для
// сравнения версий профиля, а last_seen_at всегда ставится на текущее время.
export async function touchTgUser(env, user, authDate, source = 'initdata') {
  if (!env || !env.DB || !user || user.is_bot) return false;
  const id = String(user.id || '');
  if (!isTelegramId(id)) return false;

  const now = Math.floor(Date.now() / 1000);
  const parsedAuth = Number(authDate);
  const profileTs = Number.isFinite(parsedAuth) && parsedAuth > 0 ? Math.floor(parsedAuth) : now;

  try {
    await env.DB.prepare(
      `INSERT INTO tg_users
         (user_id, username, first_name, last_name, language_code, is_premium,
          first_seen_at, last_seen_at, profile_updated_at, profile_source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         username = CASE WHEN excluded.profile_updated_at >= tg_users.profile_updated_at
                         THEN excluded.username ELSE tg_users.username END,
         first_name = CASE WHEN excluded.profile_updated_at >= tg_users.profile_updated_at
                           THEN excluded.first_name ELSE tg_users.first_name END,
         last_name = CASE WHEN excluded.profile_updated_at >= tg_users.profile_updated_at
                          THEN excluded.last_name ELSE tg_users.last_name END,
         language_code = CASE WHEN excluded.profile_updated_at >= tg_users.profile_updated_at
                              THEN excluded.language_code ELSE tg_users.language_code END,
         is_premium = CASE WHEN excluded.profile_updated_at >= tg_users.profile_updated_at
                           THEN excluded.is_premium ELSE tg_users.is_premium END,
         first_seen_at = CASE WHEN tg_users.first_seen_at = 0 THEN excluded.first_seen_at
                              ELSE MIN(tg_users.first_seen_at, excluded.first_seen_at) END,
         last_seen_at = MAX(tg_users.last_seen_at, excluded.last_seen_at),
         profile_updated_at = MAX(tg_users.profile_updated_at, excluded.profile_updated_at),
         profile_source = CASE WHEN excluded.profile_updated_at >= tg_users.profile_updated_at
                               THEN excluded.profile_source ELSE tg_users.profile_source END`
    ).bind(
      id,
      normalizeUsername(user.username),
      text(user.first_name),
      text(user.last_name),
      text(user.language_code),
      user.is_premium ? 1 : 0,
      now,
      now,
      profileTs,
      source
    ).run();
    return true;
  } catch (e) {
    console.error('touchTgUser failed:', (e && e.message) || e);
    return false;
  }
}

// Обновить только профиль (без last_seen_at). Нужно для бэкфилла через getChat:
// пользователь мог давно не заходить, и отмечать его активным нельзя.
export async function updateTgProfile(env, user, source = 'getchat') {
  if (!env || !env.DB || !user || user.is_bot) return false;
  const id = String(user.id || '');
  if (!isTelegramId(id)) return false;

  const now = Math.floor(Date.now() / 1000);
  try {
    const res = await env.DB.prepare(
      `UPDATE tg_users
          SET username = ?, first_name = ?, last_name = ?, language_code = ?,
              is_premium = ?, profile_updated_at = ?, profile_source = ?
        WHERE user_id = ? AND profile_updated_at <= ?`
    ).bind(
      normalizeUsername(user.username),
      text(user.first_name),
      text(user.last_name),
      text(user.language_code),
      user.is_premium ? 1 : 0,
      now,
      source,
      id,
      now
    ).run();
    return !!(res.meta && res.meta.changes);
  } catch (e) {
    console.error('updateTgProfile failed:', (e && e.message) || e);
    return false;
  }
}
