// Админка nav-api-v2: список пользователей, просмотры и покупки.
// Доступ проверяется на сервере (ADMIN_IDS + подпись Telegram initData).
(function () {
  'use strict';

  const API = 'https://nav-api-v2.ivan43103.workers.dev';
  let tg = null;
  let initData = '';

  const state = {
    tab: 'tg',
    q: '',
    filter: '',
    limit: 50,
    users: [],
    hasMore: false,
    detail: null,
  };

  let listSeq = 0;
  let searchTimer = null;
  let toastTimer = null;

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach((key) => {
        if (key === 'text') node.textContent = props[key];
        else if (key === 'className') node.className = props[key];
        else if (key === 'dataset') Object.assign(node.dataset, props[key]);
        else if (key === 'href') node.setAttribute('href', props[key]);
        else if (key === 'target') node.setAttribute('target', props[key]);
        else if (key === 'rel') node.setAttribute('rel', props[key]);
        else if (key === 'type') node.setAttribute('type', props[key]);
        else if (key === 'title') node.setAttribute('title', props[key]);
        else if (key === 'ariaLabel') node.setAttribute('aria-label', props[key]);
        else if (key === 'onClick') node.addEventListener('click', props[key]);
        else node.setAttribute(key, props[key]);
      });
    }
    (children || []).forEach((child) => {
      if (child === null || child === undefined) return;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return node;
  }

  function plural(n, forms) {
    const value = Math.abs(Number(n) || 0);
    const mod10 = value % 10;
    const mod100 = value % 100;
    if (mod10 === 1 && mod100 !== 11) return forms[0];
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
    return forms[2];
  }

  function fmtDate(ts) {
    const value = Number(ts) || 0;
    if (!value) return '';
    return new Date(value * 1000).toLocaleDateString('ru-RU', {
      day: '2-digit', month: '2-digit', year: '2-digit',
    });
  }

  function fmtDateTime(ts) {
    const value = Number(ts) || 0;
    if (!value) return '';
    return new Date(value * 1000).toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', year: '2-digit',
      hour: '2-digit', minute: '2-digit',
    });
  }

  function relativeDate(ts) {
    const value = Number(ts) || 0;
    if (!value) return 'не было';
    const now = Math.floor(Date.now() / 1000);
    const diff = Math.max(0, now - value);
    if (diff < 3600) return 'только что';
    if (diff < 86400) return Math.floor(diff / 3600) + ' ч назад';
    if (diff < 7 * 86400) return Math.floor(diff / 86400) + ' дн. назад';
    return fmtDate(value);
  }

  function initialFor(user) {
    const source = user.name || user.username || user.email || user.user_id || user.id || '?';
    return String(source).trim().charAt(0) || '?';
  }

  function showToast(text, kind) {
    const box = $('toast');
    if (!box) return;
    box.textContent = text || '';
    box.className = 'toast' + (kind ? ' ' + kind : '');
    box.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      box.hidden = true;
    }, 2800);
  }

  function errorText(error) {
    if (!error) return 'Ошибка загрузки';
    if (error.status === 403) return 'Нет доступа';
    if (error.status === 401) return 'Откройте админку через Telegram';
    const code = error.data && error.data.error;
    if (code === 'user_not_found') return 'Пользователь не найден';
    if (code === 'account_not_found') return 'Аккаунт не найден';
    return 'Не удалось загрузить данные';
  }

  async function api(action, params, body) {
    const url = new URL(API);
    url.searchParams.set('action', action);
    Object.keys(params || {}).forEach(function (key) {
      const value = params[key];
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    });
    const payload = Object.assign({}, body || {}, { tg_init_data: initData });
    const response = await fetch(url.toString(), {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    let data = {};
    try { data = await response.json(); } catch (e) { data = {}; }
    if (!response.ok) {
      const error = new Error((data && data.error) || ('HTTP ' + response.status));
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function gate(text) {
    const app = $('app');
    const gateBox = $('gate');
    const gateText = $('gateText');
    if (app) app.hidden = true;
    if (gateBox) gateBox.hidden = false;
    if (gateText) gateText.textContent = text || '';
  }

  function statCard(value, label) {
    return el('div', { className: 'stat' }, [
      el('div', { className: 'stat-value', text: String(value) }),
      el('div', { className: 'stat-label', text: label }),
    ]);
  }

  function renderStats(data) {
    const box = $('stats');
    if (!box) return;
    box.innerHTML = '';
    const stats = (data && data.stats) || {};
    box.appendChild(statCard(stats.tg_users || 0, 'Telegram-пользователей'));
    box.appendChild(statCard(stats.web_users || 0, 'Веб-аккаунтов'));
    box.appendChild(statCard(stats.active_30d || 0, 'Активных 30 дней'));
    box.appendChild(statCard(stats.views || 0, 'Просмотров'));
    box.appendChild(statCard(stats.purchases || 0, 'Покупок'));
    box.appendChild(statCard(stats.stars || 0, 'Звёзд'));

    const top = (data && data.top_routes) || [];
    if (top.length) {
      const block = el('div', { className: 'top-routes' }, [
        el('div', { className: 'top-routes-title', text: 'Топ маршрутов по просмотрам' }),
      ]);
      top.forEach(function (route) {
        block.appendChild(el('div', { className: 'top-route' }, [
          el('div', {
            className: 'top-route-name',
            text: route.name || route.m,
            title: route.m,
          }),
          el('div', { className: 'top-route-views', text: route.views + ' просм.' }),
        ]));
      });
      box.appendChild(block);
    }

    box.appendChild(el('div', { className: 'top-routes' }, [
      el('div', { className: 'top-routes-title', text: 'Профили пользователей' }),
      el('div', { className: 'row-sub', text: 'Старые просмотры хранят только Telegram ID. Профиль можно добрать через getChat.' }),
      el('button', {
        className: 'more-btn',
        type: 'button',
        text: 'Обновить профили',
        onClick: backfillProfiles,
      }),
    ]));
  }

  async function backfillProfiles() {
    try {
      const data = await api('admin_backfill', { limit: 20 });
      if (data.rate_limited) {
        showToast('Telegram временно ограничил запросы, попробуйте позже', 'err');
      } else {
        showToast('Обновлено: ' + (data.updated || 0) + ', осталось: ' + (data.remaining || 0),
          data.updated ? 'ok' : '');
      }
      await loadStats();
      await loadList(true);
    } catch (error) {
      showToast(errorText(error), 'err');
    }
  }

  function userSub(user) {
    if (user.kind === 'web') return user.email || 'Веб-аккаунт';
    const parts = [];
    if (user.username) parts.push('@' + user.username);
    parts.push('ID ' + user.user_id);
    return parts.join(' · ');
  }

  function userBadges(user) {
    const badges = [];
    if (user.active_30d) badges.push({ text: 'Активен', className: 'badge ok' });
    if (user.purchases > 0) {
      badges.push({
        text: Number(user.stars) > 0 ? 'Покупатель' : 'Есть доступ',
        className: 'badge warn',
      });
    }
    if (user.is_premium) badges.push({ text: 'TG Premium', className: 'badge' });
    if (user.kind === 'tg' && !user.name && !user.username) {
      badges.push({ text: 'Профиль не получен', className: 'badge danger' });
    }
    if (!badges.length) return null;
    return el('div', { className: 'user-badges' }, badges.map(function (badge) {
      return el('span', { className: badge.className, text: badge.text });
    }));
  }

  function createUserCard(user) {
    const badges = userBadges(user);
    return el('button', {
      className: 'user-card',
      type: 'button',
      ariaLabel: 'Открыть ' + (user.name || user.email || user.user_id),
      onClick: function () { openUser(user); },
    }, [
      el('div', { className: 'avatar', text: initialFor(user) }),
      el('div', { className: 'user-main' }, [
        el('div', { className: 'user-name', text: user.name || user.email || 'Без имени' }),
        el('div', { className: 'user-sub', text: userSub(user) }),
        badges,
      ]),
      el('div', { className: 'user-metrics' }, [
        el('div', {}, [el('b', { text: String(user.views || 0) }), ' просм.']),
        el('div', { text: (user.purchases || 0) + ' ' + plural(user.purchases, ['покупка', 'покупки', 'покупок']) }),
        el('div', { text: relativeDate(user.last_activity) }),
      ]),
    ]);
  }

  function renderList() {
    const list = $('list');
    if (!list) return;
    list.innerHTML = '';
    if (!state.users.length) {
      list.appendChild(el('div', {
        className: 'empty',
        text: state.tab === 'web'
          ? 'Веб-аккаунтов пока нет.'
          : 'Пользователи не найдены. Просмотры появятся после открытия маршрутов.',
      }));
    } else {
      state.users.forEach(function (user) {
        list.appendChild(createUserCard(user));
      });
    }
    const more = $('more');
    if (more) more.hidden = !state.hasMore;
  }

  async function loadList(reset) {
    const seq = ++listSeq;
    const offset = reset ? 0 : state.users.length;
    const action = state.tab === 'web' ? 'admin_web_users' : 'admin_users';
    const params = { limit: state.limit, offset: offset, q: state.q };
    if (state.tab === 'tg' && state.filter) params.filter = state.filter;

    try {
      const data = await api(action, params);
      if (seq !== listSeq) return;
      state.users = reset ? (data.users || []) : state.users.concat(data.users || []);
      state.hasMore = !!data.has_more;
      renderList();
    } catch (error) {
      if (seq !== listSeq) return;
      showToast(errorText(error), 'err');
    }
  }

  async function loadStats() {
    try {
      const data = await api('admin_stats');
      renderStats(data);
    } catch (error) {
      showToast(errorText(error), 'err');
    }
  }

  function closeDetail() {
    state.detail = null;
    const detail = $('detail');
    if (detail) {
      detail.hidden = true;
      detail.innerHTML = '';
    }
    ['stats', 'toolbar', 'list'].forEach(function (id) {
      const node = $(id);
      if (node) node.hidden = false;
    });
    const manual = $('manualAccess');
    if (manual) manual.hidden = state.tab === 'web';
    const more = $('more');
    if (more) more.hidden = !state.hasMore;
    if (tg && tg.BackButton) {
      try { tg.BackButton.hide(); } catch (e) {}
    }
  }

  function detailMetric(value, label) {
    return el('div', { className: 'metric' }, [
      el('b', { text: String(value) }),
      el('span', { text: label }),
    ]);
  }

  function section(title, count, rows) {
    const head = el('div', { className: 'section-head' }, [
      el('div', { className: 'section-title', text: title }),
      el('div', { className: 'section-count', text: String(count) }),
    ]);
    const body = rows.length ? rows : [el('div', { className: 'row' }, [
      el('div', { className: 'row-main' }, [
        el('div', { className: 'row-sub', text: 'Пока пусто' }),
      ]),
    ])];
    return el('section', { className: 'section' }, [head].concat(body));
  }

  function viewRow(view) {
    const title = view.name || view.m;
    const sub = [];
    if (view.folder) sub.push(view.folder);
    if (!view.name) sub.push(view.m);
    return el('div', { className: 'row' }, [
      el('div', { className: 'row-main' }, [
        el('div', { className: 'row-title', text: title }),
        el('div', { className: 'row-sub', text: sub.join(' · ') }),
        view.deleted ? el('span', { className: 'badge danger', text: 'Маршрут удалён' }) : null,
      ]),
      el('div', { className: 'row-side' }, [
        el('b', { text: String(view.view_count) }),
        'просм.',
        el('div', { text: fmtDate(view.last_viewed_at) }),
      ]),
    ]);
  }

  function purchaseStatus(purchase) {
    const now = Math.floor(Date.now() / 1000);
    if (purchase.refunded_at) return { text: 'Возврат', className: 'badge danger' };
    if (purchase.status === 'active' && (!purchase.expires_at || purchase.expires_at > now)) {
      return { text: 'Активна', className: 'badge ok' };
    }
    if (purchase.status === 'active') return { text: 'Истекла', className: 'badge' };
    return { text: purchase.status || 'Неизвестно', className: 'badge' };
  }

  function purchaseRow(purchase) {
    const status = purchaseStatus(purchase);
    const name = purchase.folder_name || purchase.folder_path || purchase.product_id || 'Покупка';
    const sub = [];
    if (purchase.folder_path) sub.push(purchase.folder_path);
    sub.push(fmtDateTime(purchase.ts));
    if (purchase.expires_at) sub.push('до ' + fmtDate(purchase.expires_at));
    return el('div', { className: 'row' }, [
      el('div', { className: 'row-main' }, [
        el('div', { className: 'row-title', text: name }),
        el('div', { className: 'row-sub', text: sub.join(' · ') }),
        el('span', { className: status.className, text: status.text }),
      ]),
      el('div', { className: 'row-side' }, [
        el('b', { text: String(purchase.stars || 0) }),
        '⭐',
      ]),
    ]);
  }

  function detailActions(user) {
    const actions = [];
    if (user.kind === 'tg') {
      if (user.username) {
        actions.push(el('a', {
          className: 'action-btn primary',
          href: 'https://t.me/' + encodeURIComponent(user.username),
          target: '_blank',
          rel: 'noopener',
          text: 'Написать в Telegram',
        }));
      }
      actions.push(el('a', {
        className: 'action-btn',
        href: 'tg://user?id=' + encodeURIComponent(user.user_id),
        text: 'Профиль Telegram',
      }));
      actions.push(el('button', {
        className: 'action-btn',
        type: 'button',
        text: 'Доступ ко всем папкам',
        onClick: function () { openManualAccess(user.user_id); },
      }));
      if (!user.name && !user.username) {
        actions.push(el('button', {
          className: 'action-btn',
          type: 'button',
          text: 'Загрузить профиль',
          onClick: function () { refreshProfile(user); },
        }));
      }
    } else if (user.email) {
      actions.push(el('button', {
        className: 'action-btn',
        type: 'button',
        text: 'Скопировать email',
        onClick: function () {
          const text = user.email;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
              showToast('Email скопирован', 'ok');
            }).catch(function () { showToast(text, 'ok'); });
          } else {
            showToast(text, 'ok');
          }
        },
      }));
    }
    return el('div', { className: 'detail-actions' }, actions);
  }

  function renderDetail(data) {
    const detail = $('detail');
    if (!detail) return;
    const user = data.user || {};
    detail.innerHTML = '';

    detail.appendChild(el('div', { className: 'detail-top' }, [
      el('button', {
        className: 'back-btn',
        type: 'button',
        text: '‹',
        ariaLabel: 'Назад',
        onClick: closeDetail,
      }),
      el('div', { className: 'detail-id' }, [
        el('div', { className: 'detail-name', text: user.name || user.email || 'Без имени' }),
        el('div', {
          className: 'detail-sub',
          text: user.kind === 'web'
            ? (user.email || '') + (user.created_at ? ' · с ' + fmtDate(user.created_at) : '')
            : [user.username ? '@' + user.username : '', 'ID ' + user.user_id].filter(Boolean).join(' · '),
        }),
      ]),
    ]));

    detail.appendChild(el('div', { className: 'detail-metrics' }, [
      detailMetric(user.routes || 0, 'маршрутов'),
      detailMetric(user.views || 0, 'просмотров'),
      detailMetric(user.purchases || 0, 'покупок'),
      detailMetric(user.stars || 0, 'звёзд'),
    ]));

    const purchases = data.purchases || [];
    const now = Math.floor(Date.now() / 1000);
    const globalAccess = purchases.find(function (purchase) {
      return purchase.product_type === 'all_folders' &&
        purchase.status === 'active' &&
        Number(purchase.expires_at) > now;
    });
    if (globalAccess) {
      detail.appendChild(el('div', {
        className: 'manual-status ok',
        text: 'Все платные папки: доступ до ' + fmtDateTime(globalAccess.expires_at),
      }));
    }

    detail.appendChild(detailActions(user));

    const views = data.views || [];
    detail.appendChild(section('Просмотры маршрутов', views.length, views.map(viewRow)));

    detail.appendChild(section('Покупки', purchases.length, purchases.map(purchaseRow)));

    const info = [];
    if (user.last_activity) info.push('Последняя активность: ' + fmtDateTime(user.last_activity));
    if (user.first_seen_at) info.push('Впервые: ' + fmtDateTime(user.first_seen_at));
    if (info.length) {
      detail.appendChild(el('div', { className: 'detail-sub', text: info.join(' · ') }));
    }
  }

  async function openUser(user) {
    const id = user.kind === 'web' ? user.id : user.user_id;
    const action = user.kind === 'web' ? 'admin_web_user' : 'admin_user';
    try {
      const data = await api(action, { id: id });
      state.detail = data;
      renderDetail(data);
      ['stats', 'toolbar', 'list', 'more', 'manualAccess'].forEach(function (key) {
        const node = $(key);
        if (node) node.hidden = true;
      });
      $('detail').hidden = false;
      if (tg && tg.BackButton) {
        try { tg.BackButton.show(); } catch (e) {}
      }
    } catch (error) {
      showToast(errorText(error), 'err');
    }
  }

  async function refreshProfile(user) {
    try {
      const data = await api('admin_backfill', { id: user.user_id, limit: 1 });
      if (data.updated) {
        showToast('Профиль обновлён', 'ok');
        const fresh = await api('admin_user', { id: user.user_id });
        state.detail = fresh;
        renderDetail(fresh);
      } else if (data.rate_limited) {
        showToast('Telegram временно ограничил запросы, попробуйте позже', 'err');
      } else {
        showToast('Профиль недоступен: пользователь не писал боту', 'err');
      }
    } catch (error) {
      showToast(errorText(error), 'err');
    }
  }

  function setManualStatus(text, kind) {
    const box = $('manualStatus');
    if (!box) return;
    box.textContent = text || '';
    box.className = 'manual-status' + (kind ? ' ' + kind : '');
  }

  function manualUserId() {
    const input = $('manualId');
    return String(input && input.value ? input.value : '').trim();
  }

  function manualDays() {
    const input = $('manualDays');
    const value = Number(input && input.value ? input.value : 0);
    return Number.isFinite(value) ? Math.floor(value) : 0;
  }

  function fillManualForm(userId) {
    const idInput = $('manualId');
    if (idInput) idInput.value = userId || '';
    const daysInput = $('manualDays');
    if (daysInput && !daysInput.value) daysInput.value = '30';
  }

  async function checkManualAccess() {
    const id = manualUserId();
    if (!/^\d+$/.test(id)) {
      setManualStatus('Введите числовой Telegram ID.', 'err');
      return;
    }
    setManualStatus('Проверяем…');
    try {
      const data = await api('admin_grant_status', { id: id });
      const access = data.access || {};
      if (access.active) {
        setManualStatus('Доступ активен до ' + fmtDateTime(access.expires_at) + '.', 'ok');
      } else {
        setManualStatus('Активного доступа нет.', '');
      }
    } catch (error) {
      setManualStatus(errorText(error), 'err');
    }
  }

  async function grantManualAccess() {
    const id = manualUserId();
    const days = manualDays();
    if (!/^\d+$/.test(id)) {
      setManualStatus('Введите числовой Telegram ID.', 'err');
      return;
    }
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      setManualStatus('Срок должен быть от 1 до 3650 дней.', 'err');
      return;
    }
    setManualStatus('Выдаём…');
    try {
      const data = await api('admin_grant_all', { id: id, days: days });
      const access = data.access || {};
      setManualStatus('Доступ выдан до ' + fmtDateTime(access.expires_at) + '.', 'ok');
      showToast('Доступ выдан', 'ok');
      await loadStats();
      await loadList(true);
      if (state.detail && state.detail.user && String(state.detail.user.user_id) === id) {
        const fresh = await api('admin_user', { id: id });
        state.detail = fresh;
        renderDetail(fresh);
      }
    } catch (error) {
      setManualStatus(errorText(error), 'err');
    }
  }

  async function revokeManualAccess() {
    const id = manualUserId();
    if (!/^\d+$/.test(id)) {
      setManualStatus('Введите числовой Telegram ID.', 'err');
      return;
    }
    if (!window.confirm('Снять доступ ко всем платным папкам у ' + id + '?')) return;
    setManualStatus('Снимаем…');
    try {
      const data = await api('admin_revoke_all', { id: id });
      setManualStatus(data.revoked ? 'Доступ снят.' : 'Активного доступа не было.',
        data.revoked ? 'ok' : '');
      showToast(data.revoked ? 'Доступ снят' : 'Доступа не было', data.revoked ? 'ok' : '');
      await loadStats();
      await loadList(true);
      if (state.detail && state.detail.user && String(state.detail.user.user_id) === id) {
        const fresh = await api('admin_user', { id: id });
        state.detail = fresh;
        renderDetail(fresh);
      }
    } catch (error) {
      setManualStatus(errorText(error), 'err');
    }
  }

  function openManualAccess(userId) {
    setTab('tg');
    fillManualForm(userId);
    checkManualAccess();
    const box = $('manualAccess');
    if (box) {
      try { box.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      catch (e) { box.scrollIntoView(); }
    }
  }

  function setTab(tab) {
    state.tab = tab;
    state.q = '';
    state.filter = '';
    const search = $('search');
    if (search) {
      search.value = '';
      search.placeholder = tab === 'web'
        ? 'Email или ID аккаунта'
        : 'Имя, @username или ID';
    }
    document.querySelectorAll('.tab').forEach(function (button) {
      button.classList.toggle('is-active', button.dataset.tab === tab);
    });
    document.querySelectorAll('.chip').forEach(function (button) {
      button.classList.toggle('is-active', button.dataset.filter === '');
    });
    const filters = $('filters');
    if (filters) filters.hidden = tab === 'web';
    const manual = $('manualAccess');
    if (manual) manual.hidden = tab === 'web';
    closeDetail();
    loadList(true);
  }

  function bind() {
    document.querySelectorAll('.tab').forEach(function (button) {
      button.addEventListener('click', function () {
        if (state.tab === button.dataset.tab) return;
        setTab(button.dataset.tab);
      });
    });

    const search = $('search');
    if (search) {
      search.addEventListener('input', function () {
        if (searchTimer) clearTimeout(searchTimer);
        searchTimer = setTimeout(function () {
          state.q = search.value.trim();
          loadList(true);
        }, 300);
      });
    }

    document.querySelectorAll('.chip').forEach(function (button) {
      button.addEventListener('click', function () {
        state.filter = button.dataset.filter || '';
        document.querySelectorAll('.chip').forEach(function (other) {
          other.classList.toggle('is-active', other === button);
        });
        loadList(true);
      });
    });

    const moreBtn = $('moreBtn');
    if (moreBtn) {
      moreBtn.addEventListener('click', function () {
        loadList(false);
      });
    }

    const manualCheck = $('manualCheck');
    if (manualCheck) manualCheck.addEventListener('click', checkManualAccess);
    const manualGrant = $('manualGrant');
    if (manualGrant) manualGrant.addEventListener('click', grantManualAccess);
    const manualRevoke = $('manualRevoke');
    if (manualRevoke) manualRevoke.addEventListener('click', revokeManualAccess);
    const manualId = $('manualId');
    if (manualId) {
      manualId.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
          event.preventDefault();
          checkManualAccess();
        }
      });
    }

    if (tg && tg.BackButton) {
      try { tg.BackButton.onClick(closeDetail); } catch (e) {}
    }
  }

  async function boot() {
    if (window.__tgReady) {
      try { await window.__tgReady; } catch (e) {}
    }
    tg = (window.Telegram && window.Telegram.WebApp) || null;
    initData = (tg && tg.initData) || '';
    if (tg) {
      try {
        tg.ready();
        tg.expand();
      } catch (e) {}
    }

    if (!initData) {
      gate('Откройте админку через Telegram: бот A152Bot → команда /admin.');
      return;
    }

    try {
      const check = await api('admin_check');
      if (!check || !check.allowed) {
        gate('Нет доступа.');
        return;
      }
      const who = $('who');
      if (who) who.textContent = check.uid ? 'ID ' + check.uid : '';
      $('gate').hidden = true;
      $('app').hidden = false;
      bind();
      await loadStats();
      await loadList(true);
    } catch (error) {
      gate(errorText(error));
    }
  }

  boot();
})();
