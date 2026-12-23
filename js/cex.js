'use strict';

// CEX listings of the token, in a box to the right of the pools panel. Two sources:
// - the coin lists of a few exchanges (cex-lists.js, in the service worker): exact contract match
//   on this chain, with deposit and withdrawal state;
// - CoinGecko's tickers for the token (one request, cached for an hour): many more exchanges,
//   without deposit and withdrawal state.
// The same CoinGecko answer has the token's 7-day prices, drawn as a small chart in the card (chart.js).
// The card takes the free width next to the pools panel and its height, with a minimum when it has a
// chart. Without room (narrow page, collapsed panel) it becomes a chip in the panel title.

// CoinGecko ids of the exchanges whose coin lists are read, so both sources merge into one chip.
const CG_EXCHANGE_IDS = { binance: 'binance', gdax: 'coinbase', gate: 'gate', bitget: 'bitget', huobi: 'htx', kucoin: 'kucoin', mxc: 'mexc' };
// Their names as in cex-lists.js, also used when only CoinGecko has the exchange.
const CEX_LIST_NAMES = { binance: 'Binance', coinbase: 'Coinbase', gate: 'Gate', bitget: 'Bitget', htx: 'HTX', kucoin: 'KuCoin', mexc: 'MEXC' };

// On-chain order books, which CoinGecko gives by ticker like a CEX. Hyperliquid is shown too, but as a
// tag of its own next to the number of CEXes.
const CG_NOT_CEX = new Set(['aster-spot', 'lighter-spot', 'dexalot']);
const CG_HYPERLIQUID = 'hyperliquid-spot';

// Bumped on every load and when the panel is removed, so an older token's answers are dropped.
var cexLoadSeq = 0;
// { lists: { status, listings, failed, exchanges }, gecko: { status, exchanges, chart, url, error }, hyperliquid, retryGecko, showAll }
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
    if (CG_NOT_CEX.has(t.market.identifier)) return;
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

// { exchanges, chart, url } of the token according to CoinGecko, or null when CoinGecko does not know it.
// Waits out CoinGecko's rate limit (shared by all tabs through storage), calling onWaiting while
// it does; returns undefined if the page moved on meanwhile.
async function fetchCoinGeckoToken(platform, address, isCurrent, onWaiting) {
  const url = COINGECKO_BASE + '/coins/' + encodeURIComponent(platform) + '/contract/' + encodeURIComponent(address) + '?sparkline=true';
  const started = Date.now();
  var otherRetried = false;
  for (;;) {
    const blockedUntil = Math.max(cgBlockedUntil, Number(await storageGet(STORAGE_CG_BLOCKED_UNTIL)) || 0);
    const wait = blockedUntil - Date.now();
    if (wait > 0) {
      if (Date.now() + wait - started > CG_MAX_WAIT_MS) throw sourceError(429);
      onWaiting();
      // Tabs waiting for the same minute should not all ask at the same instant.
      await sleep(wait + 500 + Math.random() * 1500);
      if (!isCurrent()) return undefined;
      continue;
    }
    var res = null;
    try {
      res = await extensionFetch(url);
    } catch (e) {
      res = null;
    }
    if (!isCurrent()) return undefined;
    if (res && res.status === 429) {
      const seconds = Math.min(Math.max(parseInt(res.retryAfter, 10) || 60, 5), 120);
      cgBlockedUntil = Date.now() + seconds * 1000;
      storageSet(STORAGE_CG_BLOCKED_UNTIL, cgBlockedUntil);
      continue;
    }
    if (res && res.status === 404) return null;
    if (res && res.ok) {
      try {
        const json = JSON.parse(res.body);
        return {
          exchanges: parseCoinGeckoExchanges(json),
          chart: parsePriceChart(json),
          url: json.web_slug || json.id ? 'https://www.coingecko.com/en/coins/' + encodeURIComponent(json.web_slug || json.id) : null,
        };
      } catch (e) {
        throw sourceError(res.status, 'Invalid response');
      }
    }
    if (otherRetried) throw sourceError(res ? res.status : 0);
    otherRetried = true;
    await sleep(ERROR_RETRY_DELAY_MS);
    if (!isCurrent()) return undefined;
  }
}

