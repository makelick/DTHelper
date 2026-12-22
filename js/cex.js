'use strict';

// CEX listings of the token, in a box to the right of the pools panel. Two sources:
// - the coin lists of a few exchanges (cex-lists.js, in the service worker): exact contract match
//   on this chain, with deposit and withdrawal state;
// - CoinGecko's tickers for the token (one request, cached for an hour): many more exchanges,
//   without deposit and withdrawal state.
// The box never makes the page taller: it is at most as tall as the pools panel and takes the free
// width next to it. Without room (narrow page, collapsed or short panel) it becomes a chip in the
// panel title.

// CoinGecko ids of the exchanges whose coin lists are read, so both sources merge into one chip.
const CG_EXCHANGE_IDS = { binance: 'binance', gdax: 'coinbase', gate: 'gate', bitget: 'bitget', huobi: 'htx', kucoin: 'kucoin', mxc: 'mexc' };
// Their names as in cex-lists.js, also used when only CoinGecko has the exchange.
const CEX_LIST_NAMES = { binance: 'Binance', coinbase: 'Coinbase', gate: 'Gate', bitget: 'Bitget', htx: 'HTX', kucoin: 'KuCoin', mexc: 'MEXC' };

// Bumped on every load and when the panel is removed, so an older token's answers are dropped.
var cexLoadSeq = 0;
// { address, chainTheme, lists: { status, listings, failed, exchanges }, gecko: { status, exchanges, error }, retryGecko }
// status: off (chain not covered), loading, waiting (CoinGecko rate limit), retrying, ok,
// none (CoinGecko does not know the token), failed.
var cexState = null;
// Last CoinGecko block this tab knows of; the shared one in storage may not be written yet.
var cgBlockedUntil = 0;

// CoinGecko names DEX pairs by contract address, upper-cased (so a Solana mint is no longer valid
// base58). No ticker symbol is 32 characters long.
function looksLikeAddress(s) {
  return /^(0x)?[0-9a-z]{32,}$/i.test(s || '');
}

function cexStorageGet(key) {
  return new Promise(function (resolve) {
    try {
      chrome.storage.local.get([key], function (r) { resolve(r ? r[key] : undefined); });
    } catch (e) {
      resolve(undefined);
    }
  });
}

function cexStorageSet(key, value) {
  try {
    const o = {};
    o[key] = value;
    chrome.storage.local.set(o);
  } catch (e) { /* extension reloaded: nothing to keep */ }
}

function lookupExchangeLists(chain, address) {
  return new Promise(function (resolve, reject) {
    chrome.runtime.sendMessage({ type: 'cexLookup', chain: chain, address: address }, function (response) {
      if (chrome.runtime.lastError || !response || response.error) {
        reject(new Error((response && response.error) || 'Failed to reach the extension'));
        return;
      }
      resolve(response.result);
    });
  });
}

// Centralized exchanges in a CoinGecko tickers list, one entry per exchange, most traded first.
function parseCoinGeckoExchanges(json) {
  const byId = new Map();
  ((json && json.tickers) || []).forEach(function (t) {
    if (!t || !t.market || t.is_anomaly) return;
    // DEX pairs are given by contract address; the pools table already covers those.
    if (looksLikeAddress(t.base) || looksLikeAddress(t.target)) return;
    const id = CG_EXCHANGE_IDS[t.market.identifier] || t.market.identifier;
    const vol = (t.converted_volume && Number(t.converted_volume.usd)) || 0;
    var e = byId.get(id);
    if (!e) {
      e = { id: id, name: t.market.name || id, volumeUsd: 0, url: null, pair: null, best: -1, stale: true };
      byId.set(id, e);
    }
    e.volumeUsd += vol;
    if (!t.is_stale) e.stale = false;
    // Link and pair of the exchange's most traded market for the token.
    if (vol > e.best || !e.url) {
      if (vol > e.best) {
        e.best = vol;
        e.pair = t.base + '/' + t.target;
      }
      e.url = t.trade_url || e.url;
    }
  });
  return Array.from(byId.values())
    .map(function (e) { return { id: e.id, name: e.name, volumeUsd: e.volumeUsd, url: e.url, pair: e.pair, stale: e.stale }; })
    .sort(function (a, b) { return b.volumeUsd - a.volumeUsd; });
}

