/* ==========================================================================
 * MODULE 1: 공용 유틸리티(LtxUtil), 선언형 모달 빌더(LtxUI), IndexedDB 및 CSV/JSON
 * ========================================================================== */
const LtxUtil = (() => {
    const CHOSUNG_LIST = [
        'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ',
        'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'
    ];
    const CHOSUNG_SET = new Set(CHOSUNG_LIST);

    function extractChosung(str) {
        if (!str) return '';
        let result = '';
        for (let i = 0; i < str.length; i++) {
            const code = str.charCodeAt(i);
            if (code >= 0xAC00 && code <= 0xD7A3) {
                const idx = Math.floor((code - 0xAC00) / 588);
                result += CHOSUNG_LIST[idx] || '';
            } else {
                result += str[i];
            }
        }
        return result;
    }

    function isChosungQuery(query) {
        const compact = String(query || '').replace(/\s+/g, '');
        if (!compact) return false;
        let hasChosung = false;
        for (let i = 0; i < compact.length; i++) {
            const ch = compact[i];
            if (CHOSUNG_SET.has(ch)) {
                hasChosung = true;
            } else if (!/[0-9a-zA-Z]/.test(ch)) {
                return false;
            }
        }
        return hasChosung;
    }

    function matchStringOrChosung(targetText, queryLower, queryCompact, useChosung) {
        if (!targetText) return 0;
        const tLower = targetText.toLowerCase();
        const tCompact = tLower.replace(/\s+/g, '');

        if (tLower === queryLower || tCompact === queryCompact) return 100;
        if (tLower.startsWith(queryLower) || tCompact.startsWith(queryCompact)) return 75;
        if (tLower.includes(queryLower) || tCompact.includes(queryCompact)) return 50;

        if (useChosung) {
            const cho = extractChosung(targetText).toLowerCase();
            const choCompact = cho.replace(/\s+/g, '');
            if (choCompact === queryCompact) return 90;
            if (choCompact.startsWith(queryCompact)) return 65;
            if (choCompact.includes(queryCompact)) return 45;
        }
        return 0;
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function normalizeCode(raw) {
        return String(raw || '').trim().toUpperCase();
    }

    const store = {
        get(key, fallback = null) {
            try {
                const raw = localStorage.getItem(key);
                return raw !== null ? JSON.parse(raw) : fallback;
            } catch (e) {
                return fallback;
            }
        },
        set(key, val) {
            try {
                localStorage.setItem(key, JSON.stringify(val));
            } catch (e) {
                console.warn(`[LTX-Store] ${key} 저장 실패:`, e);
            }
        },
        remove(key) {
            try {
                localStorage.removeItem(key);
            } catch (e) { }
        }
    };

    async function copyText(text) {
        const str = String(text ?? '');
        if (!str) return false;
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(str);
                return true;
            }
        } catch (e) { }

        const ta = document.createElement('textarea');
        ta.value = str;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try {
            ok = document.execCommand('copy');
        } catch (e) { }
        ta.remove();
        return ok;
    }

    function triggerBlobDownload(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function downloadJson(data, filename) {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
        triggerBlobDownload(blob, filename);
    }

    function selectLocalFiles(acceptExt, onFilesSelected) {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.accept = acceptExt;
        input.style.display = 'none';
        document.body.appendChild(input);

        input.addEventListener('change', async () => {
            const files = Array.from(input.files || []);
            input.remove();
            if (files.length === 0) return;
            await onFilesSelected(files);
        });

        input.click();
    }

    let serverGenres = null;
    function setServerGenres(raw) {
        if (!raw) return;
        serverGenres = raw;
    }
    function getServerGenres() {
        return serverGenres;
    }

    /**
     * KST(UTC+9) 기준 yyyy-mm-dd-hh-mm-ss 형식의 날짜 문자열 반환
     */
    function formatKstDate() {
        const now = new Date();
        const kstOffsetMs = 9 * 60 * 60 * 1000;
        const kst = new Date(now.getTime() + kstOffsetMs);
        return kst.toISOString().slice(0, 19).replace(/[:T]/g, '-');
    }

    return {
        extractChosung,
        isChosungQuery,
        matchStringOrChosung,
        escapeHtml,
        normalizeCode,
        store,
        copyText,
        triggerBlobDownload,
        downloadJson,
        selectLocalFiles,
        setServerGenres,
        getServerGenres,
        formatKstDate
    };
})();

