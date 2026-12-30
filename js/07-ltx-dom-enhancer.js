/* ==========================================================================
 * MODULE 7: 헤더 컨트롤 마운트, 검색창 한/EN 버튼 및 DOM 감시자
 * ========================================================================== */
const GM_BACKUP_MENU_ACTIONS = {
    'JSON 다운로드': () => { exportCurrentJson(); flashStatus('JSON 완료', 1200); },
    'CSV 다운로드': () => { exportCurrentCsv(); flashStatus('CSV 완료', 1200); },
    'JSON 파일 병합': () => handleMergeJsonFiles(),
    'CSV 파일 병합': () => handleMergeCsvFiles(),
    '로컬저장소 백업': () => LtxActor.openSelectiveBackupModal(flashStatus),
    '로컬저장소 복원': () => LtxActor.openSelectiveRestoreModal(flashStatus),
    '로컬저장소 초기화': () => LtxActor.openSelectiveResetModal(flashStatus)
};

let gmMenuRegistered = false;
function registerGmMenuCommands() {
    if (gmMenuRegistered || typeof GM_registerMenuCommand !== 'function') return;
    gmMenuRegistered = true;
    for (const [label, handler] of Object.entries(GM_BACKUP_MENU_ACTIONS)) {
        GM_registerMenuCommand(label, handler);
    }
}

function enhanceSearchInputs() {
    document.querySelectorAll('.side .head input[type="search"], .search-wrap input[type="search"]').forEach(input => {
        if (input.dataset.ltxKoenEnhanced === 'true' || !input.parentElement) return;
        const parent = input.parentElement;
        if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';

        const isSide = Boolean(input.closest('.side .head'));
        const hasClear = Boolean(parent.querySelector('button:not(.ltx-koen-trigger-btn)'));
        const rightOffset = (hasClear ? 30 : 8) + (isSide ? 4 : 0);
        input.style.paddingRight = `${Math.max(parseInt(getComputedStyle(input).paddingRight, 10) || 12, rightOffset + 48)}px`;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ltx-koen-trigger-btn';
        btn.style.right = `${rightOffset}px`;
        btn.textContent = '한/EN';
        btn.title = '한글/초성/영문 배우 검색 (Ctrl+K)';
        btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); LtxModal.openActorKoEnSearchModal(input); });
        parent.appendChild(btn);
        input.dataset.ltxKoenEnhanced = 'true';
    });
}