function coinGeckoError(status, message) {
  const e = new Error(message || (status === 429 ? 'Rate limit' : status ? 'HTTP ' + status : 'Failed to fetch'));
  e.status = status || 0;
  e.rateLimited = status === 429;
  return e;
}

// Exchanges listing the token according to CoinGecko, or null when CoinGecko does not know it.
// Waits out CoinGecko's rate limit (shared by all tabs through storage), calling onWaiting while
// it does; returns undefined if the page moved on meanwhile.
async function fetchCoinGeckoExchanges(platform, address, isCurrent, onWaiting) {
  const url = COINGECKO_BASE + '/coins/' + encodeURIComponent(platform) + '/contract/' + encodeURIComponent(address);
  const started = Date.now();
  var otherRetried = false;
  for (;;) {
    const blockedUntil = Math.max(cgBlockedUntil, Number(await cexStorageGet(STORAGE_CG_BLOCKED_UNTIL)) || 0);
    const wait = blockedUntil - Date.now();
    if (wait > 0) {
      if (Date.now() + wait - started > CG_MAX_WAIT_MS) throw coinGeckoError(429);
      onWaiting();
      // Tabs waiting for the same minute should not all ask at the same instant.
      await sleep(wait + 500 + Math.random() * 1500);
      if (!isCurrent()) return undefined;
      continue;
    }
    var res = null;
    try {
      res = await extensionFetch(url, {});
    } catch (e) {
      res = null;
    }
    if (!isCurrent()) return undefined;
    if (res && res.status === 429) {
      const seconds = Math.min(Math.max(parseInt(res.retryAfter, 10) || 60, 5), 120);
      cgBlockedUntil = Date.now() + seconds * 1000;
      cexStorageSet(STORAGE_CG_BLOCKED_UNTIL, cgBlockedUntil);
      continue;
    }
    if (res && res.status === 404) return null;
    if (res && res.ok) {
      try {
        return parseCoinGeckoExchanges(JSON.parse(res.body));
      } catch (e) {
        throw coinGeckoError(res.status, 'Invalid response');
      }
    }
    if (otherRetried) throw coinGeckoError(res ? res.status : 0);
    otherRetried = true;
    await sleep(ERROR_RETRY_DELAY_MS);
    if (!isCurrent()) return undefined;
  }
}

async function readCoinGeckoCache(key) {
  const cache = await cexStorageGet(STORAGE_CG_CACHE);
  const hit = cache && cache[key];
  return hit && Date.now() - hit.ts < CG_CACHE_TTL_MS ? hit : null;
}

async function writeCoinGeckoCache(key, value) {
  const now = Date.now();
  const cache = (await cexStorageGet(STORAGE_CG_CACHE)) || {};
  Object.keys(cache).forEach(function (k) { if (!cache[k] || now - cache[k].ts >= CG_CACHE_TTL_MS) delete cache[k]; });
  cache[key] = Object.assign({ ts: now }, value);
  const keys = Object.keys(cache);
  if (keys.length > CG_CACHE_MAX_ENTRIES) {
    keys.sort(function (a, b) { return cache[a].ts - cache[b].ts; });
    keys.slice(0, keys.length - CG_CACHE_MAX_ENTRIES).forEach(function (k) { delete cache[k]; });
  }
  cexStorageSet(STORAGE_CG_CACHE, cache);
}