/* ==========================================================================
 * 공용 모달 매니저 & 선언형 체크리스트 빌더 (LtxUI)
 * ========================================================================== */
const LtxUI = (() => {
    let isModalOpen = false;
    let refreshActorModalIfOpen = null;

    function closeActiveModal() {
        refreshActorModalIfOpen = null;
        isModalOpen = false;
        const existing = document.getElementById('ltx-modal-backdrop');
        if (existing) {
            existing.style.display = 'none';
            existing.innerHTML = '';
            existing.remove();
        }
    }

    function createModal({ title, badgeHtml = '', narrow = false, fixedHeight = false, innerHtml = '' }) {
        closeActiveModal();
        isModalOpen = true;

        const backdrop = document.createElement('div');
        backdrop.id = 'ltx-modal-backdrop';
        backdrop.className = 'ltx-modal-backdrop';

        const modal = document.createElement('div');
        modal.className = `ltx-modal-box${narrow ? ' ltx-koen-modal' : ''}${fixedHeight ? ' ltx-modal-fixed-height' : ''}`;
        modal.innerHTML = `
            <div class="ltx-modal-header">
                <h3>${LtxUtil.escapeHtml(title)} ${badgeHtml}</h3>
                <button type="button" class="ltx-modal-close" title="닫기">&times;</button>
            </div>
            ${innerHtml}
        `;

        backdrop.appendChild(modal);
        document.body.appendChild(backdrop);
        modal.querySelector('.ltx-modal-close').addEventListener('click', closeActiveModal);

        return { backdrop, modal };
    }

    function openChecklistModal({
        title,
        description,
        items,
        confirmLabel,
        confirmVariant = 'primary',
        leftAction = null,
        onConfirm
    }) {
        const rowsHtml = items.map(it => `
            <label class="ltx-koen-item" style="cursor:${it.disabled ? 'default' : 'pointer'};">
                <span class="ltx-koen-main">
                    <input type="checkbox" class="ltx-chk-item" value="${LtxUtil.escapeHtml(it.id)}" ${it.checked && !it.disabled ? 'checked' : ''} ${it.disabled ? 'disabled' : ''} />
                    <strong>${LtxUtil.escapeHtml(it.label)}</strong>${it.sub ? ` <span style="color:#94a3b8;font-size:0.78rem;">${LtxUtil.escapeHtml(it.sub)}</span>` : ''}
                </span>
                <span class="ltx-koen-card-count">${LtxUtil.escapeHtml(it.countText)}</span>
            </label>
        `).join('');

        const leftBtnHtml = leftAction
            ? `<button type="button" class="ltx-mini-btn danger" id="ltx-chk-left-btn" style="padding:7px 12px;">${LtxUtil.escapeHtml(leftAction.label)}</button>`
            : '';

        const { modal } = createModal({
            title,
            narrow: true,
            innerHtml: `
                <div class="ltx-modal-body">
                    <div class="ltx-checklist-desc-row">
                        <p class="ltx-checklist-desc">${description}</p>
                        <button type="button" class="ltx-mini-btn" id="ltx-chk-toggle-all">전체 선택</button>
                    </div>
                    ${rowsHtml}
                    <div class="ltx-checklist-footer ${leftAction ? '' : 'right-only'}">
                        ${leftBtnHtml}
                        <div style="display:flex;gap:8px;">
                            <button type="button" class="ltx-modal-action-btn" id="ltx-chk-cancel">취소</button>
                            <button type="button" class="ltx-modal-action-btn ${confirmVariant}" id="ltx-chk-exec">${LtxUtil.escapeHtml(confirmLabel)}</button>
                        </div>
                    </div>
                </div>
            `
        });

        modal.querySelector('#ltx-chk-cancel').addEventListener('click', closeActiveModal);

        const activeCheckboxes = Array.from(modal.querySelectorAll('.ltx-chk-item:not(:disabled)'));
        const toggleAllBtn = modal.querySelector('#ltx-chk-toggle-all');

        const syncToggleLabel = () => {
            if (activeCheckboxes.length === 0) {
                toggleAllBtn.disabled = true;
                toggleAllBtn.textContent = '선택 불가';
                return;
            }
            const allChecked = activeCheckboxes.every(cb => cb.checked);
            toggleAllBtn.textContent = allChecked ? '전체 해제' : '전체 선택';
        };

        activeCheckboxes.forEach(cb => cb.addEventListener('change', syncToggleLabel));
        toggleAllBtn.addEventListener('click', () => {
            if (activeCheckboxes.length === 0) return;
            const shouldCheck = !activeCheckboxes.every(cb => cb.checked);
            activeCheckboxes.forEach(cb => { cb.checked = shouldCheck; });
            syncToggleLabel();
        });
        syncToggleLabel();

        if (leftAction) {
            modal.querySelector('#ltx-chk-left-btn').addEventListener('click', () => leftAction.onClick());
        }

        modal.querySelector('#ltx-chk-exec').addEventListener('click', () => {
            const selectedIds = activeCheckboxes.filter(cb => cb.checked).map(cb => cb.value);
            onConfirm(new Set(selectedIds));
        });
    }

    return {
        get isModalOpen() { return isModalOpen; },
        set refreshActorModal(fn) { refreshActorModalIfOpen = fn; },
        get refreshActorModal() { return refreshActorModalIfOpen; },
        closeActiveModal,
        createModal,
        openChecklistModal
    };
})();

