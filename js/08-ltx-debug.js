/* ==========================================================================
 * MODULE 8: 전역 디버그 헬퍼 (window.LtxDebug)
 * ========================================================================== */
const LtxDebug = {
    modules: { LtxUtil, LtxIDB, LtxActor, LtxCard, LtxUI, LtxModal },
    status() {
        const injectedCards = document.querySelectorAll('article.card[data-ltx-alias-injected="true"]').length;
        const totalCards = document.querySelectorAll('article.card').length;
        const summary = {
            'LtxUtil (공용 유틸)': { 상태: typeof LtxUtil === 'object' ? '✅ 정상' : '❌ 누락', 상세: 'store / copyText / chosung 활성' },
            'LtxIDB (IndexedDB)': { 상태: typeof LtxIDB === 'object' ? '✅ 정상' : '❌ 누락', 상세: `누적 작품 ${LtxIDB.items.size}편 (현재 총합 ${latestTotal}편)` },
            'LtxActor (AVDBS 배우)': { 상태: typeof LtxActor === 'object' ? '✅ 정상' : '❌ 누락', 상세: `캐시 ${LtxActor.actorCache.size}명 / 스킵 ${LtxActor.noDataCache.size}명 / 무시 ${LtxActor.ignoredCache.size}명` },
            'LtxCard (카드·찜·외부)': { 상태: typeof LtxCard === 'object' ? '✅ 정상' : '❌ 누락', 상세: `외부사이트 ${LtxCard.getExtSites().length}개 / 통합찜 ${LtxCard.getMergedWantSet().size}편 / 모드 [${LtxActor.getSearchInsertMode()}]` },
            'LtxModal (관리 모달 5종)': { 상태: typeof LtxModal === 'object' ? '✅ 정상' : '❌ 누락', 상세: '배우 / 외부링크 / IDB점검 / 한·EN검색 / 리스트피커' },
            'DOM & CSS 마운트': { 상태: document.querySelector('.ltx-custom-tools') ? '✅ 마운트됨' : '⚠️ 미마운트', 상세: `전체카드 ${totalCards}장 (다른명의주입 ${injectedCards}장)` }
        };
        console.table(summary);
        return summary;
    },
    findActor(keyword) {
        const q = String(keyword || '').trim().toLowerCase();
        return Array.from(LtxActor.actorCache.values()).filter(a =>
            a.jName.toLowerCase().includes(q) ||
            (a.kName && a.kName.toLowerCase().includes(q)) ||
            (a.eName && a.eName.toLowerCase().includes(q)) ||
            (a.repName && a.repName.toLowerCase().includes(q))
        );
    },
    findItem(code) {
        return LtxIDB.items.get(LtxUtil.normalizeCode(code)) || null;
    },
    refresh() {
        runEnhancements();
        console.log('[LtxDebug] UI 및 카드 강제 갱신 완료');
    }
};