async function loadAndShowCex(ctx) {
  const { address, config } = ctx;
  const seq = ++cexLoadSeq;
  const isCurrent = function () { return seq === cexLoadSeq; };
  const debug = await getDebugFlag().catch(function () { return false; });
  const state = {
    address: address,
    chainTheme: config.theme || 'default',
    lists: { status: config.cexChain ? 'loading' : 'off', listings: [], failed: [], exchanges: [] },
    gecko: { status: config.coingeckoPlatform ? 'loading' : 'off', exchanges: [], error: null },
    retryGecko: null,
  };
  if (!isCurrent()) return;
  cexState = state;
  layoutCex();

  async function loadLists() {
    try {
      const r = await lookupExchangeLists(config.cexChain, address);
      if (!isCurrent()) return;
      state.lists = { status: 'ok', listings: r.listings || [], failed: r.failed || [], exchanges: r.exchanges || [] };
      debugLog(debug, 'CEX lists', (r.listings || []).map(function (l) { return l.name; }).join(', ') || 'none');
    } catch (e) {
      if (!isCurrent()) return;
      state.lists = { status: 'failed', listings: [], failed: [], exchanges: [] };
      logError('CEX lists', e && e.message ? e.message : 'Failed', e, 'cexLookup');
    }
    layoutCex();
  }

  async function loadGecko(skipCache) {
    const key = config.coingeckoPlatform + ':' + (/^0x/i.test(address) ? address.toLowerCase() : address);
    if (!skipCache) {
      const cached = await readCoinGeckoCache(key);
      if (!isCurrent()) return;
      if (cached) {
        state.gecko = { status: cached.none ? 'none' : 'ok', exchanges: cached.exchanges || [], error: null };
        layoutCex();
        return;
      }
    }
    try {
      const exchanges = await fetchCoinGeckoExchanges(config.coingeckoPlatform, address, isCurrent, function () {
        if (state.gecko.status === 'waiting') return;
        state.gecko = { status: 'waiting', exchanges: [], error: null };
        layoutCex();
      });
      if (exchanges === undefined || !isCurrent()) return;
      state.gecko = { status: exchanges ? 'ok' : 'none', exchanges: exchanges || [], error: null };
      writeCoinGeckoCache(key, exchanges ? { exchanges: exchanges.slice(0, CG_CACHE_MAX_EXCHANGES) } : { none: true });
      debugLog(debug, 'CEX CoinGecko', exchanges ? exchanges.length + ' exchanges' : 'not listed');
    } catch (e) {
      if (!isCurrent()) return;
      state.gecko = { status: 'failed', exchanges: [], error: e };
      if (!e.rateLimited) logError('CoinGecko', e && e.message ? e.message : 'Failed', null, 'coins/contract', e.status);
    }
    layoutCex();
  }

  state.retryGecko = function () {
    if (!isCurrent() || state.gecko.status !== 'failed') return;
    state.gecko = { status: 'retrying', exchanges: [], error: null };
    layoutCex();
    loadGecko(true);
  };

  if (state.lists.status !== 'off') loadLists();
  if (state.gecko.status !== 'off') loadGecko(false);
}

function resetCex() {
  cexLoadSeq++;
  cexState = null;
  const box = document.getElementById(CEX_BOX_ID);
  if (box) box.remove();
}

// One entry per exchange from both sources: CoinGecko's volume, link and pair, the exchange
// list's deposit/withdrawal state. Most traded first; list-only exchanges keep the list order.
function mergeCexListings(state) {
  const out = new Map();
  const checkedLists = state.lists.status === 'ok' ? state.lists.exchanges.filter(function (n) { return state.lists.failed.indexOf(n) === -1; }) : [];
  state.gecko.exchanges.forEach(function (g) {
    const listName = CEX_LIST_NAMES[g.id];
    out.set(g.id, {
      id: g.id, name: listName || g.name, url: g.url, pair: g.pair, volumeUsd: g.volumeUsd, stale: g.stale,
      deposit: -1, withdraw: -1, fromLists: false, fromGecko: true, rank: 1000,
      // CoinGecko lists the coin there, but the exchange's own list has no such contract on this
      // network: it may trade the token's version from another network.
      notOnChain: !!listName && checkedLists.indexOf(listName) !== -1,
    });
  });
  state.lists.listings.forEach(function (l, i) {
    const e = out.get(l.id);
    if (e) {
      e.name = l.name;
      e.deposit = l.deposit;
      e.withdraw = l.withdraw;
      e.fromLists = true;
      e.notOnChain = false;
      e.stale = false;
      e.url = e.url || l.url;
      e.rank = i;
    } else {
      out.set(l.id, { id: l.id, name: l.name, url: l.url, pair: null, volumeUsd: 0, stale: false, deposit: l.deposit, withdraw: l.withdraw, fromLists: true, fromGecko: false, rank: i });
    }
  });
  return Array.from(out.values()).sort(function (a, b) {
    return (b.volumeUsd - a.volumeUsd) || (a.rank - b.rank) || a.name.localeCompare(b.name);
  });
}

