/* ==========================================================================
 * MODULE 6: JSON / CSV 내보내기, 파일 병합 및 자동 스크롤
 * ========================================================================== */
const CSV_HEADERS = ['code', 'title', 'title_zh', 'actors', 'maker', 'date', 'score', 'rawScore', 'votes', 'added_at', 'pending', 'url', 'cover', 'shot', 'subtitle', 'link'];

function escapeCsvField(val) {
    if (val === null || val === undefined) return '';
    const str = String(val);
    return /[\",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function downloadCsv(itemsArray, filename, extraActorMap = {}) {
    const rows = [CSV_HEADERS.join(',')];
    for (const item of itemsArray) {
        const actorsStr = Array.isArray(item.actors)
            ? item.actors.map(a => LtxActor.formatActorForCsv(a, extraActorMap)).join(' / ')
            : (item.actors || '');
        let addedIso = '';
        if (item.added_at) {
            const d = new Date(item.added_at);
            addedIso = isNaN(d.getTime()) ? String(item.added_at) : d.toISOString();
        }
        const pendingVal = (item.pending === true || String(item.pending).toUpperCase() === 'TRUE') ? 'TRUE' : 'FALSE';
        rows.push([item.code, item.title, item.title_zh, actorsStr, item.maker, item.date, item.score, item.rawScore, item.votes, addedIso, pendingVal, item.url, item.cover, item.shot, item.subtitle, item.link].map(escapeCsvField).join(','));
    }
    LtxUtil.triggerBlobDownload(new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }), filename);
}

