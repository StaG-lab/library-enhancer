// ==UserScript==
// @name         LTX Library Enhancer For Korean Users
// @namespace    https://github.com/StaG-lab/library-enhancer
// @version      1.2.20
// @description  배우 한글/영문/초성 검색, 다중 명의(대표 이름) 통합 검색, JSON/CSV 내보내기, 외부 검색 사이트(extLink) 기능
// @author       StaGV
// @match        https://ltxlib.dpdns.org/*
// @match        https://jasna-ltx-2cq.pages.dev/*
// @match        *://*/*
// @connect      www.avdbs.com
// @connect      www.google.com
// @connect      www.poomki.net
// @connect      poomki.net
// @connect      raw.githubusercontent.com
// @connect      *
// @grant        GM_xmlhttpRequest
// @grant        GM.xmlHttpRequest
// @grant        GM_getResourceText
// @grant        GM_addStyle
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_openInTab
// @grant        unsafeWindow
// @updateURL    https://raw.githubusercontent.com/StaG-lab/library-enhancer/refs/heads/main/LTX-Library-Enhancer-For-Korean.user.js
// @downloadURL  https://raw.githubusercontent.com/StaG-lab/library-enhancer/refs/heads/main/LTX-Library-Enhancer-For-Korean.user.js
// @require      https://raw.githubusercontent.com/StaG-lab/library-enhancer/refs/heads/main/js/06-ltx-export-autoscroll.js?v=1.2.20
// @resource     LTX_CSS https://raw.githubusercontent.com/StaG-lab/library-enhancer/refs/heads/main/css/ltx-enhancer.css?v=1.2.20
// @require      https://raw.githubusercontent.com/StaG-lab/library-enhancer/refs/heads/main/js/01-ltx-utils-storage.js?v=1.2.20
// @require      https://raw.githubusercontent.com/StaG-lab/library-enhancer/refs/heads/main/js/02-ltx-actor-finder.js?v=1.2.20
// @require      https://raw.githubusercontent.com/StaG-lab/library-enhancer/refs/heads/main/js/07-ltx-dom-enhancer.js?v=1.2.20
// @require      https://raw.githubusercontent.com/StaG-lab/library-enhancer/refs/heads/main/js/03-ltx-card-dom.js?v=1.2.20
// @require      https://raw.githubusercontent.com/StaG-lab/library-enhancer/refs/heads/main/js/05-ltx-api-hook.js?v=1.2.20
// @require      https://raw.githubusercontent.com/StaG-lab/library-enhancer/refs/heads/main/js/04-ltx-modals.js?v=1.2.20
// @require      https://raw.githubusercontent.com/StaG-lab/library-enhancer/refs/heads/main/js/08-ltx-debug.js?v=1.2.20
// @run-at       document-start
// ==/UserScript==
/* global DecompressionStream, LtxUtil, LtxUI, LtxActor, LtxCard, LtxIDB, LtxModal,
           PREFIX, baseMetadata, latestTotal, mergeResponseData, IS_BG_SYNC_FRAME,
           parseCsvToRows, flashStatus, updateMainButtonCounter, isAutoScrolling,
           PENDING_AUTOSCROLL_KEY, toggleAutoScroll, runEnhancements, registerGmMenuCommands, LtxDebug */
(function () {
    'use strict';

    /* ==========================================================================
     * 초기화 (모든 모듈 로드 후 실행)
     * ========================================================================== */
    const IS_LTX_HOST = (location.hostname === 'ltxlib.dpdns.org' || location.hostname.endsWith('.jasna-ltx-2cq.pages.dev'));

    function init() {
        if (!IS_LTX_HOST) {
            if (window.self === window.top && window.name === 'ltx_audit_lookup_popup') {
                LtxModal.initPopupScrapeBridge();
            }
            return;
        }
        if (IS_BG_SYNC_FRAME) return;
        if (typeof GM_getResourceText === 'function' && typeof GM_addStyle === 'function') {
            GM_addStyle(GM_getResourceText('LTX_CSS'));
        }

        // 모달 모듈(04-ltx-modals.js)에 콜백 주입
        LtxModal.init({
            parseCsvFn: parseCsvToRows,
            notifyFn: flashStatus,
            updateMainBtnFn: updateMainButtonCounter
        });

        registerGmMenuCommands();
        runEnhancements();

        if (sessionStorage.getItem(PENDING_AUTOSCROLL_KEY) === '1' && location.pathname === '/' && !location.search) {
            sessionStorage.removeItem(PENDING_AUTOSCROLL_KEY);
            let tries = 0;
            const timer = setInterval(() => {
                if ((document.querySelectorAll('article.card').length > 0 && !document.querySelector('.sk-replace')) || ++tries >= 30) {
                    clearInterval(timer);
                    if (!isAutoScrolling) toggleAutoScroll();
                }
            }, 300);
        }

        document.addEventListener('keydown', (e) => {
            if (LtxUI.isModalOpen && e.key === 'Escape') {
                e.preventDefault(); e.stopPropagation();
                LtxUI.closeActiveModal();
                return;
            }
            if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
                e.preventDefault(); e.stopPropagation();
                LtxModal.openActorKoEnSearchModal();
            }
        }, true);

        const onRoute = () => requestAnimationFrame(runEnhancements);
        const origPush = history.pushState;
        history.pushState = function (...a) { const r = origPush.apply(this, a); onRoute(); return r; };
        const origReplace = history.replaceState;
        history.replaceState = function (...a) { const r = origReplace.apply(this, a); onRoute(); return r; };
        window.addEventListener('popstate', onRoute);
        window.addEventListener('hashchange', onRoute);

        let scheduled = false;
        // Scope observation to the card grid container (main.main) rather than the whole body,
        // so dynamic DOM changes outside .main/.grid don't re-trigger runEnhancements().
        const observerTarget = document.querySelector('main.main') || document.body;
        new MutationObserver(() => {
            if (LtxUI.isModalOpen || scheduled) return;
            scheduled = true;
            requestAnimationFrame(() => { runEnhancements(); scheduled = false; });
        }).observe(observerTarget, { childList: true, subtree: true });

        // 페이지 전역 window 디버깅 헬퍼 노출
        const targetWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
        targetWin.LtxDebug = LtxDebug;
    }

    if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', init);
    else init();
})();