function cexFlowText(flag) {
  return flag === 1 ? 'open' : flag === 0 ? 'suspended' : 'unknown';
}

// One line per exchange, for the "+N" and compact chip tooltips.
function cexSummaryLine(e) {
  if (e.deposit < 0 && e.withdraw < 0) return e.name + (e.stale ? ' (no recent trades)' : '');
  return e.name + ': deposits ' + cexFlowText(e.deposit) + ', withdrawals ' + cexFlowText(e.withdraw);
}

function cexChipTooltip(e) {
  const lines = [e.name + (e.pair ? ' · ' + e.pair : '')];
  if (e.deposit >= 0 || e.withdraw >= 0) {
    lines.push('Deposits ' + cexFlowText(e.deposit) + ' · Withdrawals ' + cexFlowText(e.withdraw));
  } else if (e.fromLists) {
    lines.push(e.name + ' lists this contract but does not publish deposit/withdrawal status');
  } else if (e.notOnChain) {
    lines.push('Not in ' + e.name + "'s coin list for this contract on this network; it may trade the token from another network");
  }
  if (e.volumeUsd > 0) lines.push(formatUsd(e.volumeUsd) + ' 24h volume');
  if (e.stale) lines.push('No recent trades');
  lines.push('Source: ' + [e.fromLists ? e.name + ' API' : null, e.fromGecko ? 'CoinGecko' : null].filter(Boolean).join(' + '));
  return lines.join('\n');
}

function createCexArrow(kind, flag) {
  const s = document.createElement('span');
  s.className = 'dthelper-cex-arrow dthelper-cex-' + kind + (flag === 1 ? '' : ' dthelper-cex-arrow--off');
  s.textContent = kind === 'dep' ? '↓' : '↑';
  return s;
}

// Market links come from CoinGecko (and from storage): only plain https links become hrefs.
function safeHttpsUrl(url) {
  try {
    const u = new URL(String(url || ''));
    return u.protocol === 'https:' ? u.href : null;
  } catch (err) {
    return null;
  }
}

function createCexChip(e) {
  const url = safeHttpsUrl(e.url);
  const chip = document.createElement(url ? 'a' : 'span');
  chip.className = 'dthelper-cex-chip' + (e.stale ? ' dthelper-cex-chip--stale' : '');
  if (url) {
    chip.href = url;
    chip.target = '_blank';
    chip.rel = 'noopener noreferrer';
  }
  chip.title = cexChipTooltip(e);
  chip.dataset.summary = cexSummaryLine(e);
  const name = document.createElement('span');
  name.textContent = e.name;
  chip.appendChild(name);
  if (e.deposit >= 0) chip.appendChild(createCexArrow('dep', e.deposit));
  if (e.withdraw >= 0) chip.appendChild(createCexArrow('wd', e.withdraw));
  return chip;
}

function cexLoading(state) {
  return state.lists.status === 'loading' || ['loading', 'waiting', 'retrying'].indexOf(state.gecko.status) !== -1;
}

// { icon: 'spin' | 'ok' | 'partial' | 'fail' | 'none', text, title } per source.
function cexSourceInfos(state) {
  const out = [];
  const l = state.lists;
  if (l.status === 'loading') out.push({ icon: 'spin', text: 'Exchange APIs', title: 'Loading the exchanges\' coin lists…' });
  else if (l.status === 'failed') out.push({ icon: 'fail', text: 'Exchange APIs', title: 'Could not load the exchanges\' coin lists' });
  else if (l.status === 'ok') {
    const loaded = l.exchanges.length - l.failed.length;
    out.push({
      icon: l.failed.length ? 'partial' : 'ok',
      text: 'Exchange APIs' + (l.failed.length ? ' ' + loaded + '/' + l.exchanges.length : ''),
      title: 'Contract checked on this chain in the coin lists of ' + l.exchanges.join(', ') +
        (l.failed.length ? '\nNot loaded: ' + l.failed.join(', ') : ''),
    });
  }
  const g = state.gecko;
  if (g.status === 'loading' || g.status === 'retrying') out.push({ icon: 'spin', text: 'CoinGecko', title: 'Loading CoinGecko tickers…' });
  else if (g.status === 'waiting') out.push({ icon: 'spin', text: 'CoinGecko limited, retrying…', title: 'CoinGecko is rate-limiting requests; asking again when it allows' });
  else if (g.status === 'ok') out.push({ icon: 'ok', text: 'CoinGecko', title: 'Exchanges from CoinGecko tickers (no deposit/withdrawal status)' });
  else if (g.status === 'none') out.push({ icon: 'none', text: 'CoinGecko: not listed', title: 'CoinGecko does not list this token' });
  else if (g.status === 'failed') {
    out.push({
      icon: 'fail',
      text: g.error && g.error.rateLimited ? 'CoinGecko limit' : 'CoinGecko',
      title: g.error && g.error.rateLimited ? 'CoinGecko rate limit reached' : 'Could not load CoinGecko data',
      retry: true,
    });
  }
  return out;
}