function parseCsvToRows(text) {
    const clean = text.replace(/^\uFEFF/, '');
    const rows = []; let row = []; let field = ''; let inQuotes = false;
    for (let i = 0; i < clean.length; i++) {
        const c = clean[i];
        if (inQuotes) {
            if (c === '"') { if (clean[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; }
            else field += c;
        } else if (c === '"') inQuotes = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\r' || c === '\n') {
            if (c === '\r' && clean[i + 1] === '\n') i++;
            row.push(field);
            if (row.length > 1 || row[0] !== '') rows.push(row);
            row = []; field = '';
        } else field += c;
    }
    if (field !== '' || row.length > 0) { row.push(field); if (row.length > 1 || row[0] !== '') rows.push(row); }
    return rows;
}

function buildActorDict(itemsArray, extra = {}) {
    const dict = { ...extra };
    for (const item of itemsArray) {
        if (!Array.isArray(item.actors)) continue;
        for (const jName of item.actors) {
            if (!jName) continue;
            const cached = LtxActor.actorCache.get(jName);
            if (cached) dict[jName] = { jName: cached.jName, kName: cached.kName || cached.jName, eName: cached.eName || '', ...(cached.repName ? { repName: cached.repName } : {}) };
            else if (!dict[jName]) dict[jName] = { jName, kName: jName, eName: '' };
        }
    }
    return dict;
}

function exportCurrentJson() {
    const items = Array.from(LtxIDB.items.values());
    const dateStr = LtxUtil.formatKstDate();
    LtxUtil.downloadJson({ ...(baseMetadata || {}), exportedAt: new Date().toISOString(), accumulatedCount: items.length, total: latestTotal || items.length, actorName: buildActorDict(items), items }, `ltx-items-${dateStr}-${items.length}ea.json`);
}

function exportCurrentCsv() {
    const items = Array.from(LtxIDB.items.values());
    const dateStr = LtxUtil.formatKstDate();
    downloadCsv(items, `ltx-items-${dateStr}-${items.length}ea.csv`);
}

function handleMergeJsonFiles() {
    LtxUtil.selectLocalFiles('.json,application/json', async (files) => {
        try {
            const map = new Map(); let meta = {}; let dict = {};
            for (const file of files) {
                const parsed = JSON.parse(await file.text());
                if (Array.isArray(parsed)) parsed.forEach(it => { if (it?.code) map.set(String(it.code).trim(), it); });
                else if (parsed && typeof parsed === 'object') {
                    const { items, actorName, ...rest } = parsed;
                    meta = { ...meta, ...rest };
                    if (actorName && typeof actorName === 'object') dict = { ...dict, ...actorName };
                    if (Array.isArray(items)) items.forEach(it => { if (it?.code) map.set(String(it.code).trim(), it); });
                }
            }
            const items = Array.from(map.values());
            const dateStr = LtxUtil.formatKstDate();
            LtxUtil.downloadJson({ ...meta, exportedAt: new Date().toISOString(), mergedFileCount: files.length, accumulatedCount: items.length, total: items.length, actorName: buildActorDict(items, dict), items }, `ltx-merged-${dateStr}-${items.length}ea.json`);
        } catch (err) { alert(`JSON 병합 오류: ${err.message}`); }
    });
}

function handleMergeCsvFiles() {
    LtxUtil.selectLocalFiles('.csv,text/csv', async (files) => {
        try {
            const map = new Map(); const actorMap = {};
            for (const file of files) {
                const rows = parseCsvToRows(await file.text());
                if (rows.length < 2) continue;
                const headers = rows[0].map(h => h.trim());
                const codeIdx = headers.indexOf('code');
                for (let i = 1; i < rows.length; i++) {
                    const cols = rows[i]; const obj = {};
                    headers.forEach((h, idx) => { obj[h] = cols[idx] !== undefined ? cols[idx] : ''; });
                    const code = (codeIdx !== -1 ? cols[codeIdx] : obj.code || '').trim();
                    if (!code) continue;
                    if (typeof obj.actors === 'string') {
                        obj.actors = obj.actors ? obj.actors.split(/\s*\/\s*/).filter(Boolean).map(tok => {
                            const p = LtxActor.parseActorToken(tok);
                            if (p) { actorMap[p.jName] = p; return p.jName; }
                            return tok;
                        }) : [];
                    }
                    obj.pending = String(obj.pending).toUpperCase() === 'TRUE';
                    obj.code = code;
                    map.set(code, obj);
                }
            }
            const items = Array.from(map.values());
            const dateStr = LtxUtil.formatKstDate();
            downloadCsv(items, `ltx-merged-${dateStr}-${items.length}ea.csv`, actorMap);
        } catch (err) { alert(`CSV 병합 오류: ${err.message}`); }
    });
}

// 자동 스크롤
const PENDING_AUTOSCROLL_KEY = 'ltx_pending_autoscroll_v1';
let isAutoScrolling = false, scrollWorker = null, scrollFallback = null, scrollWatchdog = null, idleTicks = 0, lastH = 0, lastCards = 0, lastAcc = 0;

function updateMainButtonCounter(tempText) {
    const mainBtn = document.querySelector('.ltx-dataload-btn');
    const labelEl = mainBtn?.querySelector('.ltx-dataload-label');
    const scrollLabel = document.querySelector('.ltx-menu-autoscroll-label');
    if (scrollLabel) scrollLabel.textContent = isAutoScrolling ? '자동 스크롤 정지' : '자동 스크롤';
    const missingLabel = document.querySelector('.ltx-idb-missing-count');
    if (missingLabel) missingLabel.textContent = `누락 데이터 정리 (${LtxIDB.getMissingDataCount()})`;
    if (!mainBtn || !labelEl) return;
    mainBtn.classList.toggle('scrolling', isAutoScrolling);
    const cachedSize = LtxIDB.items.size;
    const displayTotal = Math.max(cachedSize, latestTotal || 0);
    const cnt = `${cachedSize}/${displayTotal}`;
    labelEl.textContent = tempText ? `${tempText} (${cnt})` : isAutoScrolling ? `스크롤 중… ${cnt}` : `ltxlib Enhancer ${cnt}`;
}

function flashStatus(msg, ms = 1800) {
    updateMainButtonCounter(msg);
    setTimeout(() => { if (!isAutoScrolling) updateMainButtonCounter(); }, ms);
}

function stopAutoScroll(msg, completed = false) {
    isAutoScrolling = false;
    if (scrollWatchdog) { clearTimeout(scrollWatchdog); scrollWatchdog = null; }
    if (scrollWorker) { try { scrollWorker.postMessage('stop'); } catch (e) { } scrollWorker.terminate(); scrollWorker = null; }
    if (scrollFallback) { clearInterval(scrollFallback); scrollFallback = null; }
    updateMainButtonCounter(msg);
    if (msg) setTimeout(() => { if (!isAutoScrolling) updateMainButtonCounter(); }, 2200);
}

function runAutoScrollTick() {
    if (!isAutoScrolling) return;
    const retryBtn = document.querySelector('.load-state button.pbtn');
    if (retryBtn && !retryBtn.disabled) { retryBtn.click(); idleTicks = 0; return; }

    const isBusy = !!document.querySelector('.sk-more, .sk-replace, .grid[aria-busy="true"], [aria-busy="true"]');
    if (idleTicks > 0 && idleTicks % 4 === 0) window.scrollBy(0, -450);
    document.querySelector('.sentinel')?.scrollIntoView({ behavior: 'instant', block: 'end' });
    window.scrollTo(0, document.documentElement.scrollHeight);
    window.dispatchEvent(new Event('scroll'));

    const curH = document.documentElement.scrollHeight;
    const curC = document.querySelectorAll('article.card').length;
    const curA = LtxIDB.items.size;
    let target = latestTotal;
    const m = document.querySelector('.bar-end .result')?.textContent?.match(/(\d+)/);
    if (m) target = Math.max(target, parseInt(m[1], 10));

    if (target > 0 && (curC >= target || curA >= target) && !isBusy) { stopAutoScroll('스크롤 완료!', true); return; }
    if (curH > lastH || curC > lastCards || curA > lastAcc || isBusy) {
        lastH = curH; lastCards = curC; lastAcc = curA; idleTicks = 0;
    } else if (++idleTicks >= (target > 0 && curA < target ? 45 : 20)) {
        stopAutoScroll('스크롤 완료!', true);
    }
}

function toggleAutoScroll() {
    if (isAutoScrolling) { stopAutoScroll('정지됨', false); return; }
    isAutoScrolling = true; idleTicks = 0;
    lastH = document.documentElement.scrollHeight;
    lastCards = document.querySelectorAll('article.card').length;
    lastAcc = LtxIDB.items.size;
    updateMainButtonCounter();

    const startFallback = () => {
        if (!isAutoScrolling || scrollFallback) return;
        if (scrollWatchdog) { clearTimeout(scrollWatchdog); scrollWatchdog = null; }
        if (scrollWorker) { scrollWorker.terminate(); scrollWorker = null; }
        scrollFallback = setInterval(runAutoScrollTick, 450);
    };

    try {
        const blob = new Blob([`let t=null;self.onmessage=e=>{if(e.data==='start'){clearInterval(t);t=setInterval(()=>self.postMessage('tick'),450);}else{clearInterval(t);t=null;}};`], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        const worker = new Worker(url);
        scrollWorker = worker;
        // 즉시 revoke 하면 워커 스크립트 로드 전에 URL이 사라져 조용히 실패할 수 있어 지연 해제
        setTimeout(() => URL.revokeObjectURL(url), 3000);
        let ticked = false;
        worker.onmessage = () => {
            if (!ticked) {
                ticked = true;
                if (scrollWatchdog) { clearTimeout(scrollWatchdog); scrollWatchdog = null; }
            }
            if (isAutoScrolling) runAutoScrollTick();
        };
        // CSP 등으로 워커가 차단되면 생성 시점이 아닌 비동기 onerror로 알려지므로 폴백으로 전환
        worker.onerror = () => startFallback();
        scrollWatchdog = setTimeout(() => { if (isAutoScrolling && !ticked) startFallback(); }, 1200);
        worker.postMessage('start');
    } catch (e) {
        startFallback();
    }
    // 워커가 첫 틱을 보내기 전에도 즉시 한 번 스크롤한다
    if (isAutoScrolling) runAutoScrollTick();
}