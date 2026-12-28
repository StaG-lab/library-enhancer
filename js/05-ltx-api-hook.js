/* ==========================================================================
 * MODULE 5: API 복호화 후킹 및 데이터 누적 (document-start)
 * ========================================================================== */
const PREFIX = 'ltx-api-response-v1';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
let baseMetadata = null;
let latestTotal = 0;

function extractClaimedLinksFromPayload(obj) {
    const out = [];
    const seen = new Set();
    const visit = (val) => {
        if (val == null) return;
        if (typeof val === 'string') {
            const parts = val
                .split(/\r?\n|\s+(?=(?:magnet:|ed2k:\/\/))|(?=(?:magnet:|ed2k:\/\/))/i)
                .map(s => s.trim())
                .filter(Boolean);
            for (const p of parts) {
                if (/^(?:magnet:|ed2k:\/\/)/i.test(p) && !seen.has(p)) {
                    seen.add(p);
                    out.push(p);
                }
            }
            return;
        }
        if (Array.isArray(val)) {
            val.forEach(visit);
            return;
        }
        if (typeof val === 'object') {
            for (const [k, v] of Object.entries(val)) {
                if (typeof v === 'string' && /^(?:link|url|uri|magnet|ed2k|href|value)$/i.test(k) && v.trim()) {
                    const s = v.trim();
                    if (/^(?:magnet:|ed2k:\/\/|https?:\/\/)/i.test(s) && !seen.has(s)) {
                        seen.add(s);
                        out.push(s);
                    }
                }
                visit(v);
            }
        }
    };
    visit(obj);
    return out;
}

const recentClaimedCodes = [];

function applyClaimedLinksToIdb(codeHint, links) {
    if (!Array.isArray(links) || !links.length || typeof LtxIDB === 'undefined' || !LtxIDB.items) return;
    const rawCode = String(codeHint || '').trim();
    if (!rawCode) return;
    const norm = LtxUtil.normalizeCode(rawCode);
    let item = LtxIDB.items.get(rawCode) || LtxIDB.items.get(norm) || null;
    if (!item) {
        for (const [k, v] of LtxIDB.items.entries()) {
            if (LtxUtil.normalizeCode(k) === norm) { item = v; break; }
        }
    }
    const prevLinks = extractLinkLinesFromObject(item || {});
    const merged = [];
    const seen = new Set();
    for (const l of [...prevLinks, ...links]) {
        if (l && !seen.has(l)) { seen.add(l); merged.push(l); }
    }
    if (!merged.length || (item && merged.length === prevLinks.length)) return;
    const nextItem = {
        ...(item || { code: rawCode }),
        code: item?.code || rawCode,
        link: merged.join('\n'),
        links: merged
    };
    LtxIDB.items.set(nextItem.code, nextItem);
    LtxIDB.queueUpsert(nextItem);
}

function extractLinkLinesFromObject(obj) {
    if (!obj || typeof obj !== 'object') return [];
    const candidates = [
        obj.link, obj.links, obj.magnet, obj.magnets,
        obj.ed2k, obj.ed2ks, obj.download, obj.downloads,
        obj.torrents, obj.files, obj.sources
    ];
    const out = [];
    const seen = new Set();
    const pushVal = (val) => {
        if (val == null) return;
        if (Array.isArray(val)) {
            val.forEach(pushVal);
            return;
        }
        if (typeof val === 'object') {
            pushVal(val.link || val.url || val.magnet || val.ed2k || val.href || '');
            return;
        }
        const parts = String(val)
            .split(/\r?\n|\s+(?=(?:magnet:|ed2k:\/\/|https?:\/\/))|(?=(?:magnet:|ed2k:\/\/))/i)
            .map(s => s.replace(/^[,;\s]+|[,;\s]+$/g, '').trim())
            .filter(Boolean);
        for (const p of parts) {
            if (!seen.has(p)) {
                seen.add(p);
                out.push(p);
            }
        }
    };
    candidates.forEach(pushVal);
    return out;
}

