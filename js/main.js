'use strict';

function getShowCardDefault(cb) {
  try {
    chrome.storage.local.get([STORAGE_SHOW_CARD], function (r) {
      cb(r[STORAGE_SHOW_CARD] !== false);
    });
  } catch (err) {
    cb(true);
  }
}

function getExpandedDefault(cb) {
  try {
    chrome.storage.local.get([STORAGE_EXPANDED], function (r) {
      cb(r[STORAGE_EXPANDED] !== false);
    });
  } catch (err) {
    cb(true);
  }
}

// Bumped on every new pools load and when the panel is removed, so the retries of an older
// token page (Solscan navigates without reloading) stop and never draw into the new panel.
var poolLoadSeq = 0;

function sleep(ms) {
  return new Promise(function (r) { setTimeout(r, ms); });
}

// Runs request() until it succeeds. A rate-limited source is asked again after short, growing
// pauses (see RATE_LIMIT_* in constants.js), so its pools show as soon as it answers again;
// refused requests do not lengthen GeckoTerminal's block. Any other failure is retried once.
// Throws the last error, or stops early when isCurrent() turns false.
async function requestWithRetry(request, isCurrent, onRateLimited) {
  const started = Date.now();
  var refused = 0;
  var otherRetried = false;
  for (;;) {
    try {
      return await request();
    } catch (e) {
      if (!isCurrent()) throw e;
      if (e && e.rateLimited) {
        if (Date.now() - started >= RATE_LIMIT_MAX_WAIT_MS) throw e;
        if (refused === 0 && onRateLimited) onRateLimited();
        await sleep(Math.min(RATE_LIMIT_FIRST_DELAY_MS + refused * 1000, RATE_LIMIT_MAX_DELAY_MS) + Math.random() * 1000);
        refused++;
      } else {
        if (otherRetried) throw e;
        otherRetried = true;
        await sleep(ERROR_RETRY_DELAY_MS);
      }
      if (!isCurrent()) throw e;
    }
  }
}

// Draws the pools panel, keeping the collapsed state the user left it in.
function showPoolsPanel(pools, notices, address, chainTheme, isCurrent) {
  function build(collapsed) {
    if (!isCurrent()) return;
    const existing = document.getElementById(POOL_ID);
    const panel = createPanelElement(pools, false, null, address, chainTheme, collapsed, notices);
    if (collapsed && existing && existing.style.width) panel.style.width = existing.style.width;
    const uncachedGeckoUrls = applyGeckoInvalidCache(pools);
    injectPanel(panel);
    runBackgroundGeckoValidation(uncachedGeckoUrls);
  }
  const existing = document.getElementById(POOL_ID);
  if (existing) build(existing.classList.contains('dthelper-collapsed'));
  else getExpandedDefault(function (expanded) { build(!expanded); });
}

function poolSourceNotice(s, retry) {
  if (s.status === 'waiting') return { kind: 'waiting', text: s.name + ' is rate-limiting requests, retrying…' };
  if (s.status === 'retrying') return { kind: 'waiting', text: 'Retrying ' + s.name + '…' };
  if (s.status !== 'failed') return null;
  const text = s.error && s.error.rateLimited
    ? s.name + ' rate limit reached, its pools are not shown.'
    : 'Could not load ' + s.name + ' pools.';
  return { kind: 'failed', text: text, onRetry: retry };
}