/* ==========================================================================
 * IndexedDB 작품 카탈로그 저장소 (LtxIDB)
 * ========================================================================== */
const LtxIDB = (() => {
    const DB_NAME = 'ltx_enhancer_db';
    const DB_VERSION = 1;
    const STORE_NAME = 'items';
    const USER_EDITED_KEY = 'ltx_user_edited_items_v1';
    const EDITABLE_FIELDS = ['title', 'link', 'actors', 'cover', 'maker', 'date', 'director', 'genres', 'shot'];

    const accumulatedItems = new Map();
    const pendingUpserts = new Map();
    let dbPromise = null;
    let flushTimer = null;

    function openDB() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            if (typeof indexedDB === 'undefined') {
                reject(new Error('IndexedDB 미지원 브라우저'));
                return;
            }
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, { keyPath: 'code' });
                }
            };
            req.onsuccess = (e) => {
                const db = e.target.result;
                db.onversionchange = () => { db.close(); dbPromise = null; };
                resolve(db);
            };
            req.onerror = () => { dbPromise = null; reject(req.error); };
        });
        return dbPromise;
    }

    async function loadAll(onLoaded) {
        LtxUtil.store.remove('ltx_items_cache_v1');
        try {
            const db = await openDB();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, 'readonly');
                const req = tx.objectStore(STORE_NAME).getAll();
                req.onsuccess = () => {
                    if (Array.isArray(req.result)) {
                        for (const item of req.result) {
                            if (item && item.code) {
                                const code = String(item.code).trim();
                                if (!accumulatedItems.has(code)) accumulatedItems.set(code, item);
                            }
                        }
                    }
                    resolve();
                };
                req.onerror = () => reject(req.error);
            });
            // 사용자 직접 입력 데이터 보정 (DB에 없거나 해당 필드가 비어있으면 복원 적용)
            const userEdited = getUserEditedMap();
            for (const [code, entry] of Object.entries(userEdited)) {
                if (!entry || !code) continue;
                const prev = accumulatedItems.get(code) || { code };
                const merged = applyUserEditedFields(prev, entry);
                accumulatedItems.set(code, merged);
            }
            if (typeof onLoaded === 'function') onLoaded();
        } catch (err) {
            console.warn('[LTX-IDB] 로드 실패:', err);
        }
    }

    function queueUpsert(itemObj) {
        if (!itemObj || !itemObj.code) return;
        pendingUpserts.set(itemObj.code, itemObj);
        if (flushTimer) clearTimeout(flushTimer);
        flushTimer = setTimeout(flushUpserts, 300);
    }

    async function flushUpserts() {
        flushTimer = null;
        if (pendingUpserts.size === 0) return;
        const batch = Array.from(pendingUpserts.values());
        pendingUpserts.clear();
        try {
            const db = await openDB();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                const store = tx.objectStore(STORE_NAME);
                for (const item of batch) store.put(item);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        } catch (err) {
            for (const item of batch) {
                if (!pendingUpserts.has(item.code)) pendingUpserts.set(item.code, item);
            }
        }
    }

    async function clearAll() {
        pendingUpserts.clear();
        if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
        accumulatedItems.clear();
        const db = await openDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const req = tx.objectStore(STORE_NAME).clear();
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }

    // 저장된 맵 전체를 매 호출마다 JSON.parse 하면 카드별 조회가 O(카드수×맵크기)가 되므로 캐시한다.
    let cachedUserEditedMap = null;
    let cachedUserEditedNormIndex = null;

    function getUserEditedMap() {
        if (cachedUserEditedMap) return cachedUserEditedMap;
        const raw = LtxUtil.store.get(USER_EDITED_KEY, {});
        cachedUserEditedMap = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
        cachedUserEditedNormIndex = null;
        return cachedUserEditedMap;
    }

    function saveUserEditedMap(mapObj) {
        cachedUserEditedMap = mapObj || {};
        cachedUserEditedNormIndex = null;
        LtxUtil.store.set(USER_EDITED_KEY, cachedUserEditedMap);
    }

    function applyUserEditedFields(targetItem, entry) {
        const next = { ...targetItem, code: entry.code || targetItem.code };
        const fields = Array.isArray(entry.editedFields) && entry.editedFields.length
            ? entry.editedFields
            : EDITABLE_FIELDS;
        for (const f of fields) {
            if (f === 'actors' || f === 'genres') {
                if (Array.isArray(entry[f]) && entry[f].length > 0) {
                    next[f] = entry[f].slice();
                }
            } else if (typeof entry[f] === 'string' && entry[f].trim()) {
                next[f] = entry[f].trim();
            }
        }
        return next;
    }

    function saveUserEditedItem(code, itemObj, editedFields = []) {
        const normCode = String(code || '').trim();
        if (!normCode || !itemObj) return null;
        const map = getUserEditedMap();
        const prev = map[normCode] || {};
        const mergedFields = Array.from(new Set([
            ...(Array.isArray(prev.editedFields) ? prev.editedFields : []),
            ...(Array.isArray(editedFields) ? editedFields : [])
        ])).filter(f => EDITABLE_FIELDS.includes(f));

        const record = {
            code: normCode,
            editedFields: mergedFields.length ? mergedFields : EDITABLE_FIELDS.filter(f => {
                if (f === 'actors' || f === 'genres') return Array.isArray(itemObj[f]) && itemObj[f].length > 0;
                return typeof itemObj[f] === 'string' && itemObj[f].trim() !== '';
            }),
            updatedAt: Date.now()
        };
        for (const f of record.editedFields) {
            if (f === 'actors' || f === 'genres') {
                record[f] = Array.isArray(itemObj[f]) ? itemObj[f].filter(Boolean) : [];
            } else {
                record[f] = typeof itemObj[f] === 'string' ? itemObj[f].trim() : '';
            }
        }
        map[normCode] = record;
        saveUserEditedMap(map);
        return record;
    }

    function removeUserEditedCodes(codesArray) {
        if (!Array.isArray(codesArray) || codesArray.length === 0) return;
        const map = getUserEditedMap();
        let changed = false;
        for (const c of codesArray) {
            if (Object.prototype.hasOwnProperty.call(map, c)) {
                delete map[c];
                changed = true;
            }
        }
        if (changed) saveUserEditedMap(map);
    }

    function exportUserEditedPayload() {
        const map = getUserEditedMap();
        const items = Object.values(map).filter(it => it && it.code);
        return {
            type: 'ltx-user-edited-items-v1',
            exportedAt: new Date().toISOString(),
            count: items.length,
            items
        };
    }

    async function importUserEditedItems(rawItems) {
        if (!Array.isArray(rawItems)) return 0;
        const map = getUserEditedMap();
        let count = 0;
        for (const raw of rawItems) {
            if (!raw || typeof raw !== 'object' || !raw.code) continue;
            const code = String(raw.code).trim();
            if (!code) continue;

            const fields = Array.isArray(raw.editedFields) && raw.editedFields.length
                ? raw.editedFields.filter(f => EDITABLE_FIELDS.includes(f))
                : EDITABLE_FIELDS.filter(f => {
                    if (f === 'actors' || f === 'genres') return Array.isArray(raw[f]) && raw[f].length > 0;
                    return typeof raw[f] === 'string' && raw[f].trim() !== '';
                });
            if (fields.length === 0) continue;

            const prevEntry = map[code] || {};
            const mergedFields = Array.from(new Set([
                ...(Array.isArray(prevEntry.editedFields) ? prevEntry.editedFields : []),
                ...fields
            ]));

            const entry = {
                ...prevEntry,
                code,
                editedFields: mergedFields,
                updatedAt: raw.updatedAt || Date.now()
            };
            for (const f of fields) {
                if (f === 'actors' || f === 'genres') {
                    entry[f] = Array.isArray(raw[f])
                        ? raw[f].map(a => String(a || '').trim()).filter(Boolean)
                        : [];
                } else if (typeof raw[f] === 'string') {
                    entry[f] = raw[f].trim();
                }
            }
            map[code] = entry;

            const prevItem = accumulatedItems.get(code) || { code };
            const mergedItem = applyUserEditedFields(prevItem, entry);
            accumulatedItems.set(code, mergedItem);
            queueUpsert(mergedItem);
            count++;
        }
        if (count > 0) {
            saveUserEditedMap(map);
            await flushUpserts();
        }
        return count;
    }

    async function deleteCodes(codesArray) {
        if (!Array.isArray(codesArray) || codesArray.length === 0) return;
        for (const c of codesArray) {
            accumulatedItems.delete(c);
            pendingUpserts.delete(c);
        }
        removeUserEditedCodes(codesArray);
        const db = await openDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            for (const c of codesArray) store.delete(c);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    }

    window.addEventListener('pagehide', () => {
        if (pendingUpserts.size > 0) flushUpserts();
    });

    /**
     * link, actors, cover 중 하나라도 누락된 작품 수 반환 (audit 모달의 all_missing 로직과 동일)
     */
    function getUserEditedEntryFor(code) {
        const map = getUserEditedMap();
        const rawTrim = String(code || '').trim();
        if (!rawTrim) return null;
        if (map[rawTrim]) return map[rawTrim];
        // 정규화 키 인덱스 (맵이 바뀔 때만 재구축) — 엔트리 없는 카드도 전수 스캔하지 않는다.
        if (!cachedUserEditedNormIndex) {
            cachedUserEditedNormIndex = new Map();
            for (const [k, v] of Object.entries(map)) {
                const nk = LtxUtil.normalizeCode(k);
                if (nk && !cachedUserEditedNormIndex.has(nk)) cachedUserEditedNormIndex.set(nk, v);
            }
        }
        return cachedUserEditedNormIndex.get(LtxUtil.normalizeCode(rawTrim)) || null;
    }

    function applyUserEditedToItem(item) {
        if (!item || !item.code) return item;
        const entry = getUserEditedEntryFor(item.code);
        if (!entry) return item;
        return applyUserEditedFields(item, entry);
    }

    function getMissingDataCount() {
        let count = 0;
        for (const item of accumulatedItems.values()) {
            if (!item?.code) continue;
            const ml = !item.link || !String(item.link).trim();
            const ma = !Array.isArray(item.actors) || item.actors.length === 0;
            const mc = !item.cover || !String(item.cover).trim();
            if (ml || ma || mc) count++;
        }
        return count;
    }

    return {
        items: accumulatedItems,
        loadAll,
        queueUpsert,
        flushUpserts,
        clearAll,
        deleteCodes,
        getUserEditedMap,
        saveUserEditedItem,
        removeUserEditedCodes,
        exportUserEditedPayload,
        importUserEditedItems,
        getUserEditedEntryFor,
        applyUserEditedToItem,
        getMissingDataCount
    };
})();