function mergeResponseData(jsonData) {
    if (!jsonData || typeof jsonData !== 'object') return;
    if (!baseMetadata || jsonData.metadataIncluded !== false) {
        const { items, item, ...rest } = jsonData;
        baseMetadata = { ...baseMetadata, ...rest };
    }
    if (jsonData.genres || jsonData.genreMap || jsonData.genreList) {
        LtxUtil.setServerGenres(jsonData.genres || jsonData.genreMap || jsonData.genreList);
    }
    if (Array.isArray(jsonData.actorCounts)) LtxActor.syncActorCountsFromApi(jsonData.actorCounts);
    if (typeof jsonData.total === 'number') latestTotal = Math.max(latestTotal, jsonData.total);
    if (typeof jsonData.catalogTotal === 'number') latestTotal = Math.max(latestTotal, jsonData.catalogTotal);

    const rawItems = Array.isArray(jsonData.items)
        ? jsonData.items
        : Array.isArray(jsonData.data?.items)
            ? jsonData.data.items
            : (jsonData.item && jsonData.item.code)
                ? [jsonData.item]
                : (jsonData.data?.item && jsonData.data.item.code)
                    ? [jsonData.data.item]
                    : (jsonData.code ? [jsonData] : []);

    if (rawItems.length > 0) {
        for (const rawItem of rawItems) {
            if (!rawItem || !rawItem.code) continue;
            const code = String(rawItem.code).trim();
            const prev = LtxIDB.items.get(code) || {};
            const itemObj = { ...prev };

            for (const [k, v] of Object.entries(rawItem)) {
                if (v === null || v === undefined) continue;
                if (typeof v === 'string' && v.trim() === '' && prev[k]) continue;
                if (Array.isArray(v) && v.length === 0 && Array.isArray(prev[k]) && prev[k].length > 0) continue;
                itemObj[k] = v;
            }

            // 다양한 링크 필드(link, links, magnet, ed2k 등)와 기존 링크를 병합해 누락 방지
            const mergedLinks = [];
            const seenLinks = new Set();
            for (const l of [...extractLinkLinesFromObject(rawItem), ...extractLinkLinesFromObject(prev)]) {
                if (!seenLinks.has(l)) {
                    seenLinks.add(l);
                    mergedLinks.push(l);
                }
            }
            if (mergedLinks.length > 0) {
                itemObj.link = mergedLinks.join('\n');
                itemObj.links = mergedLinks;
            }

            itemObj.code = code;
            Object.assign(itemObj, LtxIDB.applyUserEditedToItem(itemObj));
            LtxIDB.items.set(code, itemObj);
            LtxIDB.queueUpsert(itemObj);

            if (Array.isArray(itemObj.actors)) {
                for (const actor of itemObj.actors) {
                    if (actor && !LtxActor.actorCache.has(actor) && !LtxActor.noDataCache.has(actor) && !LtxActor.ignoredCache.has(actor)) {
                        LtxActor.enqueueLookup(actor, false);
                    }
                }
            }
        }
        updateMainButtonCounter();
        requestAnimationFrame(() => LtxCard.injectAliasActorCards(LtxModal.openListPickerModal, flashStatus));
    }
}

const IS_LTX_HOST = (location.hostname === 'ltxlib.dpdns.org');
const IS_BG_SYNC_FRAME = IS_LTX_HOST && ((window.name === 'ltx_bg_sync_win')
    || (window.self !== window.top && window.name === 'ltx_bg_sync_frame')
    || location.hash.includes('ltx_bg_sync=1'));
const bgSyncChannel = (IS_LTX_HOST && typeof BroadcastChannel === 'function') ? new BroadcastChannel('ltx_bg_sync_v1') : null;

