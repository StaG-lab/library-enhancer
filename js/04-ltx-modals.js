/* ==========================================================================
 * MODULE 4: 통합 관리 모달 5종 UI (LtxModal)
 *   - openActorManagerModal (저장된 배우 / 알수없는 배우 / 무시된 배우)
 *   - openExtSitesManagerModal (외부 검색 사이트 관리)
 *   - openIdbAuditModal (IndexedDB 누락 데이터 점검/정리)
 *   - openActorKoEnSearchModal (한글/초성/영문 자동완성 검색)
 *   - openListPickerModal (내 리스트에 추가)
 * ========================================================================== */
const LtxModal = (() => {
    let deps = {
        parseCsvFn: null,
        notifyFn: null,
        updateMainBtnFn: null
    };

    function init(options = {}) {
        deps = { ...deps, ...options };
    }

    const popupWindows = {};
    function openSinglePopup(winName, url, w, h, e) {
        if (e && (e.ctrlKey || e.metaKey || e.shiftKey)) {
            window.open(url, '_blank', 'noopener,noreferrer');
            return;
        }
        const existing = popupWindows[winName];
        if (existing && !existing.closed) {
            try {
                existing.location.href = url;
                existing.focus();
                return;
            } catch (_) { }
        }
        const left = Math.max(0, Math.round((window.screen.width - w) / 2));
        const top = Math.max(0, Math.round((window.screen.height - h) / 2));
        const pop = window.open(url, winName, `popup=yes,width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`);
        if (pop) {
            popupWindows[winName] = pop;
            pop.focus();
        } else {
            window.open(url, '_blank', 'noopener,noreferrer');
        }
    }

    // 1. 배우 캐시 / 스킵 / 무시 3탭 통합 관리 모달
    function openActorManagerModal(defaultTab = 'cached') {
        const PAGE_SIZE = 50;
        let currentTab = defaultTab, rawQuery = '', filterRep = '', sortMode = 'name', page = 1, sliceLimit = PAGE_SIZE;
        const selected = new Set();

        const { backdrop, modal } = LtxUI.createModal({
            title: '배우 캐시 및 스킵·무시 목록 관리',
            fixedHeight: true,
            innerHtml: `
                <div class="ltx-modal-tabs">
                    <button type="button" class="ltx-modal-tab active" data-tab="cached">저장된 배우 (${LtxActor.actorCache.size})</button>
                    <button type="button" class="ltx-modal-tab" data-tab="nodata">알수없는 배우 (${LtxActor.noDataCache.size})</button>
                    <button type="button" class="ltx-modal-tab" data-tab="ignored">무시된 배우 (${LtxActor.ignoredCache.size})</button>
                </div>
                <div class="ltx-modal-toolbar">
                    <input type="text" class="ltx-modal-search" placeholder="일본어명, 한글명, 초성(ㅅㅋㅁㅊ), 영문명, 대표이름 검색…" />
                    <select class="ltx-ignored-sort-select" style="display:none;">
                        <option value="name">이름순 (가나다/A-Z)</option>
                        <option value="count-desc">작품 수 많은 순</option>
                        <option value="count-asc">작품 수 적은 순</option>
                    </select>
                    <button type="button" class="ltx-modal-action-btn ltx-modal-csv-import-btn">CSV 일괄 가져오기</button>
                    <button type="button" class="ltx-modal-action-btn primary ltx-modal-batch-btn" style="display:none;">스킵 전체 재조회</button>
                </div>
                <div class="ltx-modal-add-bar">
                    <input type="text" class="ltx-actor-input add-jname" placeholder="일본어명 (jName) *" />
                    <input type="text" class="ltx-actor-input add-kname" placeholder="한글명 (kName)" />
                    <input type="text" class="ltx-actor-input add-ename" placeholder="영문명 (eName)" />
                    <input type="text" class="ltx-actor-input add-repname" placeholder="대표 이름 (다중 명의 묶음)" />
                    <button type="button" class="ltx-modal-action-btn primary ltx-actor-add-btn">직접 등록</button>
                </div>
                <div class="ltx-batch-rep-bar">
                    <label class="ltx-select-all-wrap"><input type="checkbox" class="ltx-select-all-chk" /><span>검색결과 전체선택 (<strong class="ltx-selected-count">0</strong>명)</span></label>
                    <input type="text" class="ltx-actor-input batch-repname-input" placeholder="선택한 배우들에게 일괄 지정할 대표 이름 입력…" />
                    <button type="button" class="ltx-modal-action-btn primary ltx-batch-rep-apply-btn">대표 이름 일괄 지정</button>
                    <button type="button" class="ltx-modal-action-btn warning ltx-batch-ignore-apply-btn" style="display:none;">선택 항목 일괄 무시</button>
                    <button type="button" class="ltx-modal-action-btn primary ltx-batch-unignore-apply-btn" style="display:none;">선택 항목 일괄 무시 해제</button>
                    <button type="button" class="ltx-mini-btn ltx-batch-rep-clear-sel">선택 해제</button>
                </div>
                <div class="ltx-rep-filter-banner" style="display:none;">
                    <span>대표 이름 필터: <strong class="ltx-rep-filter-text"></strong></span>
                    <button type="button" class="ltx-mini-btn danger ltx-rep-filter-clear">필터 해제</button>
                </div>
                <div class="ltx-modal-body"></div>
                <div class="ltx-modal-footer-pagination"></div>
            `
        });

        const bodyEl = modal.querySelector('.ltx-modal-body');
        const footerEl = modal.querySelector('.ltx-modal-footer-pagination');
        const selectAllChk = modal.querySelector('.ltx-select-all-chk');
        const selCountEl = modal.querySelector('.ltx-selected-count');
        const batchRepInput = modal.querySelector('.batch-repname-input');
        const batchRepBtn = modal.querySelector('.ltx-batch-rep-apply-btn');
        const batchIgnBtn = modal.querySelector('.ltx-batch-ignore-apply-btn');
        const batchUnignBtn = modal.querySelector('.ltx-batch-unignore-apply-btn');
        const sortSelect = modal.querySelector('.ltx-ignored-sort-select');
        const batchLookupBtn = modal.querySelector('.ltx-modal-batch-btn');
        const repBanner = modal.querySelector('.ltx-rep-filter-banner');
        let filteredJNames = [];

        const extPopover = document.createElement('div');
        extPopover.className = 'ltx-nodata-ext-popover';
        extPopover.style.display = 'none';
        modal.appendChild(extPopover);
        let extPopoverAnchor = null;

        function closeExtPopover() {
            extPopover.style.display = 'none';
            extPopover.innerHTML = '';
            extPopoverAnchor = null;
        }

        function openExtPopoverForBtn(btn, jName) {
            if (extPopover.style.display !== 'none' && extPopoverAnchor === btn) {
                closeExtPopover();
                return;
            }
            extPopoverAnchor = btn;
            extPopover.innerHTML = '';

            const head = document.createElement('div');
            head.className = 'ltx-nodata-ext-head';
            head.textContent = `${jName} · extLink`;
            extPopover.appendChild(head);

            const sites = LtxCard.getExtSites();
            if (!sites.length) {
                const empty = document.createElement('div');
                empty.className = 'ltx-nodata-ext-empty';
                empty.textContent = '등록된 extLink 사이트 없음';
                extPopover.appendChild(empty);
            } else {
                const listWrap = document.createElement('div');
                listWrap.className = 'ltx-nodata-ext-list';
                for (const site of sites) {
                    const targetUrl = LtxCard.buildSearchUrl(site.urlTemplate, jName);
                    const itemBtn = document.createElement('button');
                    itemBtn.type = 'button';
                    itemBtn.className = 'ltx-nodata-ext-item';
                    itemBtn.title = `${targetUrl} (클릭: 단일 팝업 / Ctrl·휠클릭: 새 탭)`;
                    itemBtn.textContent = site.name;
                    itemBtn.addEventListener('click', (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        openSinglePopup('ltx_nodata_ext_popup', targetUrl, 960, 760, e);
                        closeExtPopover();
                    });
                    itemBtn.addEventListener('mousedown', (e) => {
                        if (e.button === 1) {
                            e.preventDefault();
                            e.stopPropagation();
                            window.open(targetUrl, '_blank', 'noopener,noreferrer');
                            closeExtPopover();
                        }
                    });
                    itemBtn.addEventListener('auxclick', (e) => {
                        if (e.button === 1) { e.preventDefault(); e.stopPropagation(); }
                    });
                    listWrap.appendChild(itemBtn);
                }
                extPopover.appendChild(listWrap);
            }

            extPopover.style.visibility = 'hidden';
            extPopover.style.display = 'block';
            const rect = btn.getBoundingClientRect();
            const popW = extPopover.offsetWidth || 200;
            const popH = extPopover.offsetHeight || 160;
            let top = rect.bottom + 4;
            if (top + popH > window.innerHeight - 12) {
                top = Math.max(8, rect.top - popH - 4);
            }
            const left = Math.max(8, Math.min(rect.left, window.innerWidth - popW - 12));
            extPopover.style.left = `${left}px`;
            extPopover.style.top = `${top}px`;
            extPopover.style.visibility = 'visible';
        }

        modal.addEventListener('click', (e) => {
            if (extPopover.style.display !== 'none' && !extPopover.contains(e.target) && !e.target.closest('.ltx-avbase-link-btn')) {
                closeExtPopover();
            }
        });
        bodyEl.addEventListener('scroll', closeExtPopover, { passive: true });

        const resetPage = () => { page = 1; sliceLimit = PAGE_SIZE; bodyEl.scrollTop = 0; };
        const toggleRepFilter = (rep) => { filterRep = (filterRep === rep) ? '' : rep; resetPage(); renderList(); };
        const updateSelUI = () => {
            selCountEl.textContent = String(selected.size);
            const checked = filteredJNames.filter(n => selected.has(n)).length;
            selectAllChk.checked = filteredJNames.length > 0 && checked === filteredJNames.length;
            selectAllChk.indeterminate = checked > 0 && checked < filteredJNames.length;
        };

        selectAllChk.addEventListener('change', () => {
            filteredJNames.forEach(n => selectAllChk.checked ? selected.add(n) : selected.delete(n));
            bodyEl.querySelectorAll('.ltx-row-select-chk').forEach(c => { c.checked = selected.has(c.dataset.jname); });
            updateSelUI();
        });

        modal.querySelector('.ltx-batch-rep-clear-sel').addEventListener('click', () => {
            selected.clear();
            bodyEl.querySelectorAll('.ltx-row-select-chk').forEach(c => { c.checked = false; });
            updateSelUI();
        });

        batchRepBtn.addEventListener('click', () => {
            const rep = batchRepInput.value.trim();
            if (!selected.size || !rep) { alert('선택된 배우와 대표 이름을 확인해 주세요.'); return; }
            for (const j of selected) {
                const ex = LtxActor.actorCache.get(j);
                LtxActor.actorCache.set(j, { jName: j, kName: ex?.kName || j, eName: ex?.eName || '', repName: rep, updatedAt: Date.now() });
                LtxActor.noDataCache.delete(j);
                LtxActor.ignoredCache.delete(j);
            }
            LtxActor.saveActorCache();
            LtxActor.saveNoDataCache();
            LtxActor.saveIgnoredCache();
            LtxActor.refreshAllDomActorSpans();
            selected.clear();
            batchRepInput.value = '';
            renderList();
        });

        batchIgnBtn.addEventListener('click', () => {
            if (!selected.size) return;
            for (const j of selected) if (LtxActor.noDataCache.delete(j)) LtxActor.ignoredCache.add(j);
            LtxActor.saveNoDataCache();
            LtxActor.saveIgnoredCache();
            selected.clear();
            renderList();
        });

        batchUnignBtn.addEventListener('click', () => {
            if (!selected.size) return;
            for (const j of selected) if (LtxActor.ignoredCache.delete(j)) LtxActor.noDataCache.add(j);
            LtxActor.saveIgnoredCache();
            LtxActor.saveNoDataCache();
            selected.clear();
            renderList();
        });

        modal.querySelectorAll('.ltx-modal-tab').forEach(btn => {
            btn.addEventListener('click', () => {
                currentTab = btn.dataset.tab;
                if (currentTab !== 'cached') filterRep = '';
                selected.clear();
                resetPage();
                modal.querySelectorAll('.ltx-modal-tab').forEach(b => b.classList.toggle('active', b === btn));
                batchLookupBtn.style.display = currentTab === 'nodata' ? 'inline-flex' : 'none';
                sortSelect.style.display = currentTab === 'ignored' ? 'inline-block' : 'none';
                batchRepInput.style.display = currentTab === 'cached' ? '' : 'none';
                batchRepBtn.style.display = currentTab === 'cached' ? 'inline-flex' : 'none';
                batchIgnBtn.style.display = currentTab === 'nodata' ? 'inline-flex' : 'none';
                batchUnignBtn.style.display = currentTab === 'ignored' ? 'inline-flex' : 'none';
                renderList();
            });
        });

        modal.querySelector('.ltx-modal-search').addEventListener('input', (e) => { rawQuery = e.target.value.trim(); resetPage(); renderList(); });
        sortSelect.addEventListener('change', () => { sortMode = sortSelect.value; resetPage(); renderList(); });
        modal.querySelector('.ltx-rep-filter-clear').addEventListener('click', () => { filterRep = ''; resetPage(); renderList(); });
        modal.querySelector('.ltx-modal-csv-import-btn').addEventListener('click', () => {
            if (deps.parseCsvFn) {
                LtxActor.importFromCsv(deps.parseCsvFn, deps.notifyFn, () => { resetPage(); renderList(); });
            }
        });
        batchLookupBtn.addEventListener('click', () => { LtxActor.batchLookupUnfetched(deps.notifyFn); renderList(); });

        modal.querySelector('.ltx-actor-add-btn').addEventListener('click', () => {
            const jName = modal.querySelector('.add-jname').value.trim();
            const kName = modal.querySelector('.add-kname').value.trim();
            const eName = modal.querySelector('.add-ename').value.trim();
            const repName = modal.querySelector('.add-repname').value.trim();
            if (!jName || (!kName && !eName && !repName)) { alert('일본어명과 최소 한 개 이상의 이름을 입력하세요.'); return; }
            LtxActor.actorCache.set(jName, { jName, kName: kName || jName, eName, repName, updatedAt: Date.now() });
            LtxActor.noDataCache.delete(jName);
            LtxActor.ignoredCache.delete(jName);
            LtxActor.saveActorCache();
            LtxActor.saveNoDataCache();
            LtxActor.saveIgnoredCache();
            LtxActor.refreshAllDomActorSpans(jName);
            ['.add-jname', '.add-kname', '.add-ename', '.add-repname'].forEach(s => { modal.querySelector(s).value = ''; });
            resetPage();
            renderList();
        });

        function renderPagination(total, start, end) {
            footerEl.innerHTML = '';
            if (total === 0) { footerEl.style.display = 'none'; return; }
            footerEl.style.display = 'flex';
            const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
            footerEl.innerHTML = `<span class="ltx-page-info">전체 ${total}명 중 ${start + 1}~${end}명 (${page}/${totalPages}p)</span><div class="ltx-page-controls"><button type="button" class="ltx-mini-btn pg-prev" ${page <= 1 ? 'disabled' : ''}>◀ 이전</button><button type="button" class="ltx-mini-btn save pg-more" ${total - end <= 0 ? 'disabled' : ''}>+${Math.min(PAGE_SIZE, total - end)}명 더 보기</button><button type="button" class="ltx-mini-btn pg-next" ${end >= total ? 'disabled' : ''}>다음 ▶</button></div>`;
            footerEl.querySelector('.pg-prev').addEventListener('click', () => { page--; sliceLimit = PAGE_SIZE; bodyEl.scrollTop = 0; renderList(); });
            footerEl.querySelector('.pg-more').addEventListener('click', () => { sliceLimit += PAGE_SIZE; renderList(); });
            footerEl.querySelector('.pg-next').addEventListener('click', () => { page++; sliceLimit = PAGE_SIZE; bodyEl.scrollTop = 0; renderList(); });
        }

        function renderList() {
            closeExtPopover();
            modal.querySelector('[data-tab="cached"]').textContent = `저장된 배우 (${LtxActor.actorCache.size})`;
            modal.querySelector('[data-tab="nodata"]').textContent = `알수없는 배우 (${LtxActor.noDataCache.size})`;
            modal.querySelector('[data-tab="ignored"]').textContent = `무시된 배우 (${LtxActor.ignoredCache.size})`;
            repBanner.style.display = (filterRep && currentTab === 'cached') ? 'flex' : 'none';
            if (filterRep) modal.querySelector('.ltx-rep-filter-text').textContent = filterRep;

            const qL = rawQuery.toLowerCase(), qC = qL.replace(/\s+/g, ''), useCho = LtxUtil.isChosungQuery(rawQuery);
            bodyEl.innerHTML = '';

            if (currentTab === 'cached') {
                const all = Array.from(LtxActor.actorCache.values());
                const list = all.filter(it => {
                    if (filterRep && (it.repName || '').trim() !== filterRep) return false;
                    if (!rawQuery) return true;
                    return Math.max(
                        LtxUtil.matchStringOrChosung(it.kName, qL, qC, useCho),
                        LtxUtil.matchStringOrChosung(it.eName, qL, qC, false),
                        LtxUtil.matchStringOrChosung(it.jName, qL, qC, false),
                        LtxUtil.matchStringOrChosung(it.repName, qL, qC, useCho)
                    ) > 0;
                }).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

                filteredJNames = list.map(it => it.jName);
                if (!list.length) { bodyEl.innerHTML = `<div class="ltx-modal-empty">일치하는 배우가 없습니다.</div>`; updateSelUI(); renderPagination(0, 0, 0); return; }

                const start = (page - 1) * PAGE_SIZE, end = Math.min(list.length, start + sliceLimit);
                const frag = document.createDocumentFragment();
                for (const item of list.slice(start, end)) {
                    const row = document.createElement('div');
                    row.className = 'ltx-actor-row';
                    const rep = (item.repName || '').trim();
                    row.innerHTML = `
                        <input type="checkbox" class="ltx-row-select-chk" data-jname="${LtxUtil.escapeHtml(item.jName)}" ${selected.has(item.jName) ? 'checked' : ''} />
                        <div class="ltx-actor-name-cell">
                            <input type="text" class="ltx-actor-input jname" value="${LtxUtil.escapeHtml(item.jName)}" title="일본어 이름 (수정 가능)" placeholder="일본어명 (jName)" />
                            ${rep ? `<button type="button" class="ltx-actor-rep-tag">↳ ${LtxUtil.escapeHtml(rep)}</button>` : ''}
                        </div>
                        <input type="text" class="ltx-actor-input kname" value="${LtxUtil.escapeHtml(item.kName || '')}" placeholder="한글명" />
                        <input type="text" class="ltx-actor-input ename" value="${LtxUtil.escapeHtml(item.eName || '')}" placeholder="영문명" />
                        <input type="text" class="ltx-actor-input repname" value="${LtxUtil.escapeHtml(item.repName || '')}" placeholder="대표 이름" />
                        <div class="ltx-row-actions">
                            <button type="button" class="ltx-mini-btn save">저장</button>
                            <button type="button" class="ltx-mini-btn refetch">재조회</button>
                            <button type="button" class="ltx-mini-btn danger">삭제</button>
                        </div>
                    `;
                    row.querySelector('.ltx-row-select-chk').addEventListener('change', (e) => { e.target.checked ? selected.add(item.jName) : selected.delete(item.jName); updateSelUI(); });
                    const repBtn = row.querySelector('.ltx-actor-rep-tag');
                    if (repBtn) { const tRep = rep; repBtn.addEventListener('click', () => toggleRepFilter(tRep)); }
                    row.querySelector('.save').addEventListener('click', () => {
                        const newJ = row.querySelector('.jname').value.trim();
                        if (!newJ) { alert('일본어명을 입력해 주세요.'); return; }
                        if (newJ !== item.jName) {
                            if (LtxActor.actorCache.has(newJ)) { alert('이미 존재하는 일본어 이름입니다.'); return; }
                            if (!LtxActor.renameActor(item.jName, newJ)) { alert('일본어 이름 변경에 실패했습니다.'); return; }
                            selected.delete(item.jName);
                            selected.add(newJ);
                            item.jName = newJ;
                        }
                        const k = row.querySelector('.kname').value.trim(), en = row.querySelector('.ename').value.trim(), r = row.querySelector('.repname').value.trim();
                        LtxActor.actorCache.set(item.jName, { jName: item.jName, kName: k || item.jName, eName: en, repName: r, updatedAt: Date.now() });
                        LtxActor.saveActorCache();
                        LtxActor.refreshAllDomActorSpans(item.jName);
                        renderList();
                    });
                    row.querySelector('.refetch').addEventListener('click', () => { LtxActor.actorCache.delete(item.jName); LtxActor.saveActorCache(); LtxActor.enqueueLookup(item.jName, true); renderList(); });
                    row.querySelector('.danger').addEventListener('click', () => { LtxActor.actorCache.delete(item.jName); LtxActor.saveActorCache(); renderList(); });
                    frag.appendChild(row);
                }
                bodyEl.appendChild(frag);
                updateSelUI();
                renderPagination(list.length, start, end);
            } else if (currentTab === 'nodata') {
                const list = Array.from(LtxActor.noDataCache).filter(n => !rawQuery || LtxUtil.matchStringOrChosung(n, qL, qC, useCho) > 0).sort();
                filteredJNames = list;
                if (!list.length) {
                    bodyEl.innerHTML = `<div class="ltx-modal-empty">알수없는 배우 목록이 비어 있습니다.</div>`;
                    updateSelUI();
                    renderPagination(0, 0, 0);
                    return;
                }
                const start = (page - 1) * PAGE_SIZE, end = Math.min(list.length, start + sliceLimit);
                const frag = document.createDocumentFragment();
                for (const jName of list.slice(start, end)) {
                    const row = document.createElement('div');
                    row.className = 'ltx-actor-row';

                    row.innerHTML = `
                        <input type="checkbox" class="ltx-row-select-chk" data-jname="${LtxUtil.escapeHtml(jName)}" ${selected.has(jName) ? 'checked' : ''} />
                        <div class="ltx-actor-name-cell">
                            <div class="ltx-actor-jname-line">
                                <input type="text" class="ltx-actor-input jname" value="${LtxUtil.escapeHtml(jName)}" title="${LtxUtil.escapeHtml(jName)}" placeholder="일본어명 (jName)" />
                                <button type="button" class="ltx-avbase-link-btn" title="좌클릭: extLink 사이트 선택 팝업 | 휠클릭: 이름 복사 + Google 번역 새 탭">
                                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                        <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                                        <polyline points="15 3 21 3 21 9"></polyline>
                                        <line x1="10" y1="14" x2="21" y2="3"></line>
                                    </svg>
                                </button>
                                <button type="button" class="ltx-jname-copy-btn" title="일본어 이름('${LtxUtil.escapeHtml(jName)}') 클립보드 복사">
                                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                                    </svg>
                                </button>
                            </div>
                        </div>
                        <input type="text" class="ltx-actor-input kname" placeholder="한글 이름 (kName)" />
                        <input type="text" class="ltx-actor-input ename" placeholder="영문 이름 (eName)" />
                        <input type="text" class="ltx-actor-input repname" placeholder="대표 이름" />
                        <div class="ltx-row-actions">
                            <button type="button" class="ltx-mini-btn save">저장</button>
                            <button type="button" class="ltx-mini-btn refetch">재조회</button>
                            <button type="button" class="ltx-mini-btn ignore">무시</button>
                            <button type="button" class="ltx-mini-btn danger">해제</button>
                        </div>
                    `;

                    // 일본어 이름 클립보드 복사 버튼
                    const copyBtn = row.querySelector('.ltx-jname-copy-btn');
                    const defaultCopySvg = copyBtn ? copyBtn.innerHTML : '';
                    const showCopiedFeedback = () => {
                        if (!copyBtn) return;
                        copyBtn.classList.add('copied');
                        copyBtn.innerHTML = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
                        setTimeout(() => {
                            if (document.body.contains(copyBtn)) {
                                copyBtn.classList.remove('copied');
                                copyBtn.innerHTML = defaultCopySvg;
                            }
                        }, 1200);
                    };
                    if (copyBtn) {
                        copyBtn.addEventListener('click', async (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (await LtxUtil.copyText(jName)) showCopiedFeedback();
                        });
                    }

                    // extLink 목록 팝업 (좌클릭) & 이름 복사 + Google 번역 새 탭 (휠클릭)
                    const avbaseBtn = row.querySelector('.ltx-avbase-link-btn');
                    if (avbaseBtn) {
                        avbaseBtn.addEventListener('click', (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            openExtPopoverForBtn(avbaseBtn, jName);
                        });

                        avbaseBtn.addEventListener('mousedown', (e) => {
                            if (e.button === 1) {
                                e.preventDefault();
                                e.stopPropagation();
                                LtxUtil.copyText(jName).then((ok) => { if (ok) showCopiedFeedback(); });
                                window.open('https://translate.google.co.kr/?sl=ja&tl=ko&op=translate', '_blank', 'noopener,noreferrer');
                            }
                        });
                        avbaseBtn.addEventListener('auxclick', (e) => {
                            if (e.button === 1) { e.preventDefault(); e.stopPropagation(); }
                        });
                    }

                    row.querySelector('.ltx-row-select-chk').addEventListener('change', (e) => { e.target.checked ? selected.add(jName) : selected.delete(jName); updateSelUI(); });
                    row.querySelector('.save').addEventListener('click', () => {
                        const newJ = row.querySelector('.jname').value.trim();
                        if (!newJ) { alert('일본어명을 입력해 주세요.'); return; }
                        const k = row.querySelector('.kname').value.trim(), en = row.querySelector('.ename').value.trim(), r = row.querySelector('.repname').value.trim();
                        if (!k && !en && !r && newJ === jName) return;
                        if (newJ !== jName) {
                            if (LtxActor.actorCache.has(newJ) && !LtxActor.actorCache.has(jName)) { alert('이미 존재하는 일본어 이름입니다.'); return; }
                            LtxActor.renameActor(jName, newJ);
                            selected.delete(jName);
                            selected.add(newJ);
                        }
                        LtxActor.actorCache.set(newJ, { jName: newJ, kName: k || newJ, eName: en, repName: r, updatedAt: Date.now() });
                        LtxActor.noDataCache.delete(newJ);
                        LtxActor.saveActorCache();
                        LtxActor.saveNoDataCache();
                        LtxActor.refreshAllDomActorSpans(newJ);
                        renderList();
                    });
                    row.querySelector('.refetch').addEventListener('click', () => { LtxActor.noDataCache.delete(jName); LtxActor.saveNoDataCache(); LtxActor.enqueueLookup(jName, true); renderList(); });
                    row.querySelector('.ignore').addEventListener('click', () => { LtxActor.noDataCache.delete(jName); LtxActor.ignoredCache.add(jName); LtxActor.saveNoDataCache(); LtxActor.saveIgnoredCache(); renderList(); });
                    row.querySelector('.danger').addEventListener('click', () => { LtxActor.noDataCache.delete(jName); LtxActor.saveNoDataCache(); renderList(); });
                    frag.appendChild(row);
                }
                bodyEl.appendChild(frag);
                updateSelUI();
                renderPagination(list.length, start, end);
            } else {
                const list = Array.from(LtxActor.ignoredCache).filter(n => !rawQuery || LtxUtil.matchStringOrChosung(n, qL, qC, useCho) > 0).sort((a, b) => {
                    if (sortMode === 'count-desc') return (LtxActor.actorCountsMap.get(b) || 0) - (LtxActor.actorCountsMap.get(a) || 0) || a.localeCompare(b);
                    if (sortMode === 'count-asc') return (LtxActor.actorCountsMap.get(a) || 0) - (LtxActor.actorCountsMap.get(b) || 0) || a.localeCompare(b);
                    return a.localeCompare(b);
                });
                filteredJNames = list;
                if (!list.length) { bodyEl.innerHTML = `<div class="ltx-modal-empty">무시된 배우 목록이 비어 있습니다.</div>`; updateSelUI(); renderPagination(0, 0, 0); return; }
                const start = (page - 1) * PAGE_SIZE, end = Math.min(list.length, start + sliceLimit);
                const frag = document.createDocumentFragment();
                for (const jName of list.slice(start, end)) {
                    const row = document.createElement('div');
                    row.className = 'ltx-ignored-row';
                    row.innerHTML = `
                        <div class="ltx-ignored-left">
                            <input type="checkbox" class="ltx-row-select-chk" data-jname="${LtxUtil.escapeHtml(jName)}" ${selected.has(jName) ? 'checked' : ''} />
                            <input type="text" class="ltx-actor-input jname" value="${LtxUtil.escapeHtml(jName)}" placeholder="일본어명 (jName)" />
                            <span class="ltx-koen-card-count">${LtxActor.actorCountsMap.get(jName) ?? 0}건</span>
                        </div>
                        <div class="ltx-row-actions"><button type="button" class="ltx-mini-btn refetch">재조회</button><button type="button" class="ltx-mini-btn save">무시 해제</button></div>
                    `;
                    row.querySelector('.ltx-row-select-chk').addEventListener('change', (e) => { e.target.checked ? selected.add(jName) : selected.delete(jName); updateSelUI(); });
                    row.querySelector('.refetch').addEventListener('click', () => {
                        const newJ = row.querySelector('.jname').value.trim() || jName;
                        if (newJ !== jName) LtxActor.renameActor(jName, newJ);
                        LtxActor.ignoredCache.delete(newJ); LtxActor.saveIgnoredCache(); LtxActor.enqueueLookup(newJ, true); renderList();
                    });
                    row.querySelector('.save').addEventListener('click', () => {
                        const newJ = row.querySelector('.jname').value.trim() || jName;
                        if (newJ !== jName) LtxActor.renameActor(jName, newJ);
                        LtxActor.ignoredCache.delete(newJ); LtxActor.noDataCache.add(newJ); LtxActor.saveIgnoredCache(); LtxActor.saveNoDataCache(); renderList();
                    });
                    frag.appendChild(row);
                }
                bodyEl.appendChild(frag);
                updateSelUI();
                renderPagination(list.length, start, end);
            }
        }

        LtxUI.refreshActorModal = () => { if (document.body.contains(backdrop)) renderList(); };
        renderList();
    }

    // 2. 외부 검색 사이트(extLink) 관리 모달
    function openExtSitesManagerModal() {
        const { modal } = LtxUI.createModal({
            title: '외부 검색 사이트 관리 (extLink)',
            badgeHtml: `<span class="ltx-ext-limit-badge">(${LtxCard.getExtSites().length}/${LtxCard.MAX_EXT_SITES})</span>`,
            innerHtml: `
                <div class="ltx-ext-form">
                    <div class="ltx-ext-form-row">
                        <input type="text" class="ltx-ext-name-input" placeholder="사이트 이름 (16자 초과 시 ... 표기)" />
                        <input type="text" class="ltx-ext-url-input" placeholder="코드검색주소 (예: https://example.com/search?q={code})" />
                        <button type="button" class="ltx-modal-action-btn primary ltx-ext-submit-btn">추가</button>
                    </div>
                    <div class="ltx-ext-form-help">※ 최대 <strong>20개</strong>까지 등록 가능. URI에 검색 키워드가 들어갈 곳에 {code} 삽입.</div>
                </div>
                <div class="ltx-modal-body"></div>
            `
        });

        const nameInput = modal.querySelector('.ltx-ext-name-input');
        const urlInput = modal.querySelector('.ltx-ext-url-input');
        const submitBtn = modal.querySelector('.ltx-ext-submit-btn');
        const bodyEl = modal.querySelector('.ltx-modal-body');

        function resetForm() { nameInput.value = ''; urlInput.value = ''; submitBtn.textContent = '추가'; }

        submitBtn.addEventListener('click', () => {
            const name = nameInput.value.trim(), urlTemplate = urlInput.value.trim();
            if (!name || !/^https?:\/\//i.test(urlTemplate)) { alert('사이트 이름과 올바른 URL을 입력해 주세요.'); return; }
            const sites = LtxCard.getExtSites();
            if (sites.length >= LtxCard.MAX_EXT_SITES) { alert(`최대 ${LtxCard.MAX_EXT_SITES}개까지만 등록할 수 있습니다.`); return; }
            sites.push({ id: `ext_${Date.now()}`, name, urlTemplate });
            LtxCard.setExtSites(sites);
            resetForm();
            renderSites();
        });

        function renderSites() {
            const sites = LtxCard.getExtSites();
            modal.querySelector('.ltx-ext-limit-badge').textContent = `(${sites.length}/${LtxCard.MAX_EXT_SITES})`;
            bodyEl.innerHTML = sites.length ? '' : `<div class="ltx-modal-empty">등록된 외부 검색 사이트가 없습니다.</div>`;
            sites.forEach((site, idx) => {
                const row = document.createElement('div');
                row.className = 'ltx-ext-site-row';
                row.draggable = true;
                row.dataset.siteId = site.id;
                row.innerHTML = `
                    <span class="ltx-drag-handle" title="드래그하여 순서 변경">⋮⋮</span>
                    <div class="ltx-ext-site-info"><div class="ltx-ext-site-title">${idx + 1}. ${LtxUtil.escapeHtml(site.name)}</div><div class="ltx-ext-site-url">${LtxUtil.escapeHtml(site.urlTemplate)}</div></div>
                    <div class="ltx-row-actions">
                        <button type="button" class="ltx-mini-btn edit">수정</button>
                        <button type="button" class="ltx-mini-btn danger">삭제</button>
                    </div>
                `;
                row.querySelector('.edit').addEventListener('click', () => openExtSiteEditModal(site, () => openExtSitesManagerModal()));
                row.querySelector('.danger').addEventListener('click', () => { LtxCard.setExtSites(sites.filter(s => s.id !== site.id)); renderSites(); });

                // 드래그 앤 드롭 정렬
                row.addEventListener('dragstart', (e) => {
                    e.target.classList.add('dragging');
                    e.dataTransfer.setData('text/plain', site.id);
                    e.dataTransfer.effectAllowed = 'move';
                });
                row.addEventListener('dragend', () => {
                    row.classList.remove('dragging');
                });
                row.addEventListener('dragover', (e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    const dragging = bodyEl.querySelector('.dragging');
                    if (dragging && dragging !== row) {
                        const rect = row.getBoundingClientRect();
                        const midY = rect.top + rect.height / 2;
                        if (e.clientY < midY) {
                            row.parentElement.insertBefore(dragging, row);
                        } else {
                            row.parentElement.insertBefore(dragging, row.nextSibling);
                        }
                    }
                });
                row.addEventListener('drop', (e) => {
                    e.preventDefault();
                    // 드래그 완료 후 현재 DOM 순서대로 sites 배열 재구성
                    const rows = Array.from(bodyEl.querySelectorAll('.ltx-ext-site-row'));
                    const newOrder = rows.map(r => r.dataset.siteId);
                    const sites = LtxCard.getExtSites();
                    const siteMap = new Map(sites.map(s => [s.id, s]));
                    const reordered = newOrder.map(id => siteMap.get(id)).filter(Boolean);
                    if (reordered.length === sites.length) {
                        LtxCard.setExtSites(reordered);
                        renderSites();
                    }
                });

                bodyEl.appendChild(row);
            });
        }
        renderSites();
    }

    // 외부 사이트 수정 모달 (selector 설정 포함)
    function openExtSiteEditModal(site, onClose) {
        const selectorFields = ['code', 'title', 'actors', 'maker', 'date', 'director', 'genres', 'cover', 'shot'];
        const { modal } = LtxUI.createModal({
            title: `외부 사이트 수정: ${LtxUtil.escapeHtml(site.name)}`,
            narrow: true,
            innerHtml: `
                <div class="ltx-ext-form">
                    <div class="ltx-ext-form-row">
                        <input type="text" class="ltx-ext-name-input" placeholder="사이트 이름" value="${LtxUtil.escapeHtml(site.name)}" />
                    </div>
                    <div class="ltx-ext-form-row">
                        <input type="text" class="ltx-ext-url-input" placeholder="코드검색주소 (예: https://example.com/search?q={code})" value="${LtxUtil.escapeHtml(site.urlTemplate)}" />
                    </div>
                    <div class="ltx-ext-form-help">※ 선택자(CSS)는 비워두면 해당 필드 스크랩을 하지 않습니다.</div>
                    <div class="ltx-ext-selectors">
                        ${selectorFields.map(f => `
                            <div class="ltx-ext-selector-row">
                                <label class="ltx-ext-selector-label">${f}</label>
                                <input type="text" class="ltx-ext-selector-input" data-field="${f}" placeholder="CSS selector" value="${LtxUtil.escapeHtml((site.selectors && site.selectors[f]) || '')}" />
                            </div>
                        `).join('')}
                    </div>
                    <div class="ltx-ext-form-actions">
                        <button type="button" class="ltx-modal-action-btn primary ltx-ext-save-btn">저장</button>
                        <button type="button" class="ltx-modal-action-btn ltx-ext-cancel-btn">취소</button>
                    </div>
                </div>
            `
        });

        const nameInput = modal.querySelector('.ltx-ext-name-input');
        const urlInput = modal.querySelector('.ltx-ext-url-input');
        const saveBtn = modal.querySelector('.ltx-ext-save-btn');
        const cancelBtn = modal.querySelector('.ltx-ext-cancel-btn');

        cancelBtn.addEventListener('click', () => { LtxUI.closeActiveModal(); if (onClose) onClose(); });
        saveBtn.addEventListener('click', () => {
            const name = nameInput.value.trim(), urlTemplate = urlInput.value.trim();
            if (!name || !/^https?:\/\//i.test(urlTemplate)) { alert('사이트 이름과 올바른 URL을 입력해 주세요.'); return; }
            const selectors = {};
            modal.querySelectorAll('.ltx-ext-selector-input').forEach(inp => {
                const val = inp.value.trim();
                if (val) selectors[inp.dataset.field] = val;
            });
            const sites = LtxCard.getExtSites();
            const idx = sites.findIndex(s => s.id === site.id);
            if (idx !== -1) {
                sites[idx] = { ...sites[idx], name, urlTemplate, selectors };
                LtxCard.setExtSites(sites);
            }
            LtxUI.closeActiveModal();
            if (onClose) onClose();
        });
    }

    function openAuditSearchPopup(url, e) {
        openSinglePopup('ltx_audit_lookup_popup', url, 1040, 780, e);
    }

    // HTML 요청 (Tampermonkey GM API 우선, fetch 폴백)
    // 반환: { html, finalUrl, redirectTo? }
    function requestHtml(url) {
        return new Promise((resolve, reject) => {
            // 1) 최신 Promise 기반 GM.xmlHttpRequest
            if (typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function') {
                GM.xmlHttpRequest({
                    method: 'GET',
                    url,
                    headers: buildRequestHeaders(url),
                    anonymous: false,
                    redirect: 'follow',
                    responseType: 'text',
                    timeout: 8000
                }).then(r => {
                    resolve(inspectResponse(r, url));
                }).catch(err => {
                    reject(normalizeRequestError(err, url));
                });
                return;
            }
            // 2) 구형 콜백 기반 GM_xmlhttpRequest
            if (typeof GM_xmlhttpRequest === 'function') {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url,
                    headers: buildRequestHeaders(url),
                    anonymous: false,
                    redirect: 'follow',
                    responseType: 'text',
                    timeout: 8000,
                    onload: r => resolve(inspectResponse(r, url)),
                    onerror: err => reject(normalizeRequestError(err, url)),
                    ontimeout: () => reject(new Error('요청 시간 초과')),
                    onabort: () => reject(new Error('요청 중단'))
                });
                return;
            }
            // 3) fetch 폴백 (CORS 허용 사이트만 동작)
            fetch(url, { redirect: 'follow', headers: buildRequestHeaders(url), credentials: 'include' })
                .then(r => r.text().then(html => resolve({ html, finalUrl: r.url || url })))
                .catch(err => reject(normalizeRequestError(err, url)));
        });
    }

    // 요청 헤더 구성 (사이트가 요구하는 경우 많음)
    function buildRequestHeaders(url) {
        const headers = {
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'Accept-Language': 'ja,ko-KR;q=0.9,en-US;q=0.8,en;q=0.7'
        };
        try {
            const u = new URL(url);
            headers['Referer'] = u.origin + '/';
        } catch (_) { }
        return headers;
    }

    // Cloudflare / 안티봇 챌린지 응답 판별
    function isChallengeResponse(html, status, responseHeaders) {
        if (status === 403 || status === 429 || status === 503) return true;
        if (responseHeaders && /cf-mitigated/i.test(String(responseHeaders))) return true;
        if (!html) return false;
        return /<title>\s*Just a moment\.\.\.\s*<\/title>|challenges\.cloudflare\.com|cf-turnstile|_cf_chl_opt|__cf_chl_rt_tk|cf-browser-verification|g-recaptcha|h-captcha|verify you are human/i.test(html);
    }

    // 응답 검사: 챌린지 차단 / 3xx Location 헤더 / 메타·JS 리다이렉트 추출
    function inspectResponse(r, url) {
        const html = typeof r?.responseText === 'string' ? r.responseText : '';
        const finalUrl = r?.finalUrl || url;
        const status = r?.status || 0;

        if (isChallengeResponse(html, status, r?.responseHeaders)) {
            return { html, finalUrl, status, isChallenge: true };
        }

        // HTTP 3xx + Location 헤더
        if (status >= 300 && status < 400) {
            const loc = parseLocationHeader(r?.responseHeaders);
            if (loc) {
                try {
                    const next = new URL(loc, finalUrl).href;
                    return { html, finalUrl, redirectTo: next };
                } catch (_) { }
            }
        }
        // HTML 내부 메타/JS 리다이렉트
        const metaRedirect = extractMetaRedirect(html, finalUrl);
        if (metaRedirect) return { html, finalUrl, redirectTo: metaRedirect };
        return { html, finalUrl, isChallenge: false };
    }

    function parseLocationHeader(headers) {
        if (!headers) return '';
        if (typeof headers.get === 'function') {
            const v = headers.get('location') || headers.get('Location');
            if (v) return String(v).trim();
        }
        const m = String(headers).match(/location\s*:\s*(.+)/i);
        return m ? m[1].trim() : '';
    }

    // 에러 정규화: 권한 차단 여부 판별
    function normalizeRequestError(err, url) {
        const raw = String(err?.error || err?.message || err || '');
        const blocked = /blocked by the user|Refused to connect|not allowed|permission|denied/i.test(raw);
        let host = '';
        try { host = new URL(url).hostname; } catch (_) { }
        const e = new Error(raw || '요청 실패');
        e.blocked = blocked;
        e.host = host;
        e.url = url;
        e.original = err;
        return e;
    }

    // HTML에서 메타 리프레시 / JS location 리다이렉트 추출
    function extractMetaRedirect(html, baseUrl) {
        if (!html) return null;
        // <meta http-equiv="refresh" content="0;url=...">
        const metaRe = /<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["']?[^"'>]*?url\s*=\s*([^"'>\s]+)/i;
        let m = html.match(metaRe);
        if (m) {
            try { return new URL(m[1].trim(), baseUrl).href; } catch (_) { }
        }
        // location.href = "..." / location.replace("...")
        const jsRe = /(?:window\.)?location(?:\.href|\.replace)?\s*(?:=|\()\s*["']([^"']+)["']/i;
        m = html.match(jsRe);
        if (m) {
            try { return new URL(m[1].trim(), baseUrl).href; } catch (_) { }
        }
        return null;
    }

    // 리다이렉트 체인 따라가며 최종 HTML 획득
    async function fetchHtmlFollowingRedirects(url, maxRedirects = 5) {
        const visited = new Set();
        let current = url;

        for (let i = 0; i <= maxRedirects; i++) {
            if (visited.has(current)) throw new Error('리다이렉트 루프 감지');
            visited.add(current);

            let res;
            try {
                res = await requestHtml(current);
            } catch (err) {
                // 권한 차단 시 fetch 폴백 시도 (CORS 허용 사이트만)
                if (err?.blocked && typeof fetch === 'function') {
                    try {
                        const r = await fetch(current, { redirect: 'follow', headers: buildRequestHeaders(current), credentials: 'include' });
                        const html = await r.text();
                        const finalUrl = r.url || current;
                        if (isChallengeResponse(html, r.status, null)) {
                            return { html, finalUrl, isChallenge: true };
                        }
                        const meta = extractMetaRedirect(html, finalUrl);
                        if (meta && !visited.has(meta)) { current = meta; continue; }
                        return { html, finalUrl, isChallenge: false };
                    } catch (_) { /* 원래 에러 유지 */ }
                }
                throw err;
            }

            if (res.isChallenge) {
                return { html: res.html, finalUrl: res.finalUrl || current, isChallenge: true };
            }
            if (res.redirectTo && !visited.has(res.redirectTo)) {
                current = res.redirectTo;
                continue;
            }
            return { html: res.html, finalUrl: res.finalUrl || current, isChallenge: false };
        }
        throw new Error(`최대 리다이렉트(${maxRedirects}회) 초과`);
    }

    function resolveHttpUrl(rawUrl, baseUrl) {
        if (!rawUrl) return '';
        try {
            const abs = baseUrl ? new URL(rawUrl, baseUrl).href : rawUrl;
            return /^https?:\/\//i.test(abs) ? abs : '';
        } catch (_) {
            return /^https?:\/\//i.test(rawUrl) ? rawUrl : '';
        }
    }

    // selector로 데이터 추출
    function extractBySelectors(doc, selectors, baseUrl = '') {
        const result = {};
        const textFields = ['code', 'title', 'maker', 'date', 'director'];
        const arrayFields = ['actors', 'genres'];
        const imgFields = ['cover', 'shot'];
        for (const [field, selector] of Object.entries(selectors)) {
            if (!selector) continue;
            try {
                const els = doc.querySelectorAll(selector);
                if (!els.length) continue;
                if (textFields.includes(field)) {
                    const txt = els[0].textContent.trim();
                    if (txt) result[field] = txt;
                } else if (field === 'link') {
                    const el = els[0];
                    const raw = el.tagName === 'A' ? (el.getAttribute('href') || '') : el.textContent.trim();
                    const resolved = resolveHttpUrl(raw, baseUrl);
                    if (resolved) result.link = resolved;
                } else if (arrayFields.includes(field)) {
                    const vals = [];
                    els.forEach(el => {
                        const txt = el.textContent.trim();
                        if (txt) vals.push(...txt.split(/[,、・\|\n]/).map(s => s.trim()).filter(Boolean));
                    });
                    if (vals.length) result[field] = [...new Set(vals)];
                } else if (imgFields.includes(field)) {
                    const el = els[0];
                    let raw = '';
                    if (el.tagName === 'IMG') {
                        raw = el.getAttribute('src') || el.getAttribute('data-src') || el.getAttribute('data-original') || el.getAttribute('data-lazy-src') || el.currentSrc || '';
                    } else if (el.tagName === 'A') {
                        raw = el.getAttribute('href') || '';
                    } else {
                        raw = el.textContent.trim();
                    }
                    const resolved = resolveHttpUrl(raw, baseUrl);
                    if (resolved) result[field] = resolved;
                }
            } catch (_) { }
        }
        return result;
    }

    // 장르 이름 → 서버 코드 매핑 (baseMetadata.genres 등에서 로드됨)
    function mapGenresToServerCodes(genreNames) {
        const serverGenres = LtxUtil.getServerGenres?.();
        if (!serverGenres) return genreNames;
        // serverGenres 형태 가정: 배열 [{code,name}] 또는 객체 {code:name}
        const map = {};
        if (Array.isArray(serverGenres)) {
            serverGenres.forEach(g => { if (g && g.code && g.name) map[g.name] = g.code; });
        } else if (typeof serverGenres === 'object') {
            Object.entries(serverGenres).forEach(([k, v]) => { map[v] = k; });
        }
        return genreNames.map(n => map[n] || n);
    }

    // --------------------------------------------------------------------------
    // 팝업 창 DOM 스크랩 브리지 (Cloudflare/안티봇/JS렌더링 차단 우회용)
    // --------------------------------------------------------------------------
    const POPUP_SCRAPE_JOB_KEY = 'ltx_pending_popup_scrape_v1';
    const POPUP_SCRAPE_RES_KEY = 'ltx_popup_scrape_result_v1';
    const POPUP_SCRAPE_TTL_MS = 30000;
    const POPUP_POLL_INTERVAL_MS = 500;

    function gmGetJson(key, fallback = null) {
        try {
            if (typeof GM_getValue === 'function') {
                const raw = GM_getValue(key, null);
                if (raw == null) return fallback;
                return typeof raw === 'string' ? JSON.parse(raw) : raw;
            }
        } catch (_) { }
        return fallback;
    }

    function gmSetJson(key, val) {
        try {
            if (typeof GM_setValue === 'function') {
                GM_setValue(key, JSON.stringify(val));
            }
        } catch (_) { }
    }

    function gmDelKey(key) {
        try {
            if (typeof GM_deleteValue === 'function') GM_deleteValue(key);
        } catch (_) { }
    }

    // 스크랩 결과에 실제로 유의미한 값이 있는지 판정 (빈 문자열·빈 배열만 있는 결과 제외)
    function hasScrapeData(extracted) {
        if (!extracted || typeof extracted !== 'object') return false;
        return Object.values(extracted).some(v => {
            if (v == null) return false;
            if (Array.isArray(v)) return v.some(item => item && String(item).trim());
            return String(v).trim() !== '';
        });
    }

    // 팝업(외부 사이트) 측 브리지: 페이지 로딩 & 인증 통과 후 live DOM에서 selector 추출
    function initPopupScrapeBridge() {
        const job = gmGetJson(POPUP_SCRAPE_JOB_KEY, null);
        if (!job || !job.jobId || !job.selectors || (Date.now() - (job.createdAt || 0) > POPUP_SCRAPE_TTL_MS)) return;

        let done = false;
        let obs = null;
        let pollTimer = null;
        let pendingRequests = 0;
        let networkBlockedSince = null;
        const originalFetch = window.fetch;
        const originalXhrOpen = XMLHttpRequest.prototype.open;
        const originalXhrSend = XMLHttpRequest.prototype.send;

        const cleanup = () => {
            if (obs) { obs.disconnect(); obs = null; }
            if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
            // fetch/XHR 훅 복원
            window.fetch = originalFetch;
            XMLHttpRequest.prototype.open = originalXhrOpen;
            XMLHttpRequest.prototype.send = originalXhrSend;
        };

        // 네트워크 활동 추적 (fetch/XHR 진행 중인 요청 수 카운트)
        window.fetch = function (...args) {
            pendingRequests++;
            const p = originalFetch.apply(this, args);
            p.finally(() => { pendingRequests = Math.max(0, pendingRequests - 1); });
            return p;
        };
        XMLHttpRequest.prototype.open = function (...args) {
            this._ltxUrl = args[1];
            return originalXhrOpen.apply(this, args);
        };
        XMLHttpRequest.prototype.send = function (...args) {
            pendingRequests++;
            const onLoadEnd = () => { pendingRequests = Math.max(0, pendingRequests - 1); };
            this.addEventListener('loadend', onLoadEnd, { once: true });
            return originalXhrSend.apply(this, args);
        };

        const NETWORK_BLOCKED_GRACE_MS = 5000;
        const tryExtract = () => {
            if (done) return;
            if (document.readyState === 'loading') return;

            const currentJob = gmGetJson(POPUP_SCRAPE_JOB_KEY, null);
            if (!currentJob || currentJob.jobId !== job.jobId) {
                done = true;
                cleanup();
                return;
            }

            // 챌린지 DOM 마커보다 실제 추출 데이터 존재를 우선한다.
            // (본문과 함께 실린 captcha 위젯만으로 영구 대기하던 오탐 방지.
            //  실제 챌린지 페이지는 selector가 일치하지 않아 자연히 대기 상태가 유지된다.)
            const extracted = extractBySelectors(document, currentJob.selectors, location.href);
            if (!hasScrapeData(extracted)) {
                networkBlockedSince = null;
                return;
            }
            if (pendingRequests > 0) {
                const now = Date.now();
                if (networkBlockedSince === null) networkBlockedSince = now;
                // 진행 중인 요청이 있으면 유휴해질 때까지 대기하되,
                // 롱폴링 등으로 계속 막히면 grace 경과 후 데이터가 있는 대로 채택한다.
                if (now - networkBlockedSince < NETWORK_BLOCKED_GRACE_MS) return;
            }
            networkBlockedSince = null;
            done = true;
            cleanup();
            gmSetJson(POPUP_SCRAPE_RES_KEY, {
                jobId: currentJob.jobId,
                finalUrl: location.href,
                extracted,
                ts: Date.now()
            });
            gmDelKey(POPUP_SCRAPE_JOB_KEY);
        };

        const beginWatching = () => {
            tryExtract();
            if (done) return;
            if (document.body) {
                obs = new MutationObserver(tryExtract);
                obs.observe(document.body, { childList: true, subtree: true });
            }
            pollTimer = setInterval(tryExtract, POPUP_POLL_INTERVAL_MS);
            // 전체 타임아웃
            setTimeout(() => { if (!done) { done = true; cleanup(); } }, POPUP_SCRAPE_TTL_MS);
        };

        // DOMContentLoaded 시점부터 감시 시작 (readyState complete보다 빠름)
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', beginWatching, { once: true });
        } else {
            beginWatching();
        }
    }

    function waitForPopupScrapeResult(jobId, timeoutMs = 30000) {
        let settled = false;
        let listenerId = null;
        let pollTimer = null;
        let timeoutTimer = null;
        let resolveFn = null;

        const cleanup = () => {
            if (listenerId != null && typeof GM_removeValueChangeListener === 'function') {
                try { GM_removeValueChangeListener(listenerId); } catch (_) { }
                listenerId = null;
            }
            if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
            if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
        };

        const finish = (val) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolveFn(val);
        };

        const checkVal = (raw) => {
            if (!raw) return;
            try {
                const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                if (parsed && parsed.jobId === jobId) {
                    finish(parsed);
                }
            } catch (_) { }
        };

        const promise = new Promise((resolve) => {
            resolveFn = resolve;
            if (typeof GM_addValueChangeListener === 'function') {
                try {
                    listenerId = GM_addValueChangeListener(POPUP_SCRAPE_RES_KEY, (_name, _oldVal, newVal) => {
                        checkVal(newVal);
                    });
                } catch (_) { }
            }
            pollTimer = setInterval(() => {
                checkVal(gmGetJson(POPUP_SCRAPE_RES_KEY, null));
            }, 400);
            timeoutTimer = setTimeout(() => finish(null), timeoutMs);
        });

        return {
            promise,
            cancel: () => finish(null)
        };
    }

    function fillExtractedToPanel(extracted, panel, overwrite = false) {
        if (!extracted || !panel) return 0;
        if (extracted.genres && Array.isArray(extracted.genres)) {
            extracted.genres = mapGenresToServerCodes(extracted.genres);
        }
        let filledCount = 0;
        const fill = (sel, val) => {
            const inp = panel.querySelector(sel);
            if (inp && (overwrite || !inp.value.trim()) && val != null && val !== '') {
                if (Array.isArray(val)) inp.value = val.join(', ');
                else inp.value = String(val);
                inp.dispatchEvent(new Event('input', { bubbles: true }));
                filledCount++;
            }
        };
        fill('.edit-code', extracted.code);
        fill('.edit-title', extracted.title);
        fill('.edit-link', extracted.link);
        fill('.edit-actors', extracted.actors);
        fill('.edit-cover', extracted.cover);
        fill('.edit-maker', extracted.maker);
        fill('.edit-date', extracted.date);
        fill('.edit-director', extracted.director);
        fill('.edit-genres', extracted.genres);
        fill('.edit-shot', extracted.shot);
        const coverInput = panel.querySelector('.edit-cover');
        const coverPreview = panel.querySelector('.ltx-audit-cover-preview');
        if (coverInput && coverPreview) {
            const url = coverInput.value.trim();
            if (url && /^https?:\/\//i.test(url)) {
                coverPreview.src = url;
                coverPreview.style.display = 'block';
            }
        }
        return filledCount;
    }

    // 이미지 실제 크기 로드 (실패/시간 초과 시 null)
    function loadImageNaturalSize(url, timeoutMs = 8000) {
        return new Promise(resolve => {
            const img = new Image();
            let settled = false;
            const finish = (size) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                img.onload = img.onerror = null;
                resolve(size);
            };
            const timer = setTimeout(() => finish(null), timeoutMs);
            img.onload = () => finish({ width: img.naturalWidth || 0, height: img.naturalHeight || 0 });
            img.onerror = () => finish(null);
            img.src = url;
        });
    }

    // 표지 URL이 ps.jpg로 끝나면 pl.jpg 버전과 크기를 비교해 더 클 때만 교체한다.
    async function upgradeCoverInputToHigherRes(coverInput) {
        const originalUrl = (coverInput.value || '').trim();
        if (!/^https?:\/\//i.test(originalUrl)) return;
        if (!/ps\.jpe?g(?:[?#].*)?$/i.test(originalUrl)) return;
        const plUrl = originalUrl.replace(/ps(\.jpe?g(?:[?#].*)?)$/i, 'pl$1');
        if (plUrl === originalUrl) return;
        const [psSize, plSize] = await Promise.all([
            loadImageNaturalSize(originalUrl),
            loadImageNaturalSize(plUrl)
        ]);
        if (!coverInput.isConnected) return;
        // 로딩 중 사용자가 직접 입력한 값을 덮어쓰지 않는다.
        if ((coverInput.value || '').trim() !== originalUrl) return;
        const psArea = psSize ? psSize.width * psSize.height : 0;
        const plArea = plSize ? plSize.width * plSize.height : 0;
        if (plArea > psArea) {
            coverInput.value = plUrl;
            coverInput.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }

    // 스크랩 후 패널 자동 입력 (1차 백그라운드 요청 -> 차단/빈결과 시 팝업 DOM 브리지 폴백)
    async function scrapeAndFill(site, searchTerm, panel, options = {}) {
        if (!site.selectors || !Object.keys(site.selectors).length) return;
        const targetUrl = LtxCard.buildSearchUrl(site.urlTemplate, searchTerm);
        const statusEl = panel.closest('.ltx-modal-box')?.querySelector('.ltx-audit-sync-status');
        const setStatus = (text, isError = false) => {
            if (!statusEl) return;
            statusEl.textContent = text;
            statusEl.classList.toggle('is-error', isError);
            statusEl.style.display = 'block';
        };

        const jobId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        gmSetJson(POPUP_SCRAPE_JOB_KEY, {
            jobId,
            siteName: site.name,
            targetUrl,
            selectors: site.selectors,
            createdAt: Date.now()
        });
        const popupWaiter = waitForPopupScrapeResult(jobId, 30000);

        setStatus('스크랩 중…');

        // 백그라운드 요청과 팝업 브리지를 병렬로 실행 → 먼저 유의미한 데이터를 반환한 쪽을 사용
        const bgTask = (async () => {
            try {
                const { html, finalUrl, isChallenge } = await fetchHtmlFollowingRedirects(targetUrl);
                if (isChallenge) return null;
                const doc = new DOMParser().parseFromString(html, 'text/html');
                const extracted = extractBySelectors(doc, site.selectors, finalUrl);
                return hasScrapeData(extracted) ? extracted : null;
            } catch (err) {
                if (err?.blocked) {
                    const host = err.host || '대상 사이트';
                    console.warn(`[LTX] GM 요청 권한 차단(${host}), 팝업 브리지 대기 전환`);
                } else {
                    console.warn('[LTX] 백그라운드 스크랩 실패, 팝업 브리지 대기 전환:', err);
                }
                return null;
            }
        })();

        const popupTask = popupWaiter.promise.then(res => {
            const extracted = res && res.extracted;
            return (extracted && hasScrapeData(extracted)) ? extracted : null;
        });

        let settled = false;
        const settle = (winnerSrc, winnerData) => {
            if (settled) return;
            settled = true;
            popupWaiter.cancel();
            gmDelKey(POPUP_SCRAPE_JOB_KEY);
            if (winnerData) {
                fillExtractedToPanel(winnerData, panel, Boolean(options.overwrite));
                setStatus(winnerSrc === 'bg' ? '완료 ✓' : '완료 ✓ (팝업)');
            } else {
                setStatus('팝업 대기 시간 초과 또는 selector 미검출 (직접 입력 필요)', true);
            }
        };

        bgTask.then(v => { if (hasScrapeData(v)) settle('bg', v); }).catch(() => { });
        popupTask.then(v => { if (hasScrapeData(v)) settle('popup', v); }).catch(() => { });

        // 두 경로 모두 실패하면 전체 타임아웃으로 에러 표시
        setTimeout(() => { if (!settled) settle(null, null); }, 30000);
    }

    // 3.누락 데이터 점검 및 정리 모달
    function openIdbAuditModal() {
        let filterType = 'all_missing', query = '', editingCode = null;
        const AUDIT_PAGE_SIZE = 50;
        let auditPage = 1;
        const selectedCodes = new Set();

        const { modal } = LtxUI.createModal({
            title: '누락 데이터 점검 및 정리',
            badgeHtml: `<span class="ltx-ext-limit-badge" id="idb-total-badge">(총 ${LtxIDB.items.size}편)</span>`,
            fixedHeight: true,
            innerHtml: `
                <div class="ltx-modal-tabs" id="idb-audit-tabs">
                    <button type="button" class="ltx-modal-tab active" data-filter="all_missing">전체 누락</button>
                    <button type="button" class="ltx-modal-tab" data-filter="no_title">title 누락</button>
                    <button type="button" class="ltx-modal-tab" data-filter="no_link">link 누락</button>
                    <button type="button" class="ltx-modal-tab" data-filter="no_actors">actors 누락</button>
                    <button type="button" class="ltx-modal-tab" data-filter="no_cover">cover 누락</button>
                    <button type="button" class="ltx-modal-tab" data-filter="user_edited">누락 수정</button>
                </div>
                <div class="ltx-modal-toolbar">
                    <input type="text" class="ltx-modal-search" id="idb-audit-search" placeholder="품번(code) 또는 제목 검색…" />
                    <button type="button" class="ltx-modal-action-btn primary" id="idb-sync-all" title="현재 필터의 누락 작품들을 서버(?q=품번)에서 백그라운드로 조회해 갱신된 데이터를 업데이트">누락 일괄 업데이트</button>
                    <button type="button" class="ltx-modal-action-btn warning" id="idb-del-sel">선택 삭제 (<span id="idb-sel-cnt">0</span>)</button>
                    <button type="button" class="ltx-modal-action-btn danger" id="idb-del-all" style="color:#f87171;">현재 필터 전체 삭제</button>
                </div>
                <div class="ltx-audit-sync-status" id="idb-sync-status" style="display:none;"></div>
                <div class="ltx-modal-body" id="idb-audit-body"></div>
                <div class="ltx-modal-footer-pagination" id="idb-audit-pagination" style="display:none;"></div>
            `
        });

        const bodyEl = modal.querySelector('#idb-audit-body');
        const paginationEl = modal.querySelector('#idb-audit-pagination');
        const selCntEl = modal.querySelector('#idb-sel-cnt');
        const syncAllBtn = modal.querySelector('#idb-sync-all');
        const syncStatusEl = modal.querySelector('#idb-sync-status');
        let currentFiltered = [];
        let isBatchSyncing = false;
        let batchSyncAborted = false;
        let syncingSingleCode = null;
        let bgSyncMode = null; // 'frame' | 'tab' | 'popup' | null
        let bgSyncFrame = null;
        let bgSyncTab = null;
        let bgSyncWin = null;
        let bgSyncWinLoaded = false;

        // img.ltx-audit-cover-preview 호버 확대 팝오버 (편집 패널 & 업데이트 결과 공용)
        const coverZoomPopover = document.createElement('div');
        coverZoomPopover.className = 'ltx-audit-cover-zoom-popover';
        coverZoomPopover.style.display = 'none';
        coverZoomPopover.innerHTML = '<img referrerpolicy="no-referrer" alt="" />';
        modal.appendChild(coverZoomPopover);
        const coverZoomImg = coverZoomPopover.querySelector('img');
        let coverZoomTarget = null;

        function hideCoverZoom() {
            coverZoomPopover.style.display = 'none';
            coverZoomImg.removeAttribute('src');
            coverZoomTarget = null;
        }

        function positionCoverZoom(imgEl) {
            if (!imgEl || coverZoomPopover.style.display === 'none') return;
            const rect = imgEl.getBoundingClientRect();
            const popW = coverZoomPopover.offsetWidth || 640;
            const popH = coverZoomPopover.offsetHeight || 480;
            let left = rect.right + 10;
            if (left + popW > window.innerWidth - 12) {
                left = Math.max(12, rect.left - popW - 10);
            }
            let top = rect.top + (rect.height / 2) - (popH / 2);
            top = Math.max(12, Math.min(top, window.innerHeight - popH - 12));
            coverZoomPopover.style.left = `${left}px`;
            coverZoomPopover.style.top = `${top}px`;
        }

        function showCoverZoom(imgEl) {
            const src = imgEl?.getAttribute('src') || imgEl?.currentSrc || imgEl?.src || '';
            if (!src || imgEl.style.display === 'none') return;
            coverZoomTarget = imgEl;
            coverZoomImg.onload = () => {
                if (coverZoomTarget === imgEl) positionCoverZoom(imgEl);
            };
            coverZoomImg.src = src;
            coverZoomPopover.style.visibility = 'hidden';
            coverZoomPopover.style.display = 'block';
            positionCoverZoom(imgEl);
            coverZoomPopover.style.visibility = 'visible';
        }

        modal.addEventListener('mouseover', (e) => {
            const img = e.target.closest('img.ltx-audit-cover-preview');
            if (img && img !== coverZoomTarget) showCoverZoom(img);
        });
        modal.addEventListener('mouseout', (e) => {
            if (!coverZoomTarget) return;
            const img = e.target.closest('img.ltx-audit-cover-preview');
            if (img === coverZoomTarget && !coverZoomTarget.contains(e.relatedTarget)) {
                hideCoverZoom();
            }
        });
        bodyEl.addEventListener('scroll', hideCoverZoom, { passive: true });
        syncStatusEl.addEventListener('scroll', hideCoverZoom, { passive: true });

        function isBgSyncWinAlive() {
            if (bgSyncMode === 'frame') return Boolean(bgSyncFrame && bgSyncFrame.isConnected && bgSyncWin && !bgSyncWin.closed);
            if (bgSyncMode === 'tab') return Boolean(bgSyncTab && !bgSyncTab.closed);
            if (bgSyncMode === 'popup') return Boolean(bgSyncWin && !bgSyncWin.closed);
            return false;
        }

        function destroyBgSyncWindow() {
            if (bgSyncFrame) {
                try { bgSyncFrame.remove(); } catch (_) { }
                bgSyncFrame = null;
            }
            if (bgSyncTab && !bgSyncTab.closed) {
                try { bgSyncTab.close(); } catch (_) { }
            }
            bgSyncTab = null;
            if (bgSyncWin && !bgSyncWin.closed) {
                try { bgSyncWin.close(); } catch (_) { }
            }
            bgSyncWin = null;
            bgSyncMode = null;
            bgSyncWinLoaded = false;
        }

        function openBgSyncPopup(targetUrl) {
            destroyBgSyncWindow();
            bgSyncMode = 'popup';
            bgSyncWin = window.open(
                targetUrl,
                'ltx_bg_sync_win',
                'popup=yes,width=1,height=1,left=9999,top=9999,resizable=yes,scrollbars=yes'
            );
            return bgSyncWin;
        }

        function openBgSyncTab(targetUrl) {
            destroyBgSyncWindow();
            if (typeof GM_openInTab !== 'function') return openBgSyncPopup(targetUrl);
            try {
                const tabUrl = targetUrl.includes('#') ? targetUrl : `${targetUrl}#ltx_bg_sync=1`;
                const tab = GM_openInTab(tabUrl, { active: false, insert: true, setParent: true });
                if (!tab || tab.closed) return openBgSyncPopup(targetUrl);
                bgSyncMode = 'tab';
                bgSyncTab = tab;
                return tab;
            } catch (_) {
                return openBgSyncPopup(targetUrl);
            }
        }

        function openBgSyncWindow(initialCode) {
            const targetUrl = `https://ltxlib.dpdns.org/?q=${encodeURIComponent(initialCode)}`;
            if (isBgSyncWinAlive()) {
                return bgSyncTab || bgSyncWin;
            }
            destroyBgSyncWindow();
            bgSyncMode = 'frame';
            const frame = document.createElement('iframe');
            frame.name = 'ltx_bg_sync_frame';
            frame.setAttribute('aria-hidden', 'true');
            frame.tabIndex = -1;
            frame.style.cssText = 'position:fixed;width:360px;height:220px;left:-9999px;top:-9999px;opacity:0;pointer-events:none;border:0;z-index:-1;';
            frame.addEventListener('load', () => {
                if (bgSyncFrame !== frame) return;
                let blocked = false;
                try {
                    if (!frame.contentDocument || frame.contentWindow?.location?.origin !== location.origin) blocked = true;
                } catch (_) {
                    blocked = true;
                }
                // X-Frame-Options/CSP로 iframe 로드가 차단된 경우 백그라운드 탭(GM_openInTab)으로 전환
                // if (blocked) openBgSyncTab(frame.src || targetUrl);
                if (blocked) openBgSyncPopup(frame.src || targetUrl);
            });
            frame.src = targetUrl;
            document.body.appendChild(frame);
            bgSyncFrame = frame;
            bgSyncWin = frame.contentWindow;
            return bgSyncWin;
        }

        function extractDomCoverFromSyncWin(win, code) {
            try {
                const doc = win?.document;
                if (!doc) return '';
                const normTarget = LtxUtil.normalizeCode(code);
                const articles = doc.querySelectorAll('article[data-code]');
                for (const article of articles) {
                    const attrCode = (article.getAttribute('data-code') || '').trim();
                    if (attrCode && LtxUtil.normalizeCode(attrCode) === normTarget) {
                        const img = article.querySelector('div.cover > a > img');
                        const src = img?.getAttribute('src') || img?.currentSrc || img?.src || '';
                        if (src && /^https?:\/\//i.test(src)) return src.trim();
                    }
                }
            } catch (_) { }
            return '';
        }

        async function waitForDomCover(win, code, maxWaitMs = 1500) {
            if (bgSyncMode === 'tab' && typeof BroadcastChannel === 'function') {
                return new Promise((resolve) => {
                    const normTarget = LtxUtil.normalizeCode(code);
                    const ch = new BroadcastChannel('ltx_bg_sync_v1');
                    const timer = setTimeout(() => { ch.close(); resolve(''); }, maxWaitMs);
                    ch.onmessage = (e) => {
                        const d = e.data;
                        if (d && d.type === 'LTX_API_ITEMS_COVER' && d.code && LtxUtil.normalizeCode(d.code) === normTarget && d.cover) {
                            clearTimeout(timer);
                            ch.close();
                            resolve(d.cover);
                        }
                    };
                });
            }
            const deadline = Date.now() + maxWaitMs;
            while (Date.now() <= deadline) {
                if (!win || win.closed) return '';
                const found = extractDomCoverFromSyncWin(win, code);
                if (found) return found;
                await new Promise(r => setTimeout(r, 150));
            }
            return '';
        }

        function claimLinksViaBgWindow(win, code, maxWaitMs = 6000) {
            return new Promise((resolve) => {
                const normTarget = LtxUtil.normalizeCode(code);
                let done = false;
                const collected = [];
                const seen = new Set();
                const addLinks = (arr) => {
                    for (const l of arr || []) {
                        if (l && !seen.has(l)) { seen.add(l); collected.push(l); }
                    }
                };
                const ch = typeof BroadcastChannel === 'function' ? new BroadcastChannel('ltx_bg_sync_v1') : null;
                let timer = null;

                const finish = () => {
                    if (done) return;
                    done = true;
                    window.removeEventListener('message', onMsg);
                    if (ch) { ch.onmessage = null; ch.close(); }
                    if (timer) clearTimeout(timer);
                    resolve(collected);
                };

                const handle = (d) => {
                    if (!d || done) return;
                    if (d.type === 'LTX_API_CLAIM_RESULT' && Array.isArray(d.links)) {
                        addLinks(d.links);
                    } else if (d.type === 'LTX_BG_CLAIM_DONE' && (!d.code || LtxUtil.normalizeCode(d.code) === normTarget)) {
                        if (Array.isArray(d.links)) addLinks(d.links);
                        finish();
                    }
                };

                const onMsg = (e) => {
                    if (e.origin === location.origin) handle(e.data);
                };
                window.addEventListener('message', onMsg);
                if (ch) ch.onmessage = (e) => handle(e.data);
                timer = setTimeout(finish, maxWaitMs);

                const cmd = { type: 'LTX_BG_CLAIM_LINKS', code };
                if (ch) {
                    try { ch.postMessage(cmd); } catch (_) { }
                }
                try {
                    if (win && !win.closed) win.postMessage(cmd, location.origin);
                } catch (_) { }
            });
        }

        function fetchServerItemViaBgWindow(code) {
            return new Promise((resolve) => {
                if (!isBgSyncWinAlive()) {
                    resolve({ ok: false, blocked: true, item: null });
                    return;
                }
                const normTarget = LtxUtil.normalizeCode(code);
                const targetUrl = `https://ltxlib.dpdns.org/?q=${encodeURIComponent(code)}`;
                let settled = false;
                let retriedInPopup = false;
                let timerId = null;
                let fallbackTimerId = null;
                let closedPollId = null;
                const ch = typeof BroadcastChannel === 'function' ? new BroadcastChannel('ltx_bg_sync_v1') : null;

                const cleanup = () => {
                    window.removeEventListener('message', onWindowMsg);
                    if (ch) {
                        ch.onmessage = null;
                        ch.close();
                    }
                    if (timerId) clearTimeout(timerId);
                    if (fallbackTimerId) clearTimeout(fallbackTimerId);
                    if (closedPollId) clearInterval(closedPollId);
                };

                const finish = (result) => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    resolve(result);
                };

                const handleSyncPayload = async (data) => {
                    if (settled || !data || data.type !== 'LTX_API_ITEMS_SYNC') return;
                    const reqUrl = String(data.url || '');
                    let qVal = '';
                    try {
                        qVal = new URL(reqUrl, location.origin).searchParams.get('q') || '';
                    } catch (_) { }
                    const list = Array.isArray(data.items) ? data.items : [];
                    let matched = list.find(it => it?.code && LtxUtil.normalizeCode(it.code) === normTarget) || null;
                    if (!matched && (!qVal || LtxUtil.normalizeCode(qVal) !== normTarget)) return;

                    bgSyncWinLoaded = true;
                    cleanup();

                    const hasCover = matched && typeof matched.cover === 'string' && matched.cover.trim();
                    if (!hasCover) {
                        const domCover = await waitForDomCover(bgSyncWin, code, 1500);
                        if (domCover) {
                            matched = matched ? { ...matched, cover: domCover } : { code, cover: domCover };
                        }
                    }

                    // /api/resources/claim 기반 링크 수집 (link가 비어있거나 다중 리소스 중 일부만 있는 경우)
                    if (matched) {
                        const existingLinkLines = String(matched.link || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
                        const expectedResCount = Array.isArray(matched.resources)
                            ? matched.resources.length
                            : ((matched.hasLink || matched.linkId) ? 1 : 0);
                        if (expectedResCount > 0 && existingLinkLines.length < expectedResCount) {
                            const claimed = await claimLinksViaBgWindow(bgSyncWin, code, 6500);
                            if (claimed.length > 0) {
                                const mergedLinks = [];
                                const seenLinks = new Set();
                                for (const l of [...existingLinkLines, ...claimed]) {
                                    if (l && !seenLinks.has(l)) { seenLinks.add(l); mergedLinks.push(l); }
                                }
                                matched = {
                                    ...matched,
                                    link: mergedLinks.join('\n'),
                                    links: mergedLinks
                                };
                            }
                        }
                    }

                    settled = true;
                    resolve({ ok: true, item: matched });
                };

                const onWindowMsg = (e) => {
                    if (e.origin !== location.origin) return;
                    handleSyncPayload(e.data);
                };

                window.addEventListener('message', onWindowMsg);
                if (ch) ch.onmessage = (e) => handleSyncPayload(e.data);

                closedPollId = setInterval(() => {
                    if (!isBgSyncWinAlive()) {
                        finish({ ok: false, closed: true, item: null });
                    }
                }, 300);

                const scheduleTimeout = () => {
                    if (timerId) clearTimeout(timerId);
                    timerId = setTimeout(() => {
                        // 백그라운드 탭(GM_openInTab) 첫 로드에서 차단/스스로 실패 시 최소 팝업 창으로 폴백
                        if (!settled && bgSyncMode === 'tab' && !bgSyncWinLoaded && !retriedInPopup) {
                            retriedInPopup = true;
                            const pop = openBgSyncPopup(targetUrl);
                            if (pop && !pop.closed) {
                                scheduleTimeout();
                                return;
                            }
                        }
                        finish({ ok: false, item: null });
                    }, 9000);
                };
                scheduleTimeout();

                if (bgSyncWinLoaded) {
                    if (bgSyncMode === 'tab' && ch) {
                        ch.postMessage({ type: 'LTX_BG_SYNC_NAVIGATE', code });
                    } else {
                        const win = bgSyncWin;
                        let navigatedBySpa = false;
                        try {
                            if (win && win.location && win.location.origin === location.origin) {
                                win.history.pushState(null, '', `/?q=${encodeURIComponent(code)}`);
                                win.dispatchEvent(new win.PopStateEvent('popstate'));
                                navigatedBySpa = true;
                            }
                        } catch (_) { }
                        if (!navigatedBySpa) {
                            if (win) win.location.href = targetUrl;
                        } else {
                            fallbackTimerId = setTimeout(() => {
                                if (!settled && isBgSyncWinAlive() && bgSyncWin) {
                                    try { bgSyncWin.location.href = targetUrl; } catch (_) { }
                                }
                            }, 3000);
                        }
                    }
                }
            });
        }

        async function applyServerItemUpdate(code, serverItem) {
            if (!serverItem || !serverItem.code) return { updated: false, changedFields: [], nextItem: null };
            const prev = LtxIDB.items.get(code) || {};
            const isUserEdited = Boolean(LtxIDB.getUserEditedMap()[code]);
            const next = { ...prev };
            const changedFields = [];

            for (const [k, v] of Object.entries(serverItem)) {
                if (v === null || v === undefined) continue;
                const isStrEmpty = typeof v === 'string' && v.trim() === '';
                const isArrEmpty = Array.isArray(v) && v.length === 0;
                if (isStrEmpty || isArrEmpty) continue;

                const prevVal = prev[k];
                const prevEmpty = prevVal === null || prevVal === undefined
                    || (typeof prevVal === 'string' && prevVal.trim() === '')
                    || (Array.isArray(prevVal) && prevVal.length === 0);

                if (prevEmpty) {
                    next[k] = v;
                    changedFields.push(k);
                } else if ((k === 'link' || k === 'links') && !isUserEdited) {
                    const prevArr = (Array.isArray(prevVal) ? prevVal : String(prevVal || '').split(/\r?\n/)).map(s => String(s || '').trim()).filter(Boolean);
                    const nextArr = (Array.isArray(v) ? v : String(v || '').split(/\r?\n/)).map(s => String(s || '').trim()).filter(Boolean);
                    const merged = Array.from(new Set([...prevArr, ...nextArr]));
                    if (merged.length > prevArr.length || (k === 'link' && merged.join('\n') !== String(prevVal).trim())) {
                        next[k] = k === 'links' ? merged : merged.join('\n');
                        changedFields.push(k);
                    }
                } else if (!isUserEdited && JSON.stringify(prevVal) !== JSON.stringify(v)) {
                    next[k] = v;
                    changedFields.push(k);
                }
            }

            if (!changedFields.length) return { updated: false, changedFields: [], nextItem: null };

            next.code = code;
            LtxIDB.items.set(code, next);
            LtxIDB.queueUpsert(next);
            await LtxIDB.flushUpserts();

            if (typeof LtxActor !== 'undefined' && Array.isArray(next.actors)) {
                for (const actor of next.actors) {
                    if (actor && !LtxActor.actorCache.has(actor) && !LtxActor.noDataCache.has(actor) && !LtxActor.ignoredCache.has(actor)) {
                        LtxActor.enqueueLookup(actor, false);
                    }
                }
            }
            return { updated: true, changedFields, nextItem: next };
        }

        function setSyncStatusHtml(html, isError = false) {
            syncStatusEl.style.display = 'block';
            syncStatusEl.classList.toggle('is-error', isError);
            syncStatusEl.innerHTML = html;
        }

        function buildEditPanel(item, ml, ma, mc) {
            const mt = !item.title || !String(item.title).trim();
            const mm = !item.maker || !String(item.maker).trim();
            const md = !item.date || !String(item.date).trim();
            const mdir = !item.director || !String(item.director).trim();
            const mgen = !Array.isArray(item.genres) || item.genres.length === 0;
            const mshot = !item.shot || !String(item.shot).trim();
            const actorsStr = Array.isArray(item.actors) ? item.actors.join(', ') : '';
            const genresStr = Array.isArray(item.genres) ? item.genres.join(', ') : '';
            const panel = document.createElement('div');
            panel.className = 'ltx-audit-edit-panel';

            const extSites = LtxCard.getExtSites();
            const popupBtnsHtml = extSites.length
                ? extSites.map((s, idx) => {
                    const targetUrl = LtxCard.buildSearchUrl(s.urlTemplate, item.code);
                    return `<button type="button" class="ltx-mini-btn ltx-audit-site-btn" data-site-idx="${idx}" title="${LtxUtil.escapeHtml(targetUrl)} (클릭: 팝업 / Ctrl·휠클릭: 새 탭)">${LtxUtil.escapeHtml(s.name)}</button>`;
                }).join('')
                : `<span class="ltx-ext-empty">등록된 extLink 사이트 없음</span>`;

            panel.innerHTML = `
                <div class="ltx-audit-popup-bar">
                    <span class="ltx-audit-popup-label">외부 검색 (팝업):</span>
                    <input type="text" class="ltx-audit-search-override" placeholder="검색어 재정의 (비우면 품번 사용)" />
                    <div class="ltx-audit-popup-btns">${popupBtnsHtml}</div>
                </div>
                <div class="ltx-audit-edit-grid">
                    <label class="ltx-audit-field">
                        <span class="ltx-audit-field-head">제목 (title) <em class="ltx-audit-state ${mt ? 'missing' : 'filled'}">${mt ? '누락' : '자동완성'}</em></span>
                        <input type="text" class="ltx-actor-input edit-title" value="${LtxUtil.escapeHtml(item.title || '')}" placeholder="작품 제목 입력…" />
                    </label>
                    <label class="ltx-audit-field">
                        <span class="ltx-audit-field-head">링크 (link) <em class="ltx-audit-state ${ml ? 'missing' : 'filled'}">${ml ? '누락' : '자동완성'}</em></span>
                        <input type="text" class="ltx-actor-input edit-link" value="${LtxUtil.escapeHtml(item.link || '')}" placeholder="마그넷 / 다운로드 링크 입력…" />
                    </label>
                    <div class="ltx-audit-field">
                        <span class="ltx-audit-field-head">배우 (actors, 쉼표 구분) <em class="ltx-audit-state ${ma ? 'missing' : 'filled'}">${ma ? '누락' : '자동완성'}</em></span>
                        <input type="text" class="ltx-actor-input edit-actors" value="${LtxUtil.escapeHtml(actorsStr)}" placeholder="예: 波多野結衣, 大槻ひびき" />
                        <div class="ltx-audit-actor-ac-wrap">
                            <div class="ltx-audit-actor-ac-input-box">
                                <svg class="ltx-audit-search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                    <circle cx="11" cy="11" r="8"></circle>
                                    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                                </svg>
                                <input type="text" class="ltx-actor-input edit-actor-ac" placeholder="기등록된 배우이름 검색해서 추가 (한글/초성/영문/일본어)…" />
                            </div>
                            <div class="ltx-audit-actor-ac-list" style="display:none;"></div>
                        </div>
                    </div>
                    <label class="ltx-audit-field">
                        <span class="ltx-audit-field-head">제작사 (maker) <em class="ltx-audit-state ${mm ? 'missing' : 'filled'}">${mm ? '누락' : '자동완성'}</em></span>
                        <input type="text" class="ltx-actor-input edit-maker" value="${LtxUtil.escapeHtml(item.maker || '')}" placeholder="제작사 입력…" />
                    </label>
                    <label class="ltx-audit-field">
                        <span class="ltx-audit-field-head">발매일 (date) <em class="ltx-audit-state ${md ? 'missing' : 'filled'}">${md ? '누락' : '자동완성'}</em></span>
                        <input type="text" class="ltx-actor-input edit-date" value="${LtxUtil.escapeHtml(item.date || '')}" placeholder="예: 2023-01-01" />
                    </label>
                    <label class="ltx-audit-field">
                        <span class="ltx-audit-field-head">감독 (director) <em class="ltx-audit-state ${mdir ? 'missing' : 'filled'}">${mdir ? '누락' : '자동완성'}</em></span>
                        <input type="text" class="ltx-actor-input edit-director" value="${LtxUtil.escapeHtml(item.director || '')}" placeholder="감독 이름 입력…" />
                    </label>
                    <label class="ltx-audit-field">
                        <span class="ltx-audit-field-head">장르 (genres, 쉼표 구분) <em class="ltx-audit-state ${mgen ? 'missing' : 'filled'}">${mgen ? '누락' : '자동완성'}</em></span>
                        <input type="text" class="ltx-actor-input edit-genres" value="${LtxUtil.escapeHtml(genresStr)}" placeholder="예: ドラマ, 単体作品" />
                    </label>
                    <div class="ltx-audit-field">
                        <span class="ltx-audit-field-head">표지 (cover) <em class="ltx-audit-state ${mc ? 'missing' : 'filled'}">${mc ? '누락' : '자동완성'}</em></span>
                        <div class="ltx-audit-cover-row">
                            <input type="text" class="ltx-actor-input edit-cover" value="${LtxUtil.escapeHtml(item.cover || '')}" placeholder="표지 이미지 URL 입력…" />
                            <img class="ltx-audit-cover-preview" referrerpolicy="no-referrer" alt="" style="display:none;" />
                        </div>
                    </div>
                    <label class="ltx-audit-field">
                        <span class="ltx-audit-field-head">스크린샷 (shot) <em class="ltx-audit-state ${mshot ? 'missing' : 'filled'}">${mshot ? '누락' : '자동완성'}</em></span>
                        <input type="text" class="ltx-actor-input edit-shot" value="${LtxUtil.escapeHtml(item.shot || '')}" placeholder="스크린샷 이미지 URL 입력…" />
                    </label>
                </div>
                <div class="ltx-audit-edit-actions">
                    <button type="button" class="ltx-modal-action-btn primary ltx-audit-save-btn">저장</button>
                    <button type="button" class="ltx-mini-btn ltx-audit-cancel-btn">취소</button>
                </div>
            `;

            // 외부 사이트 팝업 버튼 바인딩 + 스크랩 자동입력
            panel.querySelectorAll('.ltx-audit-site-btn').forEach(btn => {
                const site = extSites[Number(btn.dataset.siteIdx)];
                if (!site) return;
                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const overrideInput = panel.querySelector('.ltx-audit-search-override');
                    const searchTerm = overrideInput?.value?.trim() || item.code;
                    const targetUrl = LtxCard.buildSearchUrl(site.urlTemplate, searchTerm);
                    // selector가 있으면 작업 등록 후 팝업 열기 (차단 시 팝업 DOM 브리지 자동 전환)
                    if (site.selectors && Object.keys(site.selectors).length) {
                        scrapeAndFill(site, searchTerm, panel);
                    }
                    openAuditSearchPopup(targetUrl, e);
                });
                btn.addEventListener('mousedown', (e) => {
                    if (e.button === 1) {
                        e.preventDefault();
                        e.stopPropagation();
                        const overrideInput = panel.querySelector('.ltx-audit-search-override');
                        const searchTerm = overrideInput?.value?.trim() || item.code;
                        const targetUrl = LtxCard.buildSearchUrl(site.urlTemplate, searchTerm);
                        window.open(targetUrl, '_blank', 'noopener,noreferrer');
                    }
                });
                btn.addEventListener('auxclick', (e) => {
                    if (e.button === 1) { e.preventDefault(); e.stopPropagation(); }
                });
            });

            // 표지 미리보기
            const coverInput = panel.querySelector('.edit-cover');
            const coverPreview = panel.querySelector('.ltx-audit-cover-preview');
            const syncCoverPreview = () => {
                const url = coverInput.value.trim();
                if (url && /^https?:\/\//i.test(url)) {
                    coverPreview.src = url;
                    coverPreview.style.display = 'block';
                } else {
                    coverPreview.removeAttribute('src');
                    coverPreview.style.display = 'none';
                }
            };
            coverPreview.addEventListener('error', () => { coverPreview.style.display = 'none'; });
            coverInput.addEventListener('input', syncCoverPreview);
            syncCoverPreview();
            upgradeCoverInputToHigherRes(coverInput);

            // 배우 캐시 자동완성
            const actorsInput = panel.querySelector('.edit-actors');
            const acInput = panel.querySelector('.edit-actor-ac');
            const acList = panel.querySelector('.ltx-audit-actor-ac-list');
            acInput.addEventListener('input', () => {
                const raw = acInput.value.trim();
                if (!raw || typeof LtxActor === 'undefined' || !LtxActor.actorCache?.size) {
                    acList.style.display = 'none';
                    acList.innerHTML = '';
                    return;
                }
                const qL = raw.toLowerCase(), qC = qL.replace(/\s+/g, ''), useCho = LtxUtil.isChosungQuery(raw);
                const hits = [];
                for (const it of LtxActor.actorCache.values()) {
                    const score = Math.max(
                        LtxUtil.matchStringOrChosung(it.kName, qL, qC, useCho),
                        LtxUtil.matchStringOrChosung(it.eName, qL, qC, false),
                        LtxUtil.matchStringOrChosung(it.jName, qL, qC, false),
                        LtxUtil.matchStringOrChosung(it.repName, qL, qC, useCho)
                    );
                    if (score > 0) hits.push({ it, score });
                }
                hits.sort((a, b) => b.score - a.score);
                const top = hits.slice(0, 8);
                if (!top.length) {
                    acList.style.display = 'none';
                    acList.innerHTML = '';
                    return;
                }
                acList.innerHTML = '';
                for (const { it } of top) {
                    const pill = document.createElement('button');
                    pill.type = 'button';
                    pill.className = 'ltx-audit-actor-ac-item';
                    pill.textContent = it.kName && it.kName !== it.jName ? `${it.kName} (${it.jName})` : it.jName;
                    pill.addEventListener('click', () => {
                        const existing = actorsInput.value.split(',').map(s => s.trim()).filter(Boolean);
                        if (!existing.includes(it.jName)) existing.push(it.jName);
                        actorsInput.value = existing.join(', ');
                        acInput.value = '';
                        acList.style.display = 'none';
                        acList.innerHTML = '';
                        actorsInput.focus();
                    });
                    acList.appendChild(pill);
                }
                acList.style.display = 'flex';
            });

            // 저장 / 취소
            panel.querySelector('.ltx-audit-cancel-btn').addEventListener('click', () => {
                editingCode = null;
                renderAudit();
            });

            panel.querySelector('.ltx-audit-save-btn').addEventListener('click', async () => {
                const nextTitle = panel.querySelector('.edit-title').value.trim();
                const nextLink = panel.querySelector('.edit-link').value.trim();
                const nextActors = Array.from(new Set(
                    actorsInput.value.split(',').map(s => s.trim()).filter(Boolean)
                ));
                const nextCover = coverInput.value.trim();
                const nextMaker = panel.querySelector('.edit-maker').value.trim();
                const nextDate = panel.querySelector('.edit-date').value.trim();
                const nextDirector = panel.querySelector('.edit-director').value.trim();
                const nextGenres = Array.from(new Set(
                    panel.querySelector('.edit-genres').value.split(',').map(s => s.trim()).filter(Boolean)
                ));
                const nextShot = panel.querySelector('.edit-shot').value.trim();

                const prevTitle = String(item.title || '').trim();
                const prevLink = String(item.link || '').trim();
                const prevActors = Array.isArray(item.actors) ? item.actors.map(s => String(s || '').trim()).filter(Boolean) : [];
                const prevCover = String(item.cover || '').trim();
                const prevMaker = String(item.maker || '').trim();
                const prevDate = String(item.date || '').trim();
                const prevDirector = String(item.director || '').trim();
                const prevGenres = Array.isArray(item.genres) ? item.genres.map(s => String(s || '').trim()).filter(Boolean) : [];
                const prevShot = String(item.shot || '').trim();

                const editedFields = [];
                if (nextTitle !== prevTitle) editedFields.push('title');
                if (nextLink !== prevLink) editedFields.push('link');
                if (nextActors.join('\0') !== prevActors.join('\0')) editedFields.push('actors');
                if (nextCover !== prevCover) editedFields.push('cover');
                if (nextMaker !== prevMaker) editedFields.push('maker');
                if (nextDate !== prevDate) editedFields.push('date');
                if (nextDirector !== prevDirector) editedFields.push('director');
                if (nextGenres.join('\0') !== prevGenres.join('\0')) editedFields.push('genres');
                if (nextShot !== prevShot) editedFields.push('shot');

                const updatedItem = {
                    ...item,
                    code: item.code,
                    title: nextTitle,
                    link: nextLink,
                    actors: nextActors,
                    cover: nextCover,
                    maker: nextMaker,
                    date: nextDate,
                    director: nextDirector,
                    genres: nextGenres,
                    shot: nextShot
                };

                LtxIDB.items.set(item.code, updatedItem);
                LtxIDB.queueUpsert(updatedItem);
                await LtxIDB.flushUpserts();

                if (editedFields.length > 0 || LtxIDB.getUserEditedMap()[item.code]) {
                    LtxIDB.saveUserEditedItem(item.code, updatedItem, editedFields);
                }

                if (typeof LtxActor !== 'undefined') {
                    for (const actor of nextActors) {
                        if (actor && !LtxActor.actorCache.has(actor) && !LtxActor.noDataCache.has(actor) && !LtxActor.ignoredCache.has(actor)) {
                            LtxActor.enqueueLookup(actor, false);
                        }
                    }
                }

                if (typeof LtxCard !== 'undefined') {
                    LtxCard.refreshUserPatchedCards?.();
                    LtxCard.injectAliasActorCards?.(openListPickerModal, deps.notifyFn);
                    LtxCard.syncActorPanelUserActors?.();
                }
                if (typeof LtxActor !== 'undefined') LtxActor.refreshAllTagNames?.();

                if (deps.updateMainBtnFn) deps.updateMainBtnFn();
                if (deps.notifyFn) deps.notifyFn(`${item.code} 저장 완료`);
                editingCode = null;
                renderAudit();
            });

            return panel;
        }

        function renderAuditPagination(total, start, end) {
            if (!total) { paginationEl.style.display = 'none'; paginationEl.innerHTML = ''; return; }
            const totalPages = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));
            paginationEl.style.display = 'flex';
            paginationEl.innerHTML = `<span class="ltx-page-info">전체 ${total}건 중 ${start + 1}~${end}건 (${auditPage}/${totalPages}p)</span><div class="ltx-page-controls"><button type="button" class="ltx-mini-btn pg-first" ${auditPage <= 1 ? 'disabled' : ''}>|◀ 처음</button><button type="button" class="ltx-mini-btn pg-prev" ${auditPage <= 1 ? 'disabled' : ''}>◀ 이전</button><button type="button" class="ltx-mini-btn pg-next" ${end >= total ? 'disabled' : ''}>다음 ▶</button><button type="button" class="ltx-mini-btn pg-last" ${end >= total ? 'disabled' : ''}>끝 ▶|</button></div>`;
            const goToPage = (p) => { auditPage = Math.min(Math.max(1, p), totalPages); bodyEl.scrollTop = 0; renderAudit(); };
            paginationEl.querySelector('.pg-first').addEventListener('click', () => goToPage(1));
            paginationEl.querySelector('.pg-prev').addEventListener('click', () => goToPage(auditPage - 1));
            paginationEl.querySelector('.pg-next').addEventListener('click', () => goToPage(auditPage + 1));
            paginationEl.querySelector('.pg-last').addEventListener('click', () => goToPage(totalPages));
        }

        function renderAudit() {
            const userEditedMap = LtxIDB.getUserEditedMap();
            const userEditedCount = Object.keys(userEditedMap).length;
            const stats = { no_title: [], no_link: [], no_actors: [], no_cover: [], all_missing: [], user_edited: [] };

            for (const item of LtxIDB.items.values()) {
                if (!item?.code) continue;
                const mt = !item.title || !String(item.title).trim();
                const ml = !item.link || !String(item.link).trim();
                const ma = !Array.isArray(item.actors) || item.actors.length === 0;
                const mc = !item.cover || !String(item.cover).trim();
                const isUserEdited = Boolean(userEditedMap[item.code]);
                if (mt) stats.no_title.push(item);
                if (ml) stats.no_link.push(item);
                if (ma) stats.no_actors.push(item);
                if (mc) stats.no_cover.push(item);
                if (mt || ml || ma || mc) stats.all_missing.push({ item, mt, ml, ma, mc, isUserEdited });
                if (isUserEdited) stats.user_edited.push({ item, mt, ml, ma, mc, isUserEdited });
            }

            modal.querySelector('#idb-total-badge').textContent = `(총 ${LtxIDB.items.size}편)`;
            const tabLabels = {
                all_missing: '전체 누락',
                no_title: 'title 누락',
                no_link: 'link 누락',
                no_actors: 'actors 누락',
                no_cover: 'cover 누락',
                user_edited: '누락 수정'
            };
            modal.querySelectorAll('.ltx-modal-tab').forEach(t => {
                const f = t.dataset.filter;
                t.textContent = `${tabLabels[f] || f} (${stats[f].length})`;
            });

            const getAuditTimestamp = (it) => {
                const raw = it?.added_at || it?.date || '';
                if (!raw) return 0;
                const ms = typeof raw === 'number' ? raw : Date.parse(raw);
                return Number.isFinite(ms) ? ms : 0;
            };
            const formatAuditDate = (it) => {
                if (it?.added_at) {
                    const d = new Date(it.added_at);
                    if (!isNaN(d.getTime())) {
                        const pad = (n) => String(n).padStart(2, '0');
                        return `추가 ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
                    }
                    return `추가 ${String(it.added_at).slice(0, 10)}`;
                }
                if (it?.date) return `발매 ${it.date}`;
                return '날짜 없음';
            };

            let pool = filterType === 'user_edited' ? stats.user_edited : stats.all_missing;
            if (filterType === 'no_title') pool = pool.filter(x => x.mt);
            if (filterType === 'no_link') pool = pool.filter(x => x.ml);
            if (filterType === 'no_actors') pool = pool.filter(x => x.ma);
            if (filterType === 'no_cover') pool = pool.filter(x => x.mc);
            if (query) {
                const q = query.toLowerCase();
                pool = pool.filter(x => String(x.item.code).toLowerCase().includes(q) || String(x.item.title || '').toLowerCase().includes(q));
            }
            pool = pool.slice().sort((a, b) => getAuditTimestamp(a.item) - getAuditTimestamp(b.item));
            currentFiltered = pool;
            const totalPages = Math.max(1, Math.ceil(pool.length / AUDIT_PAGE_SIZE));
            if (auditPage > totalPages) auditPage = totalPages;
            if (auditPage < 1) auditPage = 1;
            const pageStart = (auditPage - 1) * AUDIT_PAGE_SIZE;
            const pageEnd = Math.min(pool.length, pageStart + AUDIT_PAGE_SIZE);
            selCntEl.textContent = String(selectedCodes.size);
            bodyEl.innerHTML = pool.length ? '' : `<div class="ltx-modal-empty">${filterType === 'user_edited' ? '누락이 보완된 작품이 없습니다.' : '누락된 작품이 없습니다.'}</div>`;

            const frag = document.createDocumentFragment();
            for (const { item, mt, ml, ma, mc, isUserEdited } of pool.slice(pageStart, pageEnd)) {
                const tags = [mt && 'title 없음', ml && 'link 없음', ma && 'actors 없음', mc && 'cover 없음'].filter(Boolean);
                const dateLabel = formatAuditDate(item);
                const wrap = document.createElement('div');
                wrap.className = 'ltx-audit-item-wrap';

                const row = document.createElement('div');
                row.className = 'ltx-ext-site-row';
                row.innerHTML = `
                    <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
                        <input type="checkbox" class="ltx-row-select-chk" ${selectedCodes.has(item.code) ? 'checked' : ''} />
                        <div class="ltx-ext-site-info">
                            <div class="ltx-ext-site-title">${LtxUtil.escapeHtml(item.code)} ${tags.length ? `<span style="color:#fbbf24;font-size:0.75rem;">[${tags.join(' · ')}]</span>` : `<span class="ltx-audit-edited-badge">보완 완료</span>`} <span style="color:#94a3b8;font-size:0.72rem;font-weight:400;margin-left:4px;">${LtxUtil.escapeHtml(dateLabel)}</span></div>
                            <div class="ltx-ext-site-url">${LtxUtil.escapeHtml(item.title || '(제목 없음)')}</div>
                        </div>
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;flex:none;">
                        <button type="button" class="ltx-mini-btn sync-one" ${(isBatchSyncing || syncingSingleCode === item.code) ? 'disabled' : ''} title="서버(?q=${LtxUtil.escapeHtml(item.code)})에서 최신 데이터 확인 및 업데이트">${syncingSingleCode === item.code ? '확인 중…' : '업데이트'}</button>
                        <button type="button" class="ltx-mini-btn edit">${editingCode === item.code ? '닫기' : '편집'}</button>
                        <button type="button" class="ltx-mini-btn danger">DB 삭제</button>
                    </div>
                `;
                row.querySelector('.ltx-row-select-chk').addEventListener('change', (e) => { e.target.checked ? selectedCodes.add(item.code) : selectedCodes.delete(item.code); selCntEl.textContent = String(selectedCodes.size); });
                row.querySelector('.sync-one').addEventListener('click', async () => {
                    if (isBatchSyncing || syncingSingleCode) return;
                    const syncWin = openBgSyncWindow(item.code);
                    if (!syncWin) {
                        setSyncStatusHtml('<span>팝업이 차단되어 서버 동기화 창을 열 수 없습니다. 브라우저 팝업 차단을 해제해 주세요.</span>', true);
                        return;
                    }
                    syncingSingleCode = item.code;
                    renderAudit();
                    setSyncStatusHtml(`<span><strong>${LtxUtil.escapeHtml(item.code)}</strong> 서버 데이터 확인 중…</span>`);
                    try {
                        const res = await fetchServerItemViaBgWindow(item.code);
                        if (!res.ok) {
                            setSyncStatusHtml(`<span><strong>${LtxUtil.escapeHtml(item.code)}</strong> ${res.closed ? '동기화 창이 닫혀 중단되었습니다.' : '서버 응답 시간 초과 또는 실패'}</span>`, true);
                        } else if (!res.item) {
                            setSyncStatusHtml(`<span><strong>${LtxUtil.escapeHtml(item.code)}</strong> 서버에서 일치하는 항목을 찾지 못했습니다.</span>`);
                        } else {
                            const { updated, changedFields, nextItem } = await applyServerItemUpdate(item.code, res.item);
                            if (updated) {
                                LtxCard.refreshUserPatchedCards?.();
                                LtxActor.refreshAllTagNames?.();
                                deps.updateMainBtnFn?.();
                                const fieldsText = changedFields.map(f => `<span class="ltx-audit-sync-field-tag">${LtxUtil.escapeHtml(f)}</span>`).join(' ');
                                const coverUrl = (nextItem?.cover || '').trim();
                                const coverHtml = /^https?:\/\//i.test(coverUrl)
                                    ? `<img class="ltx-audit-cover-preview" src="${LtxUtil.escapeHtml(coverUrl)}" referrerpolicy="no-referrer" alt="" />`
                                    : '';
                                setSyncStatusHtml(`
                                    <div class="ltx-audit-sync-row">
                                        <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                                            ${coverHtml}
                                            <span><strong>${LtxUtil.escapeHtml(item.code)}</strong> 갱신 완료 ${fieldsText}</span>
                                        </div>
                                        <button type="button" class="ltx-mini-btn ltx-sync-close-btn">닫기</button>
                                    </div>
                                `);
                                syncStatusEl.querySelector('.ltx-sync-close-btn')?.addEventListener('click', () => { syncStatusEl.style.display = 'none'; hideCoverZoom(); });
                                deps.notifyFn?.(`${item.code} 업데이트 완료 (${changedFields.join(', ')})`);
                            } else {
                                setSyncStatusHtml(`<span><strong>${LtxUtil.escapeHtml(item.code)}</strong> 서버에 새로 추가된 데이터가 없습니다.</span>`);
                            }
                        }
                    } finally {
                        destroyBgSyncWindow();
                        syncingSingleCode = null;
                        if (document.body.contains(modal)) renderAudit();
                    }
                });
                row.querySelector('.edit').addEventListener('click', () => {
                    editingCode = (editingCode === item.code) ? null : item.code;
                    renderAudit();
                });
                row.querySelector('.danger').addEventListener('click', async () => {
                    await LtxIDB.deleteCodes([item.code]);
                    selectedCodes.delete(item.code);
                    if (editingCode === item.code) editingCode = null;
                    if (deps.updateMainBtnFn) deps.updateMainBtnFn();
                    renderAudit();
                });
                wrap.appendChild(row);

                if (editingCode === item.code) {
                    wrap.appendChild(buildEditPanel(item, ml, ma, mc));
                }

                frag.appendChild(wrap);
            }
            bodyEl.appendChild(frag);
            renderAuditPagination(pool.length, pageStart, pageEnd);
        }

        modal.querySelectorAll('.ltx-modal-tab').forEach(t => t.addEventListener('click', () => {
            filterType = t.dataset.filter;
            auditPage = 1;
            selectedCodes.clear();
            editingCode = null;
            modal.querySelectorAll('.ltx-modal-tab').forEach(b => b.classList.toggle('active', b === t));
            renderAudit();
        }));
        modal.querySelector('#idb-audit-search').addEventListener('input', (e) => { query = e.target.value.trim(); auditPage = 1; renderAudit(); });
        syncAllBtn.addEventListener('click', async () => {
            if (isBatchSyncing) {
                batchSyncAborted = true;
                syncAllBtn.disabled = true;
                syncAllBtn.textContent = '중지 중…';
                return;
            }
            const targets = currentFiltered.map(x => x.item.code);
            if (!targets.length) { alert('업데이트할 누락 작품이 없습니다.'); return; }

            const syncWin = openBgSyncWindow(targets[0]);
            if (!syncWin) {
                setSyncStatusHtml('<span>팝업이 차단되어 서버 동기화 창을 열 수 없습니다. 브라우저 팝업 차단을 해제해 주세요.</span>', true);
                return;
            }

            isBatchSyncing = true;
            batchSyncAborted = false;
            syncAllBtn.textContent = '업데이트 중지';
            syncAllBtn.classList.remove('primary');
            syncAllBtn.classList.add('danger');
            renderAudit();

            let done = 0, updatedCnt = 0, unchangedCnt = 0, failCnt = 0, consecutiveFails = 0;
            let rateLimitAborted = false;
            const updatedDetails = [];
            const waitInterruptible = async (totalMs, labelFn) => {
                const start = Date.now();
                while (Date.now() - start < totalMs) {
                    if (batchSyncAborted || !document.body.contains(modal)) return false;
                    const remainSec = Math.max(0.1, (totalMs - (Date.now() - start)) / 1000);
                    if (labelFn) labelFn(remainSec);
                    await new Promise(r => setTimeout(r, Math.min(250, Math.max(50, totalMs - (Date.now() - start)))));
                }
                return !batchSyncAborted && document.body.contains(modal);
            };
            try {
                for (let idx = 0; idx < targets.length; idx++) {
                    const code = targets[idx];
                    if (batchSyncAborted || !document.body.contains(modal)) break;
                    const pct = Math.round((done / targets.length) * 100);
                    setSyncStatusHtml(`
                        <div class="ltx-audit-sync-row">
                            <span>서버 확인 중: <strong>${done + 1} / ${targets.length}</strong> (갱신 ${updatedCnt} · 변경없음 ${unchangedCnt}${failCnt ? ` · 실패 ${failCnt}` : ''}) — <code>${LtxUtil.escapeHtml(code)}</code></span>
                            <span>${pct}%</span>
                        </div>
                        <div class="ltx-audit-sync-bar"><div class="ltx-audit-sync-fill" style="width:${pct}%"></div></div>
                    `);
                    const res = await fetchServerItemViaBgWindow(code);
                    if (res.closed) {
                        batchSyncAborted = true;
                        break;
                    }
                    let didClaim = false;
                    if (!res.ok) {
                        failCnt++;
                        consecutiveFails++;
                    } else {
                        consecutiveFails = 0;
                        if (res.item) {
                            didClaim = Boolean(res.item.hasLink || res.item.linkId || (Array.isArray(res.item.resources) && res.item.resources.length));
                            const { updated, changedFields, nextItem } = await applyServerItemUpdate(code, res.item);
                            if (updated) {
                                updatedCnt++;
                                updatedDetails.push({
                                    code,
                                    title: nextItem?.title || '',
                                    cover: nextItem?.cover || '',
                                    changedFields
                                });
                            } else {
                                unchangedCnt++;
                            }
                        } else {
                            unchangedCnt++;
                        }
                    }
                    done++;

                    if (consecutiveFails >= 4) {
                        rateLimitAborted = true;
                        batchSyncAborted = true;
                        break;
                    }

                    if (idx < targets.length - 1 && !batchSyncAborted && document.body.contains(modal)) {
                        const nextPct = Math.round((done / targets.length) * 100);
                        let delayMs;
                        let reasonText;
                        if (consecutiveFails > 0) {
                            delayMs = Math.min(40000, 5000 * Math.pow(2, consecutiveFails - 1));
                            reasonText = `응답 실패 백오프 대기 중 (연속 ${consecutiveFails}회)`;
                        } else if (done % 15 === 0) {
                            delayMs = 15000 + Math.floor(Math.random() * 10001);
                            reasonText = `15건마다 과부하 방지 휴식 중`;
                        } else {
                            const baseMs = didClaim ? 2500 : 2000;
                            delayMs = baseMs + Math.floor(Math.random() * 1501);
                            reasonText = `서버 차단 방지 대기 중`;
                        }
                        const okToContinue = await waitInterruptible(delayMs, (remainSec) => {
                            setSyncStatusHtml(`
                                <div class="ltx-audit-sync-row">
                                    <span>${reasonText} (${remainSec.toFixed(1)}초): <strong>${done} / ${targets.length}</strong> (갱신 ${updatedCnt} · 변경없음 ${unchangedCnt}${failCnt ? ` · 실패 ${failCnt}` : ''})</span>
                                    <span>${nextPct}%</span>
                                </div>
                                <div class="ltx-audit-sync-bar"><div class="ltx-audit-sync-fill" style="width:${nextPct}%"></div></div>
                            `);
                        });
                        if (!okToContinue) break;
                    }
                }
            } finally {
                destroyBgSyncWindow();
                isBatchSyncing = false;
                syncAllBtn.disabled = false;
                syncAllBtn.textContent = '누락 일괄 업데이트';
                syncAllBtn.classList.remove('danger');
                syncAllBtn.classList.add('primary');
                if (document.body.contains(modal)) {
                    const statusLabel = rateLimitAborted ? '연속 실패(차단 의심)로 자동 중단됨' : (batchSyncAborted ? '중지됨' : '완료');
                    const finalPct = targets.length ? Math.round((done / targets.length) * 100) : 100;
                    const reportSelected = new Set();
                    const detailsHtml = updatedDetails.length
                        ? `
                        <div class="ltx-audit-sync-report-actions">
                            <label class="ltx-select-all-wrap">
                                <input type="checkbox" class="ltx-sync-report-all-chk" />
                                <span>데이터 수정, 보완이 완료된 항목 선택 (<strong class="ltx-sync-report-sel-cnt">0</strong>/${updatedDetails.length})</span>
                            </label>
                            <div style="display:flex;align-items:center;gap:6px;">
                                <button type="button" class="ltx-mini-btn save ltx-sync-send-edit-btn" disabled title="체크한 항목을 '누락 수정' 탭으로 보내 나중에 수정할 수 있게 저장">누락 수정 탭에 담기</button>
                                <button type="button" class="ltx-mini-btn ltx-sync-go-edit-btn" style="display:none;">누락 수정 탭 열기</button>
                            </div>
                        </div>
                        <div class="ltx-audit-sync-report">${updatedDetails.map(d => {
                            const coverUrl = (d.cover || '').trim();
                            const coverHtml = /^https?:\/\//i.test(coverUrl)
                                ? `<img class="ltx-audit-cover-preview" src="${LtxUtil.escapeHtml(coverUrl)}" referrerpolicy="no-referrer" alt="" />`
                                : '';
                            return `
                            <div class="ltx-audit-sync-report-item">
                                <input type="checkbox" class="ltx-sync-report-chk" data-code="${LtxUtil.escapeHtml(d.code)}" />
                                ${coverHtml}
                                <span class="ltx-audit-sync-report-code">${LtxUtil.escapeHtml(d.code)}</span>
                                <span class="ltx-audit-sync-report-fields">${d.changedFields.map(f => `<span class="ltx-audit-sync-field-tag">${LtxUtil.escapeHtml(f)}</span>`).join('')}</span>
                                <button type="button" class="ltx-mini-btn ltx-sync-row-edit-btn" data-code="${LtxUtil.escapeHtml(d.code)}">수정 완료</button>
                            </div>`;
                        }).join('')}</div>`
                        : `<div class="ltx-audit-sync-report-empty">새로 갱신된 항목이 없습니다.</div>`;
                    setSyncStatusHtml(`
                        <div class="ltx-audit-sync-row">
                            <span>일괄 업데이트 ${statusLabel}: 총 <strong>${done} / ${targets.length}</strong>건 (갱신 <strong>${updatedCnt}</strong> · 변경없음 ${unchangedCnt}${failCnt ? ` · 실패 ${failCnt}` : ''})</span>
                            <div style="display:flex;align-items:center;gap:8px;">
                                <span>${finalPct}%</span>
                                <button type="button" class="ltx-mini-btn ltx-sync-close-btn">결과 닫기</button>
                            </div>
                        </div>
                        <div class="ltx-audit-sync-bar"><div class="ltx-audit-sync-fill" style="width:${finalPct}%"></div></div>
                        ${detailsHtml}
                    `);
                    syncStatusEl.querySelector('.ltx-sync-close-btn')?.addEventListener('click', () => { syncStatusEl.style.display = 'none'; hideCoverZoom(); });

                    const allChk = syncStatusEl.querySelector('.ltx-sync-report-all-chk');
                    const selCntSpan = syncStatusEl.querySelector('.ltx-sync-report-sel-cnt');
                    const sendEditBtn = syncStatusEl.querySelector('.ltx-sync-send-edit-btn');
                    const goEditBtn = syncStatusEl.querySelector('.ltx-sync-go-edit-btn');
                    const syncReportSelUI = () => {
                        if (selCntSpan) selCntSpan.textContent = String(reportSelected.size);
                        if (sendEditBtn) sendEditBtn.disabled = reportSelected.size === 0;
                        if (allChk) {
                            allChk.checked = updatedDetails.length > 0 && reportSelected.size === updatedDetails.length;
                            allChk.indeterminate = reportSelected.size > 0 && reportSelected.size < updatedDetails.length;
                        }
                    };
                    if (allChk) {
                        allChk.addEventListener('change', () => {
                            updatedDetails.forEach(d => allChk.checked ? reportSelected.add(d.code) : reportSelected.delete(d.code));
                            syncStatusEl.querySelectorAll('.ltx-sync-report-chk').forEach(c => { c.checked = reportSelected.has(c.dataset.code); });
                            syncReportSelUI();
                        });
                    }
                    syncStatusEl.querySelectorAll('.ltx-sync-report-chk').forEach(chk => {
                        chk.addEventListener('change', () => {
                            chk.checked ? reportSelected.add(chk.dataset.code) : reportSelected.delete(chk.dataset.code);
                            syncReportSelUI();
                        });
                    });
                    if (sendEditBtn) {
                        sendEditBtn.addEventListener('click', () => {
                            if (!reportSelected.size) return;
                            let added = 0;
                            for (const c of reportSelected) {
                                const it = LtxIDB.items.get(c);
                                if (it && LtxIDB.saveUserEditedItem(c, it, [])) added++;
                            }
                            if (goEditBtn) goEditBtn.style.display = 'inline-flex';
                            deps.notifyFn?.(`${added}건을 '누락 수정' 탭에 저장했습니다.`);
                            renderAudit();
                        });
                    }
                    if (goEditBtn) {
                        goEditBtn.addEventListener('click', () => {
                            filterType = 'user_edited';
                            editingCode = null;
                            modal.querySelectorAll('.ltx-modal-tab').forEach(b => b.classList.toggle('active', b.dataset.filter === 'user_edited'));
                            renderAudit();
                        });
                    }
                    syncStatusEl.querySelectorAll('.ltx-sync-row-edit-btn').forEach(btn => {
                        btn.addEventListener('click', () => {
                            const c = btn.dataset.code;
                            const it = LtxIDB.items.get(c);
                            if (!it) return;
                            if (!LtxIDB.getUserEditedMap()[c]) LtxIDB.saveUserEditedItem(c, it, []);
                            filterType = 'user_edited';
                            editingCode = c;
                            modal.querySelectorAll('.ltx-modal-tab').forEach(b => b.classList.toggle('active', b.dataset.filter === 'user_edited'));
                            renderAudit();
                        });
                    });

                    if (updatedCnt > 0) {
                        LtxCard.refreshUserPatchedCards?.();
                        LtxActor.refreshAllTagNames?.();
                        deps.updateMainBtnFn?.();
                    }
                    deps.notifyFn?.(`누락 일괄 업데이트 ${statusLabel} (갱신 ${updatedCnt}건)`);
                    renderAudit();
                }
            }
        });
        modal.querySelector('#idb-del-sel').addEventListener('click', async () => {
            if (!selectedCodes.size || !confirm(`선택한 ${selectedCodes.size}건을 삭제하시겠습니까?`)) return;
            await LtxIDB.deleteCodes(Array.from(selectedCodes));
            selectedCodes.clear();
            if (deps.updateMainBtnFn) deps.updateMainBtnFn();
            renderAudit();
        });
        modal.querySelector('#idb-del-all').addEventListener('click', async () => {
            if (!currentFiltered.length || !confirm(`현재 필터의 ${currentFiltered.length}건 전체를 삭제하시겠습니까?`)) return;
            await LtxIDB.deleteCodes(currentFiltered.map(x => x.item.code));
            selectedCodes.clear();
            if (deps.updateMainBtnFn) deps.updateMainBtnFn();
            renderAudit();
        });
        renderAudit();
    }

    // 4. 한글 / 영문 / 초성 배우 자동완성 검색 모달 (Ctrl+K)
    function openActorKoEnSearchModal(targetInput) {
        const resolvedInput = targetInput || document.querySelector('.side .head input[type="search"], .search-wrap input[type="search"]');
        const KOEN_PAGE_SIZE = 30;
        let selectedIndex = 0, allMatches = [], currentMatches = [], visibleLimit = KOEN_PAGE_SIZE, insertMode = LtxActor.getSearchInsertMode();

        const { modal } = LtxUI.createModal({
            title: '한글 / 영문 / 초성 배우 검색',
            badgeHtml: '<span class="ltx-shortcut-hint">(Ctrl+K)</span>',
            narrow: true,
            innerHtml: `
                <div class="ltx-koen-mode-bar">
                    <span class="ltx-koen-mode-label">대표 이름 보유 배우 선택 시 입력 방식:</span>
                    <div class="ltx-koen-mode-group">
                        <button type="button" class="ltx-koen-mode-btn ${insertMode === 'rep' ? 'active' : ''}" data-mode="rep">대표 이름 입력</button>
                        <button type="button" class="ltx-koen-mode-btn ${insertMode === 'individual' ? 'active' : ''}" data-mode="individual">개별 이름 입력</button>
                    </div>
                </div>
                <div class="ltx-modal-toolbar">
                    <input type="text" class="ltx-modal-search ltx-koen-search-input" placeholder="한글, 초성(ㅅㅋㅁㅊ), 영문, 일본어, 대표이름 검색… (${LtxActor.actorCache.size}명)" />
                </div>
                <div class="ltx-modal-body ltx-koen-results"></div>
            `
        });

        const searchInput = modal.querySelector('.ltx-koen-search-input');
        const resultsEl = modal.querySelector('.ltx-koen-results');

        modal.querySelectorAll('.ltx-koen-mode-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                insertMode = btn.dataset.mode;
                LtxActor.setSearchInsertMode(insertMode);
                LtxCard.injectAliasActorCards(openListPickerModal, deps.notifyFn);
                modal.querySelectorAll('.ltx-koen-mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === insertMode));
                renderAutocomplete();
                searchInput.focus();
            });
        });

        function selectActorAndClose(item) {
            if (!item) return;
            const rep = (item.repName || '').trim();
            const val = (insertMode === 'rep' && rep) ? rep : item.jName;
            LtxUI.closeActiveModal();
            if (!resolvedInput) return;
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
            setter ? setter.call(resolvedInput, val) : (resolvedInput.value = val);
            resolvedInput.dispatchEvent(new Event('input', { bubbles: true }));
            resolvedInput.dispatchEvent(new Event('change', { bubbles: true }));
            requestAnimationFrame(() => resolvedInput.focus());
        }

        function appendMatchRows(startIdx, endIdx) {
            const frag = document.createDocumentFragment();
            for (let idx = startIdx; idx < endIdx; idx++) {
                const item = currentMatches[idx];
                const rep = (item.repName || '').trim();
                const repBadge = rep ? LtxActor.formatRepBadgeLabel(rep) : '';
                const cnt = LtxActor.actorCountsMap.get(item.jName) ?? 0;
                const row = document.createElement('button');
                row.type = 'button';
                row.className = `ltx-koen-item ${idx === selectedIndex ? 'selected' : ''}`;
                row.innerHTML = `
                    <div class="ltx-koen-main">
                        <span class="ltx-koen-kname">${LtxUtil.escapeHtml(item.kName || item.jName)}</span>
                        ${item.eName ? `<span class="ltx-koen-ename">(${LtxUtil.escapeHtml(item.eName)})</span>` : ''}
                        ${repBadge ? `<span class="ltx-koen-rep-badge ${insertMode === 'rep' ? 'active-target' : ''}">${LtxUtil.escapeHtml(repBadge)}</span>` : ''}
                    </div>
                    <div class="ltx-koen-right">
                        <span class="ltx-koen-jname ${rep && item.jName === rep ? 'is-rep-self' : ''} ${insertMode === 'individual' || !rep ? 'active-target' : ''}">${LtxUtil.escapeHtml(item.jName)}</span>
                        <span class="ltx-koen-card-count">${cnt}건</span>
                    </div>
                `;
                row.addEventListener('mouseenter', () => {
                    selectedIndex = idx;
                    resultsEl.querySelectorAll('.ltx-koen-item').forEach((el, i) => el.classList.toggle('selected', i === selectedIndex));
                });
                row.addEventListener('click', () => selectActorAndClose(item));
                frag.appendChild(row);
            }
            resultsEl.appendChild(frag);
        }

        function loadMoreMatches() {
            if (visibleLimit >= allMatches.length) return false;
            const prevLimit = visibleLimit;
            visibleLimit = Math.min(allMatches.length, visibleLimit + KOEN_PAGE_SIZE);
            currentMatches = allMatches.slice(0, visibleLimit);
            appendMatchRows(prevLimit, visibleLimit);
            return true;
        }

        function renderAutocomplete() {
            const raw = searchInput.value.trim(), qL = raw.toLowerCase(), qC = qL.replace(/\s+/g, ''), useCho = LtxUtil.isChosungQuery(raw);
            resultsEl.innerHTML = '';
            const all = Array.from(LtxActor.actorCache.values());
            if (!all.length) { resultsEl.innerHTML = `<div class="ltx-modal-empty">저장된 배우가 없습니다.</div>`; allMatches = []; currentMatches = []; return; }

            if (!raw) {
                allMatches = all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
            } else {
                const scoreMap = new Map(), matchedReps = new Set();
                for (const it of all) {
                    const score = Math.max(
                        LtxUtil.matchStringOrChosung(it.kName, qL, qC, useCho),
                        LtxUtil.matchStringOrChosung(it.eName, qL, qC, false),
                        LtxUtil.matchStringOrChosung(it.jName, qL, qC, false),
                        LtxUtil.matchStringOrChosung(it.repName, qL, qC, useCho)
                    );
                    if (score > 0) {
                        scoreMap.set(it.jName, { item: it, score });
                        if (it.repName?.trim()) matchedReps.add(it.repName.trim());
                    }
                }
                if (matchedReps.size > 0) {
                    for (const it of all) {
                        const r = (it.repName || '').trim();
                        if (r && matchedReps.has(r) && !scoreMap.has(it.jName)) scoreMap.set(it.jName, { item: it, score: 35 });
                    }
                }
                allMatches = Array.from(scoreMap.values())
                    .sort((a, b) => b.score - a.score || (b.item.updatedAt || 0) - (a.item.updatedAt || 0))
                    .map(s => s.item);
            }

            visibleLimit = KOEN_PAGE_SIZE;
            currentMatches = allMatches.slice(0, visibleLimit);
            if (!currentMatches.length) { resultsEl.innerHTML = `<div class="ltx-modal-empty">일치하는 배우가 없습니다.</div>`; return; }
            if (selectedIndex >= currentMatches.length) selectedIndex = 0;

            appendMatchRows(0, currentMatches.length);
        }

        resultsEl.addEventListener('scroll', () => {
            if (visibleLimit >= allMatches.length) return;
            if (resultsEl.scrollTop + resultsEl.clientHeight >= resultsEl.scrollHeight - 24) {
                loadMoreMatches();
            }
        }, { passive: true });

        // ArrowUp/Down navigation should NOT rebuild the whole dropdown; only toggle
        // the .selected class and scroll the current row into view.
        function refreshSelection() {
            resultsEl.querySelectorAll('.ltx-koen-item').forEach((el, i) => {
                el.classList.toggle('selected', i === selectedIndex);
            });
            const sel = resultsEl.querySelector('.ltx-koen-item.selected');
            if (sel) sel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }

        searchInput.addEventListener('input', () => { selectedIndex = 0; resultsEl.scrollTop = 0; renderAutocomplete(); });
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown' && currentMatches.length) {
                e.preventDefault();
                if (selectedIndex + 1 >= currentMatches.length) loadMoreMatches();
                selectedIndex = (selectedIndex + 1) % currentMatches.length;
                refreshSelection();
            }
            else if (e.key === 'ArrowUp' && currentMatches.length) { e.preventDefault(); selectedIndex = (selectedIndex - 1 + currentMatches.length) % currentMatches.length; refreshSelection(); }
            else if (e.key === 'Enter' && currentMatches[selectedIndex]) { e.preventDefault(); selectActorAndClose(currentMatches[selectedIndex]); }
        });
        renderAutocomplete();
        requestAnimationFrame(() => searchInput.focus());
    }

    // 5. 주입 카드용 내 리스트에 추가 모달
    async function openListPickerModal(code) {
        const clientId = localStorage.getItem('ltx.client') || '';
        const editKeys = LtxUtil.store.get('ltx.lists.keys', {});
        const ownedIndex = LtxUtil.store.get('ltx.lists.ownedIndex', {});

        const { modal } = LtxUI.createModal({
            title: '리스트에 추가',
            badgeHtml: `<span class="ltx-shortcut-hint">${LtxUtil.escapeHtml(code)}</span>`,
            narrow: true,
            innerHtml: `<div class="ltx-modal-body"><div class="ltx-modal-empty">내 리스트 불러오는 중…</div></div>`
        });
        const bodyEl = modal.querySelector('.ltx-modal-body');

        try {
            const qp = new URLSearchParams({ scope: 'mine', limit: '50', code, client: clientId });
            const headers = { Accept: 'application/json' };
            const keys = Object.entries(editKeys).slice(0, 60);
            if (keys.length) headers['X-LTX-Edit-Keys'] = JSON.stringify(Object.fromEntries(keys));

            const res = await fetch(`/api/lists?${qp.toString()}`, { headers, credentials: 'include' });
            const lists = (await res.json())?.items || [];
            bodyEl.innerHTML = lists.length ? '' : `<div class="ltx-modal-empty">생성된 내 리스트가 없습니다.</div>`;

            for (const list of lists) {
                let contains = list.probe?.code === code ? Boolean(list.probe.contains) : Array.isArray(ownedIndex[list.id]) && ownedIndex[list.id].includes(code);
                const row = document.createElement('button');
                row.type = 'button';
                row.className = `ltx-koen-item ${contains ? 'selected' : ''}`;
                row.innerHTML = `<div class="ltx-koen-main"><span class="ltx-koen-kname">${contains ? '✓ ' : ''}${LtxUtil.escapeHtml(list.title)}</span></div><span class="ltx-koen-card-count">${list.itemCount || 0}편</span>`;
                row.addEventListener('click', async () => {
                    row.disabled = true;
                    try {
                        const r = await fetch('/api/lists/items', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            credentials: 'include',
                            body: JSON.stringify({ id: list.id, code, action: contains ? 'remove' : 'add', client: clientId, editKey: editKeys[list.id] })
                        });
                        if (r.ok) {
                            contains = !contains;
                            list.itemCount = Math.max(0, (list.itemCount || 0) + (contains ? 1 : -1));
                            row.classList.toggle('selected', contains);
                            row.querySelector('.ltx-koen-kname').textContent = `${contains ? '✓ ' : ''}${list.title}`;
                            row.querySelector('.ltx-koen-card-count').textContent = `${list.itemCount}편`;
                            const set = new Set(Array.isArray(ownedIndex[list.id]) ? ownedIndex[list.id] : []);
                            contains ? set.add(code) : set.delete(code);
                            ownedIndex[list.id] = Array.from(set);
                            LtxUtil.store.set('ltx.lists.ownedIndex', ownedIndex);
                        }
                    } finally { row.disabled = false; }
                });
                bodyEl.appendChild(row);
            }
        } catch (e) {
            bodyEl.innerHTML = `<div class="ltx-modal-empty">리스트 목록을 불러오지 못했습니다.</div>`;
        }
    }

    function openItemEditModal(code, onSaved) {
        const rawCode = String(code || '').trim();
        if (!rawCode) return;
        const local = (typeof LtxCard !== 'undefined' && LtxCard.getLocalItemForCode)
            ? LtxCard.getLocalItemForCode(rawCode)
            : null;
        const item = local || { code: rawCode };

        const extSites = LtxCard.getExtSites();
        const popupBtnsHtml = extSites.length
            ? extSites.map((s, idx) => {
                const targetUrl = LtxCard.buildSearchUrl(s.urlTemplate, item.code || rawCode);
                return `<button type="button" class="ltx-mini-btn ltx-audit-site-btn" data-site-idx="${idx}" title="${LtxUtil.escapeHtml(targetUrl)} (클릭: 팝업+스크랩 / Ctrl·휠클릭: 새 탭)">${LtxUtil.escapeHtml(s.name)}</button>`;
            }).join('')
            : `<span class="ltx-ext-empty">등록된 extLink 사이트 없음</span>`;

        const { modal } = LtxUI.createModal({
            title: `작품 로컬 데이터 편집: ${LtxUtil.escapeHtml(rawCode)}`,
            narrow: true,
            innerHtml: `
                <div class="ltx-modal-body">
                    <div class="ltx-audit-popup-bar">
                        <span class="ltx-audit-popup-label">외부 검색 (팝업/스크랩):</span>
                        <input type="text" class="ltx-audit-search-override" placeholder="검색어 재정의 (비우면 품번 사용)" />
                        <div class="ltx-audit-popup-btns">${popupBtnsHtml}</div>
                    </div>
                    <div class="ltx-audit-sync-status" style="display:none;"></div>
                    <input type="hidden" class="edit-actors" />
                    <div class="ltx-audit-edit-grid">
                        <label class="ltx-audit-field">
                            <span class="ltx-audit-field-head">품번 (code)</span>
                            <input type="text" class="ltx-actor-input edit-code" value="${LtxUtil.escapeHtml(item.code || rawCode)}" />
                        </label>
                        <label class="ltx-audit-field">
                            <span class="ltx-audit-field-head">제목 (title)</span>
                            <input type="text" class="ltx-actor-input edit-title" value="${LtxUtil.escapeHtml(item.title || '')}" />
                        </label>
                        <label class="ltx-audit-field">
                            <span class="ltx-audit-field-head">발매일 (release_date)</span>
                            <input type="text" class="ltx-actor-input edit-date" value="${LtxUtil.escapeHtml(item.date || '')}" placeholder="예: 2023-01-01" />
                        </label>
                        <label class="ltx-audit-field">
                            <span class="ltx-audit-field-head">제작사 (maker)</span>
                            <input type="text" class="ltx-actor-input edit-maker" value="${LtxUtil.escapeHtml(item.maker || '')}" />
                        </label>
                        <label class="ltx-audit-field">
                            <span class="ltx-audit-field-head">장르 (genre, 쉼표 구분)</span>
                            <input type="text" class="ltx-actor-input edit-genres" value="${LtxUtil.escapeHtml(Array.isArray(item.genres) ? item.genres.join(', ') : '')}" />
                        </label>
                        <div class="ltx-audit-field">
                            <span class="ltx-audit-field-head">표지 (cover)</span>
                            <div class="ltx-audit-cover-row">
                                <input type="text" class="ltx-actor-input edit-cover" value="${LtxUtil.escapeHtml(item.cover || '')}" />
                                <img class="ltx-audit-cover-preview" referrerpolicy="no-referrer" alt="" style="display:none;" />
                            </div>
                        </div>
                        <div class="ltx-audit-field">
                            <span class="ltx-audit-field-head">배우 (actors)</span>
                            <div class="ltx-item-edit-actors"></div>
                            <button type="button" class="ltx-mini-btn ltx-item-edit-actor-add">+ 배우 추가</button>
                        </div>
                        <label class="ltx-audit-field">
                            <span class="ltx-audit-field-head">링크 (links, 한 줄에 하나)</span>
                            <textarea class="ltx-actor-input edit-link" rows="5" placeholder="마그넷 / ed2k 링크 (한 줄에 하나)"></textarea>
                        </label>
                    </div>
                    <div class="ltx-ext-form-actions">
                        <button type="button" class="ltx-modal-action-btn primary ltx-item-edit-save">로컬에 저장</button>
                        <button type="button" class="ltx-modal-action-btn ltx-item-edit-cancel">취소</button>
                    </div>
                </div>
            `
        });

        const actorsBox = modal.querySelector('.ltx-item-edit-actors');

        // 로컬에 저장된 링크를 모두 수집 (userEdited + IDB 원본 + DOM 카드/상세 링크 포함·중복 제거)
        function collectLinkLines() {
            const normCode = LtxUtil.normalizeCode(rawCode);
            const entry = (typeof LtxIDB.getUserEditedEntryFor === 'function') ? LtxIDB.getUserEditedEntryFor(rawCode) : null;

            let rawIdbItem = (typeof LtxIDB !== 'undefined' && LtxIDB.items) ? (LtxIDB.items.get(rawCode) || LtxIDB.items.get(normCode) || null) : null;
            if (!rawIdbItem && typeof LtxIDB !== 'undefined' && LtxIDB.items) {
                for (const [k, v] of LtxIDB.items.entries()) {
                    if (LtxUtil.normalizeCode(k) === normCode) { rawIdbItem = v; break; }
                }
            }

            const domLinks = [];
            document.querySelectorAll('article.card').forEach(card => {
                if (LtxUtil.normalizeCode(card.dataset.code || '') !== normCode) return;
                card.querySelectorAll('.copy-btn').forEach(btn => {
                    const t = (btn.getAttribute('title') || btn.dataset?.link || '').trim();
                    if (/^(?:magnet:|ed2k:\/\/|https?:\/\/)/i.test(t)) domLinks.push(t);
                });
                card.querySelectorAll('a[href^="magnet:"], a[href^="ed2k://"]').forEach(a => {
                    const href = (a.getAttribute('href') || '').trim();
                    if (href) domLinks.push(href);
                });
            });
            if (/^\/movie\//i.test(location.pathname)) {
                const pathCode = LtxUtil.normalizeCode(decodeURIComponent(location.pathname.replace(/^\/movie\//i, '').split(/[/?#]/)[0] || ''));
                if (pathCode === normCode) {
                    const mainEl = document.querySelector('main') || document.body;
                    mainEl?.querySelectorAll('.copy-btn, .ltx-local-link-copy').forEach(btn => {
                        const t = (btn.getAttribute('title') || btn.dataset?.link || '').trim();
                        if (/^(?:magnet:|ed2k:\/\/|https?:\/\/)/i.test(t)) domLinks.push(t);
                    });
                    mainEl?.querySelectorAll('a[href^="magnet:"], a[href^="ed2k://"]').forEach(a => {
                        const href = (a.getAttribute('href') || '').trim();
                        if (href) domLinks.push(href);
                    });
                }
            }

            const extractFromObj = (obj) => {
                if (!obj || typeof obj !== 'object') return [];
                return [obj.link, obj.links, obj.magnet, obj.magnets, obj.ed2k, obj.ed2ks, obj.download, obj.downloads, obj.files, obj.torrents, obj.sources];
            };
            const sources = [
                ...extractFromObj(entry),
                ...extractFromObj(rawIdbItem),
                ...extractFromObj(item),
                domLinks
            ];

            const lines = [];
            const seen = new Set();
            const pushValue = (val) => {
                if (val == null) return;
                if (Array.isArray(val)) {
                    val.forEach(pushValue);
                    return;
                }
                if (typeof val === 'object') {
                    pushValue(val.link || val.url || val.magnet || val.ed2k || val.href || '');
                    return;
                }
                const parts = String(val || '')
                    .split(/\r?\n|\s+(?=(?:magnet:|ed2k:\/\/|https?:\/\/))|(?=(?:magnet:|ed2k:\/\/))/i)
                    .map(s => s.replace(/^[,;\s]+|[,;\s]+$/g, '').trim())
                    .filter(Boolean);
                for (const p of parts) {
                    if (!seen.has(p)) { seen.add(p); lines.push(p); }
                }
            };
            for (const src of sources) pushValue(src);
            return lines;
        }
        const initialLinkLines = collectLinkLines();
        const initialLinkText = initialLinkLines.join('\n');
        modal.querySelector('.edit-link').value = initialLinkText;

        function addActorRow(jName = '', kName = '', eName = '') {
            const row = document.createElement('div');
            row.className = 'ltx-item-edit-actor-row';
            row.innerHTML = `
                <input type="text" class="ltx-actor-input row-jname" value="${LtxUtil.escapeHtml(jName)}" placeholder="일본어명 (jName)" />
                <input type="text" class="ltx-actor-input row-kname" value="${LtxUtil.escapeHtml(kName)}" placeholder="한글명 (kName)" />
                <input type="text" class="ltx-actor-input row-ename" value="${LtxUtil.escapeHtml(eName)}" placeholder="영문명 (eName)" />
                <button type="button" class="ltx-mini-btn danger row-remove">삭제</button>
            `;
            row.querySelector('.row-remove').addEventListener('click', () => row.remove());
            actorsBox.appendChild(row);
            return row;
        }

        const initialActors = Array.isArray(item.actors) ? item.actors : [];
        if (initialActors.length) {
            for (const a of initialActors) {
                const j = String(a || '').trim();
                if (!j) continue;
                const cached = LtxActor.actorCache.get(j);
                addActorRow(j, cached?.kName || '', cached?.eName || '');
            }
        } else addActorRow();

        // 스크랩 결과(.edit-actors 히든 입력) → 배우 행 재구성
        modal.querySelector('.edit-actors').addEventListener('input', (e) => {
            const names = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
            if (!names.length) return;
            actorsBox.innerHTML = '';
            for (const j of names) {
                const cached = LtxActor.actorCache.get(j);
                addActorRow(j, cached?.kName || '', cached?.eName || '');
            }
        });

        // 외부 사이트 팝업 버튼 바인딩 + 스크랩 자동입력 (감사 모달과 동일, 기존 값 덮어쓰기)
        modal.querySelectorAll('.ltx-audit-site-btn').forEach(btn => {
            const site = extSites[Number(btn.dataset.siteIdx)];
            if (!site) return;
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const overrideInput = modal.querySelector('.ltx-audit-search-override');
                const searchTerm = overrideInput?.value?.trim() || modal.querySelector('.edit-code').value.trim() || rawCode;
                const targetUrl = LtxCard.buildSearchUrl(site.urlTemplate, searchTerm);
                if (site.selectors && Object.keys(site.selectors).length) {
                    scrapeAndFill(site, searchTerm, modal, { overwrite: true });
                }
                openAuditSearchPopup(targetUrl, e);
            });
            btn.addEventListener('mousedown', (e) => {
                if (e.button === 1) {
                    e.preventDefault();
                    e.stopPropagation();
                    const overrideInput = modal.querySelector('.ltx-audit-search-override');
                    const searchTerm = overrideInput?.value?.trim() || modal.querySelector('.edit-code').value.trim() || rawCode;
                    const targetUrl = LtxCard.buildSearchUrl(site.urlTemplate, searchTerm);
                    window.open(targetUrl, '_blank', 'noopener,noreferrer');
                }
            });
            btn.addEventListener('auxclick', (e) => {
                if (e.button === 1) { e.preventDefault(); e.stopPropagation(); }
            });
        });

        // 표지 미리보기
        const coverInput = modal.querySelector('.edit-cover');
        const coverPreview = modal.querySelector('.ltx-audit-cover-preview');
        const syncCoverPreview = () => {
            const url = coverInput.value.trim();
            if (url && /^https?:\/\//i.test(url)) {
                coverPreview.src = url;
                coverPreview.style.display = 'block';
            } else {
                coverPreview.removeAttribute('src');
                coverPreview.style.display = 'none';
            }
        };
        coverPreview.addEventListener('error', () => { coverPreview.style.display = 'none'; });
        coverInput.addEventListener('input', syncCoverPreview);
        syncCoverPreview();
        upgradeCoverInputToHigherRes(coverInput);

        modal.querySelector('.ltx-item-edit-actor-add').addEventListener('click', () => addActorRow());
        modal.querySelector('.ltx-item-edit-cancel').addEventListener('click', () => LtxUI.closeActiveModal());

        modal.querySelector('.ltx-item-edit-save').addEventListener('click', async () => {
            const oldCode = String(item.code || rawCode).trim();
            const newCode = modal.querySelector('.edit-code').value.trim() || oldCode;
            const rows = Array.from(actorsBox.querySelectorAll('.ltx-item-edit-actor-row')).map(r => ({
                jName: r.querySelector('.row-jname').value.trim(),
                kName: r.querySelector('.row-kname').value.trim(),
                eName: r.querySelector('.row-ename').value.trim()
            })).filter(r => r.jName);

            const nextTitle = modal.querySelector('.edit-title').value.trim();
            const nextDate = modal.querySelector('.edit-date').value.trim();
            const nextMaker = modal.querySelector('.edit-maker').value.trim();
            const nextGenres = Array.from(new Set(modal.querySelector('.edit-genres').value.split(/[,，、]/).map(s => s.trim()).filter(Boolean)));
            const nextCover = modal.querySelector('.edit-cover').value.trim();
            const nextLinkLines = modal.querySelector('.edit-link').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
            const nextLink = nextLinkLines.join('\n');

            const prevItem = LtxIDB.items.get(oldCode) || { ...item };
            const updatedItem = {
                ...prevItem,
                code: newCode,
                title: nextTitle,
                actors: rows.map(r => r.jName),
                date: nextDate,
                maker: nextMaker,
                genres: nextGenres,
                cover: nextCover,
                link: nextLink,
                links: nextLinkLines
            };

            const editedFields = [];
            if (nextTitle !== String(prevItem.title || '').trim()) editedFields.push('title');
            if (nextLink !== initialLinkText || nextLink !== String(prevItem.link || '').trim()) editedFields.push('link');
            if (updatedItem.actors.join('\0') !== (Array.isArray(prevItem.actors) ? prevItem.actors.join('\0') : '')) editedFields.push('actors');
            if (nextCover !== String(prevItem.cover || '').trim()) editedFields.push('cover');
            if (nextMaker !== String(prevItem.maker || '').trim()) editedFields.push('maker');
            if (nextDate !== String(prevItem.date || '').trim()) editedFields.push('date');
            if (nextGenres.join('\0') !== (Array.isArray(prevItem.genres) ? prevItem.genres.join('\0') : '')) editedFields.push('genres');

            // 배우 이름 캐시 반영 (jName/kName/eName)
            let actorChanged = false;
            for (const r of rows) {
                if (!r.kName && !r.eName) continue;
                const prevActor = LtxActor.actorCache.get(r.jName);
                LtxActor.actorCache.set(r.jName, {
                    jName: r.jName,
                    kName: r.kName || r.jName,
                    eName: r.eName,
                    repName: prevActor?.repName || '',
                    updatedAt: Date.now()
                });
                LtxActor.noDataCache.delete(r.jName);
                LtxActor.ignoredCache.delete(r.jName);
                actorChanged = true;
            }
            if (actorChanged) {
                LtxActor.saveActorCache();
                LtxActor.saveNoDataCache();
                LtxActor.saveIgnoredCache();
            }

            if (newCode !== oldCode) {
                await LtxIDB.deleteCodes([oldCode]).catch(() => { });
                LtxIDB.items.delete(oldCode);
            }
            LtxIDB.items.set(newCode, updatedItem);
            LtxIDB.queueUpsert(updatedItem);
            await LtxIDB.flushUpserts();
            const prevEditedMap = LtxIDB.getUserEditedMap();
            if (editedFields.length > 0 || prevEditedMap[newCode] || prevEditedMap[oldCode]) {
                LtxIDB.saveUserEditedItem(newCode, updatedItem, editedFields);
            }

            for (const a of updatedItem.actors) {
                if (a && !LtxActor.actorCache.has(a) && !LtxActor.noDataCache.has(a) && !LtxActor.ignoredCache.has(a)) {
                    LtxActor.enqueueLookup(a, false);
                }
            }

            LtxUI.closeActiveModal();
            // 변경된 품번 카드와 변경 배우만 갱신 (전체 카드/스팬/태그 전수 새로고침은 수천 장 페이지에서 수 초 소요)
            if (typeof LtxCard !== 'undefined') {
                LtxCard.refreshUserPatchedCards?.([oldCode, newCode]);
                LtxCard.syncActorPanelUserActors?.();
                LtxCard.syncMovieDetailLocalData?.();
            }
            {
                const touchedActors = new Set([
                    ...(Array.isArray(prevItem.actors) ? prevItem.actors : []),
                    ...(updatedItem.actors || [])
                ]);
                for (const a of touchedActors) {
                    if (a) LtxActor.refreshAllDomActorSpans(String(a).trim());
                }
            }
            if (deps.notifyFn) deps.notifyFn('로컬 데이터 저장 완료');
            // 앨리어스 카드 주입/태그 전체 갱신은 저장 완료 피드백 후 다음 프레임에 위임
            requestAnimationFrame(() => {
                if (typeof LtxCard !== 'undefined') LtxCard.injectAliasActorCards?.(openListPickerModal, deps.notifyFn);
                if (actorChanged) LtxActor.refreshAllTagNames();
            });
            if (onSaved) onSaved(newCode, updatedItem);
        });
    }

    return {
        init,
        initPopupScrapeBridge,
        openActorManagerModal,
        openExtSitesManagerModal,
        openIdbAuditModal,
        openActorKoEnSearchModal,
        openListPickerModal,
        openItemEditModal
    };
})();