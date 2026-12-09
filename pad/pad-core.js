let map = null, userMarker = null, lastPos = null;
let placedMarkers = [], selectedPic = null, drawMode = false, drawFeature = null, drawing = false;
let mapSigns = [], signsLayerMode = false, signsLayerDirty = false, signsLayerBusy = false;
let signsLayerOwnerLogin = 'eliseev88888';
let signsLayerBaseCount = 0;
let signsLayerLoadPromise = null;
let eraserMode = false, drawnLines = [], eraserDrag = false;
let drawColor = '#000000';
let drawWidth = 5;
let drawPointerId = null;
let eraserPointerId = null;
let eraserLongPress = null;
let eraserLongPressFired = false;

// Участники движения из папки pic/. sizeM — длина по большой стороне в метрах.
const PIC_ITEMS = [
    { file: '1.png', sizeM: 5 },
    { file: '2.png', sizeM: 5 },
    { file: '3.png', sizeM: 5 },
    { file: '4.png', sizeM: 5 },
    { file: 'pedestrian.png', sizeM: 2.5 },
    { file: 'motorcyclist.png', sizeM: 2.6 },
    { file: 'bus.png', sizeM: 12 }
];
const PIC_FILES = PIC_ITEMS.map(item => item.file);

// Реальный размер изображения на карте в метрах (по высоте)
const PIC_SIZE_M = 5;

function picSizeM(file) {
    const item = PIC_ITEMS.find(entry => entry.file === file);
    return item ? item.sizeM : PIC_SIZE_M;
}

// Максимальный видимый размер знака на карте в метрах (по большей стороне)
const ZNAK_MAX_M = 3;

// Каталог знаков: code, group, title, file (webp), w/h для сохранения пропорций.
let ZNAKI_CATALOG = [];
let ZNAKI_BY_CODE = new Map();
let SIGN_SPRITE = null;
const SIGN_SPRITE_URL = 'znaki/sprite.webp?v=3';
let znakCatalogPromise = null;
let znakGroup = 'all';
let znakSearchQuery = '';
let znakScrollTop = 0;
let znakPanelMode = 'place';
const ZNAK_GROUPS = [
    { id: 'all', title: 'Все' },
    { id: 'warning', title: 'Предупреждающие знаки', short: 'Предупр.' },
    { id: 'priority', title: 'Знаки приоритета', short: 'Приоритет' },
    { id: 'prohibitory', title: 'Запрещающие знаки', short: 'Запрещ.' },
    { id: 'mandatory', title: 'Предписывающие знаки', short: 'Предпис.' },
    { id: 'special', title: 'Знаки особых предписаний', short: 'Особые' },
    { id: 'information', title: 'Информационные знаки', short: 'Информ.' },
    { id: 'service', title: 'Знаки сервиса', short: 'Сервис' },
    { id: 'additional', title: 'Знаки дополнительной информации (таблички)', short: 'Табл.' },
    { id: 'traffic', title: 'Светофоры', short: 'Светофоры' }
];

// Долгое нажатие по маркеру: длительность и допуск смещения (стилус/палец дрожит)
const LP_DURATION_MS = 500;
const LP_MOVE_TOLERANCE_PX = 10;

// Диаметр лампочки поворотника в метрах (масштабируется с картой)
const TURN_IND_SIZE_M = 1;

const userLocSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="#007AFF" opacity="0.2"/><circle cx="20" cy="20" r="9" fill="#007AFF" stroke="#fff" stroke-width="2.5"/></svg>`;

// Запуск по ссылке на сцену (startapp) — тогда карту центрирует сама сцена.
function hasStartParam() {
    const wa = window.Telegram && window.Telegram.WebApp;
    return !!((wa && wa.initDataUnsafe && wa.initDataUnsafe.start_param)
        || new URLSearchParams(location.search).get('startapp'));
}

// Разовое получение текущего местоположения.
function getPos() {
    return new Promise(resolve => navigator.geolocation.getCurrentPosition(p => resolve([p.coords.longitude, p.coords.latitude]), () => resolve(null), { enableHighAccuracy: true, timeout: 15000 }));
}

/* Последняя известная позиция для быстрого старта карты. Храним [lon, lat]:
   в таком порядке центр передаётся в YMap. */
const PAD_LAST_POS_KEY = 'pad_last_pos_v1';

function readPadLastPos() {
    try {
        const saved = JSON.parse(localStorage.getItem(PAD_LAST_POS_KEY) || 'null');
        if (Array.isArray(saved) && saved.length === 2 &&
            Number.isFinite(saved[0]) && Number.isFinite(saved[1])) {
            return [saved[0], saved[1]];
        }
    } catch (e) {}
    return null;
}

function savePadLastPos(pos) {
    try { localStorage.setItem(PAD_LAST_POS_KEY, JSON.stringify([pos[0], pos[1]])); } catch (e) {}
}

function updateMarker() {
    if (userMarker && lastPos) {
        userMarker.update({ coordinates: [lastPos[1], lastPos[0]] });
        if (userMarker._el) userMarker._el.style.display = '';
    }
}

function buildPicGrid() {
    const grid = document.getElementById('picGrid');
    grid.innerHTML = '';
    PIC_FILES.forEach(file => {
        const cell = document.createElement('div');
        cell.className = 'pic-item';
        cell.dataset.file = file;
        cell.dataset.type = 'pic';
        const imgSrc = 'pic/' + encodeURIComponent(file);
        const img = document.createElement('img');
        img.src = imgSrc;
        img.draggable = false;
        img.onerror = () => cell.classList.add('hidden');
        cell.appendChild(img);
        cell.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            selectedPic = { file: file, type: 'pic', code: null };
            placePic(map.center[1], map.center[0], null);
            // Панель остаётся открытой: можно сразу поставить несколько машинок.
        });
        grid.appendChild(cell);
    });
}

function loadZnakCatalog() {
    if (znakCatalogPromise) return znakCatalogPromise;
    znakCatalogPromise = Promise.all([
        fetch('znaki/catalog.json?v=4', { cache: 'no-cache' }).then(response => {
            if (!response.ok) throw new Error('catalog HTTP ' + response.status);
            return response.json();
        }),
        fetch('znaki/sprite.json?v=3', { cache: 'no-cache' })
            .then(response => {
                if (!response.ok) throw new Error('sprite HTTP ' + response.status);
                return response.json();
            })
            .catch(() => null)
    ])
        .then(([list, sprite]) => {
            if (!Array.isArray(list) || !list.length) throw new Error('empty catalog');
            SIGN_SPRITE = sprite && sprite.frames ? sprite : null;
            ZNAKI_CATALOG = list.map(item => ({
                ...item,
                code: String(item.code || ''),
                title: String(item.title || item.code || ''),
                file: String(item.file || ''),
                w: Number(item.w) || 1,
                h: Number(item.h) || 1,
                sprite: SIGN_SPRITE ? SIGN_SPRITE.frames[item.code] : null,
            }));
            ZNAKI_BY_CODE = new Map(ZNAKI_CATALOG.map(item => [item.code, item]));
            placedMarkers.concat(mapSigns).forEach(marker => {
                if (!marker._isZnak || !marker._code) return;
                marker._catalogItem = znakItem(marker._code);
                if (marker._catalogItem) {
                    marker._aspect = marker._catalogItem.w / marker._catalogItem.h;
                }
                if (marker._plateCodes && marker._plateCodes.length) {
                    marker._plates = marker._plateCodes.map(znakItem).filter(Boolean);
                }
                renderSignPlates(marker);
            });
            buildZnakTabs();
            // Во вьювере окна каталога нет — не трогаем его.
            const signModal = document.getElementById('znakModal');
            if (signModal && signModal.classList.contains('visible')) {
                buildZnakGrid();
                restoreZnakScroll();
            }
            const thumb = document.getElementById('addZnakThumb');
            if (thumb && ZNAKI_CATALOG[0]) thumb.src = 'znaki/' + encodeURIComponent(ZNAKI_CATALOG[0].file);
            return ZNAKI_CATALOG;
        })
        .catch(error => {
            console.warn('Не удалось загрузить каталог знаков:', error);
            ZNAKI_CATALOG = [];
            ZNAKI_BY_CODE = new Map();
            buildZnakTabs();
            buildZnakGrid();
            return ZNAKI_CATALOG;
        });
    return znakCatalogPromise;
}

function znakItem(code) {
    return ZNAKI_BY_CODE.get(String(code || '')) || null;
}

function applySignSprite(el, item, width, height) {
    if (!el || !item) return;
    const frame = item.sprite;
    if (SIGN_SPRITE && frame) {
        const scale = width / frame.w;
        el.style.backgroundImage = 'url("' + SIGN_SPRITE_URL + '")';
        el.style.backgroundRepeat = 'no-repeat';
        el.style.backgroundSize = (SIGN_SPRITE.width * scale) + 'px ' + (SIGN_SPRITE.height * scale) + 'px';
        el.style.backgroundPosition = '-' + (frame.x * scale) + 'px -' + (frame.y * scale) + 'px';
    } else {
        // Резерв, если спрайт не загрузился.
        el.style.backgroundImage = 'url("znaki/' + encodeURI(item.file) + '")';
        el.style.backgroundRepeat = 'no-repeat';
        el.style.backgroundSize = '100% 100%';
        el.style.backgroundPosition = '0 0';
    }
    el.style.width = width + 'px';
    el.style.height = height + 'px';
}

function signThumbElement(item, maxWidth, maxHeight) {
    const el = document.createElement('div');
    el.className = 'sign-sprite';
    if (!item) return el;
    const aspect = (item.w || 1) / (item.h || 1);
    let w = maxWidth;
    let h = w / aspect;
    if (h > maxHeight) {
        h = maxHeight;
        w = h * aspect;
    }
    applySignSprite(el, item, w, h);
    return el;
}

function syncZnakTabActive() {
    const tabs = document.getElementById('znakTabs');
    if (!tabs) return;
    tabs.querySelectorAll('.znak-tab').forEach(button => {
        button.classList.toggle('active', button.dataset.group === znakGroup);
    });
}

function buildZnakTabs() {
    const tabs = document.getElementById('znakTabs');
    if (!tabs) return;
    tabs.innerHTML = '';
    ZNAK_GROUPS.filter(group => group.id !== 'all').forEach(group => {
        const items = ZNAKI_CATALOG.filter(item => item.group === group.id);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'znak-tab' + (znakGroup === group.id ? ' active' : '');
        button.dataset.group = group.id;
        button.title = group.title;
        button.setAttribute('aria-label', group.title);
        const thumb = signThumbElement(items[0] || null, 28, 28);
        const label = document.createElement('span');
        label.className = 'znak-tab-label';
        label.textContent = group.short || group.title;
        button.append(thumb, label);
        button.addEventListener('click', () => {
            // Повторное нажатие на активную вкладку показывает все знаки.
            znakGroup = znakGroup === group.id ? 'all' : group.id;
            if (znakSearchQuery) {
                znakSearchQuery = '';
                const input = document.getElementById('znakSearch');
                if (input) input.value = '';
            }
            syncZnakTabActive();
            buildZnakGrid(true);
            const modal = document.getElementById('znakModal');
            if (modal && !modal.classList.contains('visible')) openZnakPanel('place');
        });
        tabs.appendChild(button);
    });
}

function filteredZnakItems() {
    let items = ZNAKI_CATALOG;
    const query = znakSearchQuery.toLocaleLowerCase('ru-RU');
    if (query) {
        // Поиск всегда по всем знакам, независимо от открытой группы.
        items = items.filter(item => {
            const haystack = (item.code + ' ' + item.title).toLocaleLowerCase('ru-RU');
            return haystack.includes(query);
        });
    } else if (znakGroup !== 'all') {
        items = items.filter(item => item.group === znakGroup);
    }
    return items;
}

function buildZnakGrid(resetScroll) {
    const grid = document.getElementById('znakGrid');
    if (!grid) return;
    if (!ZNAKI_CATALOG.length) {
        loadZnakCatalog();
        return;
    }
    const scrollEl = document.getElementById('znakScroll');
    const prevTop = scrollEl ? scrollEl.scrollTop : 0;
    grid.innerHTML = '';
    const items = filteredZnakItems();
    if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'znak-empty';
        empty.textContent = 'Ничего не найдено';
        grid.appendChild(empty);
        if (scrollEl) scrollEl.scrollTop = resetScroll ? 0 : prevTop;
        return;
    }
    items.forEach(item => {
        const cell = document.createElement('div');
        cell.className = 'pic-item';
        cell.dataset.file = item.file;
        cell.dataset.code = item.code;
        cell.dataset.type = 'znak';
        cell.title = item.code + ' — ' + item.title;
        cell.appendChild(signThumbElement(item, 80, 60));
        if (znakPanelMode === 'attach') {
            const attached = activeCar && activeCar._isZnak &&
                (activeCar._plates || []).some(plate => plate.code === item.code);
            cell.classList.toggle('active', !!attached);
            cell.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                togglePlateForActive(item);
            });
        } else {
            cell.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                placeSignAtCenter(item);
            });
        }
        grid.appendChild(cell);
    });
    // Обычная перестройка сохраняет позицию списка, смена вкладки/поиска — сбрасывает.
    if (scrollEl) scrollEl.scrollTop = resetScroll ? 0 : prevTop;
    if (window.updateZnakScrollbar) setTimeout(window.updateZnakScrollbar, 30);
}

function captureZnakScroll() {
    const scroll = document.getElementById('znakScroll');
    if (scroll) znakScrollTop = scroll.scrollTop;
}

function restoreZnakScroll() {
    const scroll = document.getElementById('znakScroll');
    if (!scroll) return;
    const apply = () => { scroll.scrollTop = znakScrollTop; };
    apply();
    requestAnimationFrame(apply);
}

function placeSignAtCenter(item) {
    if (!item || !map || !map.center) return;
    const lon = map.center[0];
    const lat = map.center[1];
    // После выбора знака окно закрывается, чтобы не мешать карте.
    closeZnakPanel();
    const marker = buildPicMarker(true, item.file, lat, lon, -mapRot, item.code);
    map.addChild(marker);
    (signsLayerMode ? mapSigns : placedMarkers).push(marker);
    setActiveCar(marker);
    setMarkerDragEnabled(marker, true);
    updateSignalBtns();
    commit();
}

function syncSignsWindowOffset() {
    const modal = document.getElementById('znakModal');
    const bar = document.getElementById('signsGroupsBar');
    if (!modal || !bar) return;
    const height = signsLayerMode ? Math.round(bar.getBoundingClientRect().height) : 0;
    modal.style.setProperty('--signs-bar-h', height + 'px');
}
window.addEventListener('resize', () => {
    if (signsLayerMode) syncSignsWindowOffset();
});

function openZnakPanel(mode) {
    const panel = document.getElementById('znakPanel');
    if (!panel) return;
    znakPanelMode = mode === 'attach' ? 'attach' : 'place';
    if (znakPanelMode === 'attach' && (!activeCar || !activeCar._isZnak)) {
        console.warn('Сначала выберите знак');
        return;
    }
    const search = document.getElementById('znakSearch');
    if (search) search.value = znakSearchQuery;
    buildZnakTabs();
    const modal = document.getElementById('znakModal');
    // Галерея знаков — отдельное окно; в режиме знаков оно начинается от панели групп.
    modal.classList.toggle('is-signs-window', !!signsLayerMode);
    syncSignsWindowOffset();
    modal.classList.add('visible');
    document.getElementById('addZnakBtn').classList.add('open');
    const picPanel = document.getElementById('picPanel');
    if (picPanel) picPanel.classList.remove('visible');
    document.getElementById('addPicBtn').classList.remove('open');
    const tlPanel = document.getElementById('tlPanel');
    if (tlPanel) tlPanel.classList.remove('visible');
    const tlBtn = document.getElementById('addTlBtn');
    if (tlBtn) tlBtn.classList.remove('open');
    if (!ZNAKI_CATALOG.length) loadZnakCatalog();
    buildZnakGrid();
    restoreZnakScroll();
    if (window.updateZnakScrollbar) setTimeout(window.updateZnakScrollbar, 50);
    updateSignalBtns();
}

function znakSearchChanged(value) {
    znakSearchQuery = String(value || '').trim();
    // Поиск идёт по всем знакам — активная вкладка группы снимается.
    if (znakSearchQuery && znakGroup !== 'all') {
        znakGroup = 'all';
        syncZnakTabActive();
    }
    buildZnakGrid(true);
}

function closeZnakPanel() {
    captureZnakScroll();
    const modal = document.getElementById('znakModal');
    if (modal) modal.classList.remove('visible');
    document.getElementById('addZnakBtn').classList.remove('open');
    znakPanelMode = 'place';
    updateSignalBtns();
}

function togglePlateForActive(item) {
    if (!activeCar || !activeCar._isZnak || !item) return;
    const index = (activeCar._plates || []).findIndex(plate => plate.code === item.code);
    if (index >= 0) activeCar._plates.splice(index, 1);
    else activeCar._plates.push(item);
    activeCar._plateCodes = activeCar._plates.map(plate => plate.code);
    renderSignPlates(activeCar);
    buildZnakGrid();
    commit();
    if (index < 0) closeZnakPanel();
}

// ---- Кастомный постоянно видимый ползунок прокрутки галереи знаков ----
function initZnakScrollbar() {
    const scroller = document.getElementById('znakScroll');
    const thumb = document.getElementById('znakScrollThumb');
    if (!scroller || !thumb) return;
    const update = () => {
        const scrollH = scroller.scrollHeight - scroller.clientHeight;
        const trackH = scroller.clientHeight;
        if (scrollH <= 0) {
            thumb.style.height = '0px';
            thumb.style.top = '0px';
            return;
        }
        const thumbH = Math.max(30, trackH * trackH / scroller.scrollHeight);
        thumb.style.height = thumbH + 'px';
        thumb.style.top = (scroller.scrollTop / scrollH * (trackH - thumbH)) + 'px';
    };
    scroller.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    thumb.addEventListener('pointerdown', e => {
        e.preventDefault();
        const startY = e.clientY;
        const startTop = parseFloat(thumb.style.top) || 0;
        const trackH = scroller.clientHeight;
        const thumbH = parseFloat(thumb.style.height) || 40;
        const scrollH = scroller.scrollHeight - scroller.clientHeight;
        const onMove = ev => {
            const maxTop = trackH - thumbH;
            const t = Math.min(maxTop, Math.max(0, startTop + (ev.clientY - startY)));
            if (scrollH > 0) scroller.scrollTop = t / maxTop * scrollH;
        };
        const onEnd = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onEnd);
            window.removeEventListener('pointercancel', onEnd);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onEnd);
        window.addEventListener('pointercancel', onEnd);
    });
    window.updateZnakScrollbar = update;
    update();
}

function screenToGeo(clientX, clientY) {
    const mapEl = document.getElementById('map');
    const rect = mapEl.getBoundingClientRect();
    const sx = clientX - rect.left - rect.width / 2;
    const sy = clientY - rect.top - rect.height / 2;
    const mpp = metersPerPixel(map.center[1]);
    const R = mapRot * Math.PI / 180;
    const dEast = (sx * Math.cos(R) + sy * Math.sin(R)) * mpp;
    const dNorth = (sx * Math.sin(R) - sy * Math.cos(R)) * mpp;
    return {
        lat: map.center[1] + dNorth / 111320,
        lon: map.center[0] + dEast / (111320 * Math.cos(map.center[1] * Math.PI / 180))
    };
}

let lastDrawScreen = null;
let lineCoords = [];

function setMarkersDraggable(v) {
    placedMarkers.forEach(m => {
        if (placedMarkers.indexOf(m) !== -1) {
            m.update({ draggable: v ? markerDraggable(m) : false });
        }
    });
}

function setHandlesVisible(v) {
    placedMarkers.forEach(m => {
        const handles = m._dragHandles || (m._dragHandle ? [m._dragHandle] : []);
        handles.forEach(h => { h.style.display = v ? '' : 'none'; });
    });
}

function startDraw() {
    drawMode = true;
    setActiveCar(null);
    setMarkersDraggable(false);
    setHandlesVisible(false);
    document.getElementById('drawBtn').classList.add('active');
    document.querySelectorAll('.pic-item').forEach(c => c.classList.remove('active'));
    selectedPic = null;
    document.getElementById('colorPanel').classList.add('visible');
    document.getElementById('widthSlider').classList.add('visible');
    map.update({ behaviors: [] });
}

function stopDraw() {
    drawing = false;
    drawMode = false;
    setMarkersDraggable(true);
    setHandlesVisible(true);
    document.getElementById('drawBtn').classList.remove('active');
    document.getElementById('colorPanel').classList.remove('visible');
    document.getElementById('widthSlider').classList.remove('visible');
    map.update({ behaviors: appBehaviors });
}

function startEraser() {
    drawing = false;
    drawMode = false;
    eraserMode = true;
    eraserDrag = false;
    setActiveCar(null);
    setMarkersDraggable(false);
    setHandlesVisible(false);
    document.getElementById('eraserBtn').classList.add('active');
    document.getElementById('drawBtn').classList.remove('active');
    document.querySelectorAll('.pic-item').forEach(c => c.classList.remove('active'));
    selectedPic = null;
    document.getElementById('colorPanel').classList.remove('visible');
    document.getElementById('widthSlider').classList.remove('visible');
    map.update({ behaviors: [] });
}

function stopEraser() {
    eraserMode = false;
    eraserDrag = false;
    setMarkersDraggable(true);
    setHandlesVisible(true);
    document.getElementById('eraserBtn').classList.remove('active');
    map.update({ behaviors: appBehaviors });
}

function eraseLine(line) {
    if (line.feature) map.removeChild(line.feature);
    drawnLines.splice(drawnLines.indexOf(line), 1);
}

// Удаление машинки/знака/светофора/текста под точкой экрана (режим ластика)
function eraseMarkerAtScreen(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el || !el.closest) return;
    const tEl = el.closest('.text-item');
    if (tEl) {
        const t = textItems.find(mk => mk._select === tEl);
        if (t) removeTextItem(t);
        return;
    }
    const mEl = el.closest('.pic-marker');
    if (!mEl) return;
    const m = placedMarkers.find(mk => mk._select === mEl);
    if (m) removeMarker(m);
}

function eraseAt(coords) {
    const th = 3 * metersPerPixel(coords[1]);
    for (let i = drawnLines.length - 1; i >= 0; i--) {
        const line = drawnLines[i];
        if (!line.coords || line.coords.length < 2) continue;
        if (distToLineMeters(coords, line.coords) < th) eraseLine(line);
    }
}

function distToLineMeters(p, line) {
    let min = Infinity;
    for (let i = 0; i < line.length - 1; i++) {
        const d = ptSegDistMeters(p, line[i], line[i + 1]);
        if (d < min) min = d;
    }
    return min;
}

function ptSegDistMeters(p, a, b) {
    const ax = 111320 * Math.cos(a[1] * Math.PI / 180) * a[0];
    const ay = 111320 * a[1];
    const bx = 111320 * Math.cos(b[1] * Math.PI / 180) * b[0];
    const by = 111320 * b[1];
    const px = 111320 * Math.cos(p[1] * Math.PI / 180) * p[0];
    const py = 111320 * p[1];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    const cx = ax + t * dx, cy = ay + t * dy;
    return Math.hypot(px - cx, py - cy);
}



function hexToRgba(hex, alpha) {
    const n = parseInt(hex.replace('#', ''), 16);
    return 'rgba(' + ((n >> 16) & 255) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ', ' + alpha + ')';
}

// ---- История действий (undo/redo) ----
// Снимки сцены: линии + объекты (тип/файл/позиция/угол). Записи REC и сигналы
// поворотников не являются действиями и в историю не попадают; данные записей
// передаются по ссылке, чтобы undo/redo их не терял.
const MAX_HISTORY = 30;
let undoStack = [], redoStack = [], _restoring = false;

// Упаковка семплов записи движения в плоский массив чисел с округлением,
// чтобы уменьшить размер JSON-сериализации сцены.
function packRecSamples(samples) {
    const arr = [];
    for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        arr.push(Math.round(s.t));
        arr.push(Number(s.lat.toFixed(6)));
        arr.push(Number(s.lon.toFixed(6)));
        arr.push(Number(s.heading.toFixed(1)));
    }
    return arr;
}

// Распаковка плоского массива обратно в массив объектов {t, lat, lon, heading}.
function unpackRecSamples(arr) {
    const out = [];
    for (let i = 0; i + 3 < arr.length; i += 4) {
        out.push({ t: arr[i], lat: arr[i + 1], lon: arr[i + 2], heading: arr[i + 3] });
    }
    return out;
}

function serializeScene() {
    if (textEditing) commitTextEditing();
    return {
        lines: drawnLines.map(l => ({ coords: l.coords.map(c => c.slice()), color: l.color || '#000000', width: l.width || 5, widthM: l.widthM || null })),
        texts: textItems.map(m => ({ lat: m._lat, lon: m._lon, text: m._ta ? m._ta.textContent || '' : '', collapsed: !!(m._select && m._select.classList.contains('collapsed')) })),
        markers: placedMarkers.map(m => ({
            kind: m._isTl ? 'tl' : (m._isZnak ? 'znak' : 'pic'),
            file: m._isTl ? m._tlType : m._file,
            code: m._isZnak ? (m._code || null) : undefined,
            value: m._isZnak ? (m._value || '') : undefined,
            plates: m._isZnak ? ((m._plates && m._plates.length) ? m._plates.map(plate => plate.code) : (m._plateCodes || [])) : undefined,
            lat: m._lat, lon: m._lon,
            heading: m._heading,
            leg: !!m._leg,
            rec: (m._samples && m._samples.length) ? { format: 2, samples: packRecSamples(m._samples), st: m._startTrim || 0, et: (m._endTrim != null ? m._endTrim : m._samples[m._samples.length - 1].t), po: m._phaseOffset || 0, sig: m._signals || [], loop: (m._loopMs && m._loopMs > 0) ? m._loopMs : undefined, tt: (m._timedTexts || []).map(t => ({ id: t.id, lat: t.lat, lon: t.lon, text: t.text || '', t0: t.t0, t1: t.t1 })) } : null
        }))
    };
}

function restoreScene(snap) {
    drawing = false;
    drawFeature = null;
    lineCoords = [];
    lastDrawScreen = null;
    if (drawMode) stopDraw();
    if (eraserMode) stopEraser();
    if (textMode) stopTextMode();
    else if (textEditing) commitTextEditing();
    placedMarkers.slice().forEach(m => removeMarker(m));
    textItems.slice().forEach(m => removeTextItem(m));
    drawnLines.forEach(l => { if (l.feature) map.removeChild(l.feature); });
    drawnLines = [];
    snap.lines.forEach(l => {
        const color = l.color || '#000000';
        let width = l.width || 5;
        let widthM = null;
        if (l.widthM) {
            widthM = l.widthM;
            const wLat = l.coords && l.coords[0] ? l.coords[0][1] : map.center[1];
            const mpp = metersPerPixel(wLat);
            if (mpp > 0) width = Math.max(1, widthM / mpp);
        }
        const feature = new ymaps3.YMapFeature({
            geometry: { type: 'LineString', coordinates: l.coords },
            style: { stroke: [{ width: width, color: hexToRgba(color, 0.7) }] }
        });
        map.addChild(feature);
        drawnLines.push({ feature, coords: l.coords, color: color, width: width, widthM: widthM });
    });
    snap.markers.forEach(d => {
        let m;
        if (d.kind === 'tl') {
            const ang = (d.heading + mapRot - 90) * Math.PI / 180;
            window.placeTlMarker(d.lat, d.lon, ang, d.file);
            m = placedMarkers[placedMarkers.length - 1];
        } else {
            if (d.kind === 'znak' && !d.code) return;
            m = buildPicMarker(d.kind === 'znak', d.file, d.lat, d.lon, d.heading, d.code || null);
            map.addChild(m);
            placedMarkers.push(m);
            if (m._isZnak && Array.isArray(d.plates) && d.plates.length) {
                m._plateCodes = d.plates.slice();
                m._plates = d.plates.map(znakItem).filter(Boolean);
                renderSignPlates(m);
            }
            if (d.leg && m._isZnak) {
                const leg = document.createElement('div');
                leg.className = 'sign-leg';
                m._rotWrap.appendChild(leg);
                m._leg = leg;
            }
        }
            if (d.rec) {
                m._samples = (d.rec.format === 2) ? unpackRecSamples(d.rec.samples) : d.rec.samples;
                m._startTrim = d.rec.st;
                m._endTrim = d.rec.et;
                m._phaseOffset = d.rec.po;
                m._signals = d.rec.sig;
                m._loopMs = (d.rec.loop && d.rec.loop > 0) ? d.rec.loop : undefined;
                if (Array.isArray(d.rec.tt)) {
                    m._timedTexts = d.rec.tt;
                    if (window.buildTimedTextDom) {
                        d.rec.tt.forEach(t => window.buildTimedTextDom(m, t));
                    }
                }
            }
            if (d.leg && m._isTl && window.toggleTlLeg) window.toggleTlLeg(m);
    });
    if (activeCar && placedMarkers.indexOf(activeCar) === -1) activeCar = null;
    if (activeCar && activeCar._rotWrap) activeCar._rotWrap.classList.add('car-active');
    (snap.texts || []).forEach(d => {
        const m = buildTextItem(d.lat, d.lon, d.text, !!d.collapsed);
        map.addChild(m);
        textItems.push(m);
    });
    placedMarkers.forEach(m => m.update({ draggable: markerDraggable(m) }));
    textItems.forEach(t => t.update({ draggable: false }));
    updateSignalBtns();
}

function commit() {
    if (_restoring) return;
    if (signsLayerMode) {
        if (activeCar && mapSigns.indexOf(activeCar) !== -1) markSignsLayerDirty();
        return;
    }
    const snap = serializeScene();
    const json = JSON.stringify({ lines: snap.lines, texts: snap.texts, markers: snap.markers.map(r => ({ kind: r.kind, file: r.file, lat: r.lat, lon: r.lon, heading: r.heading, leg: r.leg })) });
    if (undoStack.length && undoStack[undoStack.length - 1]._json === json) return;
    snap._json = json;
    undoStack.push(snap);
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
    updateHistoryBtns();
}

function applySnapshot(snap) {
    _restoring = true;
    try { restoreScene(snap); } finally { _restoring = false; }
    updateHistoryBtns();
}

function undoAction() {
    if (undoStack.length < 2) return;
    redoStack.push(undoStack.pop());
    applySnapshot(undoStack[undoStack.length - 1]);
}

function redoAction() {
    if (!redoStack.length) return;
    const s = redoStack.pop();
    undoStack.push(s);
    applySnapshot(s);
}

function updateHistoryBtns() {
    const u = document.getElementById('undoBtn');
    const r = document.getElementById('redoBtn');
    if (!u || !r) return;
    u.classList.toggle('dim', undoStack.length < 2);
    r.classList.toggle('dim', !redoStack.length);
}

// ---- Активная машинка: последняя нажатая/передвинутая, кнопки поворотников под карандашом ----
let activeCar = null;

function setActiveCar(m) {
    if (m && mapSigns.indexOf(m) !== -1 && !signsLayerMode) m = null;
    if (window.closeTextPanel) window.closeTextPanel();
    if (activeCar !== m) {
        if (activeCar && activeCar._rotWrap) {
            activeCar._rotWrap.classList.remove('car-active');
            activeCar._rotWrap.classList.remove('marker-drag');
            // Уходим с машинки/знака/светофора — выключаем режим перетаскивания.
            if (activeCar._dragEnabled) {
                activeCar._dragEnabled = false;
                activeCar.update({ draggable: markerDraggable(activeCar) });
            }
        }
        activeCar = m || null;
        if (activeCar && activeCar._rotWrap) {
            activeCar._rotWrap.classList.add('car-active');
            if (activeCar._isZnak || activeCar._isTl) activeCar.update({ draggable: markerDraggable(activeCar) });
        }
    }
    updateSignalBtns();
}

// Включение/выключение режима перетаскивания знака/светофора:
// кроме draggable переключает визуальное выделение (.marker-drag).
function setMarkerDragEnabled(marker, enabled) {
    if (!marker) return;
    marker._dragEnabled = !!enabled;
    marker.update({ draggable: markerDraggable(marker) });
    if (marker._rotWrap) marker._rotWrap.classList.toggle('marker-drag', marker._dragEnabled);
}

function updateSignalBtns() {
    const box = document.getElementById('signalBtns');
    if (!box) return;
    const isTl = !!activeCar && !!activeCar._isTl;
    const isZnak = !!activeCar && !!activeCar._isZnak;
    // Светофор: вместо кнопок — мини-светофор
    const mini = document.getElementById('tlMini');
    mini.classList.toggle('visible', isTl && !drawMode && !eraserMode);
    if (isTl) {
        mini.querySelectorAll('.tlm-lamp').forEach(el => {
            el.classList.toggle('on', !!activeCar._lampState[el.dataset.key]);
        });
        const ml = mini.querySelector('[data-key="left"]');
        const mr = mini.querySelector('[data-key="right"]');
        ml.classList.toggle('visible', activeCar._tlType === 'arrow-left');
        mr.classList.toggle('visible', activeCar._tlType === 'arrow-right');
        mini.classList.toggle('has-left', activeCar._tlType === 'arrow-left');
        ml.classList.toggle('on', !!activeCar._lampState.left);
        mr.classList.toggle('on', !!activeCar._lampState.right);
        document.getElementById('tlLegBtn').classList.toggle('active', isTl && !!activeCar._leg);
        const tlDrag = document.getElementById('tlDragBtn');
        if (tlDrag) {
            tlDrag.style.display = isTl ? '' : 'none';
            tlDrag.classList.toggle('active', isTl && !!activeCar._dragEnabled);
        }
    }
    box.classList.toggle('visible', !!activeCar && !isTl && !drawMode && !eraserMode);
    // У знака вместо поворотников — кнопка ножки
    document.getElementById('sigLeftBtn').style.display = isZnak ? 'none' : '';
    document.getElementById('sigHazBtn').style.display = isZnak ? 'none' : '';
    document.getElementById('sigRightBtn').style.display = isZnak ? 'none' : '';
    const legBtn = document.getElementById('signLegBtn');
    legBtn.style.display = isZnak ? '' : 'none';
    legBtn.classList.toggle('active', isZnak && !!activeCar._leg);
    const signDrag = document.getElementById('signDragBtn');
    if (signDrag) {
        signDrag.style.display = isZnak ? '' : 'none';
        signDrag.classList.toggle('active', isZnak && !!activeCar._dragEnabled);
    }
    const platesBtn = document.getElementById('signPlatesBtn');
    if (platesBtn) {
        platesBtn.style.display = isZnak ? '' : 'none';
        platesBtn.classList.toggle('active', isZnak && znakPanelMode === 'attach');
    }
    ['signRotCCWBtn', 'signRotCWBtn'].forEach(id => {
        const b = document.getElementById(id);
        if (b) b.style.display = isZnak ? '' : 'none';
    });
    if (isZnak && znakPanelMode === 'attach' &&
        document.getElementById('znakModal').classList.contains('visible')) {
        buildZnakGrid();
    }
    const l = document.getElementById('sigLeftBtn');
    const r = document.getElementById('sigRightBtn');
    l.classList.toggle('active', !!activeCar && activeCar._blinkSide === 'left');
    r.classList.toggle('active', !!activeCar && activeCar._blinkSide === 'right');
    const hz = document.getElementById('sigHazBtn');
    if (hz) hz.classList.toggle('active', !!activeCar && activeCar._blinkSide === 'both');
    // Кнопка Плей на панели — видна, если у машинки есть запись.
    // При одиночном воспроизведении текущей машинки превращается в кнопку Стоп.
    const pb = document.getElementById('sigPlayBtn');
    if (pb) {
        const isCar = !!activeCar && !isTl && !isZnak;
        const hasRec = isCar && !!(activeCar._samples && activeCar._samples.length >= 2);
        const playing = isCar && window.isSinglePlaying ? window.isSinglePlaying(activeCar) : false;
        pb.style.display = hasRec || playing ? '' : 'none';
        pb.classList.toggle('active', playing);
        const playIc = pb.querySelector('.pb-ic-play');
        const stopIc = pb.querySelector('.pb-ic-stop');
        if (playIc) playIc.style.display = playing ? 'none' : '';
        if (stopIc) stopIc.style.display = playing ? '' : 'none';
    }
}

function addDrawPoint(coords, screen) {
    if (screen && lastDrawScreen) {
        const dx = screen[0] - lastDrawScreen[0], dy = screen[1] - lastDrawScreen[1];
        if (dx * dx + dy * dy < 16) return;
    }
    lastDrawScreen = screen || null;
    lineCoords.push(coords);
    const smooth = lineCoords.slice();
    if (!drawFeature) {
        drawFeature = new ymaps3.YMapFeature({
            geometry: { type: 'LineString', coordinates: smooth },
            style: { stroke: [{ width: drawWidth, color: hexToRgba(drawColor, 0.7) }] }
        });
        map.addChild(drawFeature);
    } else {
        drawFeature.update({ geometry: { type: 'LineString', coordinates: smooth } });
    }
}

// ---------- Отдельный слой знаков для навигатора ----------
function updateSignsSaveTop() {
    const btn = document.getElementById('signsSaveTop');
    if (btn) btn.classList.toggle('visible', signsLayerMode && signsLayerDirty);
}

function markSignsLayerDirty() {
    signsLayerDirty = true;
    updateSignsSaveTop();
}

function signsLayerApi(method, body, password) {
    if (typeof window.padApi !== 'function') {
        throw new Error('API редактора ещё загружается');
    }
    const headers = password ? { 'X-Scene-Admin-Password': password } : undefined;
    return window.padApi(method, {
        query: { action: 'owner_signs' },
        body,
        headers
    });
}

function removeMapSign(marker) {
    if (!marker) return;
    if (activeCar === marker) setActiveCar(null);
    try { map.removeChild(marker); } catch (e) {}
    const index = mapSigns.indexOf(marker);
    if (index !== -1) mapSigns.splice(index, 1);
}

function clearSignsLayerMarkers() {
    mapSigns.slice().forEach(removeMapSign);
    mapSigns = [];
    setActiveCar(null);
}

// Вне режима «Слой знаков» знаки только отображаются: выделять,
// перетаскивать и менять их нельзя.
function disableMapSignsEditing() {
    mapSigns.forEach(marker => {
        marker._dragEnabled = false;
        if (marker._rotWrap) marker._rotWrap.classList.remove('marker-drag');
        try { marker.update({ draggable: false }); } catch (e) {}
    });
}

function addSignFromData(data) {
    if (!data || data.kind !== 'znak') return null;
    const code = String(data.code || '').trim();
    const item = znakItem(code);
    const file = item ? item.file : String(data.file || '').trim();
    if (!code || !file) return null;
    const lat = Number(data.lat);
    const lon = Number(data.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const heading = Number.isFinite(Number(data.heading)) ? Number(data.heading) : 0;
    const marker = buildPicMarker(true, file, lat, lon, heading, code);
    if (Array.isArray(data.plates) && data.plates.length) {
        marker._plateCodes = data.plates.map(plate => String(plate || '').trim()).filter(Boolean);
        marker._plates = marker._plateCodes.map(znakItem).filter(Boolean);
        renderSignPlates(marker);
    }
    if (data.leg) {
        const leg = document.createElement('div');
        leg.className = 'sign-leg';
        marker._rotWrap.appendChild(leg);
        marker._leg = leg;
    }
    if (data.value !== undefined) marker._value = data.value;
    marker._dragEnabled = false;
    map.addChild(marker);
    mapSigns.push(marker);
    try { marker.update({ draggable: false }); } catch (e) {}
    return marker;
}

async function loadSignsLayer() {
    if (signsLayerLoadPromise) return signsLayerLoadPromise;
    signsLayerLoadPromise = (async () => {
        clearSignsLayerMarkers();
        await loadZnakCatalog().catch(() => null);
        const result = await signsLayerApi('GET');
        const owner = (result && result.owner) || {};
        if (owner.login) signsLayerOwnerLogin = String(owner.login);
        const data = (result && result.data) || {};
        const markers = Array.isArray(data.markers) ? data.markers : [];
        markers.forEach(addSignFromData);
        disableMapSignsEditing();
        signsLayerBaseCount = markers.length;
        signsLayerDirty = false;
        updateSignsSaveTop();
        return markers.length;
    })();
    try {
        return await signsLayerLoadPromise;
    } finally {
        signsLayerLoadPromise = null;
    }
}

// Загружаем слой знаков сразу при запуске PAD и оставляем его на карте.
async function initSignsLayerOnStart() {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    for (let i = 0; i < 240; i += 1) {
        if (window.padApi && typeof map !== 'undefined' && map && typeof map.addChild === 'function') break;
        await wait(250);
    }
    if (!window.padApi || typeof map === 'undefined' || !map) return;
    try {
        await loadSignsLayer();
    } catch (e) {
        console.warn('Не удалось загрузить слой знаков при запуске:', e);
    }
}

function closeSignsLayerPanels() {
    ['znakModal', 'picPanel', 'tlPanel'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.remove('visible');
    });
    ['addZnakBtn', 'addPicBtn', 'addTlBtn'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.remove('open');
    });
}

async function enterSignsLayer() {
    if (signsLayerMode) return;
    if (drawMode) stopDraw();
    if (eraserMode) stopEraser();
    if (typeof textMode !== 'undefined' && textMode) stopTextMode();
    if (typeof textEditing !== 'undefined' && textEditing) commitTextEditing();
    closeSignsLayerPanels();
    setActiveCar(null);
    signsLayerMode = true;
    document.body.classList.add('signs-layer-mode');
    // В режиме знаков синяя точка геопозиции должна быть видна всегда:
    // если её ещё нет (например, PAD открыт по ссылке на сцену), запрашиваем.
    if (typeof window.ensureUserLocation === 'function') window.ensureUserLocation();
    try {
        await loadSignsLayer();
    } catch (e) {
        padToast('Не удалось загрузить слой знаков: ' + e.message, 'error', 4000);
    }
}

function finishExitSignsLayer() {
    signsLayerMode = false;
    signsLayerDirty = false;
    document.body.classList.remove('signs-layer-mode');
    closeSignsLayerPanels();
    setActiveCar(null);
    disableMapSignsEditing();
    updateSignsSaveTop();
}

function showSignsExitDialog() {
    return new Promise(resolve => {
        const modal = document.getElementById('signsExitModal');
        const save = document.getElementById('signsExitSave');
        const discard = document.getElementById('signsExitDiscard');
        const cancel = document.getElementById('signsExitCancel');
        const error = document.getElementById('signsExitError');
        if (!modal || !save || !discard || !cancel) {
            resolve(window.confirm('Есть несохранённые знаки. Сохранить изменения?') ? 'save' : 'discard');
            return;
        }
        document.getElementById('signsExitOwner').textContent = signsLayerOwnerLogin;
        document.getElementById('signsExitBefore').textContent = String(signsLayerBaseCount);
        document.getElementById('signsExitAfter').textContent = String(mapSigns.length);
        if (error) error.textContent = '';
        modal.classList.add('visible');
        const close = value => {
            modal.classList.remove('visible');
            save.disabled = false;
            resolve(value);
        };
        save.onclick = async () => {
            save.disabled = true;
            if (error) error.textContent = '';
            const ok = await saveSignsLayer();
            if (ok) close('save');
            else {
                save.disabled = false;
                if (error) error.textContent = 'Не удалось сохранить изменения';
            }
        };
        discard.onclick = () => close('discard');
        cancel.onclick = () => close('cancel');
    });
}

async function requestExitSignsLayer() {
    if (!signsLayerMode) return;
    if (!signsLayerDirty) {
        finishExitSignsLayer();
        return;
    }
    const choice = await showSignsExitDialog();
    if (choice === 'cancel') return;
    if (choice === 'discard') {
        try { await loadSignsLayer(); } catch (e) {}
    }
    finishExitSignsLayer();
}

function collectSignsLayerMarkers() {
    return mapSigns.map(marker => {
        const item = marker._code ? znakItem(marker._code) : null;
        const data = {
            kind: 'znak',
            code: marker._code || null,
            file: item ? item.file : marker._file,
            lat: marker._lat,
            lon: marker._lon,
            heading: marker._heading,
            leg: !!marker._leg,
            plates: (marker._plates || []).map(plate => plate.code).filter(Boolean)
        };
        if (marker._value !== undefined) data.value = marker._value;
        return data;
    }).filter(sign => !!sign.code);
}

async function saveSignsLayer() {
    if (!signsLayerMode || signsLayerBusy) return false;
    const password = await window.requestPadAdminPassword();
    if (!password) return false;
    signsLayerBusy = true;
    try {
        const markers = collectSignsLayerMarkers();
        const result = await signsLayerApi('POST', { markers }, password);
        signsLayerBaseCount = markers.length;
        signsLayerDirty = false;
        updateSignsSaveTop();
        padToast('Слой знаков сохранён: ' + ((result && result.count) || markers.length), 'success', 2500);
        return true;
    } catch (e) {
        padToast('Не удалось сохранить слой: ' + e.message, 'error', 4000);
        return false;
    } finally {
        signsLayerBusy = false;
    }
}

const signsExitTop = document.getElementById('signsExitTop');
if (signsExitTop) {
    signsExitTop.addEventListener('click', () => requestExitSignsLayer());
}
const signsSaveTop = document.getElementById('signsSaveTop');
if (signsSaveTop) {
    signsSaveTop.addEventListener('click', () => saveSignsLayer());
}
updateSignsSaveTop();
initSignsLayerOnStart();

// Фабрика маркера (машинка/знак): используется placePic и restoreScene
function buildPicMarker(isZnak, file, lat, lon, headingDeg, code) {
    const el = document.createElement('div');
    el.className = 'pic-marker';
    el.style.cssText = 'transform:translate(-50%,-50%);cursor:grab;';
    const wrap = document.createElement('div');
    wrap.className = 'rot-wrap';
    wrap.style.transform = 'translate(-50%,-50%)';
    let img, stack = null, platesEl = null, hitArea = null;
    if (isZnak) {
        stack = document.createElement('div');
        stack.className = 'sign-stack';
        img = document.createElement('div');
        img.className = 'sign-body sign-sprite';
        img.style.cssText = 'display:block;pointer-events:none;';
        stack.appendChild(img);
        platesEl = document.createElement('div');
        platesEl.className = 'sign-plates';
        stack.appendChild(platesEl);
        wrap.appendChild(stack);
        // Прозрачная зона 44×44 для пальца; включается в режиме перемещения.
        const hit = document.createElement('div');
        hit.className = 'sign-hit-area';
        wrap.appendChild(hit);
        hitArea = hit;
    } else {
        img = document.createElement('img');
        img.src = (isZnak ? 'znaki/' : 'pic/') + encodeURIComponent(file);
        img.draggable = false;
        img.style.cssText = 'height:auto;display:block;pointer-events:none;';
        img.onerror = () => el.remove();
        wrap.appendChild(img);
    }
    el.appendChild(wrap);
    const marker = new ymaps3.YMapMarker({
        coordinates: [lon, lat],
        draggable: true,
        onDragMove: (coords) => {
            marker._lat = coords[1];
            marker._lon = coords[0];
            updatePicMarker(marker);
        },
        onDragStart: () => { if (!isZnak) setActiveCar(marker); },
        onDragEnd: () => commit()
    }, el);
    marker._img = img;
    marker._rotWrap = wrap;
    marker._sizeM = isZnak ? ZNAK_MAX_M : picSizeM(file);
    marker._file = file;
    marker._isZnak = isZnak;
    marker._code = code || null;
    marker._catalogItem = code ? znakItem(code) : null;
    marker._aspect = marker._catalogItem
        ? (marker._catalogItem.w / marker._catalogItem.h)
        : 1;
    marker._plates = [];
    marker._plateCodes = [];
    marker._platesEl = platesEl;
    marker._stack = stack;
    marker._hitArea = hitArea;
    if (img.tagName === 'IMG') img.onload = () => updatePicMarker(marker);
    marker._heading = headingDeg;
    marker._lat = lat;
    marker._lon = lon;
    marker._select = el;
    setupTopDrag(marker);
    if (!isZnak) { ensureIndicators(marker); }
    updatePicMarker(marker);
    return marker;
}

function placePic(lat, lon, moveAngle) {
    if (!selectedPic) return;
    const file = selectedPic.file;
    const type = selectedPic.type;
    if (type === 'tl') {
        if (window.placeTlMarker) {
            window.placeTlMarker(lat, lon, moveAngle, file);
            const m = placedMarkers[placedMarkers.length - 1];
            if (m && m._isTl) {
                setActiveCar(m);
                setMarkerDragEnabled(m, true);
                updateSignalBtns();
            }
        }
        selectedPic = null;
        document.querySelectorAll('.pic-item').forEach(c => c.classList.remove('active'));
        return;
    }
    const isZnak = type === 'znak';
    // Изначальное направление: строго вверх экрана, компенсирует текущий поворот карты
    const headingDeg = (moveAngle != null)
        ? moveAngle * 180 / Math.PI + 90 - mapRot
        : -mapRot;
    const marker = buildPicMarker(isZnak, file, lat, lon, headingDeg, selectedPic.code || null);
    map.addChild(marker);
    ((signsLayerMode && isZnak) ? mapSigns : placedMarkers).push(marker);
    setActiveCar(marker);
    if (isZnak) { setMarkerDragEnabled(marker, true); updateSignalBtns(); }
    selectedPic = null;
    document.querySelectorAll('.pic-item').forEach(c => c.classList.remove('active'));
    commit();
}

// Перетаскивание с фиксацией на границе изображения.
// Касание картинки само по себе ничего не двигает; когда палец доходит
// до границы изображения, точка захвата фиксируется на границе в одной
// из 2 зон (вперёд = верх / назад = низ) и включается механизм
// «тянуть-вращать»: машинка едет по дуге за пальцем.
function setupTopDrag(marker) {
    const el = marker._select;
    // Смещение угла курса для каждой зоны захвата
    const ZONE_OFF = { top: 90, bottom: -90 };
    let armed = false, active = false, pid = -1;
    let cx = 0, cy = 0, offX = 0, offY = 0, downHD = 0, prevHD = 0, downH = 0, sideOff = 90;
    let downLat = 0, downLon = 0, downHeading = 0;
    let lastX = 0, lastY = 0, hasPrev = false;

    // Кнопки панелей исключаем; лампочки и боковые стрелки НЕ исключаем —
    // касание корпуса должно гасить нативный драг маркера и взводить механизм
    const skipped = t => t.closest && t.closest('.tl-ctrl');

    // Видимые полуразмеры изображения (без учёта поворота)
    const halfExtents = () => {
        if (marker._isTl && marker._tlRoot) {
            const s = marker._tlScale || ((window.TL_PX_SIZE || 100) / 64); // 64 — базовая высота .tl
            return [marker._tlRoot.offsetWidth * s / 2, marker._tlRoot.offsetHeight * s / 2];
        }
        if (marker._img) return [marker._img.offsetWidth / 2, marker._img.offsetHeight / 2];
        const r = marker._rotWrap.getBoundingClientRect();
        return [r.width / 2, r.height / 2];
    };

    // Фиксация на границе изображения: зона + точка захвата. false — ещё внутри.
    // Зона выбирается не по стороне перехода, а по направлению движения пальца:
    // активной становится та сторона (вперёд/назад), чья нормаль лучше совпадает
    // с вектором движения.
    const tryEngage = (e, mvx, mvy) => {
        const rect = marker._rotWrap.getBoundingClientRect();
        cx = rect.left + rect.width / 2;
        cy = rect.top + rect.height / 2;
        const th = (marker._heading + mapRot) * Math.PI / 180;
        const cosT = Math.cos(th), sinT = Math.sin(th);
        const dxw = e.clientX - cx, dyw = e.clientY - cy;
        // Палец в локальных координатах изображения
        const lx = dxw * cosT + dyw * sinT;
        const ly = -dxw * sinT + dyw * cosT;
        const hw = halfExtents()[0], hh = halfExtents()[1];
        if (Math.abs(lx) <= hw && Math.abs(ly) <= hh) return false;
        // Вектор движения в локальных координатах изображения
        const vx = mvx * cosT + mvy * sinT;
        const vy = -mvx * sinT + mvy * cosT;
        // Нормали сторон: вперёд (0,-1), назад (0,1)
        let best = -Infinity, zone = 'top';
        [[0, -1, 'top'], [0, 1, 'bottom']].forEach(c => {
            const dot = vx * c[0] + vy * c[1];
            if (dot > best) { best = dot; zone = c[2]; }
        });
        sideOff = ZONE_OFF[zone];
        // Проекция пальца на границу — точка фиксации
        const fx = Math.max(-hw, Math.min(hw, lx));
        const fy = Math.max(-hh, Math.min(hh, ly));
        offX = e.clientX - (cx + fx * cosT - fy * sinT);
        offY = e.clientY - (cy + fx * sinT + fy * cosT);
        downH = Math.hypot(fx, fy);
        downHD = marker._heading + mapRot;
        prevHD = downHD;
        downLat = marker._lat;
        downLon = marker._lon;
        downHeading = marker._heading;
        active = true;
        return true;
    };

    el.addEventListener('pointerdown', e => {
        if (drawMode || eraserMode || marker._panelOpen) return;
        if (skipped(e.target)) return;
        // Знак/светофор двигаются ТОЛЬКО через кнопку режима перетаскивания в панели.
        // Обычное касание их не двигает — только выделяет (панель вверху слева).
        if (marker._isZnak || marker._isTl) {
            setActiveCar(marker);
            if (!marker._dragEnabled) return;
        }
        if (marker._isZnak) {
            // Знак двигаем напрямую, без «дуги» и автоповорота: ориентация
            // меняется только кнопками поворота.
            armed = true;
            active = true;
            pid = e.pointerId;
            lastX = e.clientX;
            lastY = e.clientY;
            downLat = marker._lat;
            downLon = marker._lon;
            downHeading = marker._heading;
            marker.update({ draggable: false });
            map.update({ behaviors: [] });
            return;
        }
        armed = true; active = false; pid = e.pointerId;
        lastX = e.clientX; lastY = e.clientY; hasPrev = false;
        setActiveCar(marker);
        marker.update({ draggable: false });
        map.update({ behaviors: [] });
    });

    window.addEventListener('pointermove', e => {
        if (!armed || active || e.pointerId !== pid) return;
        if (marker._panelOpen) { armed = false; pid = -1; return; }
        // Вектор направления движения пальца с прошлого события
        const mvx = e.clientX - lastX, mvy = e.clientY - lastY;
        lastX = e.clientX; lastY = e.clientY;
        hasPrev = true;
        // пока вектор движения слишком мал — ждём (шум касания)
        if (mvx * mvx + mvy * mvy < 1) return;
        // Фиксация драга на границе изображения. Только в этот момент (а не при самом
        // касании) начинается реальное перетаскивание — сообщаем об этом модулю записи,
        // чтобы пауза (время, когда машинку не тянут) завершилась и запись пошла.
        const engaged = tryEngage(e, mvx, mvy);
        if (engaged && window.onCarDragStart) window.onCarDragStart(marker, e.pointerId);
    });

    window.addEventListener('pointermove', e => {
        if (!active || e.pointerId !== pid) return;
        if (marker._isZnak) {
            const dx = e.clientX - lastX;
            const dy = e.clientY - lastY;
            lastX = e.clientX;
            lastY = e.clientY;
            if (dx || dy) {
                const mpp = metersPerPixel(marker._lat);
                if (mpp) {
                    const R = mapRot * Math.PI / 180;
                    const dEast = (dx * Math.cos(R) + dy * Math.sin(R)) * mpp;
                    const dNorth = (dx * Math.sin(R) - dy * Math.cos(R)) * mpp;
                    marker._lat += dNorth / 111320;
                    marker._lon += dEast / (111320 * Math.cos(marker._lat * Math.PI / 180));
                    marker.update({ coordinates: [marker._lon, marker._lat] });
                    updatePicMarker(marker);
                }
            }
            return;
        }
        const mpp = metersPerPixel(marker._lat);
        const R = mapRot * Math.PI / 180;
        // Захват вперёд/назад: езда по дуге с поворотом курса
        const h = downH;
        let rot = (prevHD - downHD) * Math.PI / 180;
        let hx = e.clientX - (offX * Math.cos(rot) - offY * Math.sin(rot));
        let hy = e.clientY - (offX * Math.sin(rot) + offY * Math.cos(rot));
        let ang = Math.atan2(hy - cy, hx - cx);
        let headingDeg = ang * 180 / Math.PI + sideOff;
        for (let i = 0; i < 8; i++) {
            const r2 = (headingDeg - downHD) * Math.PI / 180;
            hx = e.clientX - (offX * Math.cos(r2) - offY * Math.sin(r2));
            hy = e.clientY - (offX * Math.sin(r2) + offY * Math.cos(r2));
            ang = Math.atan2(hy - cy, hx - cx);
            const nd = ang * 180 / Math.PI + sideOff;
            if (Math.abs(nd - headingDeg) < 1e-9) { headingDeg = nd; break; }
            headingDeg = nd;
        }
        const nx = hx - Math.cos(ang) * h;
        const ny = hy - Math.sin(ang) * h;
        marker._heading = headingDeg - mapRot;
        prevHD = headingDeg;
        const dx = nx - cx, dy = ny - cy;
        const dEast = (dx * Math.cos(R) + dy * Math.sin(R)) * mpp;
        const dNorth = (dx * Math.sin(R) - dy * Math.cos(R)) * mpp;
        marker._lat += dNorth / 111320;
        marker._lon += dEast / (111320 * Math.cos(marker._lat * Math.PI / 180));
        marker.update({ coordinates: [marker._lon, marker._lat] });
        updatePicMarker(marker);
        cx = nx; cy = ny;
    });

    const stop = e => {
        if (e.pointerId !== pid) return;
        pid = -1;
        if (active) {
            marker.update({ draggable: markerDraggable(marker) });
            map.update({ behaviors: (marker._panelOpen || drawMode || eraserMode) ? [] : appBehaviors });
            const moved = Math.abs(marker._lat - downLat) > 1e-12 || Math.abs(marker._lon - downLon) > 1e-12 ||
                Math.abs(((marker._heading - downHeading) % 360 + 540) % 360 - 180) > 1e-6;
            // Во время паузы воспроизведения машинку можно поставить руками — это
            // временная правка, её не пишем в историю (marker._playing ещё активен).
            if (moved && !marker._playing) commit();
        } else if (armed) {
            marker.update({ draggable: markerDraggable(marker) });
            if (!(marker._panelOpen || drawMode || eraserMode) && !anyPanelOpen()) map.update({ behaviors: appBehaviors });
        }
        armed = false; active = false;
    };
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
}

function ensureIndicators(marker) {
    if (!marker._indicators) {
        marker._indicators = [];
        ['turn-left-top', 'turn-left-bottom', 'turn-right-top', 'turn-right-bottom'].forEach(cls => {
            const ind = document.createElement('div');
            ind.className = 'turn-indicator ' + cls;
            marker._rotWrap.appendChild(ind);
            marker._indicators.push(ind);
        });
        updatePicMarker(marker);
    }
}

// Ножка знака: добавить/убрать. Высота ножки = высоте знака (задаётся в updatePicMarker)
function toggleSignLeg(marker) {
    if (!marker || !marker._isZnak) return;
    if (marker._leg) {
        marker._leg.remove();
        marker._leg = null;
    } else {
        const leg = document.createElement('div');
        leg.className = 'sign-leg';
        marker._rotWrap.appendChild(leg);
        marker._leg = leg;
    }
    updatePicMarker(marker);
    updateSignalBtns();
    commit();
}

function removeMarker(marker) {
    if (marker._panelOpen) setPanel(marker, false);    if (activeCar === marker) setActiveCar(null);
    map.removeChild(marker);
    const idx = placedMarkers.indexOf(marker);
    if (idx !== -1) placedMarkers.splice(idx, 1);
    const signIdx = mapSigns.indexOf(marker);
    if (signIdx !== -1) {
        mapSigns.splice(signIdx, 1);
        markSignsLayerDirty();
    }
}

function clearEverything() {
    if (drawMode) stopDraw();
    if (eraserMode) stopEraser();
    if (textMode) stopTextMode();
    else if (textEditing) commitTextEditing();
    drawing = false;
    drawFeature = null;
    lineCoords = [];
    lastDrawScreen = null;
    setActiveCar(null);
    drawnLines.forEach(line => { if (line.feature) map.removeChild(line.feature); });
    drawnLines = [];
    placedMarkers.slice().forEach(m => removeMarker(m));
    textItems.slice().forEach(m => removeTextItem(m));
    document.getElementById('picPanel').classList.remove('visible');
    document.getElementById('addPicBtn').classList.remove('open');
    document.getElementById('znakModal').classList.remove('visible');
    document.getElementById('addZnakBtn').classList.remove('open');
    const tlPanel = document.getElementById('tlPanel');
    const tlBtn = document.getElementById('addTlBtn');
    if (tlPanel) tlPanel.classList.remove('visible');
    if (tlBtn) tlBtn.classList.remove('open');
    commit();
}

function setBlink(marker, side) {
    ensureIndicators(marker);
    const prev = marker._blinkSide;
    marker._blinkSide = (marker._blinkSide === side) ? null : side;
    if (marker._blinkSide !== prev) marker._blinkSince = performance.now();
    marker._rotWrap.classList.remove('signal-both');
    marker._rotWrap.classList.toggle('signal-left', marker._blinkSide === 'left');
    marker._rotWrap.classList.toggle('signal-right', marker._blinkSide === 'right');
    if (marker._leftBtn) marker._leftBtn.classList.toggle('active', marker._blinkSide === 'left');
    if (marker._rightBtn) marker._rightBtn.classList.toggle('active', marker._blinkSide === 'right');
    updateSignalBtns();
}

function setHazard(marker) {
    ensureIndicators(marker);
    const on = marker._blinkSide !== 'both';
    marker._blinkSide = on ? 'both' : null;
    if (marker._blinkSide) marker._blinkSince = performance.now();
    else marker._blinkSince = 0;
    marker._rotWrap.classList.toggle('signal-both', on);
    marker._rotWrap.classList.remove('signal-left', 'signal-right');
    if (marker._leftBtn) marker._leftBtn.classList.remove('active');
    if (marker._rightBtn) marker._rightBtn.classList.remove('active');
    updateSignalBtns();
}

function anyPanelOpen() {
    return placedMarkers.some(m => m._panelOpen);
}

// Перетаскиваемость маркера: машинки — всегда вне модальных режимов,
// знак/светофор — только когда включён режим перетаскивания (кнопка в панели).
function markerDraggable(marker) {
    if (marker._isZnak || marker._isTl) {
        return !!(marker._dragEnabled && !drawMode && !eraserMode);
    }
    return !(marker._panelOpen || drawMode || eraserMode);
}

function setPanel(marker, open) {
    if (marker._isTl && window.setTlPanel) window.setTlPanel(marker, open);
}

// Метры на пиксель в масштабе MapLibre (Web Mercator).
// MapLibre считает мир 512 px на нулевом зуме (transform.tileSize = 512),
// поэтому 256-пиксельные тайлы Яндекса запрашиваются на зум выше:
// map.zoom 19 → тайлы Яндекса z20. Для шкалы 256px это соответствует zoom+1.
function metersPerPixel(lat) {
    const zoom = map.zoom;
    if (zoom == null || !isFinite(zoom)) return 0;
    return 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, zoom + 1);
}


// Перемещение машинок касанием по телу убрано: перетаскивание теперь
// начинается только с фиксации на границе изображения (см. setupTopDrag).

let mapRot = 0;
let appBehaviors = ['drag', 'scrollZoom', 'dblClick', 'pinchZoom', 'pinchRotate', 'mouseRotate'];

function updatePicSize(marker) {
    if (!marker) return;
    if (marker._isTl) { if (window.updateTlMarker) window.updateTlMarker(marker); return; }
    if (!marker._img) return;
    const mpp = metersPerPixel(marker._lat);
    if (!mpp) return;
    if (marker._isZnak) {
        const aspect = marker._aspect || 1;
        const maxPx = Math.max(15, (marker._sizeM || ZNAK_MAX_M) / mpp);
        // Не ограничиваем короткую сторону отдельно: иначе у вытянутых
        // знаков (например, 8.2.4) нарушаются пропорции и картинка обрезается.
        // Минимальный размер задаётся только по большой стороне (maxPx).
        const imgW = aspect >= 1 ? maxPx : maxPx * aspect;
        const imgH = aspect >= 1 ? maxPx / aspect : maxPx;
        const bodyItem = marker._catalogItem || {
            file: marker._file,
            w: aspect,
            h: 1,
            sprite: null
        };
        applySignSprite(marker._img, bodyItem, imgW, imgH);
        let stackH = imgH;
        let maxPlateW = 0;
        if (marker._platesEl) {
            // Табличка всегда того же размера, как если бы её поставили
            // отдельно: масштаб по большей стороне ZNAK_MAX_M.
            const maxPx = Math.max(15, (ZNAK_MAX_M) / mpp);
            Array.from(marker._platesEl.children).forEach(plate => {
                const item = znakItem(plate.dataset.code);
                if (!item) return;
                const aspect = item.w / item.h;
                const plateW = aspect >= 1 ? maxPx : maxPx * aspect;
                const plateH = aspect >= 1 ? maxPx / aspect : maxPx;
                applySignSprite(plate, item, plateW, plateH);
                maxPlateW = Math.max(maxPlateW, plateW);
                stackH += plateH + 2;
            });
        }
        // Рамка/зона захвата не меньше 44px и не меньше самого знака
        // (с учётом табличек). На сильном приближении растёт вместе со знаком.
        if (marker._hitArea) {
            const hitW = Math.max(44, imgW, maxPlateW);
            const hitH = Math.max(44, stackH);
            marker._hitArea.style.width = hitW + 'px';
            marker._hitArea.style.height = hitH + 'px';
        }
        if (marker._leg) {
            // Одна ножка на всю стопку: считаем от реального размера
            // основного знака, но тянем до низа прикреплённых знаков.
            const realH = (marker._sizeM || ZNAK_MAX_M) / mpp;
            const legW = realH * 0.09;
            const top = imgH * 0.5; // центр именно видимой высоты знака (важно для широких знаков)
            const bottom = stackH + realH * 0.6;
            marker._leg.style.top = top + 'px';
            marker._leg.style.height = (bottom - top) + 'px';
            marker._leg.style.width = legW + 'px';
            // Белая обводка тоже масштабируется вместе с ножкой.
            marker._leg.style.boxShadow = '0 0 0 ' + (legW * 0.28) + 'px #fff';
        }
    } else {
        // Машинка: минимальная длина 15px по аналогии с минимумом светофора.
        const imgH = Math.max(15, (marker._sizeM || PIC_SIZE_M) / mpp);
        marker._img.style.height = imgH + 'px';
    }
    if (marker._indicators) {
        const s = (TURN_IND_SIZE_M / mpp) + 'px';
        marker._indicators.forEach(ind => {
            ind.style.width = s;
            ind.style.height = s;
        });
    }
    updatePicTransform(marker);
}

function renderSignPlates(marker) {
    if (!marker || !marker._isZnak || !marker._platesEl) return;
    marker._platesEl.innerHTML = '';
    (marker._plates || []).forEach(item => {
        if (!item || !item.file) return;
        const plate = document.createElement('div');
        plate.className = 'sign-plate sign-sprite';
        plate.dataset.code = item.code;
        marker._platesEl.appendChild(plate);
    });
    updatePicSize(marker);
}

// Лёгкое обновление: только поворот (transform), без пересчёта размера.
// Вызывается на каждый кадр воспроизведения — поэтому без metersPerPixel (cos/pow)
// и без записи style.width/height, чтобы не нагружать layout.
function updatePicTransform(marker) {
    if (!marker) return;
    if (marker._isTl) { if (window.updateTlTransform) window.updateTlTransform(marker); return; }
    if (marker._rotWrap) marker._rotWrap.style.transform = `translate(-50%,-50%) rotate(${marker._heading + mapRot}deg)`;
}

function updatePicMarker(marker) {
    updatePicSize(marker);
}

// Кэшируем последний zoom: размер маркеров пересчитывается только при его изменении,
// а не на каждый кадр движения камеры (перемещение не меняет zoom).
let _lastZoomForSize = null;

function updateAllPicMarkers(event) {
    if (!map) return;
    const cam = (event && event.camera) || {};
    const azDeg = isFinite(cam.azimuth) ? cam.azimuth * 180 / Math.PI : undefined;
    if (azDeg !== undefined) mapRot = azDeg;
    const zoom = isFinite(cam.zoom) ? cam.zoom : map.zoom;
    const cLat = cam.center && isFinite(cam.center[1])
        ? cam.center[1]
        : (map.center && isFinite(map.center[1]) ? map.center[1] : NaN);
    // Камера ещё не стабилизировалась (иногда на первом кадре zoom/center = NaN) —
    // пропускаем кадр, чтобы не пересчитывать размеры в мусорные значения.
    if (!isFinite(zoom) || !isFinite(cLat)) return;
    if (zoom !== _lastZoomForSize) {
        // zoom изменился — пересчитываем размер всех маркеров
        _lastZoomForSize = zoom;
        placedMarkers.forEach(updatePicSize);
        mapSigns.forEach(updatePicSize);
        // и толщину линий, нарисованных в «метровом» режиме (widthM).
        // Старые линии без widthM остаются фиксированной пиксельной толщины.
        if (drawnLines.some(l => l.widthM)) {
            const mpp = metersPerPixel(cLat);
            if (isFinite(mpp) && mpp > 0) {
                drawnLines.forEach(l => {
                    if (!l.widthM) return;
                    l.feature.update({ style: { stroke: [{ width: Math.max(1, l.widthM / mpp), color: hexToRgba(l.color, 0.7) }] } });
                });
            }
        }
    } else {
        // zoom не менялся (перемещение/поворот) — только поворот, без пересчёта размера
        placedMarkers.forEach(updatePicTransform);
        mapSigns.forEach(updatePicTransform);
    }
    positionAllText();
}