if (IS_BG_SYNC_FRAME) {
    const captureLinksAndSuppress = (msg) => {
        const text = String(msg ?? '');
        const found = extractClaimedLinksFromPayload(text);
        if (found.length > 0 && bgSyncChannel && typeof bgSyncChannel._notifyClaimResult === 'function') {
            bgSyncChannel._notifyClaimResult(found);
        }
    };
    const targets = [window];
    if (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow !== window) targets.push(unsafeWindow);
    for (const winObj of targets) {
        try {
            const origAlert = winObj.alert?.bind(winObj);
            winObj.alert = function (msg) {
                captureLinksAndSuppress(msg);
                if (/수동으로\s*복사|manual|copy|magnet:|ed2k:\/\//i.test(String(msg ?? ''))) return;
                return origAlert ? origAlert(msg) : undefined;
            };
        } catch (_) { }
        try {
            const origPrompt = winObj.prompt?.bind(winObj);
            winObj.prompt = function (msg, defaultVal) {
                captureLinksAndSuppress(`${msg ?? ''}\n${defaultVal ?? ''}`);
                if (/수동으로\s*복사|manual|copy|magnet:|ed2k:\/\//i.test(`${msg ?? ''} ${defaultVal ?? ''}`)) {
                    return defaultVal ?? '';
                }
                return origPrompt ? origPrompt(msg, defaultVal) : null;
            };
        } catch (_) { }
        try {
            if (winObj.navigator?.clipboard) {
                const origWriteText = winObj.navigator.clipboard.writeText?.bind(winObj.navigator.clipboard);
                Object.defineProperty(winObj.navigator.clipboard, 'writeText', {
                    configurable: true,
                    value: async (text) => {
                        captureLinksAndSuppress(text);
                        try {
                            if (origWriteText) await origWriteText(text);
                        } catch (_) { }
                        return undefined;
                    }
                });
            }
        } catch (_) { }
    }
}

if (IS_BG_SYNC_FRAME && bgSyncChannel) {
    let navFallbackTimer = null;
    let activeClaimWaiters = [];

    const notifyClaimResult = (links) => {
        if (!Array.isArray(links) || !links.length) return;
        for (const fn of activeClaimWaiters) {
            try { fn(links); } catch (_) { }
        }
    };
    bgSyncChannel._notifyClaimResult = notifyClaimResult;

    const postSyncMsg = (payload) => {
        try { bgSyncChannel.postMessage(payload); } catch (_) { }
        const syncTarget = (window.opener && !window.opener.closed) ? window.opener : (window.self !== window.top ? window.top : null);
        if (syncTarget) {
            try { syncTarget.postMessage(payload, location.origin); } catch (_) { }
        }
    };

    const waitForClaimLinks = (timeoutMs = 2000) => new Promise((resolve) => {
        let done = false;
        const onRes = (links) => {
            if (done) return;
            done = true;
            activeClaimWaiters = activeClaimWaiters.filter(f => f !== onRes);
            clearTimeout(timer);
            resolve(links);
        };
        const timer = setTimeout(() => {
            if (done) return;
            done = true;
            activeClaimWaiters = activeClaimWaiters.filter(f => f !== onRes);
            resolve([]);
        }, timeoutMs);
        activeClaimWaiters.push(onRes);
    });

    const findMatchingCard = (normCode) => {
        for (const article of document.querySelectorAll('article[data-code]')) {
            const attrCode = (article.getAttribute('data-code') || '').trim();
            if (attrCode && LtxUtil.normalizeCode(attrCode) === normCode) return article;
        }
        return null;
    };

    const handleBgClaimLinks = async (code) => {
        const normCode = LtxUtil.normalizeCode(code);
        const collected = [];
        const seen = new Set();
        const addLinks = (arr) => {
            for (const l of arr || []) {
                if (l && !seen.has(l)) { seen.add(l); collected.push(l); }
            }
        };

        try {
            // 카드가 렌더될 때까지 대기 (최대 2.5초)
            let article = null;
            const cardDeadline = Date.now() + 2500;
            while (Date.now() <= cardDeadline) {
                article = findMatchingCard(normCode);
                if (article) break;
                const detailBtns = document.querySelectorAll('div.resource-acts > button.res-btn.copy-btn');
                if (detailBtns.length > 0) break;
                await new Promise(r => setTimeout(r, 120));
            }

            if (article) {
                const multiBtn = article.querySelector('div.actions > div.copy-group > button.btn.copy-multi, button.btn.copy-multi');
                if (multiBtn) {
                    multiBtn.click();
                    // 모달(dialog) 내 copy-act 버튼 대기 (최대 1.5초)
                    let actBtns = [];
                    const dlgDeadline = Date.now() + 1500;
                    while (Date.now() <= dlgDeadline) {
                        actBtns = Array.from(document.querySelectorAll('dialog ul > li > div.res-acts > button.act.copy-act, dialog button.act.copy-act'));
                        if (actBtns.length > 0) break;
                        await new Promise(r => setTimeout(r, 80));
                    }
                    for (const actBtn of actBtns) {
                        const waitP = waitForClaimLinks(2500);
                        actBtn.click();
                        const got = await waitP;
                        addLinks(got);
                        await new Promise(r => setTimeout(r, 500 + Math.floor(Math.random() * 301)));
                    }
                    document.querySelectorAll('dialog[open]').forEach(dlg => {
                        try { dlg.close?.(); } catch (_) { }
                    });
                } else {
                    const copyBtn = article.querySelector('div.actions > button.btn.copy-btn, button.btn.copy-btn');
                    if (copyBtn) {
                        const waitP = waitForClaimLinks(2500);
                        copyBtn.click();
                        const got = await waitP;
                        addLinks(got);
                    }
                }
            } else {
                const detailBtns = Array.from(document.querySelectorAll('div.resource-acts > button.res-btn.copy-btn'));
                for (const btn of detailBtns) {
                    const waitP = waitForClaimLinks(2500);
                    btn.click();
                    const got = await waitP;
                    addLinks(got);
                    await new Promise(r => setTimeout(r, 500 + Math.floor(Math.random() * 301)));
                }
            }
        } catch (_) { }

        postSyncMsg({ type: 'LTX_BG_CLAIM_DONE', code, links: collected });
    };

    const onBgCmd = (msg) => {
        if (!msg || !msg.type) return;
        if (msg.type === 'LTX_BG_SYNC_NAVIGATE' && msg.code) {
            if (navFallbackTimer) { clearTimeout(navFallbackTimer); navFallbackTimer = null; }
            const targetPath = `/?q=${encodeURIComponent(msg.code)}#ltx_bg_sync=1`;
            let navigatedBySpa = false;
            try {
                history.pushState(null, '', targetPath);
                window.dispatchEvent(new PopStateEvent('popstate'));
                navigatedBySpa = true;
            } catch (_) { }
            if (!navigatedBySpa) {
                location.href = `https://ltxlib.dpdns.org${targetPath}`;
            } else {
                navFallbackTimer = setTimeout(() => {
                    location.href = `https://ltxlib.dpdns.org${targetPath}`;
                }, 3000);
            }
        } else if (msg.type === 'LTX_BG_CLAIM_LINKS' && msg.code) {
            handleBgClaimLinks(msg.code);
        }
    };

    bgSyncChannel.addEventListener('message', (e) => onBgCmd(e.data));
    window.addEventListener('message', (e) => {
        if (e.origin === location.origin) onBgCmd(e.data);
    });
    bgSyncChannel._clearNavFallback = () => {
        if (navFallbackTimer) { clearTimeout(navFallbackTimer); navFallbackTimer = null; }
    };
}

function postBgDomCoverIfNeeded(items) {
    if (!IS_BG_SYNC_FRAME || !bgSyncChannel || !Array.isArray(items) || !items.length) return;
    const missing = items.filter(it => it?.code && !(typeof it.cover === 'string' && it.cover.trim()));
    if (!missing.length) return;
    const deadline = Date.now() + 1500;
    const check = () => {
        const articles = document.querySelectorAll('article[data-code]');
        let foundAny = false;
        for (const it of missing) {
            const normTarget = LtxUtil.normalizeCode(it.code);
            for (const article of articles) {
                const attrCode = (article.getAttribute('data-code') || '').trim();
                if (attrCode && LtxUtil.normalizeCode(attrCode) === normTarget) {
                    const img = article.querySelector('div.cover > a > img');
                    const src = img?.getAttribute('src') || img?.currentSrc || img?.src || '';
                    if (src && /^https?:\/\//i.test(src)) {
                        bgSyncChannel.postMessage({ type: 'LTX_API_ITEMS_COVER', code: it.code, cover: src.trim() });
                        foundAny = true;
                        break;
                    }
                }
            }
        }
        if (!foundAny && Date.now() <= deadline) setTimeout(check, 150);
    };
    setTimeout(check, 150);
}

if (IS_LTX_HOST) {
    const origDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    crypto.subtle.decrypt = async function (algorithm, key, data) {
        const decryptedBuffer = await origDecrypt(algorithm, key, data);
        try {
            if (algorithm && algorithm.additionalData) {
                const aad = JSON.parse(decoder.decode(algorithm.additionalData));
                if (Array.isArray(aad) && aad[0] === PREFIX && aad[4] && aad[4].startsWith('/api/')) {
                    let plainBuffer = decryptedBuffer.slice(0);
                    if (aad[6] === 'gzip') {
                        const stream = new Blob([plainBuffer]).stream().pipeThrough(new DecompressionStream('gzip'));
                        plainBuffer = await new Response(stream).arrayBuffer();
                    }
                    const parsed = JSON.parse(decoder.decode(plainBuffer));
                    if (aad[4].startsWith('/api/resources/claim')) {
                        const claimedLinks = extractClaimedLinksFromPayload(parsed);
                        if (IS_BG_SYNC_FRAME) {
                            if (bgSyncChannel && typeof bgSyncChannel._notifyClaimResult === 'function') {
                                bgSyncChannel._notifyClaimResult(claimedLinks);
                            }
                            const payload = { type: 'LTX_API_CLAIM_RESULT', links: claimedLinks };
                            if (bgSyncChannel) bgSyncChannel.postMessage(payload);
                            const syncTarget = (window.opener && !window.opener.closed) ? window.opener : (window.self !== window.top ? window.top : null);
                            if (syncTarget) syncTarget.postMessage(payload, location.origin);
                        } else if (claimedLinks.length > 0) {
                            const codeFromPayload = parsed?.code || parsed?.items?.[0]?.code || parsed?.data?.code || recentClaimedCodes.shift() || '';
                            if (codeFromPayload) applyClaimedLinksToIdb(codeFromPayload, claimedLinks);
                            mergeResponseData(parsed);
                        }
                    } else if (IS_BG_SYNC_FRAME && aad[4].startsWith('/api/items')) {
                        if (bgSyncChannel && typeof bgSyncChannel._clearNavFallback === 'function') bgSyncChannel._clearNavFallback();
                        const payload = {
                            type: 'LTX_API_ITEMS_SYNC',
                            url: aad[4],
                            items: Array.isArray(parsed?.items) ? parsed.items : []
                        };
                        if (bgSyncChannel) bgSyncChannel.postMessage(payload);
                        const syncTarget = (window.opener && !window.opener.closed) ? window.opener : (window.self !== window.top ? window.top : null);
                        if (syncTarget) syncTarget.postMessage(payload, location.origin);
                        postBgDomCoverIfNeeded(payload.items);
                    } else if (!IS_BG_SYNC_FRAME) {
                        mergeResponseData(parsed);
                    }
                }
            }
        } catch (e) { }
        return decryptedBuffer;
    };

    // 비암호화 JSON API 응답(/api/*)에서도 작품/링크 데이터를 비동기 수집 + claim 요청 code 추적
    if (typeof window.fetch === 'function') {
        const origFetch = window.fetch.bind(window);
        window.fetch = async function (...args) {
            try {
                const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
                const parsedUrl = reqUrl ? new URL(reqUrl, location.origin) : null;
                if (!IS_BG_SYNC_FRAME && parsedUrl && parsedUrl.origin === location.origin && parsedUrl.pathname.startsWith('/api/resources/claim')) {
                    const bodyStr = typeof args[1]?.body === 'string' ? args[1].body : '';
                    if (bodyStr) {
                        const reqJson = JSON.parse(bodyStr);
                        const reqCode = reqJson?.items?.[0]?.code || reqJson?.code || '';
                        if (reqCode) {
                            recentClaimedCodes.push(String(reqCode).trim());
                            if (recentClaimedCodes.length > 20) recentClaimedCodes.shift();
                        }
                    }
                }
            } catch (_) { }

            const res = await origFetch(...args);
            try {
                const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
                const parsedUrl = reqUrl ? new URL(reqUrl, location.origin) : null;
                if (!IS_BG_SYNC_FRAME && parsedUrl && parsedUrl.origin === location.origin && parsedUrl.pathname.startsWith('/api/')) {
                    const ct = res.headers?.get?.('content-type') || '';
                    if (/json/i.test(ct)) {
                        res.clone().json().then(data => {
                            if (data && typeof data === 'object' && (Array.isArray(data.items) || data.item?.code || data.data?.items || data.data?.item?.code || data.code)) {
                                mergeResponseData(data);
                            }
                        }).catch(() => { });
                    }
                }
            } catch (_) { }
            return res;
        };
    }

    if (!IS_BG_SYNC_FRAME) {
        LtxIDB.loadAll(() => {
            updateMainButtonCounter();
            requestAnimationFrame(() => LtxCard.injectAliasActorCards(LtxModal.openListPickerModal, flashStatus));
        });
    }
}