async function readCoinGeckoCache(key) {
  const cache = await storageGet(STORAGE_CG_CACHE);
  const hit = cache && cache[key];
  return hit && Date.now() - hit.ts < CG_CACHE_TTL_MS ? hit : null;
}

async function writeCoinGeckoCache(key, value) {
  const now = Date.now();
  const cache = (await storageGet(STORAGE_CG_CACHE)) || {};
  Object.keys(cache).forEach(function (k) { if (!cache[k] || now - cache[k].ts >= CG_CACHE_TTL_MS) delete cache[k]; });
  cache[key] = Object.assign({ ts: now }, value);
  const keys = Object.keys(cache);
  if (keys.length > CG_CACHE_MAX_ENTRIES) {
    keys.sort(function (a, b) { return cache[a].ts - cache[b].ts; });
    keys.slice(0, keys.length - CG_CACHE_MAX_ENTRIES).forEach(function (k) { delete cache[k]; });
  }
  storageSet(STORAGE_CG_CACHE, cache);
}

function geckoState(status, token, error) {
  const t = token || {};
  return { status: status, exchanges: t.exchanges || [], chart: t.chart || null, url: t.url || null, error: error || null };
}

function loadAndShowCex(ctx) {
  const { address, config } = ctx;
  const seq = ++cexLoadSeq;
  const isCurrent = function () { return seq === cexLoadSeq; };
  const state = {
    lists: { status: config.cexChain ? 'loading' : 'off', listings: [], failed: [], exchanges: [] },
    gecko: geckoState(config.coingeckoPlatform ? 'loading' : 'off'),
    // Hyperliquid's own answer for HyperEVM tokens (fetchHyperliquidSpotToken).
    hyperliquid: null,
    retryGecko: null,
    // The list opened with "+N more": it takes the chart's place and scrolls.
    showAll: false,
  };
  cexState = state;
  layoutCex();

  async function loadLists() {
    try {
      const r = await lookupExchangeLists(config.cexChain, address);
      if (!isCurrent()) return;
      state.lists = { status: 'ok', listings: r.listings || [], failed: r.failed || [], exchanges: r.exchanges || [] };
    } catch (e) {
      if (!isCurrent()) return;
      state.lists = { status: 'failed', listings: [], failed: [], exchanges: [] };
    }
    layoutCex();
  }

  async function loadGecko(skipCache) {
    const key = config.coingeckoPlatform + ':' + (/^0x/i.test(address) ? address.toLowerCase() : address);
    if (!skipCache) {
      const cached = await readCoinGeckoCache(key);
      if (!isCurrent()) return;
      if (cached) {
        state.gecko = cached.none ? geckoState('none') : geckoState('ok', cached);
        layoutCex();
        return;
      }
    }
    try {
      const token = await fetchCoinGeckoToken(config.coingeckoPlatform, address, isCurrent, function () {
        if (state.gecko.status === 'waiting') return;
        state.gecko = geckoState('waiting');
        layoutCex();
      });
      if (token === undefined || !isCurrent()) return;
      state.gecko = token ? geckoState('ok', token) : geckoState('none');
      writeCoinGeckoCache(key, token || { none: true });
    } catch (e) {
      if (!isCurrent()) return;
      state.gecko = geckoState('failed', null, e);
    }
    layoutCex();
  }

  state.retryGecko = function () {
    if (!isCurrent() || state.gecko.status !== 'failed') return;
    state.gecko = geckoState('retrying');
    layoutCex();
    loadGecko(true);
  };

  async function loadHyperliquid() {
    try {
      const info = await fetchHyperliquidSpotToken(address);
      if (!isCurrent()) return;
      state.hyperliquid = info;
      layoutCex();
    } catch (e) { /* no tag */ }
  }

  if (config.hyperliquidSpot) loadHyperliquid();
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
// list's deposit/withdrawal state. Largest exchange first, then the ones of unknown size by the
// token's volume there.
function mergeCexListings(state) {
  const out = new Map();
  const checkedLists = state.lists.status === 'ok' ? state.lists.exchanges.filter(function (n) { return state.lists.failed.indexOf(n) === -1; }) : [];
  state.gecko.exchanges.forEach(function (g) {
    if (g.id === CG_HYPERLIQUID) return;
    const listName = CEX_LIST_NAMES[g.id];
    out.set(g.id, {
      id: g.id, name: listName || g.name.replace(/ Exchange$/, ''), url: g.url, pair: g.pair, volumeUsd: g.volumeUsd, stale: g.stale,
      deposit: -1, withdraw: -1, fromLists: false, fromGecko: true,
      // CoinGecko lists the coin there, but the exchange's own list has no such contract on this
      // network: it may trade the token's version from another network.
      notOnChain: !!listName && checkedLists.indexOf(listName) !== -1,
    });
  });
  state.lists.listings.forEach(function (l) {
    const e = out.get(l.id);
    if (e) {
      e.name = l.name;
      e.deposit = l.deposit;
      e.withdraw = l.withdraw;
      e.fromLists = true;
      e.notOnChain = false;
      e.stale = false;
      e.url = e.url || l.url;
    } else {
      out.set(l.id, { id: l.id, name: l.name, url: l.url, pair: null, volumeUsd: 0, stale: false, deposit: l.deposit, withdraw: l.withdraw, fromLists: true, fromGecko: false });
    }
  });
  const size = function (e) { return CEX_RANK.has(e.id) ? CEX_RANK.get(e.id) : Infinity; };
  return Array.from(out.values()).sort(function (a, b) {
    return size(a) === size(b) ? b.volumeUsd - a.volumeUsd || a.name.localeCompare(b.name) : size(a) - size(b);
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
  s.className = 'dthelper-cex-arrow' + (flag === 1 ? '' : ' dthelper-cex-arrow--off');
  s.textContent = kind === 'dep' ? '↓' : '↑';
  return s;
}

function createCexLogo(e) {
  if (!CEX_RANK.has(e.id)) {
    const letter = document.createElement('span');
    letter.className = 'dthelper-cex-logo dthelper-cex-logo--letter';
    letter.setAttribute('aria-hidden', 'true');
    letter.textContent = e.name.charAt(0).toUpperCase();
    return letter;
  }
  const img = document.createElement('img');
  img.className = 'dthelper-cex-logo';
  img.src = chrome.runtime.getURL('icons/cex/' + e.id + '.webp');
  img.alt = '';
  img.width = 16;
  img.height = 16;
  return img;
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
  chip.appendChild(createCexLogo(e));
  const name = document.createElement('span');
  name.className = 'dthelper-cex-name';
  name.textContent = e.name;
  chip.appendChild(name);
  if (e.deposit >= 0) chip.appendChild(createCexArrow('dep', e.deposit));
  if (e.withdraw >= 0) chip.appendChild(createCexArrow('wd', e.withdraw));
  return chip;
}

// Tag for a token traded on Hyperliquid spot, or null. On HyperEVM Hyperliquid itself links the
// contract to its market; for tokens of other chains CoinGecko tells.
function createHyperliquidTag(state) {
  const own = state.hyperliquid;
  const listed = state.gecko.exchanges.find(function (e) { return e.id === CG_HYPERLIQUID; });
  if (!own && !listed) return null;
  const volumeText = function (usd) { return usd > 0 ? formatUsd(usd) + ' 24h volume' : 'no trades in 24h'; };
  const lines = own
    ? ['Traded on Hyperliquid spot as ' + own.name + (own.fullName && own.fullName !== own.name ? ' (' + own.fullName + ')' : '')]
      .concat(own.pairs.slice(0, 3).map(function (p) { return p.name + ': ' + volumeText(p.volume24h); }), 'Move it from HyperEVM to HyperCore spot to trade')
    : ['Traded on Hyperliquid spot', (listed.pair ? listed.pair + ': ' : '') + volumeText(listed.volumeUsd), 'Source: CoinGecko'];
  const url = safeHttpsUrl(own ? own.url : listed.url) || HYPERLIQUID_APP + '/trade';
  const tag = document.createElement('a');
  tag.className = 'dthelper-hl-tag';
  tag.href = url;
  tag.target = '_blank';
  tag.rel = 'noopener noreferrer';
  tag.title = lines.join('\n');
  const icon = document.createElement('img');
  icon.src = HYPERLIQUID_ICON;
  icon.alt = '';
  icon.width = 16;
  icon.height = 16;
  tag.appendChild(icon);
  tag.appendChild(document.createTextNode('Hyperliquid'));
  return tag;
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

// The sources that are not (fully) loaded; the others are named in the heading's tooltip.
function createCexSources(state) {
  const line = document.createElement('div');
  line.className = 'dthelper-cex-sources';
  cexSourceInfos(state).forEach(function (info) {
    if (info.icon === 'ok') return;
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

function createCoinGeckoLink(url) {
  const link = document.createElement('a');
  link.className = 'dthelper-cg-link';
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = 'Open this token on CoinGecko';
  const icon = document.createElement('img');
  icon.src = COINGECKO_ICON;
  icon.alt = 'CoinGecko';
  icon.width = 16;
  icon.height = 16;
  link.appendChild(icon);
  const text = document.createElement('span');
  text.className = 'dthelper-cg-text';
  text.textContent = 'CoinGecko';
  link.appendChild(text);
  return link;
}

// What the two marks after an exchange mean.
function createCexLegend() {
  const legend = document.createElement('span');
  legend.className = 'dthelper-cex-legend';
  legend.title = 'Green: open\nRed and crossed out: suspended\nNo marks: the exchange does not publish it';
  [['dep', 'Deposits'], ['wd', 'Withdrawals']].forEach(function (d) {
    legend.appendChild(createCexArrow(d[0], 1));
    legend.appendChild(document.createTextNode(d[1]));
  });
  return legend;
}

// Number of exchanges, Hyperliquid, sources still missing, the legend and, with the whole list open,
// the way back.
function fillCexHead(row, state, merged) {
  const title = document.createElement('span');
  title.className = 'dthelper-title';
  title.textContent = merged.length ? merged.length + ' CEX' : 'CEX';
  row.appendChild(title);
  const hyperliquid = createHyperliquidTag(state);
  if (hyperliquid) row.appendChild(hyperliquid);
  title.title = cexSourceInfos(state).map(function (info) { return info.title; }).join('\n');
  row.appendChild(createCexSources(state));
  if (merged.some(function (e) { return e.deposit >= 0 || e.withdraw >= 0; })) row.appendChild(createCexLegend());
  if (state.showAll) row.appendChild(createCexToggle(state, 'Show less', false));
}

function createCexToggle(state, text, showAll) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dthelper-cex-toggle';
  btn.textContent = text;
  btn.setAttribute('aria-expanded', String(!showAll));
  btn.addEventListener('click', function () {
    state.showAll = showAll;
    layoutCex();
    const next = document.querySelector('#' + CEX_BOX_ID + ' .dthelper-cex-toggle');
    if (next) next.focus({ preventScroll: true });
  });
  return btn;
}

// The coloured row holds the price when there is a chart, otherwise the heading of the listings.
function renderCexBox(box, state, merged, chart) {
  const top = document.createElement('div');
  top.className = 'dthelper-title-row';
  const parts = [top];
  if (chart) {
    fillPriceHead(top, chart);
    if (!state.showAll) parts.push(createChartPlot());
    const head = document.createElement('div');
    head.className = 'dthelper-cex-head';
    fillCexHead(head, state, merged);
    parts.push(head);
  } else {
    fillCexHead(top, state, merged);
  }
  if (state.gecko.url) top.appendChild(createCoinGeckoLink(state.gecko.url));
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
  parts.push(chips);
  box.replaceChildren.apply(box, parts);
}

// The chart's height, measured while its plot is still empty: whole rows of exchanges below, the rest
// for the chart.
function cexPlotHeight(box) {
  const wrap = box.querySelector('.dthelper-cex-chips');
  const room = wrap.clientHeight;
  const rowHeight = wrap.firstElementChild.offsetHeight;
  const columns = window.getComputedStyle(wrap).gridTemplateColumns.split(' ').length;
  const fitting = Math.floor((room - Math.max(room * CEX_CHART_SHARE, CEX_CHART_MIN_HEIGHT)) / rowHeight);
  const rows = Math.max(1, Math.min(fitting, Math.ceil(wrap.childElementCount / columns)));
  return Math.max(room - rows * rowHeight, CEX_CHART_MIN_HEIGHT);
}

// Puts the chips that do not fit the card's height behind a "+N more" button that opens the list.
function fitCexChips(box, state) {
  const wrap = box.querySelector('.dthelper-cex-chips');
  const chips = Array.from(wrap.querySelectorAll('.dthelper-cex-chip'));
  const limit = wrap.clientHeight;
  const overflows = function (el) { return el.offsetTop + el.offsetHeight > limit + 1; };
  var visible = chips.findIndex(overflows);
  if (visible < 0) return;
  const more = createCexToggle(state, '', true);
  wrap.appendChild(more);
  for (;;) {
    chips.forEach(function (c, i) { c.style.display = i < visible ? '' : 'none'; });
    more.textContent = '+' + (chips.length - visible) + ' more';
    if (!overflows(more) || visible === 0) break;
    visible--;
  }
}

function renderCexCompact(titleRow, state, merged) {
  var chip = titleRow.querySelector('.dthelper-cex-compact');
  if (!chip) {
    chip = document.createElement('span');
    chip.className = 'dthelper-badge dthelper-cex-compact';
    chip.addEventListener('click', function () {
      if (cexState && cexState.gecko.status === 'failed' && cexState.retryGecko) cexState.retryGecko();
    });
    titleRow.insertBefore(chip, titleRow.querySelector('.dthelper-total, .dthelper-collapse-btn'));
  }
  const hyperliquid = createHyperliquidTag(state);
  if (hyperliquid) chip.insertAdjacentElement('afterend', hyperliquid);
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

function queueCexLayout() {
  if (cexLayoutQueued) return;
  cexLayoutQueued = true;
  requestAnimationFrame(function () {
    cexLayoutQueued = false;
    layoutCex();
  });
}

function watchCexPanel(panel) {
  if (cexObservedPanel === panel) return;
  if (!cexResizeObserver) {
    cexResizeObserver = new ResizeObserver(queueCexLayout);
    window.addEventListener('resize', queueCexLayout);
  }
  cexResizeObserver.disconnect();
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
  const oldTag = titleRow ? titleRow.querySelector('.dthelper-hl-tag') : null;
  if (oldTag) oldTag.remove();
  if (!panel || !state || (state.lists.status === 'off' && state.gecko.status === 'off')) {
    if (box) box.remove();
    if (compact) compact.remove();
    return;
  }
  watchCexPanel(panel);
  const rect = panel.getBoundingClientRect();
  const free = Math.floor(cexRightEdge(document.getElementById(WRAPPER_ID)) - rect.right - CEX_BOX_GAP) - 1;
  const chart = state.gecko.chart;
  // While the pools load the panel is a narrow strip; the card waits for its final size.
  const roomy = !panel.classList.contains('dthelper-collapsed') && free >= CEX_BOX_MIN_WIDTH &&
    (rect.height >= CEX_BOX_MIN_HEIGHT || (chart && !panel.dataset.loading));
  const merged = mergeCexListings(state);
  if (!roomy) {
    if (box) box.remove();
    renderCexCompact(titleRow, state, merged);
    return;
  }
  if (compact) compact.remove();
  const empty = !merged.length;
  const height = empty && chart ? CEX_CHART_CARD_MIN_HEIGHT
    : Math.max(Math.floor(rect.height), chart || state.showAll ? CEX_CHART_CARD_MIN_HEIGHT : 0);
  const el = box || document.createElement('div');
  const scrolled = state.showAll && box ? box.querySelector('.dthelper-cex-chips').scrollTop : 0;
  el.id = CEX_BOX_ID;
  el.className = 'dthelper-panel dthelper-cex' + (state.showAll ? ' dthelper-cex--all' : '') + (empty && !chart ? ' dthelper-cex--empty' : '');
  el.style.width = empty && !chart ? 'max-content' : Math.min(free, empty ? CEX_BOX_EMPTY_WIDTH : CEX_BOX_MAX_WIDTH) + 'px';
  el.style.maxWidth = free + 'px';
  // As tall as the pools panel when a chart or the open list fills it, otherwise at most that tall.
  el.style.maxHeight = height + 'px';
  el.style.height = chart || state.showAll ? height + 'px' : '';
  renderCexBox(el, state, merged, chart);
  if (el.previousElementSibling !== panel) panel.insertAdjacentElement('afterend', el);
  if (state.showAll) {
    el.querySelector('.dthelper-cex-chips').scrollTop = scrolled;
    return;
  }
  if (chart) drawPriceChart(el, chart, cexPlotHeight(el));
  fitCexChips(el, state);
}
