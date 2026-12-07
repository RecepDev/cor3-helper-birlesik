// WS message relay from content-early.js (MAIN world) → chrome.storage
// This is the first window message listener in content.js

import { isContextValid, _automationFinish, _broadcastQueueStatus, getAutomationActive, setAutomationActive } from './helpers.js';
import { checkAutoChooseFromContent } from './auto-choose.js';
import {
    checkAutoSendOnExpeditionData, proceedWithMerc,
    autoSendInProgress, autoSendExpeditionId, autoSendAwaitingMercenaries,
    autoSendAwaitingUsolMercs, autoSendExpeditionBlocked, autoSendCollectRetries,
    MAX_COLLECT_RETRIES, _autoSendUsolSkipped, _autoSendMercRetryCount, MAX_MERC_RETRIES,
    autoSellCheapestItems, disableAutoSendDueToStashFull,
    setAutoSendInProgress, setAutoSendExpeditionId, setAutoSendAwaitingMercenaries,
    setAutoSendAwaitingUsolMercs, setAutoSendExpeditionBlocked, setAutoSendCollectRetries,
    setAutoSendUsolSkipped, setAutoSendMercRetryCount, setInitialMercsReady
} from './auto-send.js';
import { setMarketRefreshInProgress, setAutoUpdateMarketsLastRefresh, setSeqRefreshRunning } from './auto-update-markets.js';

function olumIsaret(id, olsun) {
    if (!id) return;
    chrome.storage.local.get('olumMerc', (o) => {
        const m = { ...(o.olumMerc || {}) };
        if (olsun) m[id] = Date.now();
        else if (m[id]) delete m[id];
        else return;
        chrome.storage.local.set({ olumMerc: m });
    });
}

function fetchDailyRewards(token) {
    fetch('https://svc-corie.cor3.gg/api/user-daily-claim/rewards', {
        headers: { 'Authorization': token }
    })
    .then(r => r.ok ? r.json() : null)
    .then(data => {
        if (data && Array.isArray(data)) {
            chrome.storage.local.set({ dailyRewardsData: data });
        }
    })
    .catch(() => {});
}

