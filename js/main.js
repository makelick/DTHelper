'use strict';

// Bumped on every new pools load and when the panel is removed, so the retries of an older
// token page (Solscan navigates without reloading) stop and never draw into the new panel.
var poolLoadSeq = 0;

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
  const collapsedByDefault = (await storageGet(STORAGE_EXPANDED)) === false;
  if (!isCurrent()) return;

  // status: off (chain not covered), loading (first request), waiting (rate-limited, retrying
  // by itself), retrying (after the Retry button), ok, failed.
  const gecko = { name: 'GeckoTerminal', status: config.geckoNetwork ? 'loading' : 'off', pools: [], error: null };
  const dex = { name: 'Dexscreener', status: config.dexscreenerChainId ? 'loading' : 'off', pools: [], error: null };
  var shown = false;

  injectPanel(createPanelElement([], true, address, collapsedByDefault));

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
    // Redrawn, the panel stays collapsed or expanded as the user left it.
    const existing = panelWrapper && panelWrapper.querySelector('#' + POOL_ID);
    const collapsed = existing ? existing.classList.contains('dthelper-collapsed') : collapsedByDefault;
    const panel = createPanelElement(merged, false, address, collapsed, notices);
    if (collapsed && existing) panel.style.width = existing.style.width;
    injectPanel(panel);
    checkGeckoPoolPages();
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
    } catch (e) {
      dex.status = 'failed';
      dex.error = e;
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
    } catch (e) {
      gecko.status = 'failed';
      gecko.error = e;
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
  injectHoneypotPanel(createHoneypotPanelElement(null, true, null, provider));
  let result = null;
  let error = null;
  try {
    result = await provider.fetch();
  } catch (e) {
    error = e && e.message && e.message !== 'Failed to fetch' ? e.message : 'Failed to load ' + provider.name + ' data';
  }
  injectHoneypotPanel(createHoneypotPanelElement(result, false, error, provider));
}

function removeInjected() {
  poolLoadSeq++;
  resetCex();
  removePanels();
  const searchAt = document.getElementById(SEARCH_AT_ID);
  if (searchAt) searchAt.remove();
}

// Calls find() until it returns something while the page is still rendering: for up to 5 s, or 30 s on
// Solscan, which draws its pages in the browser and can be slow.
async function waitForElement(find, isCurrent) {
  const attempts = getSiteFamily() === 'solscan' ? 120 : 20;
  for (let attempt = 0; attempt < attempts && isCurrent(); attempt++) {
    const found = find();
    if (found) return found;
    await sleep(250);
  }
  return null;
}

// Bumped on every navigation, so waiting for an older page's elements stops.
var runSeq = 0;

async function run() {
  const seq = ++runSeq;
  const isCurrent = function () { return seq === runSeq; };
  const tx = getTxPageContext();
  const token = tx ? null : getTokenPageContext();
  removeInjected();
  if (tx) {
    const point = await waitForElement(findTxHashInsertionPoint, isCurrent);
    if (point && isCurrent()) point.refEl.insertAdjacentElement(point.position, createSearchAtSection(tx.txHash));
    return;
  }
  if (!token || (await storageGet(STORAGE_SHOW_CARD)) === false) return;
  // Without its usual place the panel goes to the top of <main>, and is not shown without one (placeWrapper).
  const point = await waitForElement(findInsertionPoint, isCurrent);
  if (!isCurrent()) return;
  if (!point && !document.querySelector('main')) return;
  // Cloudflare's "verifying you are human" page has the same address and reloads once it is done.
  if (!point && document.querySelector('script[src*="/cdn-cgi/challenge-platform/"]')) return;
  loadAndShowPools(token);
  loadAndShowCex(token);
  loadAndShowHoneypot(token);
}

// Solscan navigates without reloading. Its history calls happen in the page's own JavaScript world,
// out of a content script's reach, so the path is polled. It also redraws a page after we filled it,
// so the panels are put back when they went missing.
function watchNavigation() {
  if (getSiteFamily() !== 'solscan') return;
  var lastPath = getNormalizedPathname();
  setInterval(function () {
    const path = getNormalizedPathname();
    if (path === lastPath) {
      placeWrapper();
      return;
    }
    lastPath = path;
    run();
  }, 800);
}

run();
watchNavigation();