async function loadAndShowPools(ctx) {
  const { address, config } = ctx;
  const seq = ++poolLoadSeq;
  const isCurrent = function () { return seq === poolLoadSeq; };
  const chainTheme = config.theme || 'default';
  const host = window.location.hostname || '';
  const debug = await getDebugFlag().catch(function () { return false; });
  const t0 = performance.now();
  debugLog(debug, 'start', { host: host, token: address ? address.slice(0, 10) + '…' : '—' });

  // status: off (chain not covered), loading (first request), waiting (rate-limited, retrying
  // by itself), retrying (after the Retry button), ok, failed.
  const gecko = { name: 'GeckoTerminal', status: config.geckoNetwork ? 'loading' : 'off', pools: [], error: null };
  const dex = { name: 'Dexscreener', status: config.dexscreenerChainId ? 'loading' : 'off', pools: [], error: null };
  var shown = false;
  var reported = false;

  getExpandedDefault(function (expanded) {
    if (!isCurrent() || shown) return;
    injectPanel(createPanelElement([], true, null, address, chainTheme, !expanded));
  });

  function render() {
    if (!isCurrent()) return;
    // The first panel waits for both first answers, so a fast source does not flash "No pools".
    if (!shown && (gecko.status === 'loading' || dex.status === 'loading')) return;
    shown = true;
    const merged = mergePools(gecko.pools, dex.pools);
    const notices = [
      poolSourceNotice(gecko, function () { retrySource(gecko, loadGecko); }),
      poolSourceNotice(dex, function () { retrySource(dex, loadDex); }),
    ].filter(Boolean);
    showPoolsPanel(merged, notices, address, chainTheme, isCurrent);
    const failed = gecko.status === 'failed' || dex.status === 'failed';
    if (!reported && (debug || failed) && gecko.status !== 'waiting' && dex.status !== 'waiting') {
      reported = true;
      console.log('[DTHelper] Report (copy for bug report):', 'host=' + host + ' token=' + (address ? address.slice(0, 12) + '…' : '—') +
        ' gecko=' + gecko.status + (gecko.error ? '(' + gecko.error.message + ')' : '') +
        ' dexscreener=' + dex.status + (dex.error ? '(' + dex.error.message + ')' : '') +
        ' totalMs=' + Math.round(performance.now() - t0) + ' pools=' + merged.length);
    }
  }

  // Settles once Dexscreener's first request is answered (or refused), so GeckoTerminal knows
  // which of its pools still need token amounts without waiting out Dexscreener's retries.
  var dexAnswered;
  const dexFirstAnswer = new Promise(function (r) { dexAnswered = r; });
  if (dex.status === 'off') dexAnswered();

  async function loadDex() {
    try {
      dex.pools = await requestWithRetry(
        function () { return fetchDexscreenerPools(config.dexscreenerChainId, address); },
        isCurrent,
        function () { dex.status = 'waiting'; dexAnswered(); render(); }
      );
      dex.status = 'ok';
      dex.error = null;
      debugLog(debug, 'Dexscreener', 'pools=' + dex.pools.length);
    } catch (e) {
      dex.status = 'failed';
      dex.error = e;
      logError('Dexscreener', e && e.message ? e.message : 'Failed to fetch', null, 'fetchDexscreenerPools');
    }
    dexAnswered();
    render();
  }

  async function loadGecko() {
    try {
      const pools = await requestWithRetry(
        function () { return fetchGeckoTerminalPools(config.geckoNetwork, address); },
        isCurrent,
        function () { gecko.status = 'waiting'; render(); }
      );
      await dexFirstAnswer;
      if (!isCurrent()) return;
      const missing = poolsMissingAmounts(mergePools(pools, dex.pools));
      if (missing.length) applyGeckoComposition(pools, await fetchGeckoTerminalComposition(config.geckoNetwork, missing));
      gecko.pools = pools;
      gecko.status = 'ok';
      gecko.error = null;
      debugLog(debug, 'GeckoTerminal', 'pools=' + pools.length + ', amounts requested for ' + missing.length);
    } catch (e) {
      gecko.status = 'failed';
      gecko.error = e;
      logError('GeckoTerminal', e && e.message ? e.message : 'Failed to fetch', null, 'fetchGeckoTerminalPools');
    }
    render();
  }

  function retrySource(source, load) {
    if (!isCurrent() || source.status !== 'failed') return;
    source.status = 'retrying';
    render();
    load();
  }

  if (dex.status !== 'off') loadDex();
  if (gecko.status !== 'off') loadGecko();
  render();
}