export function setupWsRelay() {
    window.addEventListener('message', (event) => {
        if (event.source !== window) return;
        if (!isContextValid()) return;
        const now = Date.now();

        // WS message logging
        if (event.data && event.data.type === 'COR3_WS_LOG') {
            cor3LogWsMessage(event.data.direction, event.data.message);
        }

        if (event.data && event.data.type === 'COR3_WS_EXPEDITIONS') {
            chrome.storage.local.set({ expeditionsData: event.data.expeditions, expeditionsDataUpdatedAt: now });
            var exps = event.data.expeditions || [];
            var hasActive = exps.some(function (e) { return e.status === 'IN_PROGRESS'; });
            if (!hasActive) {
                chrome.storage.local.get('expeditionLaunchError', function (result) {
                    if (result.expeditionLaunchError && !result.expeditionLaunchError.noRetry) {
                        console.log('[COR3 Helper] No active expeditions — clearing expedition launch error');
                        chrome.storage.local.remove('expeditionLaunchError');
                    }
                });
            }
            checkAutoSendOnExpeditionData(event.data.expeditions);
        }
        if (event.data && event.data.type === 'COR3_WS_DECISIONS') {
            chrome.storage.local.set({ expeditionDecisions: event.data.decisions });
            askerKararSakla(event.data.decisions);
            checkAutoChooseFromContent(event.data.decisions);
        }
        if (event.data && event.data.type === 'COR3_WS_SPECIALISTS') {
            chrome.storage.local.set({ specialistsData: event.data.data, specialistsDataUpdatedAt: now });
        }
        if (event.data && event.data.type === 'COR3_WS_STASH') {
            chrome.storage.local.set({ stashData: event.data.stash, stashDataUpdatedAt: now });

            chrome.storage.sync.get('autoSendMerc', (settings) => {
                if (settings.autoSendMerc &&
                    settings.autoSendMerc.disabledReason === 'stash_full' &&
                    !settings.autoSendMerc.enabled) {

                    const stash = event.data.stash;
                    let hasSpace = false;
                    let spaceNeeded = 2;

                    if (stash && stash.maxCapacity && stash.currentUsage !== undefined) {
                        const availableSpace = stash.maxCapacity - stash.currentUsage;
                        hasSpace = availableSpace >= spaceNeeded;
                    }

                    if (hasSpace) {
                        console.log('[COR3 Helper] Stash has space again, re-enabling auto-send mercenary');
                        chrome.storage.sync.set({
                            autoSendMerc: {
                                ...settings.autoSendMerc,
                                enabled: true,
                                disabledReason: null
                            }
                        });
                        window.postMessage({
                            type: 'COR3_AUTO_SEND_REENABLED',
                            message: 'Stash space available. Auto-send mercenary re-enabled.'
                        }, '*');
                    }
                }
            });
        }
        if (event.data && event.data.type === 'COR3_WS_MARKET') {
            chrome.storage.local.set({ marketData: event.data.market, marketDataUpdatedAt: now });
        }
        if (event.data && event.data.type === 'COR3_WS_DARK_MARKET') {
            chrome.storage.local.set({ darkMarketData: event.data.market, darkMarketAvailable: true, darkMarketDataUpdatedAt: now });
        }
        if (event.data && event.data.type === 'COR3_WS_SOYUZ_MARKET') {
            chrome.storage.local.set({ soyuzMarketData: event.data.market, soyuzMarketAvailable: true, soyuzMarketDataUpdatedAt: now });
        }
        if (event.data && event.data.type === 'COR3_WS_USOL_MARKET') {
            chrome.storage.local.set({ usolMarketData: event.data.market, usolMarketAvailable: true, usolMarketDataUpdatedAt: now });
        }
        if (event.data && event.data.type === 'COR3_WS_LOADOUT') {
            chrome.storage.local.set({ loadoutData: event.data.loadout, loadoutAction: event.data.action, loadoutUpdatedAt: now, loadoutError: null });
        }
        if (event.data && event.data.type === 'COR3_WS_LOADOUT_ERROR') {
            chrome.storage.local.set({ loadoutError: event.data.error, loadoutErrorAction: event.data.action, loadoutUpdatedAt: now });
        }
        if (event.data && event.data.type === 'COR3_WS_DARK_MARKET_UNREACHABLE') {
            chrome.storage.local.set({ darkMarketAvailable: false, darkMarketDataUpdatedAt: now, darkMarketMaintenanceEndsAt: event.data.maintenanceEndsAt || null, darkMarketBlockerServer: event.data.blockerServerName || null });
        }
        if (event.data && event.data.type === 'COR3_WS_SOYUZ_MARKET_UNREACHABLE') {
            chrome.storage.local.set({ soyuzMarketAvailable: false, soyuzMarketDataUpdatedAt: now, soyuzMarketMaintenanceEndsAt: event.data.maintenanceEndsAt || null, soyuzMarketBlockerServer: event.data.blockerServerName || null });
        }
        if (event.data && event.data.type === 'COR3_WS_USOL_MARKET_UNREACHABLE') {
            chrome.storage.local.set({ usolMarketAvailable: false, usolMarketDataUpdatedAt: now, usolMarketMaintenanceEndsAt: event.data.maintenanceEndsAt || null, usolMarketBlockerServer: event.data.blockerServerName || null });
        }
        if (event.data && event.data.type === 'COR3_BEARER_TOKEN') {
            chrome.storage.local.get('bearerToken', (prev) => {
                const isNew = !prev.bearerToken || prev.bearerToken !== event.data.token;
                chrome.storage.local.set({ bearerToken: event.data.token });
                if (isNew) {
                    fetch('https://svc-corie.cor3.gg/api/user-daily-claim', {
                        headers: { 'Authorization': event.data.token }
                    })
                    .then(r => r.ok ? r.json() : null)
                    .then(data => { if (data) chrome.storage.local.set({ dailyOpsData: data, dailyOpsUpdatedAt: Date.now(), dailyOpsError: null }); })
                    .catch(() => {});
                }
            });
        }
        if (event.data && event.data.type === 'COR3_WEB_VERSION') {
            chrome.storage.local.set({ webVersion: event.data.version });
        }
        if (event.data && event.data.type === 'COR3_SYSTEM_VERSION') {
            chrome.storage.local.set({ systemVersion: event.data.version });
        }
        if (event.data && event.data.type === 'COR3_PATCH_VERSION') {
            chrome.storage.local.set({ patchVersion: event.data.version });
        }
        if (event.data && event.data.type === 'COR3_DAILY_REWARDS') {
            chrome.storage.local.set({ dailyRewardsData: event.data.rewards });
        }
        if (event.data && event.data.type === 'COR3_WS_ARCHIVED_EXPEDITIONS') {
            chrome.storage.local.set({ archivedExpeditionsData: event.data.data, archivedExpeditionsUpdatedAt: now });
            try {
                askerKararSakla(((event.data.data && event.data.data.items) || []).flatMap(function (e) {
                    return (e.messages || []).filter(function (m) { return m.decisionOptions; }).map(function (m) {
                        return Object.assign({}, m, { messageId: m.id, expeditionId: e.id, mercenaryCallsign: e.mercenary && (e.mercenary.callsign || e.mercenary.name), locationName: e.locationName, zoneName: e.zoneName });
                    });
                }));
            } catch (x) {}
        }
        if (event.data && event.data.type === 'COR3_WS_MERCENARIES') {
            chrome.storage.local.set({ mercenariesData: event.data.data, mercenariesUpdatedAt: now });
        }
        if (event.data && event.data.type === 'COR3_CORE_MERCS_DONE') {
            chrome.storage.local.set({ coreMercsDone: Date.now() });
        }
        if (event.data && event.data.type === 'COR3_USOL_MERCS_DONE') {
            chrome.storage.local.set({ usolMercsDone: Date.now() });
            setInitialMercsReady(true);
        }
        if (event.data && event.data.type === 'COR3_WS_USOL_MERCENARIES') {
            chrome.storage.local.set({ usolMercenariesData: event.data.data, usolMercenariesUpdatedAt: now });
        }
        if (event.data && event.data.type === 'COR3_WS_MERC_CONFIGURE' && event.data.mercenaryId) {
            chrome.storage.local.get('mercConfigData', (result) => {
                const configs = result.mercConfigData || {};
                configs[event.data.mercenaryId] = event.data.data;
                chrome.storage.local.set({ mercConfigData: configs, mercConfigUpdatedAt: now });
            });
        }
        // Auto-send Phase 1: CORE mercs done → fetch USOL mercs
        if (event.data && event.data.type === 'COR3_CORE_MERCS_DONE' && autoSendAwaitingUsolMercs) {
            setAutoSendAwaitingUsolMercs(false);
            if (!autoSendInProgress || (getAutomationActive() && getAutomationActive().type !== 'auto-send')) {
                console.log('[COR3 Helper] Auto-send: USOL merc refresh skipped (no longer active)');
            } else {
            console.log('[COR3 Helper] Auto-send: CORE mercs refreshed, now fetching USOL mercs...');
            setTimeout(() => {
                if (!autoSendInProgress) return;
                window.postMessage({ type: 'COR3_REQUEST_USOL_MERCENARIES' }, '*');
            }, 500);
            var _usolMercHandled = false;
            function onUsolMercsDoneForAutoSend(evt) {
                if (_usolMercHandled) return;
                if (evt.data && evt.data.type === 'COR3_USOL_MERCS_DONE') {
                    _usolMercHandled = true;
                    window.removeEventListener('message', onUsolMercsDoneForAutoSend);
                    clearTimeout(usolMercsTimeout);
                    console.log('[COR3 Helper] Auto-send: USOL mercs refreshed, proceeding to select merc');
                    setAutoSendAwaitingMercenaries(true);
                    window.postMessage({ type: 'COR3_CORE_MERCS_DONE' }, '*');
                }
                if (evt.data && evt.data.type === 'COR3_WS_USOL_MARKET_UNREACHABLE') {
                    _usolMercHandled = true;
                    window.removeEventListener('message', onUsolMercsDoneForAutoSend);
                    clearTimeout(usolMercsTimeout);
                    console.log('[COR3 Helper] Auto-send: USOL market unreachable — proceeding with CORE mercs only');
                    setAutoSendUsolSkipped(true);
                    setAutoSendAwaitingMercenaries(true);
                    window.postMessage({ type: 'COR3_CORE_MERCS_DONE' }, '*');
                }
            }
            window.addEventListener('message', onUsolMercsDoneForAutoSend);
            var usolMercsTimeout = setTimeout(() => {
                if (_usolMercHandled) return;
                _usolMercHandled = true;
                window.removeEventListener('message', onUsolMercsDoneForAutoSend);
                console.log('[COR3 Helper] Auto-send: USOL mercs timeout — proceeding with CORE mercs only');
                setAutoSendAwaitingMercenaries(true);
                window.postMessage({ type: 'COR3_CORE_MERCS_DONE' }, '*');
            }, 30000);
            }
        }
        // Auto-send Phase 2: all merc configures done → select merc and launch
        if (event.data && event.data.type === 'COR3_CORE_MERCS_DONE' && autoSendAwaitingMercenaries) {
            setAutoSendAwaitingMercenaries(false);
            chrome.storage.sync.get('autoSendMerc', (settings) => {
                if (!settings.autoSendMerc || !settings.autoSendMerc.enabled) {
                    console.log('[COR3 Helper] Auto-send: disabled, aborting');
                    setAutoSendInProgress(false);
                    _automationFinish('auto-send');
                    return;
                }
                chrome.storage.local.get(['mercenariesData', 'usolMercenariesData', 'mercConfigData', 'expeditionConfigData', 'usolExpeditionConfigData', 'gorevEsya', 'kararGuvenli', 'fiyatEngel'], (localData) => {
                    let coreMercs = [];
                    const coreRaw = localData.mercenariesData;
                    if (coreRaw) {
                        if (coreRaw.mercenaries) coreMercs = coreRaw.mercenaries;
                        else if (Array.isArray(coreRaw)) coreMercs = coreRaw;
                    }
                    coreMercs.forEach(m => { m._market = 'core'; });
                    const coreElite = (coreRaw && coreRaw.eliteSlots) || [];
                    coreElite.forEach(es => {
                        if (es.mercenary && !coreMercs.find(m => m.id === es.mercenary.id)) {
                            es.mercenary._market = 'core'; es.mercenary._isElite = true;
                            coreMercs.push(es.mercenary);
                        }
                    });
                    let usolMercs = [];
                    const usolData = localData.usolMercenariesData;
                    if (usolData && !_autoSendUsolSkipped) {
                        let raw = usolData;
                        if (raw && !Array.isArray(raw) && raw.mercenaries) usolMercs = raw.mercenaries;
                        else if (Array.isArray(raw)) usolMercs = raw;
                        usolMercs.forEach(m => { m._market = 'usol'; });
                        const usolElite = (usolData && usolData.eliteSlots) || [];
                        usolElite.forEach(es => {
                            if (es.mercenary && !usolMercs.find(m => m.id === es.mercenary.id)) {
                                es.mercenary._market = 'usol'; es.mercenary._isElite = true;
                                usolMercs.push(es.mercenary);
                            }
                        });
                    } else if (_autoSendUsolSkipped) {
                        console.log('[COR3 Helper] Auto-send: USOL mercs skipped (market unreachable)');
                    }

                    const allMercs = [...coreMercs, ...usolMercs];
                    const elitIds = new Set();
                    coreElite.forEach(es => { if (es.mercenary) elitIds.add(es.mercenary.id); });
                    ((usolData && usolData.eliteSlots) || []).forEach(es => { if (es.mercenary) elitIds.add(es.mercenary.id); });
                    const dokunma = new Set(settings.autoSendMerc.dokunma || []);
                    for (let i = allMercs.length - 1; i >= 0; i--) if ((allMercs[i]._market !== 'usol' && (allMercs[i]._isElite || elitIds.has(allMercs[i].id))) || dokunma.has(allMercs[i].id)) allMercs.splice(i, 1);
                    const fiyatEngel = localData.fiyatEngel || {};
                    if (settings.autoSendMerc.autoChooseMerc) for (let i = allMercs.length - 1; i >= 0; i--) { const e = fiyatEngel[allMercs[i].id]; if (e && e.bitis > Date.now()) allMercs.splice(i, 1); }
                    let mercId = settings.autoSendMerc.mercenaryId;

                    if (settings.autoSendMerc.autoChooseMerc) {
                        const configs = localData.mercConfigData || {};
                        const ignoreElite = !!settings.autoSendMerc.ignoreEliteMerc;
                        const usolFirst = !!settings.autoSendMerc.autoChooseUsolFirst;
                        const eliteIds = new Set();
                        coreElite.forEach(es => { if (es.mercenary) eliteIds.add(es.mercenary.id); });
                        const usolElite2 = (usolData && usolData.eliteSlots) || [];
                        usolElite2.forEach(es => { if (es.mercenary) eliteIds.add(es.mercenary.id); });
                        allMercs.forEach(m => { if (!m._isElite) m._isElite = eliteIds.has(m.id); });

                        const recruitSinir = settings.autoSendMerc.recruitSinir || 0;
                        if (recruitSinir > 0) {
                            for (let i = allMercs.length - 1; i >= 0; i--) if (allMercs[i].rank === 'RECRUIT' && (allMercs[i].missionsCompleted || 0) >= recruitSinir) allMercs.splice(i, 1);
                        }
                        if (settings.autoSendMerc.yalnizUcuz) {
                            for (let i = allMercs.length - 1; i >= 0; i--) { const c = configs[allMercs[i].id]; if (!c || (c.totalCost || 0) >= (allMercs[i]._market === 'usol' ? 6000 : 2500)) allMercs.splice(i, 1); }
                        }
                        const tavanCore = settings.autoSendMerc.tavanCore || 0, tavanUsol = settings.autoSendMerc.tavanUsol || 0;
                        if (tavanCore > 0 || tavanUsol > 0) {
                            for (let i = allMercs.length - 1; i >= 0; i--) { const m = allMercs[i], t = m._market === 'usol' ? tavanUsol : tavanCore, c = configs[m.id]; if (t > 0 && (!c || (c.totalCost || 0) > t)) allMercs.splice(i, 1); }
                        }
                        if (settings.autoSendMerc.yalnizUsol) {
                            for (let i = allMercs.length - 1; i >= 0; i--) if (allMercs[i]._market !== 'usol') allMercs.splice(i, 1);
                        }
                        const ucuzSinir = settings.autoSendMerc.applyMercCostLimiter ? (settings.autoSendMerc.maxMercCost || 3000) : 3000;
                        const ucuzVar = allMercs.some(m => m.status === 'AVAILABLE' && configs[m.id] && (configs[m.id].totalCost || 0) <= ucuzSinir);
                        const usolKalan = ucuzVar ? 0 : (settings.autoSendMerc.usolKalan || 0);
                        const usolEksik = ((localData.gorevEsya && localData.gorevEsya.maddeler) || []).filter(m => m.usol && !m.tam).length;
                        const usolGorev = !ucuzVar && !!settings.autoSendMerc.usolGorev && usolEksik > 0;
                        const usolTavan = settings.autoSendMerc.usolTavan || 6000;
                        const usolOncelik = !!settings.autoSendMerc.usolOncelik;
                        const usolAday = (usolKalan > 0 || usolGorev || usolOncelik) ? allMercs.filter(m => m._market === 'usol' && m.status === 'AVAILABLE' && configs[m.id] && !(ignoreElite && m._isElite) && (configs[m.id].totalCost || 0) <= usolTavan).sort((a, b) => (configs[a.id].totalCost || 0) - (configs[b.id].totalCost || 0))[0] : null;
                        const elitAday = settings.autoSendMerc.usolElitOncelik ? allMercs.filter(m => m._market === 'usol' && m._isElite && m.status === 'AVAILABLE' && configs[m.id]).sort((a, b) => (configs[a.id].totalCost || 0) - (configs[b.id].totalCost || 0))[0] : null;
                        if (elitAday) {
                            console.log('[COR3 Helper] Auto-send: USOL elite priority', elitAday.callsign, 'cost:', configs[elitAday.id].totalCost);
                            olumIsaret(elitAday.id, false);
                            setAutoSendUsolSkipped(false);
                            proceedWithMerc(elitAday.id, allMercs, settings, localData);
                            return;
                        }
                        if (usolAday) {
                            console.log('[COR3 Helper] Auto-send: USOL run with', usolAday.callsign, 'cost:', configs[usolAday.id].totalCost, usolKalan > 0 ? 'remaining: ' + (usolKalan - 1) : usolGorev ? 'quest items missing: ' + usolEksik : 'USOL priority');
                            if (usolKalan > 0) chrome.storage.sync.set({ autoSendMerc: { ...settings.autoSendMerc, usolKalan: usolKalan - 1 } });
                            const og = settings.autoSendMerc.olumGorev || 0;
                            if ((og > 0 && (usolAday.missionsCompleted || 0) >= og) || (settings.autoSendMerc.olumEsikUsol > 0 && (configs[usolAday.id].totalCost || 0) > Math.max(settings.autoSendMerc.olumEsikUsol, 5500))) {
                                console.log('[COR3 Helper] Auto-send: USOL merc', usolAday.callsign, 'missions', usolAday.missionsCompleted, '— risky decisions');
                                olumIsaret(usolAday.id, true);
                            } else olumIsaret(usolAday.id, false);
                            setAutoSendUsolSkipped(false);
                            proceedWithMerc(usolAday.id, allMercs, settings, localData);
                            return;
                        }
                        const olumEsik = settings.autoSendMerc.olumEsik > 0 ? Math.max(settings.autoSendMerc.olumEsik, 2500) : 0;
                        const olumEsikUsol = settings.autoSendMerc.olumEsikUsol > 0 ? Math.max(settings.autoSendMerc.olumEsikUsol, 5500) : 0;
                        const pahali = (m) => { const c = (configs[m.id] && configs[m.id].totalCost) || 0; return m._market === 'usol' ? olumEsikUsol > 0 && c > olumEsikUsol : olumEsik > 0 && c > olumEsik; };
                        const olumGorevK = settings.autoSendMerc.olumGorev || 0;
                        const kurbanMi = (m) => pahali(m) || (olumGorevK > 0 && (m.missionsCompleted || 0) >= olumGorevK);
                        const kurban = !ucuzVar ? allMercs.filter(m => m.status === 'AVAILABLE' && configs[m.id] && !m._isElite && kurbanMi(m)).sort((a, b) => (configs[a.id].riskScore || 0) < (configs[b.id].riskScore || 0) ? 1 : -1) : [];
                        if (kurban.length > 0) {
                            const k = kurban[0];
                            console.log('[COR3 Helper] Auto-send: sending merc to die (risky decisions):', k.callsign, 'cost:', configs[k.id].totalCost, 'missions:', k.missionsCompleted);
                            olumIsaret(k.id, true);
                            setAutoSendUsolSkipped(false);
                            proceedWithMerc(k.id, allMercs, settings, localData);
                            return;
                        }
                        let available = allMercs.filter(m => m.status === 'AVAILABLE' && configs[m.id]);
                        if (ignoreElite) available = available.filter(m => !m._isElite);
                        if (settings.autoSendMerc.applyMercCostLimiter) {
                            const maxCost = settings.autoSendMerc.maxMercCost ?? 15000;
                            available = available.filter(m => (configs[m.id].totalCost || 0) <= maxCost);
                        }
                        if (available.length > 0) {
                            available.sort((a, b) => {
                                if (usolFirst) {
                                    if (a._market === 'usol' && b._market !== 'usol') return -1;
                                    if (a._market !== 'usol' && b._market === 'usol') return 1;
                                }
                                const costA = (configs[a.id] && configs[a.id].totalCost) || Infinity;
                                const costB = (configs[b.id] && configs[b.id].totalCost) || Infinity;
                                if (costA !== costB) return costA - costB;
                                const riskA = (configs[a.id] && configs[a.id].riskScore) || 0;
                                const riskB = (configs[b.id] && configs[b.id].riskScore) || 0;
                                if (riskA !== riskB) return riskA - riskB;
                                if (a._market === 'usol' && b._market !== 'usol') return -1;
                                if (a._market !== 'usol' && b._market === 'usol') return 1;
                                return 0;
                            });
                            mercId = available[0].id;
                            const olumGorev = settings.autoSendMerc.olumGorev || 0;
                            if (olumGorev > 0 && (available[0].missionsCompleted || 0) >= olumGorev) {
                                console.log('[COR3 Helper] Auto-send: merc reached', available[0].missionsCompleted, 'missions (>=', olumGorev, ') — risky decisions');
                                olumIsaret(mercId, true);
                            } else olumIsaret(mercId, false);
                            console.log('[COR3 Helper] Auto-choose merc: selected', available[0].callsign, '(' + available[0]._market + ') cost:', configs[available[0].id].totalCost);
                        } else {
                            console.log('[COR3 Helper] Auto-send: no fitting merc available after filtering');
                            window.__cor3AutoSendBosBekle = Date.now() + 120000;
                            chrome.storage.local.set({ mercWarning: 'No fitting merc available — all mercs filtered out or unavailable.' + (_autoSendUsolSkipped ? ' (USOL market unreachable)' : '') });
                            setAutoSendUsolSkipped(false);
                            setAutoSendMercRetryCount(0);
                            setAutoSendInProgress(false);
                            _automationFinish('auto-send');
                            return;
                        }
                    }
                    if (!settings.autoSendMerc.autoChooseMerc) olumIsaret(mercId, false);
                    setAutoSendUsolSkipped(false);
                    proceedWithMerc(mercId, allMercs, settings, localData);
                });
            });
        }
        if (event.data && event.data.type === 'COR3_WS_EXPEDITION_ARCHIVED') {
            const archivedId = event.data.data && event.data.data.id;
            if (archivedId) {
                chrome.storage.local.get('expeditionsData', (result) => {
                    const exps = result.expeditionsData || [];
                    const filtered = exps.filter(e => e.id !== archivedId);
                    chrome.storage.local.set({ expeditionsData: filtered, expeditionsDataUpdatedAt: now });
                });
            }
        }
        if (event.data && event.data.type === 'COR3_WS_EXPEDITION_CONFIG') {
            chrome.storage.local.set({ expeditionConfigData: event.data.data });
        }
        if (event.data && event.data.type === 'COR3_WS_USOL_EXPEDITION_CONFIG') {
            chrome.storage.local.set({ usolExpeditionConfigData: event.data.data });
        }
        if (event.data && event.data.type === 'COR3_WS_CONTAINER_OPENED') {
            if (autoSendInProgress && autoSendExpeditionId) {
                console.log('[COR3 Helper] Auto-send: Container opened, checking inventory space...');
                const containerData = event.data.data;

                let spaceNeeded = 2;
                if (containerData && containerData.items && Array.isArray(containerData.items)) {
                    spaceNeeded = containerData.items.length;
                    console.log('[COR3 Helper] Container contains', spaceNeeded, 'items');
                } else if (containerData && containerData.containerItems && Array.isArray(containerData.containerItems)) {
                    spaceNeeded = containerData.containerItems.length;
                    console.log('[COR3 Helper] Container contains', spaceNeeded, 'items (containerItems)');
                }

                chrome.storage.local.get('stashData', (result) => {
                    const stash = result.stashData;
                    let hasSpace = true;

                    if (stash && stash.maxCapacity && stash.currentUsage !== undefined) {
                        const availableSpace = stash.maxCapacity - stash.currentUsage;
                        hasSpace = availableSpace >= spaceNeeded;
                        console.log('[COR3 Helper] Inventory check:', availableSpace, 'available, need', spaceNeeded);
                    }

                    if (hasSpace) {
                        console.log('[COR3 Helper] Auto-send: Sufficient space, collecting all in 10s...');
                        setTimeout(() => {
                            window.postMessage({ type: 'COR3_COLLECT_ALL', expeditionId: autoSendExpeditionId }, '*');
                        }, 10000 + Math.floor(Math.random() * 500));
                    } else {
                        chrome.storage.sync.get('autoSellCheapest', (sellData) => {
                            if (sellData.autoSellCheapest && stash && stash.items) {
                                const availableSpace2 = stash.maxCapacity - stash.currentUsage;
                                const shortfall = spaceNeeded - availableSpace2;
                                console.log('[COR3 Helper] Auto-sell: need', shortfall, 'more slot(s), selling cheapest items');
                                autoSellCheapestItems(stash.items, shortfall, () => {
                                    window.postMessage({ type: 'COR3_REQUEST_STASH' }, '*');
                                    setTimeout(() => {
                                        console.log('[COR3 Helper] Auto-sell done, collecting all in 10s...');
                                        setTimeout(() => {
                                            window.postMessage({ type: 'COR3_COLLECT_ALL', expeditionId: autoSendExpeditionId }, '*');
                                        }, 10000 + Math.floor(Math.random() * 500));
                                    }, 3000);
                                });
                            } else {
                                console.log('[COR3 Helper] Auto-send: Insufficient space, disabling auto-container-claim');
                                chrome.storage.sync.get('autoSendMerc', (settings) => {
                                    if (settings.autoSendMerc) {
                                        chrome.storage.sync.set({
                                            autoSendMerc: {
                                                ...settings.autoSendMerc,
                                                enabled: false,
                                                disabledReason: 'stash_full'
                                            }
                                        });
                                    }
                                });
                                setAutoSendInProgress(false);
                                _automationFinish('auto-send');
                            }
                        });
                    }
                });
            }
        }
        if (event.data && event.data.type === 'COR3_WS_STASH_FULL' && !event.data._kontrolEdildi) {
            const olay = event.data;
            chrome.storage.local.get('stashData', (r) => {
                const st = r.stashData || {};
                const bos = typeof st.availableSpace === 'number' ? st.availableSpace : (st.maxCapacity || 0) - (st.currentUsage || 0);
                if (bos >= 4 && olay.error !== 'Insufficient stash capacity' && olay.error !== 'stash.error.insufficient_capacity') {
                    console.log('[COR3 Helper] Auto-send: collect.all error "' + olay.error + '" ignored (stash has ' + bos + ' free) — likely duplicate collect');
                    setAutoSendCollectRetries(0);
                    if (autoSendInProgress && autoSendExpeditionId) window.postMessage({ type: 'COR3_WS_COLLECTED_ALL', data: { id: autoSendExpeditionId } }, '*');
                    return;
                }
                window.postMessage({ ...olay, _kontrolEdildi: true }, '*');
            });
        }
        if (event.data && event.data.type === 'COR3_WS_STASH_FULL' && event.data._kontrolEdildi) {
            setAutoSendCollectRetries(autoSendCollectRetries + 1);
            console.log('[COR3 Helper] Stash full error detected (attempt', autoSendCollectRetries, '/', MAX_COLLECT_RETRIES, ')');
            if (autoSendCollectRetries > MAX_COLLECT_RETRIES) {
                console.log('[COR3 Helper] Max collect retries reached, giving up');
                setAutoSendCollectRetries(0);
                disableAutoSendDueToStashFull();
                return;
            }
            chrome.storage.sync.get('autoSellCheapest', (sellData) => {
                if (sellData.autoSellCheapest) {
                    chrome.storage.local.get('stashData', (result) => {
                        const stash = result.stashData;
                        if (stash && stash.items) {
                            console.log('[COR3 Helper] Auto-sell: selling cheapest items to free space after collect.all stash-full');
                            autoSellCheapestItems(stash.items, 2, () => {
                                window.postMessage({ type: 'COR3_REQUEST_STASH' }, '*');
                                setTimeout(() => {
                                    if (autoSendExpeditionId) {
                                        console.log('[COR3 Helper] Auto-sell done, retrying collect all in 10s...');
                                        setTimeout(() => {
                                            window.postMessage({ type: 'COR3_COLLECT_ALL', expeditionId: autoSendExpeditionId }, '*');
                                        }, 10000 + Math.floor(Math.random() * 500));
                                    }
                                }, 3000);
                            });
                        } else {
                            setAutoSendCollectRetries(0);
                            disableAutoSendDueToStashFull();
                        }
                    });
                } else {
                    setAutoSendCollectRetries(0);
                    disableAutoSendDueToStashFull();
                }
            });
        }
        if (event.data && event.data.type === 'COR3_WS_INSUFFICIENT_CREDITS') {
            console.log('[COR3 Helper] Insufficient credits for expedition launch, disabling auto-send mercenary');
            chrome.storage.sync.get('autoSendMerc', (settings) => {
                if (settings.autoSendMerc) {
                    chrome.storage.sync.set({
                        autoSendMerc: {
                            ...settings.autoSendMerc,
                            enabled: false,
                            disabledReason: 'insufficient_credits'
                        }
                    });
                }
            });
            chrome.storage.local.set({
                expeditionLaunchError: {
                    error: 'Insufficient credits to launch expedition',
                    retryAfter: 0,
                    timestamp: Date.now(),
                    noRetry: true
                }
            });
            setAutoSendInProgress(false);
            _automationFinish('auto-send');
            setAutoSendExpeditionId(null);
        }
        if (event.data && event.data.type === 'COR3_WS_COLLECT_INSUFFICIENT_CREDITS') {
            console.log('[COR3 Helper] Insufficient credits for collect.all, disabling auto-send mercenary');
            chrome.storage.sync.get('autoSendMerc', (settings) => {
                if (settings.autoSendMerc) {
                    chrome.storage.sync.set({
                        autoSendMerc: {
                            ...settings.autoSendMerc,
                            enabled: false,
                            disabledReason: 'insufficient_credits'
                        }
                    });
                }
            });
            chrome.storage.local.set({
                expeditionLaunchError: {
                    error: 'Insufficient credits to open reward container. Auto-send disabled.',
                    retryAfter: 0,
                    timestamp: Date.now(),
                    noRetry: true
                }
            });
            setAutoSendInProgress(false);
            _automationFinish('auto-send');
            setAutoSendExpeditionId(null);
        }
        if (event.data && event.data.type === 'COR3_WS_COLLECTED_ALL') {
            setAutoSendCollectRetries(0);
            const collectedId = event.data.data && event.data.data.id;
            if (collectedId) {
                chrome.storage.local.get('expeditionsData', (result) => {
                    const exps = result.expeditionsData || [];
                    const filtered = exps.filter(e => e.id !== collectedId);
                    chrome.storage.local.set({ expeditionsData: filtered, expeditionsDataUpdatedAt: now });
                });
            }
            if (autoSendInProgress && autoSendExpeditionId) {
                console.log('[COR3 Helper] Auto-send: All collected, refreshing mercenaries (CORE + USOL)...');
                setAutoSendExpeditionId(null);
                setTimeout(() => {
                    window.postMessage({ type: 'COR3_REQUEST_STASH' }, '*');
                }, 500);
                var mercDelay = 2500 + Math.floor(Math.random() * 1000);
                setTimeout(() => {
                    if (!autoSendInProgress || (getAutomationActive() && getAutomationActive().type !== 'auto-send')) {
                        console.log('[COR3 Helper] Auto-send: merc refresh skipped (no longer active or another automation took over)');
                        return;
                    }
                    window.postMessage({ type: 'COR3_REQUEST_MERCENARIES' }, '*');
                }, mercDelay);
                setAutoSendAwaitingMercenaries(false);
                setAutoSendAwaitingUsolMercs(true);
            }
        }
        if (event.data && event.data.type === 'COR3_WS_MERC_NOT_AVAILABLE') {
            setAutoSendMercRetryCount(_autoSendMercRetryCount + 1);
            if (_autoSendMercRetryCount <= MAX_MERC_RETRIES) {
                console.log('[COR3 Helper] Auto-send: Mercenary not available — retry ' + _autoSendMercRetryCount + '/' + MAX_MERC_RETRIES + ', refreshing merc data...');
                setAutoSendExpeditionBlocked(false);
                chrome.storage.local.remove('autoSendExpeditionBlocked');
                setAutoSendInProgress(true);
                if (!getAutomationActive()) setAutomationActive({ type: 'auto-send', startedAt: Date.now() });
                _broadcastQueueStatus();
                setAutoSendAwaitingMercenaries(false);
                setAutoSendAwaitingUsolMercs(true);
                setTimeout(() => {
                    if (!autoSendInProgress) return;
                    window.postMessage({ type: 'COR3_REQUEST_MERCENARIES' }, '*');
                }, 2000 + Math.floor(Math.random() * 1000));
            } else {
                console.log('[COR3 Helper] Auto-send: Mercenary not available after ' + MAX_MERC_RETRIES + ' retries — aborting');
                chrome.storage.local.set({ mercWarning: 'Mercenary not available after ' + MAX_MERC_RETRIES + ' retries. Merc data may be stale.' });
                setAutoSendMercRetryCount(0);
                setAutoSendInProgress(false);
                _automationFinish('auto-send');
            }
        }
        if (event.data && event.data.type === 'COR3_LAUNCH_COST_BLOCKED') {
            const mid = event.data.mercenaryId;
            console.log('[COR3 Helper] Auto-send: launch blocked, real cost', event.data.cost, '> cap', event.data.tavan);
            chrome.storage.local.get(['fiyatEngel', 'mercConfigData'], (r) => {
                const fe = r.fiyatEngel || {};
                const simdi = Date.now();
                for (const k of Object.keys(fe)) if (!(fe[k].bitis > simdi)) delete fe[k];
                if (mid) fe[mid] = { bitis: simdi + 3 * 3600000, ucret: event.data.cost, tavan: event.data.tavan, t: simdi };
                const yaz = { fiyatEngel: fe, mercWarning: 'Launch blocked: real cost ' + (event.data.cost == null ? 'unknown' : event.data.cost.toLocaleString()) + ' > cap ' + event.data.tavan.toLocaleString() + '. Merc skipped for 3 h.' };
                if (mid && event.data.data && typeof event.data.data.totalCost === 'number') {
                    const cfg = r.mercConfigData || {};
                    cfg[mid] = event.data.data;
                    yaz.mercConfigData = cfg;
                }
                chrome.storage.local.set(yaz);
            });
            chrome.storage.local.remove(['lastExpeditionLaunchData', 'expeditionLaunched']);
            setAutoSendExpeditionBlocked(false);
            chrome.storage.local.remove('autoSendExpeditionBlocked');
            setAutoSendInProgress(false);
            _automationFinish('auto-send');
            setAutoSendExpeditionId(null);
        }
        if (event.data && event.data.type === 'COR3_WS_EXPEDITION_LAUNCHED') {
            console.log('[COR3 Helper] Expedition launched successfully');
            setAutoSendMercRetryCount(0);
        }
        if (event.data && event.data.type === 'COR3_WS_EXPEDITION_LAUNCH_ERROR') {
            console.log('[COR3 Helper] Expedition launch error:', event.data.error);
            if (event.data.error === 'Maximum 1 active expedition allowed') {
                console.log('[COR3 Helper] Active expedition detected — blocking auto-send until it completes');
                setAutoSendExpeditionBlocked(true);
                chrome.storage.local.set({ autoSendExpeditionBlocked: true });
                setAutoSendInProgress(false);
                _automationFinish('auto-send');
                setAutoSendExpeditionId(null);
            } else {
                chrome.storage.local.set({
                    expeditionLaunchError: {
                        error: event.data.error,
                        retryAfter: event.data.retryAfter,
                        timestamp: Date.now()
                    }
                });
                chrome.storage.local.remove('expeditionLaunched');
            }
        }
        if (event.data && event.data.type === 'COR3_WS_EXPEDITION_ELITE_REQUIRED') {
            console.log('[COR3 Helper] Elite merc required — retrying with default location');
            chrome.storage.local.get('lastExpeditionLaunchData', (result) => {
                const launch = result.lastExpeditionLaunchData;
                if (!launch) return;
                const isUsol = launch.marketId === '019e4065-6ae8-760d-8724-58ab4f2cf7d7';
                const configKey = isUsol ? 'usolExpeditionConfigData' : 'expeditionConfigData';
                chrome.storage.local.get(configKey, (cfgResult) => {
                    const cfg = cfgResult[configKey];
                    if (!cfg || !cfg.locations || cfg.locations.length === 0) return;
                    const DEFAULT_LOC_NAMES = ['Skylift Remains', 'Koute Mining and Reprocessing Outpost'];
                    const loc = cfg.locations.find(l => DEFAULT_LOC_NAMES.includes(l.name)) || cfg.locations[0];
                    const zone = loc.zones && loc.zones[0] ? loc.zones[0] : null;
                    const goal = zone && zone.goals && zone.goals[0] ? zone.goals[0] : null;
                    if (!zone || !goal) return;
                    if (loc.id === launch.locationConfigId) {
                        console.log('[COR3 Helper] Already using default location — no alternative available');
                        return;
                    }
                    const retryConfig = { ...launch, locationConfigId: loc.id, zoneConfigId: zone.id, goalId: goal.id };
                    chrome.storage.local.set({ lastExpeditionLaunchData: retryConfig });
                    console.log('[COR3 Helper] Retrying expedition with location:', loc.name || loc.id);
                    setTimeout(() => {
                        window.postMessage({ type: 'COR3_LAUNCH_EXPEDITION', config: retryConfig }, '*');
                    }, 2000 + Math.floor(Math.random() * 1000));
                });
            });
        }
        if (event.data && event.data.type === 'COR3_WS_EXPEDITION_RETRY_LAUNCH') {
            console.log('[COR3 Helper] Retrying expedition launch');
            chrome.storage.local.get('lastExpeditionLaunchData', (result) => {
                if (result.lastExpeditionLaunchData) {
                    window.postMessage({
                        type: 'COR3_RELAUNCH_EXPEDITION',
                        data: result.lastExpeditionLaunchData
                    }, '*');
                }
            });
        }
        // Daily hack log relay
        if (event.data && event.data.type === 'COR3_DAILY_HACK_LOG') {
            chrome.storage.local.set({
                dailyHackLog: event.data.message,
                dailyHackLogUpdatedAt: Date.now()
            });
        }
        // Auto-disable daily hack toggle
        if (event.data && event.data.type === 'COR3_DAILY_HACK_DISABLE_TOGGLE') {
            chrome.storage.sync.set({ autoDailyHackEnabled: false });
        }
        // Auto-fetch daily ops on page load
        if (event.data && event.data.type === 'COR3_FETCH_DAILY_OPS') {
            console.log('[COR3 Helper] Requesting daily ops data');
            chrome.storage.local.get('bearerToken', (result) => {
                const token = result.bearerToken;
                if (!token) return;
                fetch('https://svc-corie.cor3.gg/api/user-daily-claim', {
                    headers: { 'Authorization': token }
                })
                .then(r => {
                    if (r.ok) return r.json();
                    if (r.status === 400 || r.status === 401 || r.status === 403) {
                        chrome.storage.local.set({ dailyOpsError: 'token_expired', dailyOpsErrorUpdatedAt: Date.now() });
                        return null;
                    }
                    return null;
                })
                .then(data => {
                    if (data) {
                        chrome.storage.local.set({ dailyOpsData: data, dailyOpsUpdatedAt: Date.now(), dailyOpsError: null });
                        fetchDailyRewards(token);
                    }
                })
                .catch(() => {});
            });
        }
    });
}