const CEX_SOURCE_ICONS = { ok: '✓', partial: '✓', fail: '✕', none: '–' };

function createCexSources(state) {
  const line = document.createElement('div');
  line.className = 'dthelper-cex-sources';
  cexSourceInfos(state).forEach(function (info) {
    const item = document.createElement('span');
    item.className = 'dthelper-cex-src dthelper-cex-src--' + info.icon;
    item.title = info.title;
    if (info.icon === 'spin') {
      const spinner = document.createElement('span');
      spinner.className = 'dthelper-spinner';
      spinner.setAttribute('aria-hidden', 'true');
      item.appendChild(spinner);
    } else {
      const icon = document.createElement('span');
      icon.className = 'dthelper-cex-src-icon';
      icon.textContent = CEX_SOURCE_ICONS[info.icon];
      item.appendChild(icon);
    }
    item.appendChild(document.createTextNode(info.text));
    if (info.retry && state.retryGecko) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dthelper-retry-btn';
      btn.textContent = 'Retry';
      btn.addEventListener('click', state.retryGecko);
      item.appendChild(btn);
    }
    line.appendChild(item);
  });
  return line;
}

function cexEmptyText(state) {
  if (cexLoading(state)) return 'Loading…';
  if (state.lists.status === 'failed' || state.gecko.status === 'failed') return 'None found so far';
  return 'No CEX listing found';
}

function renderCexBox(box, state, merged) {
  box.textContent = '';
  const head = document.createElement('div');
  head.className = 'dthelper-cex-head';
  const title = document.createElement('span');
  title.className = 'dthelper-title';
  title.textContent = 'CEX';
  head.appendChild(title);
  const chips = document.createElement('div');
  chips.className = 'dthelper-cex-chips';
  if (merged.length) {
    merged.forEach(function (e) { chips.appendChild(createCexChip(e)); });
  } else {
    const msg = document.createElement('span');
    msg.className = 'dthelper-message';
    msg.textContent = cexEmptyText(state);
    chips.appendChild(msg);
  }
  box.appendChild(head);
  box.appendChild(chips);
  box.appendChild(createCexSources(state));
}

// Hides the chips that do not fit the box's height behind a "+N" chip listing them.
function fitCexChips(box) {
  const wrap = box.querySelector('.dthelper-cex-chips');
  if (!wrap) return;
  const chips = Array.prototype.slice.call(wrap.querySelectorAll('.dthelper-cex-chip'));
  const limit = wrap.clientHeight;
  const overflows = function (el) { return el.offsetTop + el.offsetHeight > limit + 1; };
  var visible = chips.findIndex(overflows);
  if (visible < 0) return;
  const more = document.createElement('span');
  more.className = 'dthelper-cex-chip dthelper-cex-more';
  wrap.appendChild(more);
  for (;;) {
    chips.forEach(function (c, i) { c.style.display = i < visible ? '' : 'none'; });
    const hidden = chips.slice(visible);
    more.textContent = '+' + hidden.length;
    more.title = hidden.map(function (c) { return c.dataset.summary; }).join('\n');
    if (!overflows(more) || visible === 0) break;
    visible--;
  }
}

