/* ==========================================================================
 * MODULE 5: API 복호화 후킹 및 데이터 누적 (document-start)
 * ========================================================================== */
const PREFIX = 'ltx-api-response-v1';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
let baseMetadata = null;
let latestTotal = 0;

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

if (IS_BG_SYNC_FRAME && bgSyncChannel) {
    let navFallbackTimer = null;
    bgSyncChannel.addEventListener('message', (e) => {
        const msg = e.data;
        if (!msg || msg.type !== 'LTX_BG_SYNC_NAVIGATE' || !msg.code) return;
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
                    if (IS_BG_SYNC_FRAME && aad[4].startsWith('/api/items')) {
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

    // 비암호화 JSON API 응답(/api/*)에서도 작품/링크 데이터를 비동기 수집
    if (!IS_BG_SYNC_FRAME && typeof window.fetch === 'function') {
        const origFetch = window.fetch.bind(window);
        window.fetch = async function (...args) {
            const res = await origFetch(...args);
            try {
                const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
                const parsedUrl = reqUrl ? new URL(reqUrl, location.origin) : null;
                if (parsedUrl && parsedUrl.origin === location.origin && parsedUrl.pathname.startsWith('/api/')) {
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