function askerKararSakla(liste) {
    var yeni = (liste || []).filter(function (d) { return d && d.messageId && d.isResolved && d.selectedOption; });
    if (!yeni.length) return;
    try {
        chrome.storage.local.get('askerKarar', function (g) {
            var l = (g && g.askerKarar) || [];
            var var_ = {};
            l.forEach(function (x) { if (x.tur === 'asker') var_[x.id] = 1; });
            var ek = 0;
            yeni.forEach(function (d) {
                if (var_[d.messageId]) return;
                ek++;
                l.push({
                    tur: 'asker', id: d.messageId, gorevId: d.expeditionId, t: Date.parse(d.createdAt || '') || Date.now(),
                    sureDoldu: !!d.isAutoResolved, asker: d.mercenaryCallsign, yer: [d.locationName, d.zoneName].filter(Boolean).join(' / '),
                    mesaj: d.content || '',
                    secenekler: (d.decisionOptions || []).map(function (o) { return { id: o.id, ad: o.label || o.id, risk: o.riskModifier || 0, loot: o.lootModifier || 0 }; }),
                    secilen: d.selectedOption
                });
            });
            if (ek) chrome.storage.local.set({ askerKarar: l.sort(function (a, b) { return a.t - b.t; }).slice(-400) });
        });
    } catch (x) {}
}
