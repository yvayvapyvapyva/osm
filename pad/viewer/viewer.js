// Инициализация вьювера: карта, метка пользователя и автопозиционирование.
// Редакторская часть PAD сюда не входит — только показ районов.
(async () => {
    const { YMap, YMapDefaultFeaturesLayer, YMapMarker, YMapListener } = await ymaps3.ready;
    const center = hasStartParam() ? null : readPadLastPos();
    map = new YMap(document.getElementById('map'), {
        location: { center: center || [43.9968, 56.3269], zoom: 19 },
        zoomRounding: 'smooth',
        zoomRange: { min: 0, max: 21 },
        mode: 'raster',
        projection: ymaps3.projections.sphericalMercator,
        behaviors: appBehaviors
    });
    map.addChild(new YMapDefaultFeaturesLayer({ zIndex: 100000 }));
    map.addChild(new YMapListener({ onUpdate: updateAllPicMarkers }));

    const el = document.createElement('div');
    el.style.cssText = 'width:40px;height:40px;transform:translate(-50%,-50%);display:none;';
    el.innerHTML = userLocSvg;
    userMarker = new YMapMarker({ coordinates: [0, 0] }, el);
    userMarker._el = el;
    map.addChild(userMarker);

    if (center) lastPos = [center[1], center[0]];
    updateMarker();

    if (!hasStartParam()) {
        const mapEl = document.getElementById('map');
        let mapMovedByUser = false;
        ['pointerdown', 'wheel', 'touchstart'].forEach(type => {
            mapEl.addEventListener(type, () => { mapMovedByUser = true; }, { passive: true });
        });
        getPos().then(pos => {
            if (!pos) return;
            savePadLastPos(pos);
            lastPos = [pos[1], pos[0]];
            updateMarker();
            if (mapMovedByUser) return;
            map.update({ location: { center: [pos[0], pos[1]], duration: 600 } });
        }).catch(() => {});
    }
    document.getElementById('loading').classList.add('hidden');
})().catch(e => {
    console.error('viewer init failed:', e);
    const loading = document.getElementById('loading');
    if (loading) loading.classList.add('hidden');
});

// Deep-link сцены: startapp содержит s + постоянный ID сцены.
// Сцены общие, привязки к аккаунту нет.
(function () {
    let loadOverlay = null;
    const FLY_PAUSE_MS = 900; // длительность полёта карты к сцене + запас на отработку

    function showLoadOverlay() {
        if (loadOverlay) return;
        loadOverlay = document.createElement('div');
        loadOverlay.id = 'loadOverlay';
        const spin = document.createElement('div');
        spin.className = 'load-spinner';
        const label = document.createElement('div');
        label.textContent = 'Загружаю сцену';
        loadOverlay.appendChild(spin);
        loadOverlay.appendChild(label);
        document.body.appendChild(loadOverlay);
    }

    function hideLoadOverlay() {
        if (!loadOverlay) return;
        loadOverlay.remove();
        loadOverlay = null;
    }

    function handleStartParam() {
        try {
            const search = new URLSearchParams(location.search);
            const sceneIdParam = search.get('scene');
            const directSceneId = /^[a-z0-9]{8}$/.test(sceneIdParam || '') ? sceneIdParam : null;
            const urlParam = search.get('startapp');
            const wa = window.Telegram && window.Telegram.WebApp;
            const tgParam = (wa && wa.initDataUnsafe && wa.initDataUnsafe.start_param) || null;
            // В WebView startapp лежит в initDataUnsafe.start_param, который появляется
            // только после загрузки SDK Telegram. Если SDK ещё не готов — ждём его.
            if (!directSceneId && !tgParam && !urlParam && !window._tgInitDone && typeof window.onTgReady === 'function') {
                window.onTgReady(handleStartParam);
                return;
            }
            const param = tgParam || urlParam;
            const match = param && /^s([a-z0-9]{8})$/.exec(param);
            const sceneId = directSceneId || (match && match[1]);
            if (!sceneId) return;
            // Показываем спиннер «Загрузка», пока сцена грузится в карту.
            showLoadOverlay();
            if (!window.loadSharedScene) { setTimeout(handleStartParam, 100); return; }
            // При запуске по ссылке с параметром сразу включаем режим прозрачности
            if (document.body) {
                document.body.classList.add('controls-hidden');
                const hub = document.getElementById('hideUiBtn');
                if (hub) hub.classList.add('active');
            }
            // Ждём готовности карты
            const doLoad = () => {
                window.loadSharedScene(sceneId).then(() => {
                    // Сцена применена — ждём завершения полёта карты к сцене.
                    setTimeout(() => hideLoadOverlay(), FLY_PAUSE_MS);
                    // Записи в сцене есть — включаем кнопку запуска воспроизведения
                    // (имитация нажатия: тот же старт, что и по тапу пользователя).
                    // Играющие машинки блокирует markPlaying() в recplay.js.
                    const pb = document.getElementById('playAllBtn');
                    if (pb && !pb.classList.contains('active')) pb.click();
                });
            };
            if (map) {
                doLoad();
            } else {
                const t = setInterval(() => {
                    if (map) { clearInterval(t); doLoad(); }
                }, 500);
            }
        } catch (e) { /* безвредно: ссылка с параметром не должна ломать запуск */ }
    }
    handleStartParam();
})();