function renderCexCompact(titleRow, state, merged) {
  var chip = titleRow.querySelector('.dthelper-cex-compact');
  if (!chip) {
    chip = document.createElement('span');
    chip.className = 'dthelper-cex-compact';
    chip.addEventListener('click', function () {
      if (cexState && cexState.gecko.status === 'failed' && cexState.retryGecko) cexState.retryGecko();
    });
    titleRow.insertBefore(chip, titleRow.querySelector('.dthelper-collapse-btn'));
  }
  const loading = cexLoading(state);
  chip.textContent = merged.length ? 'CEX ' + merged.length : loading ? 'CEX …' : 'No CEX';
  chip.classList.toggle('dthelper-cex-compact--empty', !merged.length);
  const lines = merged.length ? merged.map(cexSummaryLine) : [cexEmptyText(state)];
  lines.push('');
  cexSourceInfos(state).forEach(function (info) {
    lines.push((info.icon === 'spin' ? '… ' : CEX_SOURCE_ICONS[info.icon] + ' ') + info.text);
  });
  if (state.gecko.status === 'failed') lines.push('Click to retry CoinGecko');
  chip.title = lines.join('\n');
  chip.classList.toggle('dthelper-cex-compact--retry', state.gecko.status === 'failed');
}

// Right edge the box may reach: the page's content column, not the window.
function cexRightEdge(wrapper) {
  var ref = getSiteFamily() === 'etherscan' ? document.querySelector('main#content > section.container-xxl') : null;
  if (!ref) ref = wrapper.parentElement || document.documentElement;
  const r = ref.getBoundingClientRect();
  const pad = parseFloat(window.getComputedStyle(ref).paddingRight) || 0;
  return Math.min(r.right - pad, document.documentElement.clientWidth);
}

var cexObservedPanel = null;
var cexResizeObserver = null;
var cexLayoutQueued = false;
var cexWindowListener = false;

function queueCexLayout() {
  if (cexLayoutQueued) return;
  cexLayoutQueued = true;
  requestAnimationFrame(function () {
    cexLayoutQueued = false;
    layoutCex();
  });
}

function watchCexPanel(panel) {
  if (!cexWindowListener) {
    cexWindowListener = true;
    window.addEventListener('resize', queueCexLayout);
  }
  if (cexObservedPanel === panel || typeof ResizeObserver === 'undefined') return;
  if (!cexResizeObserver) cexResizeObserver = new ResizeObserver(queueCexLayout);
  if (cexObservedPanel) cexResizeObserver.unobserve(cexObservedPanel);
  cexObservedPanel = panel;
  cexResizeObserver.observe(panel);
}

// Draws the box next to the pools panel, or the compact chip when there is no room for it.
// Called whenever the panel or the data changes.
function layoutCex() {
  const panel = document.getElementById(POOL_ID);
  const box = document.getElementById(CEX_BOX_ID);
  const state = cexState;
  const titleRow = panel ? panel.querySelector('.dthelper-title-row') : null;
  const compact = titleRow ? titleRow.querySelector('.dthelper-cex-compact') : null;
  if (!panel || !state || (state.lists.status === 'off' && state.gecko.status === 'off')) {
    if (box) box.remove();
    if (compact) compact.remove();
    return;
  }
  watchCexPanel(panel);
  const rect = panel.getBoundingClientRect();
  const width = Math.floor(Math.min(cexRightEdge(document.getElementById(WRAPPER_ID) || panel.parentElement) - rect.right - CEX_BOX_GAP, CEX_BOX_MAX_WIDTH)) - 1;
  const roomy = !panel.classList.contains('dthelper-collapsed') && width >= CEX_BOX_MIN_WIDTH && rect.height >= CEX_BOX_MIN_HEIGHT;
  const merged = mergeCexListings(state);
  if (!roomy) {
    if (box) box.remove();
    if (titleRow) renderCexCompact(titleRow, state, merged);
    return;
  }
  if (compact) compact.remove();
  const el = box || document.createElement('div');
  el.id = CEX_BOX_ID;
  el.className = 'dthelper-panel dthelper-cex';
  el.dataset.chain = state.chainTheme;
  el.style.width = width + 'px';
  // As tall as its chips need, never taller than the pools panel.
  el.style.maxHeight = Math.round(rect.height) + 'px';
  renderCexBox(el, state, merged);
  if (!box || el.previousElementSibling !== panel) panel.insertAdjacentElement('afterend', el);
  fitCexChips(el);
}
