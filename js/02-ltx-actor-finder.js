/* ==========================================================================
 * MODULE 2: 배우 이름 조회/캐시 큐, 검색 사이트 우선순위, 큐 일시정지 (LtxActor)
 * ========================================================================== */
const LtxActor = (() => {
    /* ------------------------------------------------------------------ *
     * 상수 / 캐시 키                                                     *
     * ------------------------------------------------------------------ */
    const ACTOR_CACHE_KEY = 'ltx_avdbs_actor_cache_v1';
    const NODATA_CACHE_KEY = 'ltx_avdbs_nodata_cache_v1';
    const IGNORED_CACHE_KEY = 'ltx_avdbs_ignored_cache_v1';
    const ACTOR_NAV_COUNT_CACHE_KEY = 'ltx_actor_nav_count_cache_v1';
    const ACTOR_AVATARS_CACHE_KEY = 'ltx_actor_avatars_v1';
    const FAVORITE_ACTORS_CACHE_KEY = 'ltx_favorite_actors_v1';
    const SEARCH_INSERT_MODE_KEY = 'ltx_koen_insert_mode_v1';
    const QUEUE_PAUSED_KEY = 'ltx_avdbs_queue_paused_v1';

    const REQUEST_INTERVAL_MS = 850;
    const BATCH_REST_EVERY = 30;
    const BATCH_REST_MAX_MS = 120000; // 2분 미만 랜덤 휴식
    const RATE_LIMIT_MIN_INTERVAL_MS = 1200;
    const RATE_LIMIT_BACKOFF_BASE_MS = 2000;
    const MAX_CONSECUTIVE_FAILURES = 5;
    const ACTOR_SPAN_SELECTOR = 'span.name[lang="ja"], div.actor-tools span[lang]';

    /* ------------------------------------------------------------------ *
     * 검색 사이트 설정 (우선순위 순)                                     *
     * ------------------------------------------------------------------ */
    const SEARCH_SITES = [
        {
            id: 'google_avdbs',
            name: 'Google AVDBS',
            priority: 1,
            urlTemplate: 'https://www.google.com/search?q={jName}+site%3Aavdbs.com',
            selector: "div[data-snhf='0'] div div span a h3",
            parseFormat: 'slash' // {kName} / {jName} / {eName}
        },
        {
            id: 'google_poomki',
            name: 'Google Poomki',
            priority: 2,
            urlTemplate: 'https://www.google.com/search?q={jName}+site%3Apoomki.net',
            selector: "div[data-sncf='1'] div span",
            parseFormat: 'paren' // {kName} ({jName}, {eName})
        },
        {
            id: 'poomki',
            name: 'Poomki.net',
            priority: 3,
            urlTemplate: 'https://www.poomki.net/search/?q={jName}',
            selectors: {
                kName: 'main.pk-col-main a span.gap-2 span.text-\\[21px\\]',
                eName: 'main.pk-col-main a span.gap-2 span.text-\\[13px\\]'
            },
            parseFormat: 'poomki-native'
        },
        {
            id: 'avdbs',
            name: 'AVDBS.com',
            priority: 4,
            urlTemplate: 'https://www.avdbs.com/w2017/page/search/search_actor.php?kwd={jName}&seq=118414928',
            parseFormat: 'avdbs-native'
        }
    ];

    function getSiteById(id) {
        return SEARCH_SITES.find(s => s.id === id) || null;
    }

    function getSortedSites() {
        return [...SEARCH_SITES].sort((a, b) => a.priority - b.priority);
    }

    /* ------------------------------------------------------------------ *
     * 인메모리 상태                                                      *
     * ------------------------------------------------------------------ */
    const actorCache = new Map();
    const noDataCache = new Set();
    const ignoredCache = new Set();
    const actorCountsMap = new Map();
    const actorAvatarsMap = new Map();
    const favoriteJNames = new Set();

    const pendingQueue = [];
    const queuedSet = new Set();
    let completedLookups = 0;
    let isQueueRunning = false;
    let isQueuePaused = false;
    let activeLookupName = null;

    // 레이트 리미트 상태
    let lastRequestTime = 0;
    let consecutiveFailures = 0;
    let currentBackoffMs = 0;

    function normalizeFavoriteName(raw) {
        let clean = String(raw || '').trim();
        if (!clean) return '';
        const parenMatch = clean.match(/^(.+?)\(([^)]+)\)$/);
        if (parenMatch) {
            const prefix = parenMatch[1].trim();
            const suffix = parenMatch[2].trim();
            const cached = actorCache.get(prefix);
            if (cached && (!cached.eName || cached.eName.toLowerCase() === suffix.toLowerCase())) {
                clean = prefix;
            } else if (actorCountsMap.has(prefix) || favoriteJNames.has(prefix)) {
                clean = prefix;
            }
        }
        if (!actorCache.has(clean)) {
            for (const entry of actorCache.values()) {
                if (entry.kName === clean && entry.jName) {
                    clean = entry.jName;
                    break;
                }
            }
        }
        return clean;
    }

    /* ------------------------------------------------------------------ *
     * 초기 캐시 마이그레이션 및 로드                                     *
     * ------------------------------------------------------------------ */
    (() => {
        const rawIgnored = LtxUtil.store.get(IGNORED_CACHE_KEY, []);
        if (Array.isArray(rawIgnored)) {
            rawIgnored.forEach(n => { if (typeof n === 'string' && n.trim()) ignoredCache.add(n.trim()); });
        }

        const rawNoData = LtxUtil.store.get(NODATA_CACHE_KEY, []);
        if (Array.isArray(rawNoData)) {
            rawNoData.forEach(n => {
                const clean = String(n || '').trim();
                if (clean && !ignoredCache.has(clean)) noDataCache.add(clean);
            });
        } else if (rawNoData && typeof rawNoData === 'object') {
            Object.keys(rawNoData).forEach(k => {
                const clean = k.trim();
                if (clean && !ignoredCache.has(clean)) noDataCache.add(clean);
            });
            saveNoDataCache();
        }

        const rawActor = LtxUtil.store.get(ACTOR_CACHE_KEY, null);
        if (rawActor && typeof rawActor === 'object') {
            const entries = (rawActor.actors && typeof rawActor.actors === 'object')
                ? Object.entries(rawActor.actors)
                : Object.entries(rawActor);
            for (const [key, val] of entries) {
                if (!val || typeof val !== 'object') continue;
                const jName = String(val.jName || key || '').trim();
                if (!jName) continue;
                const kName = String(val.kName || '').trim();
                const eName = String(val.eName || '').trim();
                const repName = String(val.repName || '').trim();
                if (val.notFound || ((!kName || kName === jName) && !eName && !repName)) {
                    if (!ignoredCache.has(jName)) noDataCache.add(jName);
                    continue;
                }
                actorCache.set(jName, {
                    jName,
                    kName: kName || jName,
                    eName,
                    repName,
                    updatedAt: typeof val.updatedAt === 'number' ? val.updatedAt : Date.now()
                });
                noDataCache.delete(jName);
                ignoredCache.delete(jName);
            }
        }

        const rawCounts = LtxUtil.store.get(ACTOR_NAV_COUNT_CACHE_KEY, {});
        if (rawCounts && typeof rawCounts === 'object') {
            for (const [jName, cnt] of Object.entries(rawCounts)) {
                const clean = jName.trim();
                const num = Number(cnt);
                if (clean && Number.isFinite(num) && num >= 0) actorCountsMap.set(clean, num);
            }
        }

        const rawAvatars = LtxUtil.store.get(ACTOR_AVATARS_CACHE_KEY, {});
        if (rawAvatars && typeof rawAvatars === 'object') {
            for (const [jName, src] of Object.entries(rawAvatars)) {
                const clean = jName.trim();
                const url = typeof src === 'string' ? src.trim() : '';
                if (clean && url) actorAvatarsMap.set(clean, url);
            }
        }

        const rawFavorites = LtxUtil.store.get(FAVORITE_ACTORS_CACHE_KEY, []);
        const rawFavCount = Array.isArray(rawFavorites) ? rawFavorites.length : 0;
        let hadFavDirty = false;
        if (Array.isArray(rawFavorites)) {
            rawFavorites.forEach(n => {
                const rawStr = String(n || '');
                const clean = normalizeFavoriteName(rawStr);
                if (!clean || clean !== rawStr || favoriteJNames.has(clean)) hadFavDirty = true;
                if (clean) favoriteJNames.add(clean);
            });
        }
        // 사이트 네이티브 즐겨찾기(ltx.favActors)도 초기 병합 (로컬이 원본, 삭제는 로컬에서만)
        try {
            const nativeFavs = JSON.parse(localStorage.getItem('ltx.favActors') || '[]');
            if (Array.isArray(nativeFavs)) {
                if (nativeFavs.length !== favoriteJNames.size) hadFavDirty = true;
                nativeFavs.forEach(n => {
                    const rawStr = String(n || '');
                    const clean = normalizeFavoriteName(rawStr);
                    if (!clean || clean !== rawStr || favoriteJNames.has(clean)) hadFavDirty = true;
                    if (clean) favoriteJNames.add(clean);
                });
            }
        } catch (_) { }
        if (hadFavDirty || rawFavCount !== favoriteJNames.size) {
            saveFavoriteJNames();
        }

        // 큐 일시정지 상태 복원
        try {
            const saved = localStorage.getItem(QUEUE_PAUSED_KEY);
            isQueuePaused = saved === 'true';
        } catch (_) { }
    })();

    /* ------------------------------------------------------------------ *
     * 검색 삽입 모드                                                     *
     * ------------------------------------------------------------------ */
    function getSearchInsertMode() {
        const saved = localStorage.getItem(SEARCH_INSERT_MODE_KEY);
        return (saved === 'individual' || saved === 'rep') ? saved : 'rep';
    }

    function setSearchInsertMode(mode) {
        try { localStorage.setItem(SEARCH_INSERT_MODE_KEY, mode); } catch (e) { }
    }

    function formatRepBadgeLabel(repName) {
        const cleanRep = String(repName || '').trim();
        if (!cleanRep) return '';
        const repEntry = actorCache.get(cleanRep);
        return (repEntry && repEntry.kName && repEntry.kName !== cleanRep)
            ? `대표: ${cleanRep}(${repEntry.kName})`
            : `대표: ${cleanRep}`;
    }

    /* ------------------------------------------------------------------ *
     * 디바운스 퍼시스턴스                                                *
     * ------------------------------------------------------------------ */
    let _saveActorCacheTimer = null;
    const SAVE_DEBOUNCE_MS = 400;

    function doSaveActorCache() {
        const obj = {};
        for (const [k, v] of actorCache.entries()) {
            if (v && !v.notFound) obj[k] = { ...v, updatedAt: v.updatedAt || Date.now() };
        }
        LtxUtil.store.set(ACTOR_CACHE_KEY, obj);
        updateStatsUI();
        refreshAllTagNames();
        _saveActorCacheTimer = null;
    }

    function saveActorCache() {
        if (_saveActorCacheTimer !== null) clearTimeout(_saveActorCacheTimer);
        _saveActorCacheTimer = setTimeout(doSaveActorCache, SAVE_DEBOUNCE_MS);
    }

    function saveNoDataCache() {
        LtxUtil.store.set(NODATA_CACHE_KEY, Array.from(noDataCache));
        updateStatsUI();
    }

    function saveIgnoredCache() {
        LtxUtil.store.set(IGNORED_CACHE_KEY, Array.from(ignoredCache));
        updateStatsUI();
    }

    function saveActorCountsMap() {
        LtxUtil.store.set(ACTOR_NAV_COUNT_CACHE_KEY, Object.fromEntries(actorCountsMap.entries()));
    }

    let _saveAvatarsTimer = null;
    function saveActorAvatarsMap() {
        if (_saveAvatarsTimer !== null) clearTimeout(_saveAvatarsTimer);
        _saveAvatarsTimer = setTimeout(() => {
            LtxUtil.store.set(ACTOR_AVATARS_CACHE_KEY, Object.fromEntries(actorAvatarsMap.entries()));
            _saveAvatarsTimer = null;
        }, 500);
    }

    function applyRowAvatar(row, jName) {
        const avatarImg = row?.querySelector?.('span.avatar > img, .avatar img');
        if (!avatarImg) return;
        const avatarUrl = actorAvatarsMap.get(jName) || '';
        if (avatarUrl) {
            if (avatarImg.getAttribute('src') !== avatarUrl) avatarImg.setAttribute('src', avatarUrl);
            avatarImg.setAttribute('alt', jName);
            avatarImg.style.display = '';
        } else {
            avatarImg.removeAttribute('src');
            avatarImg.style.display = 'none';
        }
    }

    function collectPanelActorAvatars(panel) {
        if (!panel) return;
        let changed = false;
        panel.querySelectorAll('button:not([data-ltx-local-fav="true"]), .actor:not([data-ltx-local-fav="true"])').forEach(row => {
            if (row.classList?.contains('fav-toggle') || row.closest?.('.fav-head')) return;
            const sp = row.querySelector?.('span.name');
            const jName = panelSpanJName(sp);
            if (!jName) return;
            const img = row.querySelector?.('span.avatar > img, .avatar img');
            const src = (img?.getAttribute?.('src') || img?.currentSrc || '').trim();
            if (src && !src.startsWith('data:') && actorAvatarsMap.get(jName) !== src) {
                actorAvatarsMap.set(jName, src);
                changed = true;
            }
        });
        if (changed) saveActorAvatarsMap();
    }

    const NATIVE_FAV_KEY = 'ltx.favActors';

    function writeNativeFavoriteActors() {
        try { localStorage.setItem(NATIVE_FAV_KEY, JSON.stringify(Array.from(favoriteJNames))); } catch (_) { }
    }

    function readNativeFavoriteActors() {
        try {
            const parsed = JSON.parse(localStorage.getItem(NATIVE_FAV_KEY) || '[]');
            return Array.isArray(parsed) ? parsed.map(n => String(n || '').trim()).filter(Boolean) : [];
        } catch (_) { return []; }
    }

    function saveFavoriteJNames() {
        LtxUtil.store.set(FAVORITE_ACTORS_CACHE_KEY, Array.from(favoriteJNames));
        writeNativeFavoriteActors();
    }

    function unionFavoriteJNames(names) {
        let changed = false;
        for (const n of names || []) {
            const clean = normalizeFavoriteName(n);
            if (clean && !favoriteJNames.has(clean)) { favoriteJNames.add(clean); changed = true; }
        }
        if (changed) saveFavoriteJNames();
        return changed;
    }

    function toggleFavoriteJName(jName) {
        const clean = String(jName || '').trim();
        if (!clean) return false;
        if (favoriteJNames.has(clean)) favoriteJNames.delete(clean);
        else favoriteJNames.add(clean);
        saveFavoriteJNames();
        refreshAllTagNames();
        syncFavoriteButtons();
        renderLocalFavoriteRows();
        requestAnimationFrame(() => syncFavoriteButtons());
        return favoriteJNames.has(clean);
    }

    function resolveFavActorJName(controlEl) {
        if (!controlEl) return '';

        const tools = controlEl.closest?.('.actor-tools');
        if (tools) {
            const urlActor = new URLSearchParams(location.search).get('actor');
            if (urlActor && urlActor.trim()) return urlActor.trim();
            const nameEl = tools.querySelector('span.name, span[lang]')
                || controlEl.closest?.('.bar')?.querySelector?.('span.name, span[lang], h1');
            const fromSpan = (nameEl?.dataset?.ltxJname || '').trim() || extractOriginalJNameFromSpan(nameEl);
            if (fromSpan) return fromSpan;
        }

        const tagBtn = controlEl.parentElement?.querySelector?.('.tag-name')
            || controlEl.closest?.('.tag, span')?.querySelector?.('.tag-name');
        const tagJName = (
            tagBtn?.dataset?.ltxJname
            || tagBtn?.getAttribute?.('title')
            || tagBtn?.textContent
            || ''
        ).trim();
        if (tagJName && controlEl.closest?.('article.card, .who, .tag, span')) return tagJName;

        const row = controlEl.closest?.('button, .actor, li, article.card, div');
        const nameSpan = row?.querySelector?.('span.name');
        const spanJName = (nameSpan?.dataset?.ltxJname || '').trim() || panelSpanJName(nameSpan);
        if (spanJName) return spanJName;

        if (tagJName) return tagJName;
        return '';
    }

    function syncFavoriteButtons() {
        document.querySelectorAll('button.fav-btn:not(.block-actor):not(.copy-actor), button.tag-fav, .star').forEach(el => {
            const jName = resolveFavActorJName(el);
            if (!jName) return;
            const on = favoriteJNames.has(jName);
            el.classList.toggle('on', on);
            el.classList.toggle('ltx-fav-on', on);
            el.setAttribute('aria-pressed', String(on));
            if (el.classList.contains('fav-btn') || el.classList.contains('tag-fav')) {
                el.setAttribute('title', on ? '즐겨찾기 해제' : '즐겨찾기');
            }
            const svg = el.querySelector?.('svg');
            if (svg) {
                svg.setAttribute('fill', on ? 'currentColor' : 'none');
                svg.querySelectorAll?.('use, path, polygon, circle').forEach(node => {
                    node.setAttribute('fill', on ? 'currentColor' : 'none');
                });
            }
        });
    }

    function setFavoriteJNames(nextSet) {
        const changed = nextSet.size !== favoriteJNames.size
            || Array.from(nextSet).some(n => !favoriteJNames.has(n));
        if (!changed) return false;
        favoriteJNames.clear();
        nextSet.forEach(n => favoriteJNames.add(n));
        saveFavoriteJNames();
        refreshAllTagNames();
        return true;
    }

    function saveQueuePausedState() {
        try { localStorage.setItem(QUEUE_PAUSED_KEY, String(isQueuePaused)); } catch (_) { }
    }

    function renameActor(oldJName, newJName) {
        const oldClean = String(oldJName || '').trim();
        const newClean = String(newJName || '').trim();
        if (!oldClean || !newClean || oldClean === newClean) return false;
        if (actorCache.has(newClean) && !actorCache.has(oldClean)) return false;

        const entry = actorCache.get(oldClean);
        if (entry) {
            actorCache.delete(oldClean);
            entry.jName = newClean;
            entry.updatedAt = Date.now();
            actorCache.set(newClean, entry);
        }
        for (const e of actorCache.values()) {
            if ((e.repName || '').trim() === oldClean) e.repName = newClean;
        }
        if (noDataCache.delete(oldClean)) noDataCache.add(newClean);
        if (ignoredCache.delete(oldClean)) ignoredCache.add(newClean);
        if (favoriteJNames.delete(oldClean)) { favoriteJNames.add(newClean); saveFavoriteJNames(); }
        const cnt = actorCountsMap.get(oldClean);
        if (cnt !== undefined) { actorCountsMap.delete(oldClean); actorCountsMap.set(newClean, cnt); saveActorCountsMap(); }

        if (typeof LtxIDB !== 'undefined') {
            for (const item of LtxIDB.items.values()) {
                if (Array.isArray(item.actors) && item.actors.includes(oldClean)) {
                    item.actors = item.actors.map(a => a === oldClean ? newClean : a);
                    LtxIDB.queueUpsert(item);
                }
            }
        }

        document.querySelectorAll(`${ACTOR_SPAN_SELECTOR}, .tag-name`).forEach(el => {
            if ((el.dataset.ltxJname || '').trim() === oldClean) {
                el.dataset.ltxJname = newClean;
                if (el.tagName === 'SPAN' || el.classList.contains('tag-name')) el.textContent = newClean;
            }
        });

        saveActorCache();
        saveNoDataCache();
        saveIgnoredCache();
        refreshAllDomActorSpans(newClean);
        refreshAllTagNames();
        renderLocalFavoriteRows();
        return true;
    }

    function syncActorCountsFromApi(actorCounts) {
        if (!Array.isArray(actorCounts) || actorCounts.length === 0) return;
        let changed = false;
        for (const entry of actorCounts) {
            if (!Array.isArray(entry) || entry.length < 2) continue;
            const jName = String(entry[0] || '').trim();
            const count = Number(entry[1]);
            if (jName && Number.isFinite(count) && count >= 0 && actorCountsMap.get(jName) !== count) {
                actorCountsMap.set(jName, count);
                changed = true;
            }
        }
        if (changed) {
            saveActorCountsMap();
            if (typeof LtxUI.refreshActorModal === 'function') LtxUI.refreshActorModal();
        }
    }

    /* ------------------------------------------------------------------ *
     * UI 업데이트                                                        *
     * ------------------------------------------------------------------ */
    function updateStatsUI() {
        const manageLabel = document.querySelector('.ltx-actor-manage-label');
        if (manageLabel) manageLabel.textContent = `배우 이름 정리 (${noDataCache.size})`;

        const cacheCountLabel = document.querySelector('.ltx-actor-cache-count');
        if (cacheCountLabel && typeof LtxCard !== 'undefined') {
            cacheCountLabel.textContent = `로컬저장소 백업`;
        }

        const skipCountLabel = document.querySelector('.ltx-actor-batch-label');
        if (skipCountLabel) skipCountLabel.textContent = `미조회 배우 일괄 조회 (스킵 ${noDataCache.size}명)`;
    }

    function updateQueueIndicator() {
        const badge = document.querySelector('.ltx-avdbs-queue-badge');
        if (!badge) return;
        const remaining = pendingQueue.length + (activeLookupName ? 1 : 0);

        // 일시정지 상태 시각화
        if (isQueuePaused) {
            badge.classList.add('ltx-queue-paused');
            badge.title = `조회 일시정지됨 (대기 ${remaining}건)`;
            badge.textContent = `일시정지 ${remaining}건`;
        } else if (remaining > 0) {
            badge.classList.remove('ltx-queue-paused');
            badge.textContent = `배우 이름 대기 ${remaining}건`;
            badge.title = activeLookupName ? `조회 중: ${activeLookupName} (남은 대기: ${remaining}건)` : `배우 이름 대기: ${remaining}건`;
        } else {
            badge.classList.remove('ltx-queue-paused');
            badge.style.display = 'none';
            badge.textContent = '';
        }

        if (!isQueuePaused && remaining > 0) {
            badge.style.display = 'inline-flex';
        } else if (isQueuePaused) {
            badge.style.display = 'inline-flex';
        }
    }

    /* ------------------------------------------------------------------ *
     * HTML 가져오기 (GM_xmlhttpRequest 우선, fetch 폴백)                 *
     * ------------------------------------------------------------------ */
    function fetchHtml(url) {
        return new Promise((resolve, reject) => {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 15000);

            const doFetch = () => {
                if (typeof GM_xmlhttpRequest === 'function') {
                    GM_xmlhttpRequest({
                        method: 'GET',
                        url,
                        headers: {
                            'Accept': 'text/html,*/*;q=0.8',
                            'Accept-Language': 'ko,ja;q=0.9,en;q=0.8',
                            'Referer': 'https://www.google.com/'
                        },
                        timeout: 12000,
                        onload: (res) => {
                            clearTimeout(timeoutId);
                            (res.status >= 200 && res.status < 300) ? resolve(res.responseText) : reject(new Error(`HTTP ${res.status}`));
                        },
                        onerror: () => { clearTimeout(timeoutId); reject(new Error('네트워크 오류')); },
                        ontimeout: () => { clearTimeout(timeoutId); reject(new Error('시간 초과')); }
                    });
                } else {
                    fetch(url, {
                        signal: controller.signal,
                        headers: {
                            'Accept': 'text/html,*/*;q=0.8',
                            'Accept-Language': 'ko,ja;q=0.9,en;q=0.8',
                            'Referer': 'https://www.google.com/'
                        }
                    }).then(r => {
                        clearTimeout(timeoutId);
                        if (!r.ok) throw new Error(`HTTP ${r.status}`);
                        return r.text();
                    }).then(resolve).catch(err => {
                        clearTimeout(timeoutId);
                        if (err.name === 'AbortError') reject(new Error('시간 초과'));
                        else reject(err);
                    });
                }
            };
            doFetch();
        });
    }

    /* ------------------------------------------------------------------ *
     * 레이트 리밋                                                        *
     * ------------------------------------------------------------------ */
    async function waitForRateLimit() {
        const now = Date.now();
        const elapsed = now - lastRequestTime;
        const minInterval = RATE_LIMIT_MIN_INTERVAL_MS + currentBackoffMs;
        if (elapsed < minInterval) {
            await new Promise(r => setTimeout(r, minInterval - elapsed));
        }
        lastRequestTime = Date.now();
    }

    function recordRequestSuccess() {
        consecutiveFailures = 0;
        currentBackoffMs = Math.max(0, currentBackoffMs - 500);
    }

    function recordRequestFailure() {
        consecutiveFailures++;
        currentBackoffMs = Math.min(
            RATE_LIMIT_BACKOFF_BASE_MS * Math.pow(2, Math.min(consecutiveFailures - 1, 4)),
            30000
        );
    }

    function isRateLimited() {
        return consecutiveFailures >= MAX_CONSECUTIVE_FAILURES;
    }

    /* ------------------------------------------------------------------ *
     * 사이트별 파서                                                      *
     * ------------------------------------------------------------------ */
    function parseSlashFormat(text, jName) {
        // 예: "유키노 히나 / 雪野緋七 / Hina Yukino"
        const parts = text.split(/\s*\/\s*/).map(s => s.trim()).filter(Boolean);
        if (parts.length >= 3) {
            return { kName: parts[0], jName: parts[1] || jName, eName: parts[2] };
        }
        if (parts.length === 2) {
            return { kName: parts[0], jName: parts[1] || jName, eName: '' };
        }
        return null;
    }

    function parseParenFormat(text, jName) {
        // 예: "유키노 히나 (雪野緋七, Yukino Hina)"
        const m = text.match(/^(.+?)\s*\(\s*([^,]+?)\s*,\s*(.+?)\s*\)\s*$/);
        if (m) {
            return { kName: m[1].trim(), jName: m[2].trim() || jName, eName: m[3].trim() };
        }
        return null;
    }

    function parseGoogleAvdbs(html, jName) {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const nodes = Array.from(doc.querySelectorAll("div[data-snhf='0'] div div span a h3"));
        for (const node of nodes) {
            const text = (node.textContent || '').trim();
            if (!text) continue;
            const parsed = parseSlashFormat(text, jName);
            if (parsed && parsed.kName && parsed.kName !== jName) {
                return { jName, kName: parsed.kName, eName: parsed.eName || '', repName: '', updatedAt: Date.now() };
            }
        }
        return null;
    }

    function parseGooglePoomki(html, jName) {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const nodes = Array.from(doc.querySelectorAll("div[data-sncf='1'] div span"));
        for (const node of nodes) {
            const text = (node.textContent || '').trim();
            if (!text) continue;
            const parsed = parseParenFormat(text, jName);
            if (parsed && parsed.kName && parsed.kName !== jName) {
                return { jName, kName: parsed.kName, eName: parsed.eName || '', repName: '', updatedAt: Date.now() };
            }
        }
        return null;
    }

    function parsePoomkiNet(html, jName) {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const kNodes = Array.from(doc.querySelectorAll('main.pk-col-main a span.gap-2 span.text-\\[21px\\]'));
        const eNodes = Array.from(doc.querySelectorAll('main.pk-col-main a span.gap-2 span.text-\\[13px\\]'));
        if (kNodes.length === 0 && eNodes.length === 0) return null;
        const kName = kNodes[0] ? (kNodes[0].textContent || '').trim() : '';
        const eName = eNodes[0] ? (eNodes[0].textContent || '').trim() : '';
        if (!kName && !eName) return null;
        return { jName, kName: kName || jName, eName: eName || '', repName: '', updatedAt: Date.now() };
    }

    function parseAvdbsActorHtml(html, jName) {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        if (doc.querySelector('div.no-data')) return null;

        const kNodes = Array.from(doc.querySelectorAll('p.k_name'));
        const eNodes = Array.from(doc.querySelectorAll('p.e_name'));
        if (kNodes.length === 0 && eNodes.length === 0) return null;

        let targetIdx = 0;
        for (let i = 0; i < eNodes.length; i++) {
            const redSpan = eNodes[i].querySelector('span.red');
            if (redSpan && redSpan.textContent.trim() === jName) { targetIdx = i; break; }
        }

        const kEl = kNodes[targetIdx] || kNodes[0];
        const eEl = eNodes[targetIdx] || eNodes[0];
        if (!kEl && !eEl) return null;

        let kName = kEl ? (kEl.querySelector('a')?.textContent || kEl.textContent).trim() : '';
        let eName = '';
        if (eEl) {
            const fullText = (eEl.querySelector('a')?.textContent || eEl.textContent).trim();
            const parenIdx = fullText.indexOf('(');
            eName = (parenIdx !== -1 ? fullText.slice(0, parenIdx) : fullText).trim();
        }
        if (!kName && !eName) return null;

        const existing = actorCache.get(jName);
        return { jName, kName: kName || jName, eName, repName: existing?.repName || '', updatedAt: Date.now() };
    }

    /* ------------------------------------------------------------------ *
     * 사이트별 조회                                                      *
     * ------------------------------------------------------------------ */
    async function queryActorFromSite(site, jName) {
        if (isRateLimited()) return null;

        const url = site.urlTemplate.replace(/\{jName\}/gi, encodeURIComponent(jName));
        try {
            await waitForRateLimit();
            const html = await fetchHtml(url);
            recordRequestSuccess();

            let info = null;
            switch (site.parseFormat) {
                case 'slash':
                    info = parseGoogleAvdbs(html, jName);
                    break;
                case 'paren':
                    info = parseGooglePoomki(html, jName);
                    break;
                case 'poomki-native':
                    info = parsePoomkiNet(html, jName);
                    break;
                case 'avdbs-native':
                    info = parseAvdbsActorHtml(html, jName);
                    break;
            }

            if (info) {
                actorCache.set(jName, info);
                saveActorCache();
                if (noDataCache.delete(jName)) saveNoDataCache();
                if (ignoredCache.delete(jName)) saveIgnoredCache();
                return info;
            }

            if (!ignoredCache.has(jName)) {
                noDataCache.add(jName);
                saveNoDataCache();
            }
            return null;
        } catch (err) {
            recordRequestFailure();
            console.warn(`[LtxActor] ${site.name} 조회 실패 (${jName}):`, err.message);
            return null;
        }
    }

    async function queryActorFromSites(jName) {
        const sites = getSortedSites();
        for (const site of sites) {
            if (isQueuePaused) return null;
            if (isRateLimited()) break;

            const info = await queryActorFromSite(site, jName);
            if (info) return info;

            // 사이트 간 간격 적용 (마지막 사이트가 아니면)
            if (site !== sites[sites.length - 1]) {
                await new Promise(r => setTimeout(r, REQUEST_INTERVAL_MS));
            }
        }
        return null;
    }

    // 기존 단일 사이트 조회 함수 (하위 호환 유지)
    async function queryActorFromAvdbs(jName, retryCount = 0) {
        const site = getSiteById('avdbs');
        if (!site) return null;
        const info = await queryActorFromSite(site, jName);
        if (info) return info;
        if (retryCount < 2 && !isRateLimited()) {
            await new Promise(r => setTimeout(r, 1500 * (retryCount + 1)));
            return queryActorFromAvdbs(jName, retryCount + 1);
        }
        return null;
    }

    /* ------------------------------------------------------------------ *
     * 큐 처리                                                            *
     * ------------------------------------------------------------------ */
    function extractOriginalJNameFromSpan(span) {
        if (!span) return '';
        if (span.closest('div.actor-tools')) {
            const urlActor = new URLSearchParams(location.search).get('actor');
            if (urlActor && urlActor.trim()) return urlActor.trim();
            const cleaned = (span.textContent || '').trim().replace(/\\s*\\((?:재)?조회\\s*중…\\)$/, '').trim();
            if (cleaned) return cleaned;
        }
        if (span.dataset.ltxJname) return span.dataset.ltxJname.trim();
        return (span.getAttribute('title') || span.textContent || '').trim();
    }

    function applyActorInfoToSpan(span, info) {
        if (!span || !info) return;
        span.dataset.ltxJname = info.jName;
        span.setAttribute('lang', 'ja');
        span.textContent = info.kName || info.jName;
        span.setAttribute('title', info.eName ? `${info.jName}(${info.eName})` : info.jName);
        span.dataset.ltxActorApplied = 'true';
    }

    function restoreOriginalActorSpans(targetJName) {
        if (!targetJName) return;
        document.querySelectorAll(ACTOR_SPAN_SELECTOR).forEach(span => {
            const cur = extractOriginalJNameFromSpan(span);
            const bound = (span.dataset.ltxJname || '').trim();
            if ((cur === targetJName || bound === targetJName) && !actorCache.has(targetJName)) {
                span.dataset.ltxJname = targetJName;
                span.textContent = targetJName;
                if (span.closest('div.actor-tools')) span.removeAttribute('title');
                else span.setAttribute('title', targetJName);
                delete span.dataset.ltxActorApplied;
            }
        });
    }

    function refreshAllDomActorSpans(targetJName = null) {
        document.querySelectorAll(ACTOR_SPAN_SELECTOR).forEach(span => {
            const jName = extractOriginalJNameFromSpan(span);
            if (!jName || (targetJName && jName !== targetJName)) return;
            const cached = actorCache.get(jName);
            if (cached) applyActorInfoToSpan(span, cached);
            else restoreOriginalActorSpans(jName);
        });
        if (!targetJName || favoriteJNames.has(targetJName)) {
            renderLocalFavoriteRows();
        }
    }

    function refreshAllTagNames() {
        const tagEls = document.querySelectorAll('button.tag-name, .tag-name');
        if (tagEls.length === 0) return;

        const repGroupMap = new Map();
        for (const item of actorCache.values()) {
            const rep = (item.repName || '').trim();
            if (!rep) continue;
            if (!repGroupMap.has(rep)) repGroupMap.set(rep, []);
            repGroupMap.get(rep).push(item);
        }

        const seenWhoRepMap = new WeakMap();
        const tagRecords = [];

        tagEls.forEach(el => {
            if (!el.dataset.ltxJname) {
                const init = (el.textContent || '').trim();
                if (!init) return;
                el.dataset.ltxJname = init;
            }
            const origJName = el.dataset.ltxJname.trim();
            if (!origJName) return;
            el.classList.toggle('ltx-fav-tag-highlight', favoriteJNames.has(origJName));

            const tagSpan = el.closest('article.card > div.body > div.who > div > span');
            if (tagSpan) tagSpan.classList.remove('ltx-rep-tag-hidden');

            let matched = actorCache.get(origJName) || null;
            if (!matched && repGroupMap.has(origJName)) {
                const members = repGroupMap.get(origJName);
                matched = members.find(m => m.jName === origJName) || members[0] || null;
            }

            const rep = matched ? (matched.repName || '').trim() : '';
            const whoEl = tagSpan ? el.closest('article.card > div.body > div.who') : null;
            if (whoEl && rep) {
                let repCounts = seenWhoRepMap.get(whoEl);
                if (!repCounts) {
                    repCounts = new Map();
                    seenWhoRepMap.set(whoEl, repCounts);
                }
                repCounts.set(rep, (repCounts.get(rep) || 0) + 1);
            }

            tagRecords.push({ el, origJName, matched, rep, tagSpan, whoEl });
        });

        const renderedWhoReps = new WeakMap();

        for (const { el, origJName, matched, rep, tagSpan, whoEl } of tagRecords) {
            if (matched) {
                const isSharedRepInWho = Boolean(whoEl && rep && (seenWhoRepMap.get(whoEl)?.get(rep) || 0) > 1);
                if (isSharedRepInWho) {
                    let renderedSet = renderedWhoReps.get(whoEl);
                    if (!renderedSet) {
                        renderedSet = new Set();
                        renderedWhoReps.set(whoEl, renderedSet);
                    }
                    if (renderedSet.has(rep)) {
                        if (tagSpan) tagSpan.classList.add('ltx-rep-tag-hidden');
                        continue;
                    }
                    renderedSet.add(rep);
                }

                const repEntry = isSharedRepInWho ? actorCache.get(rep) : null;
                const displayK = isSharedRepInWho
                    ? (repEntry ? (repEntry.kName || repEntry.jName) : rep).trim()
                    : (matched.kName || matched.jName).trim();

                if (el.textContent !== displayK) el.textContent = displayK;
                if (rep && repGroupMap.has(rep)) {
                    el.classList.add('ltx-rep-tag-highlight');
                    el.setAttribute('title', repGroupMap.get(rep).map(m => m.jName.trim()).filter(Boolean).join(' / ') || matched.jName);
                } else {
                    el.classList.remove('ltx-rep-tag-highlight');
                    el.setAttribute('title', matched.jName);
                }
            } else {
                if (el.textContent !== origJName) el.textContent = origJName;
                el.classList.remove('ltx-rep-tag-highlight');
                el.setAttribute('title', origJName);
            }
        }
    }

    function enqueueLookup(jName, forceRefresh = false) {
        const clean = String(jName || '').trim();
        if (!clean) return;
        if (!forceRefresh) {
            if (actorCache.has(clean)) { refreshAllDomActorSpans(clean); return; }
            if (noDataCache.has(clean) || ignoredCache.has(clean)) { restoreOriginalActorSpans(clean); return; }
        }
        if (queuedSet.has(clean) || activeLookupName === clean) return;
        queuedSet.add(clean);
        pendingQueue.push({ jName: clean, forceRefresh });
        updateQueueIndicator();
        processQueue();
    }

    async function processQueue() {
        if (isQueueRunning) return;
        isQueueRunning = true;
        while (pendingQueue.length > 0) {
            if (isQueuePaused) {
                updateQueueIndicator();
                await new Promise(r => setTimeout(r, 1000));
                continue;
            }
            if (isRateLimited()) {
                const badge = document.querySelector('.ltx-avdbs-queue-badge');
                if (badge) {
                    badge.classList.add('ltx-queue-paused');
                    badge.textContent = `요청 제한 중 (${consecutiveFailures}회 연속 실패)`;
                    badge.title = `너무 많은 요청으로 일시 차단됨. ${Math.ceil(currentBackoffMs / 1000)}초 후 재시도.`;
                    badge.style.display = 'inline-flex';
                }
                await new Promise(r => setTimeout(r, currentBackoffMs || 5000));
                continue;
            }

            const { jName } = pendingQueue.shift();
            queuedSet.delete(jName);
            activeLookupName = jName;
            updateQueueIndicator();

            const info = await queryActorFromSites(jName);
            activeLookupName = null;
            if (info) refreshAllDomActorSpans(jName);
            else restoreOriginalActorSpans(jName);
            completedLookups++;
            if (pendingQueue.length > 0 && completedLookups % BATCH_REST_EVERY === 0) {
                const restMs = 15000 + Math.floor(Math.random() * (BATCH_REST_MAX_MS - 15000));
                const badge = document.querySelector('.ltx-avdbs-queue-badge');
                if (badge) {
                    badge.classList.remove('ltx-queue-paused');
                    badge.style.display = 'inline-flex';
                    badge.textContent = `30건 조회 완료, ${Math.ceil(restMs / 1000)}초 휴식 중`;
                    badge.title = `${BATCH_REST_EVERY}건 단위 랜덤 휴식 중 (${Math.ceil(restMs / 1000)}초)`;
                }
                await new Promise(r => setTimeout(r, restMs));
            }

            updateQueueIndicator();
            if (typeof LtxUI.refreshActorModal === 'function') LtxUI.refreshActorModal();
            if (pendingQueue.length > 0) await new Promise(r => setTimeout(r, REQUEST_INTERVAL_MS));
        }
        isQueueRunning = false;
        updateQueueIndicator();
    }

    /* ------------------------------------------------------------------ *
     * 큐 일시정지 / 재개                                                 *
     * ------------------------------------------------------------------ */
    function getQueuePaused() {
        return isQueuePaused;
    }

    function toggleQueuePause() {
        isQueuePaused = !isQueuePaused;
        saveQueuePausedState();
        updateQueueIndicator();
        if (!isQueuePaused) processQueue();
        return isQueuePaused;
    }

    function bindQueueBadgeToggle() {
        // 이벤트 위임: 동적으로 생성되는 배지 요소에 대해 클릭 처리
        document.addEventListener('click', (e) => {
            const badge = e.target.closest('.ltx-avdbs-queue-badge');
            if (!badge) return;
            e.preventDefault();
            e.stopPropagation();
            const nowPaused = toggleQueuePause();
            badge.classList.toggle('ltx-queue-paused', nowPaused);
            badge.title = nowPaused
                ? `조회 일시정지됨 (대기 ${pendingQueue.length}건) - 클릭하여 재개`
                : `조회 재개됨 (대기 ${pendingQueue.length}건)`;
        }, { capture: true });
    }

    /* ------------------------------------------------------------------ *
     * DOM 바인딩                                                         *
     * ------------------------------------------------------------------ */
    function bindActorSpan(span) {
        const jName = extractOriginalJNameFromSpan(span);
        if (!jName) return;

        if (span.dataset.ltxActorBound === 'true' && span.dataset.ltxJname === jName) {
            if (actorCache.has(jName)) {
                const cached = actorCache.get(jName);
                if (span.textContent.trim() !== cached.kName) applyActorInfoToSpan(span, cached);
            } else if ((noDataCache.has(jName) || ignoredCache.has(jName)) && span.textContent.trim() !== jName) {
                restoreOriginalActorSpans(jName);
            }
            return;
        }

        span.dataset.ltxJname = jName;
        delete span.dataset.ltxActorApplied;

        if (span.dataset.ltxActorBound !== 'true') {
            span.dataset.ltxActorBound = 'true';
            span.addEventListener('click', (e) => {
                if (e.altKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    const target = extractOriginalJNameFromSpan(span);
                    if (!target) return;
                    noDataCache.delete(target);
                    ignoredCache.delete(target);
                    saveNoDataCache();
                    saveIgnoredCache();
                    span.textContent = `${target} (조회중…)`;
                    enqueueLookup(target, true);
                }
            });
        }

        if (actorCache.has(jName)) applyActorInfoToSpan(span, actorCache.get(jName));
        else if (noDataCache.has(jName) || ignoredCache.has(jName)) restoreOriginalActorSpans(jName);
        else enqueueLookup(jName, false);
    }

    /* ------------------------------------------------------------------ *
     * 즐겨찾기 배우 동기화 및 #actor-panel 감시                          *
     * 즐겨찾기 목록을 접었다 펼치면 Vue가 span.name을 재생성해           *
     * data-ltx-* 속성과 한글 텍스트가 사라진다. 기존 감시자(main.main)는 *
     * 패널을 포함하지 않으므로 패널 전용 감시자로 즉시 재바인딩한다.     *
     * ------------------------------------------------------------------ */
    let lastFavHeadCountText = null;
    let actorPanelObserverInstalled = false;
    let actorPanelSyncScheduled = false;

    function parseFavHeadCount(countText) {
        const m = String(countText || '').match(/\d+/);
        return m ? Number(m[0]) : null;
    }

    function panelSpanJName(span) {
        return (span?.dataset?.ltxJname || '').trim()
            || (span?.getAttribute?.('title') || '').trim()
            || extractOriginalJNameFromSpan(span);
    }

    function highlightPanelFavoriteNames() {
        const panel = document.querySelector('#actor-panel');
        if (!panel) return;
        panel.querySelectorAll('span.name').forEach(span => {
            const jName = panelSpanJName(span);
            const isFav = Boolean(jName && favoriteJNames.has(jName));
            span.classList.toggle('ltx-local-fav-name', isFav);
        });
    }

    let lastFavPanelOpen = false;
    let lastFavHeadHeight = 40;

    function renderLocalFavoriteRows() {
        const panel = document.querySelector('#actor-panel');
        if (!panel) return;

        // 로컬 저장소(ltx_favorite_actors_v1) + 네이티브 키(ltx.favActors) 전체 병합 및 중복 정리
        const storedFavs = LtxUtil.store.get(FAVORITE_ACTORS_CACHE_KEY, []);
        const nativeFavs = readNativeFavoriteActors();
        const mergedFavs = unionFavoriteJNames([
            ...(Array.isArray(storedFavs) ? storedFavs : []),
            ...nativeFavs
        ]);
        if (!mergedFavs && ((Array.isArray(storedFavs) && storedFavs.length !== favoriteJNames.size) || nativeFavs.length !== favoriteJNames.size)) {
            saveFavoriteJNames();
        }
        collectPanelActorAvatars(panel);
        highlightPanelFavoriteNames();

        const sizer = panel.querySelector('#actor-panel > nav > div');

        // 즐겨찾기 섹션이 펼쳐진 경우에만 리스트 행 표시 (.fav-toggle.open)
        // 가상 스크롤로 fav-toggle이 DOM에서 언마운트되어도 직전 열림 상태(lastFavPanelOpen)를 유지해 목록이 수축하지 않도록 함
        const favToggle = panel.querySelector('button.fav-toggle');
        if (favToggle) {
            lastFavPanelOpen = favToggle.classList.contains('open');
        }
        const favOpen = favToggle ? lastFavPanelOpen : (lastFavPanelOpen || Boolean(panel.querySelector('.fav-list')));
        if (!favOpen) {
            panel.querySelectorAll('[data-ltx-local-fav="true"], [data-ltx-local-fav-list="true"]').forEach(el => el.remove());
            if (sizer) sizer.style.minHeight = '';
            return;
        }

        const favHead = favToggle?.closest('#actor-panel > nav > div > div > div')
            || favToggle?.parentElement
            || panel.querySelector('.fav-head');
        if (favHead && favHead.offsetHeight > 0) {
            lastFavHeadHeight = favHead.offsetHeight;
        }
        const win = favHead?.parentElement
            || panel.querySelector('#actor-panel > nav > div > div')
            || panel.querySelector('.virtual-window')
            || panel.querySelector('nav');
        if (!win) return;

        const useAbsInSizer = Boolean(sizer && sizer !== win && sizer.tagName === 'DIV');
        const host = useAbsInSizer ? sizer : win;
        if (useAbsInSizer && getComputedStyle(sizer).position === 'static') {
            sizer.style.position = 'relative';
        }

        const countEl = panel.querySelector('.fav-count');
        if (countEl) {
            countEl.setAttribute('aria-label', String(favoriteJNames.size));
        }

        const getActorSortKey = (jName) => {
            const cached = actorCache.get(jName);
            return (cached?.kName || jName || '').trim();
        };

        // 네이티브 즐겨찾기 목록(.fav-list 등)이 함께 노출되어 중복/비정렬되지 않도록 숨김 처리
        panel.querySelectorAll('.fav-list').forEach(el => { el.style.display = 'none'; });
        if (favHead) {
            let sib = favHead.nextElementSibling;
            while (sib) {
                if (sib.dataset?.ltxLocalFavList === 'true' || sib.dataset?.ltxLocalFav === 'true') {
                    sib = sib.nextElementSibling;
                    continue;
                }
                if (sib.tagName !== 'BUTTON') break;
                const styleAttr = sib.getAttribute('style') || '';
                if (/translateY|top\s*:/i.test(styleAttr)) break;
                if (!sib.querySelector('.star.on')) break;
                sib.style.display = 'none';
                sib = sib.nextElementSibling;
            }
        }

        // 로컬 즐겨찾기 전용 컨테이너(한 번에 전체 생성·한글 ㄱ~ㅎ 정렬)
        // 가상 스크롤 윈도우(win)는 스크롤 시 translateY로 이동하므로, 그 상위 sizer(#actor-panel > nav > div)에 고정 배치한다.
        let listWrap = panel.querySelector('[data-ltx-local-fav-list="true"]');
        if (!listWrap) {
            listWrap = document.createElement('div');
            listWrap.dataset.ltxLocalFavList = 'true';
            listWrap.className = 'ltx-local-fav-list';
        }
        if (useAbsInSizer) {
            if (listWrap.parentElement !== host) host.appendChild(listWrap);
            listWrap.style.position = 'absolute';
            listWrap.style.top = `${lastFavHeadHeight}px`;
            listWrap.style.left = '0';
            listWrap.style.right = '0';
        } else {
            listWrap.style.position = 'relative';
            listWrap.style.top = '';
            listWrap.style.left = '';
            listWrap.style.right = '';
            if (favHead && favHead.nextElementSibling !== listWrap) favHead.after(listWrap);
            else if (!favHead && win.firstElementChild !== listWrap) win.prepend(listWrap);
        }

        // 가상 스크롤 요소가 뒤에 겹치더라도 비치지 않도록 패널 배경색 동기화
        const panelBg = [panel, panel.querySelector('nav'), document.body]
            .map(el => el ? getComputedStyle(el).backgroundColor : '')
            .find(bg => bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)');
        if (panelBg) listWrap.style.backgroundColor = panelBg;

        // 기존에 컨테이너 밖에 남아있던 로컬 행 정리
        panel.querySelectorAll('[data-ltx-local-fav="true"]').forEach(el => {
            if (el.parentElement !== listWrap) el.remove();
        });

        const sortedFavs = [...favoriteJNames].sort((a, b) => {
            const cmp = getActorSortKey(a).localeCompare(getActorSortKey(b), 'ko');
            return cmp !== 0 ? cmp : a.localeCompare(b, 'ko');
        });

        // 현재 렌더된 목록과 정렬 순서/구성이 동일하면 아바타·이름만 갱신하고 DOM 재생성 생략
        const existingRows = Array.from(listWrap.querySelectorAll('[data-ltx-local-fav="true"]'));
        const existingNames = existingRows.map(el => (el.dataset.ltxFavJname || '').trim());
        const sameOrder = existingNames.length === sortedFavs.length
            && existingNames.every((n, idx) => n === sortedFavs[idx]);

        if (sameOrder) {
            for (const row of existingRows) {
                row.querySelector(':scope > b.new')?.remove();
                const jName = (row.dataset.ltxFavJname || '').trim();
                applyRowAvatar(row, jName);
                const sp = row.querySelector('span.name');
                if (sp) bindActorSpan(sp);
            }
            if (useAbsInSizer && sizer) {
                sizer.style.minHeight = `${lastFavHeadHeight + listWrap.offsetHeight}px`;
            }
            return;
        }

        const template = win.querySelector('button.actor .star.on, .actor .star.on')?.closest('button, .actor')
            || win.querySelector('button.actor')
            || Array.from(win.children).find(el => el.tagName === 'BUTTON' && !el.classList.contains('fav-toggle') && el.querySelector('span.name'))
            || Array.from(panel.querySelectorAll('button')).find(el => !el.classList.contains('fav-toggle') && !el.closest('.fav-head') && !el.closest('[data-ltx-local-fav-list="true"]') && el.querySelector('span.name'));
        if (!template) return;

        const frag = document.createDocumentFragment();
        const createdSpans = [];
        for (const jName of sortedFavs) {
            const row = template.cloneNode(true);
            row.querySelector(':scope > b.new')?.remove();
            row.dataset.ltxLocalFav = 'true';
            row.dataset.ltxFavJname = jName;
            row.classList.remove('on', 'active', 'selected');
            row.style.position = 'relative';
            row.style.top = 'auto';
            row.style.left = 'auto';
            row.style.transform = 'none';
            row.style.display = '';
            row.style.visibility = '';
            row.style.opacity = '';
            const nameSpan = row.querySelector('span.name');
            if (nameSpan) {
                delete nameSpan.dataset.ltxActorBound;
                delete nameSpan.dataset.ltxActorApplied;
                nameSpan.textContent = jName;
                nameSpan.setAttribute('lang', 'ja');
                nameSpan.setAttribute('title', jName);
                nameSpan.dataset.ltxJname = jName;
                nameSpan.classList.add('ltx-local-fav-name');
                createdSpans.push(nameSpan);
            }
            const star = row.querySelector('.star');
            if (star) star.classList.add('on');
            applyRowAvatar(row, jName);
            const cntEl = row.querySelector(':scope > i');
            if (cntEl) cntEl.textContent = String(actorCountsMap.get(jName) ?? '');
            row.addEventListener('click', (e) => {
                if (e.target.closest('.star')) return;
                const url = new URL(location.href);
                url.pathname = '/';
                url.search = `?actor=${encodeURIComponent(jName)}`;
                url.hash = '';
                history.pushState(null, '', url.toString());
                window.dispatchEvent(new PopStateEvent('popstate'));
            });
            frag.appendChild(row);
        }
        listWrap.replaceChildren(frag);
        for (const sp of createdSpans) bindActorSpan(sp);
        if (useAbsInSizer && sizer) {
            sizer.style.minHeight = `${lastFavHeadHeight + listWrap.offsetHeight}px`;
        }
    }

    function syncPanelFavoriteStars(panel) {
        if (!panel) return;
        panel.querySelectorAll('button:not(.fav-toggle):not([data-ltx-local-fav="true"]) .star, .actor:not([data-ltx-local-fav="true"]) .star').forEach(star => {
            if (star.closest?.('.fav-head, .fav-toggle')) return;
            const row = star.closest('button, .actor, li');
            const sp = row?.querySelector?.('span.name');
            const jName = panelSpanJName(sp);
            if (!jName) return;
            const on = favoriteJNames.has(jName);
            star.classList.toggle('on', on);
            star.classList.toggle('ltx-fav-on', on);
            star.setAttribute('aria-pressed', String(on));
        });
    }

    function syncFavoriteActorsFromPanel() {
        const panel = document.querySelector('#actor-panel');
        if (!panel) return false;

        // DOM(.star.on) 스크래핑은 가상 스크롤 DOM 재사용 시 비즐겨찾기 배우가 추가되는 버그를 유발하므로
        // 로컬/네이티브 스토리지(ltx.favActors)만 병합하고 패널 별표 상태만 동기화한다.
        const merged = unionFavoriteJNames(readNativeFavoriteActors());
        syncPanelFavoriteStars(panel);
        renderLocalFavoriteRows();
        return merged;
    }

    let favInterceptInstalled = false;
    let toastGuardInstalled = false;

    function installFavoriteStarIntercept() {
        if (favInterceptInstalled) return;
        favInterceptInstalled = true;
        document.addEventListener('click', (e) => {
            const starEl = e.target.closest?.('.star, button.fav-btn:not(.block-actor):not(.copy-actor), button.tag-fav, [title*="즐겨찾기"]');
            if (!starEl) return;
            if (starEl.classList?.contains('block-actor') || starEl.classList?.contains('copy-actor')) return;
            if (starEl.closest?.('.fav-head, .fav-toggle')) return;
            // 차단/복사 버튼은 즐겨찾기 토글이 아님
            const label = `${starEl.getAttribute?.('title') || ''} ${starEl.getAttribute?.('aria-label') || ''}`;
            if (starEl.tagName === 'BUTTON' && !starEl.classList.contains('fav-btn') && !starEl.classList.contains('tag-fav') && !/즐겨찾기|favorite|收藏|お気に入り/i.test(label)) return;

            const jName = resolveFavActorJName(starEl);
            if (!jName) return;
            e.preventDefault();
            e.stopPropagation();
            toggleFavoriteJName(jName);
            // 클릭한 버튼 상태 즉시 반영 (Vue 재렌더가 덮어도 syncFavoriteButtons 재적용)
            syncFavoriteButtons();
            renderLocalFavoriteRows();
        }, true);
    }

    function installFavoriteToastGuard() {
        if (toastGuardInstalled || typeof MutationObserver === 'undefined' || !document.body) return;
        toastGuardInstalled = true;
        const isFavQuotaToast = (txt) => /즐겨찾기 배우/.test(txt) && /상한/.test(txt);
        const check = (root) => {
            const el = root?.classList?.contains?.('toast') ? root : root?.querySelector?.('.toast');
            if (!el) return;
            if (isFavQuotaToast(el.textContent || '')) {
                el.style.display = 'none';
                el.dataset.ltxFavHidden = 'true';
                el.classList.remove('show');
            } else if (el.dataset.ltxFavHidden === 'true') {
                el.style.display = '';
                delete el.dataset.ltxFavHidden;
            }
        };
        document.querySelectorAll('.toast').forEach(check);
        new MutationObserver((records) => {
            for (const rec of records) {
                check(rec.target.nodeType === 1 ? rec.target : rec.target.parentElement);
                for (const n of rec.addedNodes || []) if (n.nodeType === 1) check(n);
            }
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
    }

    function syncActorPanelDom() {
        const panel = document.querySelector('#actor-panel');
        if (!panel) return;
        panel.querySelectorAll(ACTOR_SPAN_SELECTOR).forEach(bindActorSpan);
        syncFavoriteActorsFromPanel();
    }

    function ensureActorPanelObserver() {
        installFavoriteStarIntercept();
        installFavoriteToastGuard();
        if (actorPanelObserverInstalled || typeof MutationObserver === 'undefined' || !document.body) return;
        actorPanelObserverInstalled = true;

        const containsActorPanel = (node) => node.nodeType === 1
            && (node.id === 'actor-panel' || Boolean(node.querySelector?.('#actor-panel')));
        const isInActorPanel = (node) => {
            const el = node.nodeType === 1 ? node : node.parentElement;
            return Boolean(el?.closest?.('#actor-panel'));
        };

        new MutationObserver((records) => {
            const relevant = records.some(record =>
                isInActorPanel(record.target)
                || containsActorPanel(record.target)
                || Array.from(record.addedNodes || []).some(n => isInActorPanel(n) || containsActorPanel(n))
                || Array.from(record.removedNodes || []).some(n => isInActorPanel(n))
            );
            if (!relevant || actorPanelSyncScheduled) return;
            actorPanelSyncScheduled = true;
            requestAnimationFrame(() => {
                actorPanelSyncScheduled = false;
                syncActorPanelDom();
            });
        }).observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ['lang', 'title', 'class']
        });
    }

    function batchLookupUnfetched(notifyFn) {
        const candidates = new Set();
        for (const item of LtxIDB.items.values()) {
            if (Array.isArray(item.actors)) item.actors.forEach(a => { if (a) candidates.add(a.trim()); });
        }
        document.querySelectorAll(ACTOR_SPAN_SELECTOR).forEach(s => {
            const j = extractOriginalJNameFromSpan(s);
            if (j) candidates.add(j);
        });
        for (const n of noDataCache) if (n) candidates.add(n);

        let added = 0;
        let cleared = false;
        for (const jName of candidates) {
            if (ignoredCache.has(jName)) continue;
            if (!actorCache.has(jName)) {
                if (noDataCache.delete(jName)) cleared = true;
                enqueueLookup(jName, true);
                added++;
            }
        }
        if (cleared) saveNoDataCache();
        if (notifyFn) notifyFn(added > 0 ? `배우 ${added}명 큐 등록` : '미조회 배우 없음');
    }

    function parseActorToken(token) {
        const m = token.match(/^\[([^,\[\]]+),([^,\[\]]+)(?:,\s*([^\[\]]+))?\]$/)
            || token.match(/^(.+?)\(([^,()]+)(?:,\s*(.+))?\)$/);

        if (!m) return null;
        return { kName: m[1].trim(), jName: m[2].trim(), eName: (m[3] || '').trim() };
    }

    function formatActorForCsv(jName, extraMap = {}) {
        const clean = String(jName || '').trim();
        if (!clean) return '';
        const info = actorCache.get(clean) || extraMap[clean];
        if (!info) return clean;
        const kName = info.kName || clean;
        const eName = info.eName || '';
        return eName ? `[${kName},${clean},${eName}]` : `[${kName},${clean}]`;
    }

    function importFromCsv(parseCsvFn, notifyFn, onDone) {
        LtxUtil.selectLocalFiles('.csv,text/csv', async (files) => {
            try {
                let count = 0;
                for (const file of files) {
                    const rows = parseCsvFn(await file.text());
                    if (rows.length < 2) continue;
                    const lower = rows[0].map(h => h.trim().toLowerCase());
                    const jIdx = lower.findIndex(h => ['jname', 'actor', 'name'].includes(h));
                    const kIdx = lower.findIndex(h => ['kname', 'korean'].includes(h));
                    const eIdx = lower.findIndex(h => ['ename', 'english'].includes(h));
                    const rIdx = lower.findIndex(h => ['repname', 'representative', 'alias'].includes(h));
                    const aIdx = lower.indexOf('actors');

                    for (let i = 1; i < rows.length; i++) {
                        const cols = rows[i];
                        if (jIdx !== -1 && (kIdx !== -1 || eIdx !== -1 || rIdx !== -1)) {
                            const jName = (cols[jIdx] || '').trim();
                            const kName = kIdx !== -1 ? (cols[kIdx] || '').trim() : '';
                            const eName = eIdx !== -1 ? (cols[eIdx] || '').trim() : '';
                            const repName = rIdx !== -1 ? (cols[rIdx] || '').trim() : '';
                            if (jName && ((kName && kName !== jName) || eName || repName)) {
                                const prev = actorCache.get(jName);
                                actorCache.set(jName, { jName, kName: kName || prev?.kName || jName, eName: eName || prev?.eName || '', repName: repName || prev?.repName || '', updatedAt: Date.now() });
                                noDataCache.delete(jName);
                                ignoredCache.delete(jName);
                                count++;
                            }
                        }
                        if (aIdx !== -1 && cols[aIdx]) {
                            for (const tok of cols[aIdx].split(/\s*\/\s*/).filter(Boolean)) {
                                const parsed = parseActorToken(tok);
                                if (parsed && parsed.jName && ((parsed.kName && parsed.kName !== parsed.jName) || parsed.eName)) {
                                    const prev = actorCache.get(parsed.jName);
                                    actorCache.set(parsed.jName, { jName: parsed.jName, kName: parsed.kName || prev?.kName || parsed.jName, eName: parsed.eName || prev?.eName || '', repName: prev?.repName || '', updatedAt: Date.now() });
                                    noDataCache.delete(parsed.jName);
                                    ignoredCache.delete(parsed.jName);
                                    count++;
                                }
                            }
                        }
                    }
                }
                if (count === 0) { alert('유효한 배우 이름 매핑을 찾지 못했습니다.'); return; }
                saveActorCache();
                saveNoDataCache();
                saveIgnoredCache();
                refreshAllDomActorSpans();
                if (notifyFn) notifyFn(`CSV 배우 ${count}건 반영`);
                if (onDone) onDone(count);
            } catch (err) {
                alert(`CSV 가져오기 오류: ${err.message}`);
            }
        });
    }

    function openSelectiveBackupModal(notifyFn) {
        const extSites = LtxCard.getExtSites();
        const userEditedPayload = LtxIDB.exportUserEditedPayload();
        LtxUI.openChecklistModal({
            title: '캐시 및 설정 선택 백업',
            description: '백업 파일(JSON)에 포함할 항목을 선택하세요.',
            confirmLabel: '선택 항목 백업 다운로드',
            items: [
                { id: 'actors', label: '저장된 배우', countText: `${actorCache.size}명`, checked: true },
                { id: 'nodata', label: '알수없는 배우', countText: `${noDataCache.size}명`, checked: true },
                { id: 'ignored', label: '무시된 배우', countText: `${ignoredCache.size}명`, checked: true },
                { id: 'favorites', label: '즐겨찾기 배우', countText: `${favoriteJNames.size}명`, checked: true },
                { id: 'extsites', label: '외부 검색 사이트', countText: `${extSites.length}개`, checked: true },
                { id: 'counts', label: '배우별 작품 수', countText: `${actorCountsMap.size}명`, checked: true },
                { id: 'want', label: '보고 싶음 목록 보조 데이터', countText: `${LtxCard.getMergedWantSet().size}편`, checked: true },
                { id: 'userEdited', label: '누락 수정 데이터', countText: `${userEditedPayload.count}편`, checked: true },
                { id: 'items', label: '모든 작품 데이터', sub: '(용량 큼)', countText: `${LtxIDB.items.size}편`, checked: false }
            ],
            onConfirm(sel) {
                if (sel.size === 0) { alert('백업할 항목을 하나 이상 선택해 주세요.'); return; }
                const payload = { exportedAt: new Date().toISOString(), searchInsertMode: getSearchInsertMode() };
                if (sel.has('actors')) {
                    const obj = {};
                    for (const [k, v] of actorCache.entries()) if (v && v.jName && !v.notFound) obj[k] = { ...v };
                    payload.actorCount = Object.keys(obj).length;
                    payload.actors = obj;
                }
                if (sel.has('nodata')) payload.noDataActors = Array.from(noDataCache);
                if (sel.has('ignored')) payload.ignoredActors = Array.from(ignoredCache);
                if (sel.has('favorites')) payload.favoriteActors = Array.from(favoriteJNames);
                if (sel.has('extsites')) payload.extSites = extSites.slice(0, LtxCard.MAX_EXT_SITES);
                if (sel.has('counts')) payload.actorCounts = Object.fromEntries(actorCountsMap.entries());
                if (sel.has('want')) payload.wantCodes = Array.from(LtxCard.getMergedWantSet());
                if (sel.has('userEdited')) payload.userEditedItems = userEditedPayload.items;
                if (sel.has('items')) payload.items = Array.from(LtxIDB.items.values());

                const dateStr = LtxUtil.formatKstDate();
                LtxUtil.downloadJson(payload, `ltx-selective-backup-${dateStr}.json`);
                LtxUI.closeActiveModal();
                if (notifyFn) notifyFn('선택 백업 완료');
            }
        });
    }

    function openSelectiveRestoreModal(notifyFn) {
        LtxUtil.selectLocalFiles('.json,application/json', async (files) => {
            try {
                const merged = { actors: {}, noData: new Set(), ignored: new Set(), favorites: new Set(), sites: [], counts: {}, want: new Set(), userEdited: new Map(), items: new Map() };
                for (const file of files) {
                    const parsed = JSON.parse(await file.text());
                    if (!parsed || typeof parsed !== 'object') continue;
                    if (Array.isArray(parsed)) {
                        parsed.forEach(it => {
                            if (it && it.code && Array.isArray(it.editedFields)) {
                                merged.userEdited.set(LtxUtil.normalizeCode(it.code), it);
                            }
                        });
                        continue;
                    }
                    const src = (parsed.actors && typeof parsed.actors === 'object') ? parsed.actors
                        : (parsed.actorName && typeof parsed.actorName === 'object') ? parsed.actorName
                            : (!parsed.items && !parsed.extSites && !parsed.noDataActors && !parsed.ignoredActors && !parsed.favoriteActors && !parsed.userEditedItems ? parsed : {});
                    for (const [k, v] of Object.entries(src)) {
                        if (!v || typeof v !== 'object') continue;
                        const jName = String(v.jName || k || '').trim();
                        if (!jName) continue;
                        if (v.notFound) { merged.noData.add(jName); continue; }
                        const kName = String(v.kName || '').trim();
                        const eName = String(v.eName || '').trim();
                        const repName = String(v.repName || '').trim();
                        if ((!kName || kName === jName) && !eName && !repName) continue;
                        merged.actors[jName] = { jName, kName: kName || jName, eName, repName, updatedAt: v.updatedAt || Date.now() };
                    }
                    if (Array.isArray(parsed.noDataActors)) parsed.noDataActors.forEach(n => { if (n) merged.noData.add(String(n).trim()); });
                    if (Array.isArray(parsed.ignoredActors)) parsed.ignoredActors.forEach(n => { if (n) merged.ignored.add(String(n).trim()); });
                    if (Array.isArray(parsed.favoriteActors)) parsed.favoriteActors.forEach(n => { const clean = String(n || '').trim(); if (clean) merged.favorites.add(clean); });
                    if (Array.isArray(parsed.extSites)) merged.sites.push(...parsed.extSites);
                    if (parsed.actorCounts && typeof parsed.actorCounts === 'object') Object.assign(merged.counts, parsed.actorCounts);
                    if (Array.isArray(parsed.wantCodes)) parsed.wantCodes.forEach(c => { if (c) merged.want.add(LtxUtil.normalizeCode(c)); });
                    if (Array.isArray(parsed.userEditedItems)) {
                        parsed.userEditedItems.forEach(it => { if (it && it.code) merged.userEdited.set(LtxUtil.normalizeCode(it.code), it); });
                    }
                    if (parsed.type === 'ltx-user-edited-items-v1' && Array.isArray(parsed.items)) {
                        parsed.items.forEach(it => { if (it && it.code) merged.userEdited.set(LtxUtil.normalizeCode(it.code), it); });
                    } else if (Array.isArray(parsed.items)) {
                        parsed.items.forEach(it => { if (it && it.code) merged.items.set(LtxUtil.normalizeCode(it.code), it); });
                    }
                }

                const actorLen = Object.keys(merged.actors).length;
                const countLen = Object.keys(merged.counts).length;

                LtxUI.openChecklistModal({
                    title: '캐시 및 설정 선택 복원',
                    description: '백업 파일에서 감지된 항목 중 복원할 항목을 선택하세요.',
                    confirmLabel: '선택 항목 복원 실행',
                    items: [
                        { id: 'actors', label: '배우 캐시', countText: `${actorLen}명`, checked: actorLen > 0, disabled: actorLen === 0 },
                        { id: 'nodata', label: '알수없는 배우', countText: `${merged.noData.size}명`, checked: merged.noData.size > 0, disabled: merged.noData.size === 0 },
                        { id: 'ignored', label: '무시된 배우', countText: `${merged.ignored.size}명`, checked: merged.ignored.size > 0, disabled: merged.ignored.size === 0 },
                        { id: 'favorites', label: '즐겨찾기 배우 캐시', countText: `${merged.favorites.size}명`, checked: merged.favorites.size > 0, disabled: merged.favorites.size === 0 },
                        { id: 'extsites', label: '외부 검색 사이트(extLink)', countText: `${merged.sites.length}개`, checked: merged.sites.length > 0, disabled: merged.sites.length === 0 },
                        { id: 'counts', label: '배우별 작품 수 캐시', countText: `${countLen}명`, checked: countLen > 0, disabled: countLen === 0 },
                        { id: 'want', label: '보고 싶음 목록 (찜)', countText: `${merged.want.size}편`, checked: merged.want.size > 0, disabled: merged.want.size === 0 },
                        { id: 'userEdited', label: '누락 수정 데이터', countText: `${merged.userEdited.size}편`, checked: merged.userEdited.size > 0, disabled: merged.userEdited.size === 0 },
                        { id: 'items', label: 'IndexedDB 누적 작품 카탈로그', countText: `${merged.items.size}편`, checked: merged.items.size > 0, disabled: merged.items.size === 0 }
                    ],
                    async onConfirm(sel) {
                        if (sel.has('actors')) {
                            for (const [j, v] of Object.entries(merged.actors)) {
                                actorCache.set(j, { ...actorCache.get(j), ...v, updatedAt: Date.now() });
                                noDataCache.delete(j);
                                ignoredCache.delete(j);
                            }
                            saveActorCache(); saveNoDataCache(); saveIgnoredCache();
                        }
                        if (sel.has('nodata')) {
                            for (const n of merged.noData) if (!actorCache.has(n) && !ignoredCache.has(n)) noDataCache.add(n);
                            saveNoDataCache();
                        }
                        if (sel.has('ignored')) {
                            for (const n of merged.ignored) if (!actorCache.has(n)) { ignoredCache.add(n); noDataCache.delete(n); }
                            saveIgnoredCache(); saveNoDataCache();
                        }
                        if (sel.has('favorites')) {
                            setFavoriteJNames(new Set([...favoriteJNames, ...merged.favorites]));
                        }
                        if (sel.has('extsites')) LtxCard.mergeExtSites(merged.sites);
                        if (sel.has('counts')) {
                            for (const [k, v] of Object.entries(merged.counts)) if (k && Number.isFinite(Number(v))) actorCountsMap.set(k, Number(v));
                            saveActorCountsMap();
                        }
                        if (sel.has('want')) LtxCard.mergeWantCodes(merged.want);
                        if (sel.has('items')) {
                            for (const [code, item] of merged.items.entries()) {
                                const m = { ...(LtxIDB.items.get(code) || {}), ...item, code };
                                LtxIDB.items.set(code, m);
                                LtxIDB.queueUpsert(m);
                            }
                        }
                        if (sel.has('userEdited')) {
                            await LtxIDB.importUserEditedItems(Array.from(merged.userEdited.values()));
                            if (typeof LtxCard !== 'undefined') {
                                LtxCard.refreshUserPatchedCards?.();
                                LtxCard.injectAliasActorCards?.(typeof LtxModal !== 'undefined' ? LtxModal.openListPickerModal : undefined, notifyFn);
                                LtxCard.syncActorPanelUserActors?.();
                            }
                            if (typeof updateMainButtonCounter === 'function') updateMainButtonCounter();
                        }
                        refreshAllDomActorSpans();
                        refreshAllTagNames();
                        LtxUI.closeActiveModal();
                        if (notifyFn) notifyFn('선택 복원 완료');
                    }
                });
            } catch (err) {
                alert(`백업 파일 분석 오류: ${err.message}`);
            }
        });
    }

    function openSelectiveResetModal(notifyFn) {
        const executeReset = async (targets) => {
            if (targets.has('actors')) {
                LtxUtil.store.remove(ACTOR_CACHE_KEY);
                actorCache.clear();
                document.querySelectorAll(ACTOR_SPAN_SELECTOR).forEach(s => {
                    const orig = extractOriginalJNameFromSpan(s);
                    if (orig) restoreOriginalActorSpans(orig);
                });
            }
            if (targets.has('nodata')) { LtxUtil.store.remove(NODATA_CACHE_KEY); noDataCache.clear(); }
            if (targets.has('ignored')) { LtxUtil.store.remove(IGNORED_CACHE_KEY); ignoredCache.clear(); }
            if (targets.has('counts')) { LtxUtil.store.remove(ACTOR_NAV_COUNT_CACHE_KEY); actorCountsMap.clear(); }
            if (targets.has('favorites')) { LtxUtil.store.remove(FAVORITE_ACTORS_CACHE_KEY); favoriteJNames.clear(); try { localStorage.removeItem(NATIVE_FAV_KEY); } catch (_) { } }
            if (targets.has('extsites')) LtxCard.resetExtSites();
            if (targets.has('want')) LtxCard.resetExtraWant();
            if (targets.has('idb')) await LtxIDB.clearAll().catch(() => { });
            if (targets.size === 8) {
                LtxUtil.store.remove(SEARCH_INSERT_MODE_KEY);
                pendingQueue.length = 0;
                queuedSet.clear();
                updateQueueIndicator();
            }
            refreshAllTagNames();
            updateStatsUI();
            LtxUI.closeActiveModal();
            if (notifyFn) notifyFn('초기화 완료');
        };

        LtxUI.openChecklistModal({
            title: '저장소 데이터 초기화',
            description: '초기화할 항목을 선택하거나 하단의 <strong>전체 초기화</strong>를 실행하세요.',
            confirmLabel: '선택 항목만 초기화',
            confirmVariant: 'warning',
            leftAction: {
                label: '전체 초기화',
                async onClick() {
                    if (confirm('저장된 모든 로컬저장소 및 IndexedDB 데이터를 완전히 초기화하시겠습니까?')) {
                        await executeReset(new Set(['actors', 'nodata', 'ignored', 'counts', 'favorites', 'extsites', 'want', 'idb']));
                    }
                }
            },
            items: [
                { id: 'actors', label: '저장된 배우', countText: `${actorCache.size}명`, checked: false },
                { id: 'nodata', label: '알수없는 배우', countText: `${noDataCache.size}명`, checked: false },
                { id: 'ignored', label: '무시된 배우', countText: `${ignoredCache.size}명`, checked: false },
                { id: 'counts', label: '배우별 작품 수', countText: `${actorCountsMap.size}명`, checked: false },
                { id: 'favorites', label: '즐겨찾기 배우', countText: `${favoriteJNames.size}명`, checked: false },
                { id: 'extsites', label: '외부 검색 사이트', countText: `${LtxCard.getExtSites().length}개`, checked: false },
                { id: 'want', label: '보고 싶음 목록 보조 데이터', countText: `${LtxCard.getExtraWantSet().size}편`, checked: false },
                { id: 'idb', label: '모든 작품 데이터', countText: `${LtxIDB.items.size}편`, checked: false }
            ],
            async onConfirm(sel) {
                if (sel.size === 0) { alert('초기화할 항목을 하나 이상 체크해 주세요.'); return; }
                if (confirm(`선택한 ${sel.size}개 항목을 정말 초기화하시겠습니까?`)) await executeReset(sel);
            }
        });
    }

    /* ------------------------------------------------------------------ *
     * 모듈 초기화 시 큐 배지 토글 및 즐겨찾기 인터셉트 바인딩             *
     * ------------------------------------------------------------------ */
    bindQueueBadgeToggle();
    installFavoriteStarIntercept();

    return {
        actorCache,
        noDataCache,
        ignoredCache,
        actorCountsMap,
        favoriteJNames,
        ACTOR_SPAN_SELECTOR,
        getSearchInsertMode,
        setSearchInsertMode,
        formatRepBadgeLabel,
        saveActorCache,
        saveNoDataCache,
        saveIgnoredCache,
        syncActorCountsFromApi,
        updateStatsUI,
        updateQueueIndicator,
        refreshAllDomActorSpans,
        refreshAllTagNames,
        syncFavoriteActorsFromPanel,
        ensureActorPanelObserver,
        toggleFavoriteJName,
        unionFavoriteJNames,
        renameActor,
        renderLocalFavoriteRows,
        highlightPanelFavoriteNames,
        syncFavoriteButtons,
        resolveFavActorJName,
        enqueueLookup,
        bindActorSpan,
        batchLookupUnfetched,
        parseActorToken,
        formatActorForCsv,
        importFromCsv,
        openSelectiveBackupModal,
        openSelectiveRestoreModal,
        openSelectiveResetModal,
        getQueuePaused,
        toggleQueuePause,
        getSiteById,
        getSortedSites,
        SEARCH_SITES
    };
})();