// Справка вьювера: кнопка «?» открывает описание машинок и манёвров.
(function () {
    // Единая синхронизация активной подложки для PAD и вьювера.
    function syncAllBaseLayerButtons(mode) {
        document.querySelectorAll('#baseLayerPanel button, #viewerBaseButtons button').forEach(function (b) {
            b.classList.toggle('active', b.getAttribute('data-base-layer') === mode);
        });
    }
    window.padSyncBaseLayerButtons = syncAllBaseLayerButtons;
    window.addEventListener('padbaselayerchange', function (event) {
        const mode = event.detail && event.detail.mode;
        if (mode) syncAllBaseLayerButtons(mode);
    });
    setTimeout(function () {
        if (typeof window.padGetBaseLayer === 'function') {
            syncAllBaseLayerButtons(window.padGetBaseLayer());
        }
    }, 1500);

    const btn = document.getElementById('viewerHelpBtn');
    const modal = document.getElementById('viewerHelpModal');
    const close = document.getElementById('viewerHelpClose');
    if (!btn || !modal) return;
    window.openViewerHelp = function () { modal.classList.add('visible'); };
    window.closeViewerHelp = function () { modal.classList.remove('visible'); };
    btn.addEventListener('click', window.openViewerHelp);
    if (close) close.addEventListener('click', window.closeViewerHelp);
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') window.closeViewerHelp();
    });

    // Переключение подложки: спутник / схема / гибрид.
    const baseButtons = Array.from(document.querySelectorAll('#viewerBaseButtons button'));
    function syncBaseButtons(mode) {
        if (typeof window.padSyncBaseLayerButtons === 'function') {
            window.padSyncBaseLayerButtons(mode);
            return;
        }
        baseButtons.forEach(function (b) {
            b.classList.toggle('active', b.getAttribute('data-base-layer') === mode);
        });
    }
    baseButtons.forEach(function (b) {
        b.addEventListener('click', function () {
            const mode = b.getAttribute('data-base-layer');
            const applied = typeof window.padSetBaseLayer === 'function'
                ? window.padSetBaseLayer(mode)
                : mode;
            syncBaseButtons(applied);
        });
    });
    syncBaseButtons(typeof window.padGetBaseLayer === 'function' ? window.padGetBaseLayer() : 'sat');

    // Кнопка подложки в PAD: спутник / схема / гибрид.
    const padBaseBtn = document.getElementById('baseLayerBtn');
    const padBasePanel = document.getElementById('baseLayerPanel');
    const padBaseButtons = Array.from(document.querySelectorAll('#baseLayerPanel button'));
    function syncPadBaseButtons(mode) {
        if (typeof window.padSyncBaseLayerButtons === 'function') {
            window.padSyncBaseLayerButtons(mode);
            return;
        }
        padBaseButtons.forEach(function (b) {
            b.classList.toggle('active', b.getAttribute('data-base-layer') === mode);
        });
    }
    function setPadBasePanel(open) {
        if (!padBasePanel || !padBaseBtn) return;
        padBasePanel.classList.toggle('visible', !!open);
        padBaseBtn.classList.toggle('open', !!open);
    }
    if (padBaseBtn && padBasePanel) {
        padBaseBtn.addEventListener('click', function (event) {
            event.stopPropagation();
            setPadBasePanel(!padBasePanel.classList.contains('visible'));
        });
        padBaseButtons.forEach(function (b) {
            b.addEventListener('click', function (event) {
                event.stopPropagation();
                const mode = b.getAttribute('data-base-layer');
                const applied = typeof window.padSetBaseLayer === 'function'
                    ? window.padSetBaseLayer(mode)
                    : mode;
                syncPadBaseButtons(applied);
                setPadBasePanel(false);
            });
        });
        document.addEventListener('pointerdown', function (event) {
            if (!padBasePanel.classList.contains('visible')) return;
            const target = event.target;
            if (target && target.closest &&
                (target.closest('#baseLayerPanel') || target.closest('#baseLayerBtn'))) return;
            setPadBasePanel(false);
        }, true);
        syncPadBaseButtons(typeof window.padGetBaseLayer === 'function' ? window.padGetBaseLayer() : 'sat');
    }
})();

// Нажатие любой кнопки интерфейса закрывает открытую шторку менеджера сцен.
document.addEventListener('pointerdown', (e) => {
    if (typeof window.closeSceneManager !== 'function') return;
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('.scene-io-modal')) return; // клики внутри шторки её не закрывают
    if (t.closest('#saveBtn')) return; // кнопка менеджера сама переключает шторку
    if (t.closest('.fab') || t.closest('#pddBtn') || t.closest('#savePddGroup')) {
        window.closeSceneManager();
    }
}, true);