function getTaxProvider(config, address) {
  if (config.taxProvider === 'honeypot' && config.honeypotChainId) {
    return {
      id: 'honeypot',
      name: 'honeypot.is',
      icon: HONEYPOT_FAVICON,
      url: 'https://honeypot.is/' + (config.honeypotPath || '') + '?address=' + encodeURIComponent(address),
      fetch: function () { return fetchHoneypot(config.honeypotChainId, address); },
    };
  }
  if (config.taxProvider === 'goplus' && config.goplusChainId) {
    return {
      id: 'goplus',
      name: 'GoPlus',
      icon: GOPLUS_FAVICON,
      url: 'https://gopluslabs.io/token-security/' + encodeURIComponent(config.goplusChainId) + '/' + encodeURIComponent(address),
      fetch: function () { return fetchGoPlus(config.goplusChainId, address); },
    };
  }
  return null;
}

async function loadAndShowHoneypot(ctx) {
  const { address, config } = ctx;
  const provider = getTaxProvider(config, address);
  if (!provider) return;
  const chainTheme = config.theme || 'default';
  injectHoneypotPanel(createHoneypotPanelElement(null, true, null, chainTheme, provider));
  let result = null;
  let error = null;
  try {
    result = await provider.fetch();
  } catch (e) {
    error = e && e.message && e.message !== 'Failed to fetch' ? e.message : 'Failed to load ' + provider.name + ' data';
    logError(provider.name, error, e, 'fetchTaxes');
  }
  injectHoneypotPanel(createHoneypotPanelElement(result, false, error, chainTheme, provider));
}

async function loadAndShowHyperliquidSpot(ctx) {
  const { address, config } = ctx;
  if (!config.hyperliquidSpot) return;
  try {
    setHyperliquidSpot(address, await fetchHyperliquidSpotToken(address));
  } catch (e) {
    logError('Hyperliquid', e && e.message ? e.message : 'Failed to fetch', e, 'fetchHyperliquidSpotToken');
  }
}

function removeInjectedPanel() {
  poolLoadSeq++;
  resetCex();
  var wrapper = document.getElementById(WRAPPER_ID);
  if (wrapper) wrapper.remove();
}

function run() {
  var txCtx = typeof getTxPageContext !== 'undefined' ? getTxPageContext() : null;
  if (txCtx) {
    runTxPage(txCtx);
    return;
  }
  getShowCardDefault(function (showCard) {
    if (!showCard) return;
    const ctx = getTokenPageContext();
    if (!ctx) {
      removeInjectedPanel();
      return;
    }
    ensureInsertionPoint(function () {
      loadAndShowPools(ctx);
      loadAndShowCex(ctx);
      loadAndShowHoneypot(ctx);
      loadAndShowHyperliquidSpot(ctx);
    });
  });
}

function setupSpaNavigationListener() {
  if (getSiteFamily() !== 'solscan') return;
  var lastPath = getNormalizedPathname();
  function onRouteChange() {
    var current = getNormalizedPathname();
    if (current === lastPath) return;
    lastPath = current;
    run();
  }
  var _pushState = history.pushState;
  var _replaceState = history.replaceState;
  history.pushState = function () {
    _pushState.apply(this, arguments);
    onRouteChange();
  };
  history.replaceState = function () {
    _replaceState.apply(this, arguments);
    onRouteChange();
  };
  window.addEventListener('popstate', onRouteChange);
  setInterval(onRouteChange, 800);
}

function runTxPage(txCtx) {
  function tryInject(attempts) {
    attempts = attempts || 0;
    var point = findTxHashInsertionPoint();
    if (point) {
      var section = createSearchAtSection(txCtx.txHash);
      if (section) point.refEl.insertAdjacentElement(point.position, section);
      return;
    }
    if (attempts >= 20) return;
    setTimeout(function () { tryInject(attempts + 1); }, 250);
  }
  tryInject(0);
}

if (typeof getTokenPageContext !== 'undefined' || typeof getTxPageContext !== 'undefined') {
  run();
  setupSpaNavigationListener();
}