function mountHeaderControls() {
    if (document.querySelector('.ltx-custom-tools')) return;
    const header = document.querySelector('header.header');
    if (!header) return;

    const container = document.createElement('div');
    container.className = 'ltx-custom-tools';

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'ltx-dataload-btn';
    mainBtn.innerHTML = `<span class="ltx-dataload-label">ltxlib Enhancer 0/0</span> ▾`;

    const queueBadge = document.createElement('span');
    queueBadge.className = 'ltx-avdbs-queue-badge';

    const menu = document.createElement('div');
    menu.className = 'ltx-dropdown-menu';

    const addMenuItem = (label, onClick, extraClass = '', color = '') => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ltx-dropdown-item';
        if (color) btn.style.color = color;
        btn.innerHTML = `<span class="${extraClass}">${label}</span>`;
        btn.addEventListener('click', () => { menu.classList.remove('open'); onClick(); });
        menu.appendChild(btn);
    };
    const addDivider = () => { const d = document.createElement('div'); d.className = 'ltx-dropdown-divider'; menu.appendChild(d); };

    // 드롭다운 상단 타이틀 (다른 메뉴와 구분되는 강조 스타일)
    const titleEl = document.createElement('div');
    titleEl.className = 'ltx-dropdown-title';
    titleEl.textContent = 'Jasna LTX Library Enhancer';
    menu.appendChild(titleEl);
    addDivider();
    addMenuItem('자동 스크롤', () => {
        if (isAutoScrolling) { toggleAutoScroll(); return; }
        const isLtxHost = location.hostname === 'ltxlib.dpdns.org' || location.hostname.endsWith('.jasna-ltx-2cq.pages.dev');
        if (isLtxHost && location.pathname === '/' && !location.search) { toggleAutoScroll(); return; }
        sessionStorage.setItem(PENDING_AUTOSCROLL_KEY, '1');
        location.href = 'https://ltxlib.dpdns.org/';
    }, 'ltx-menu-autoscroll-label');
    addDivider();
    addMenuItem(`외부 사이트 관리 (${LtxCard.getExtSites().length}/${LtxCard.MAX_EXT_SITES})`, LtxModal.openExtSitesManagerModal, 'ltx-ext-sites-count');
    addMenuItem(`누락 데이터 정리 (${LtxIDB.getMissingDataCount()})`, LtxModal.openIdbAuditModal, 'ltx-idb-missing-count');
    addMenuItem(`배우 이름 정리 (${LtxActor.actorCache.size})`, () => LtxModal.openActorManagerModal('cached'), 'ltx-actor-manage-label');
    addDivider();
    addMenuItem('JSON 다운로드', GM_BACKUP_MENU_ACTIONS['JSON 다운로드']);
    addMenuItem('CSV 다운로드', GM_BACKUP_MENU_ACTIONS['CSV 다운로드']);
    addDivider();
    addMenuItem('JSON 파일 병합', GM_BACKUP_MENU_ACTIONS['JSON 파일 병합']);
    addMenuItem('CSV 파일 병합', GM_BACKUP_MENU_ACTIONS['CSV 파일 병합']);
    addDivider();
    addMenuItem('로컬저장소 백업', GM_BACKUP_MENU_ACTIONS['로컬저장소 백업']);
    addMenuItem('로컬저장소 복원', GM_BACKUP_MENU_ACTIONS['로컬저장소 복원']);
    addDivider();
    addMenuItem('로컬저장소 초기화', GM_BACKUP_MENU_ACTIONS['로컬저장소 초기화'], '', '#f87171');

    mainBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        LtxActor.updateStatsUI();
        LtxCard.updateExtSitesCountUI();
        const missingEl = menu.querySelector('.ltx-idb-missing-count');
        if (missingEl) missingEl.textContent = `누락 데이터 정리 (${LtxIDB.getMissingDataCount()})`;
        menu.classList.toggle('open');
    });

    document.addEventListener('click', (e) => {
        if (!container.contains(e.target)) menu.classList.remove('open');
        if (!e.target.closest('.ltx-ext-menu-wrap')) LtxCard.closeAllExtMenus();
    });

    container.appendChild(mainBtn);
    container.appendChild(queueBadge);
    container.appendChild(menu);

    const langDesk = header.querySelector('div.lang-desk');
    if (langDesk && langDesk.parentNode) langDesk.parentNode.insertBefore(container, langDesk);
    else header.appendChild(container);

    updateMainButtonCounter();
    LtxActor.updateQueueIndicator();
    LtxActor.updateStatsUI();
    LtxCard.updateExtSitesCountUI();
}

function runEnhancements() {
    if (LtxUI.isModalOpen) return;
    mountHeaderControls();
    enhanceSearchInputs();
    LtxCard.injectAliasActorCards(LtxModal.openListPickerModal, flashStatus);
    LtxCard.syncActorPanelUserActors();
    document.querySelectorAll('article.card').forEach(LtxCard.modifyCard);
    document.querySelectorAll(LtxActor.ACTOR_SPAN_SELECTOR).forEach(LtxActor.bindActorSpan);
    LtxActor.ensureActorPanelObserver?.();
    LtxActor.syncFavoriteActorsFromPanel?.();
    LtxActor.syncFavoriteButtons?.();
    LtxActor.refreshAllTagNames();
    LtxCard.syncBarStatsAndActions(flashStatus);
    LtxCard.syncHeaderWantCounter();
    LtxCard.syncSaveWantDialogItems();
    LtxCard.syncMovieQuickActsExtLinks();
    LtxCard.ensureMovieDetailObserver?.();
    LtxCard.syncMovieDetailLocalData?.();
}