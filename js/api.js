'use strict';

function extensionFetch(url, options) {
  return new Promise(function (resolve, reject) {
    chrome.runtime.sendMessage(
      { type: 'fetch', url: url, options: { method: options.method || 'GET', headers: options.headers || {}, body: options.body } },
      function (response) {
        if (chrome.runtime.lastError) {
          reject(new TypeError('Failed to fetch'));
          return;
        }
        if (response && response.error) {
          reject(new TypeError('Failed to fetch'));
          return;
        }
        resolve({ ok: response.ok, status: response.status, body: response.body, retryAfter: response.retryAfter || null });
      }
    );
  });
}

const GECKO_HEADERS = { Accept: 'application/json;version=20230203' };

// Error from a pool source. rateLimited: the API answered 429 and will answer again shortly.
function poolSourceError(source, status, message) {
  const e = new Error(message || (status === 429 ? 'Rate limit' : status ? 'HTTP ' + status : 'Failed to fetch'));
  e.source = source;
  e.status = status || 0;
  e.rateLimited = status === 429;
  return e;
}

// The token's top pools from GeckoTerminal, without token amounts (see fetchGeckoTerminalComposition).
// Throws poolSourceError when the list cannot be loaded.
async function fetchGeckoTerminalPools(network, tokenAddress) {
  if (!network) return [];
  const listUrl = `${Gecko_BASE}/networks/${network}/tokens/${tokenAddress}/pools`;
  var res;
  try {
    res = await extensionFetch(listUrl, { headers: GECKO_HEADERS });
  } catch (e) {
    logError('GeckoTerminal', 'List fetch failed', e, listUrl);
    throw poolSourceError('GeckoTerminal', 0);
  }
  // 404: GeckoTerminal does not know the token, so it has no pools for it.
  if (res.status === 404) return [];
  if (!res.ok) {
    // A 429 is retried by requestWithRetry, which logs it if the source stays limited.
    if (res.status !== 429) logError('GeckoTerminal', 'List response not ok', null, listUrl, res.status);
    throw poolSourceError('GeckoTerminal', res.status);
  }
  var json;
  try {
    json = JSON.parse(res.body);
  } catch (e) {
    logError('GeckoTerminal', 'List response is not JSON', e, listUrl);
    throw poolSourceError('GeckoTerminal', res.status, 'Invalid response');
  }
  const data = json.data || [];
  const included = json.included || [];

  const tokenMap = new Map();
  included.forEach((inc) => {
    if (inc.type === 'token')
      tokenMap.set(inc.id, inc.attributes?.symbol || inc.attributes?.address || '—');
  });

  return data.slice(0, MAX_POOLS).map((p) => {
    const att = p.attributes || {};
    const name = att.name || '';
    const rel = p.relationships || {};
    const dexId = rel.dex?.data?.id;
    let pairStr = name.replace(/\s*\d+(?:\.\d+)?\s*%\s*$/, '').trim() || '—';
    if (pairStr === '—' && (rel.base_token?.data?.id || rel.quote_token?.data?.id)) {
      const baseSym = tokenMap.get(rel.base_token?.data?.id) || '—';
      const quoteSym = tokenMap.get(rel.quote_token?.data?.id) || '—';
      pairStr = `${baseSym} / ${quoteSym}`;
    }
    const parts = pairStr.split(/\s*\/\s*/);
    const baseSym = (parts[0] || '—').trim();
    const quoteSym = (parts[1] || '—').trim();
    const baseId = rel.base_token?.data?.id;
    const quoteId = rel.quote_token?.data?.id;
    const reserveUsd = parseFloat(att.reserve_in_usd) || 0;
    const vol = att.volume_usd || {};
    const tx24 = (att.transactions || {}).h24 || {};
    return {
      poolAddress: att.address || '',
      volume24h: parseFloat(vol.h24) || 0,
      buys24h: Number(tx24.buys) || 0,
      sells24h: Number(tx24.sells) || 0,
      pair: pairStr,
      liquidityUsd: reserveUsd,
      baseSymbol: baseSym,
      quoteSymbol: quoteSym,
      baseAddress: baseId ? normAddr(baseId) : '',
      quoteAddress: quoteId ? normAddr(quoteId) : '',
      baseAmount: '—',
      quoteAmount: '—',
      dex: dexId || '—',
      url: `https://www.geckoterminal.com/${network}/pools/${att.address}`,
      geckoUrl: `https://www.geckoterminal.com/${network}/pools/${att.address}`,
      source: 'geckoterminal',
      sources: ['geckoterminal'],
    };
  });
}

// Token amounts of the given GeckoTerminal pools: Map of lowercase pool address -> { baseAmount, quoteAmount }.
// Best effort, never throws. On a rate limit it stops at once: asking pool by pool would only be refused too.
async function fetchGeckoTerminalComposition(network, poolAddresses) {
  const byAddress = new Map();
  const addresses = (poolAddresses || []).filter(Boolean);
  if (!network || !addresses.length) return byAddress;

  function add(multiData) {
    (multiData || []).forEach((pool) => {
      const att = pool.attributes || {};
      const addr = (att.address || '').toLowerCase();
      if (!addr) return;
      const baseBal = att.base_token_balance != null ? parseFloat(att.base_token_balance) : NaN;
      const quoteBal = att.quote_token_balance != null ? parseFloat(att.quote_token_balance) : NaN;
      byAddress.set(addr, {
        baseAmount: Number.isNaN(baseBal) ? '—' : formatNumber(baseBal),
        quoteAmount: Number.isNaN(quoteBal) ? '—' : formatNumber(quoteBal),
      });
    });
  }

  const batchUrl = `${Gecko_BASE}/networks/${network}/pools/multi/${addresses.join(',')}?include_composition=true`;
  try {
    const batchRes = await extensionFetch(batchUrl, { headers: GECKO_HEADERS });
    if (batchRes.ok) add(JSON.parse(batchRes.body).data);
    else {
      logError('GeckoTerminal', 'Batch multi failed', null, batchUrl, batchRes.status);
      if (batchRes.status === 429) return byAddress;
    }
  } catch (e) {
    logError('GeckoTerminal', 'Batch multi exception', e, batchUrl);
    return byAddress;
  }

  // Pools the batch did not return: ask one by one.
  const missing = addresses.filter((a) => !byAddress.has(a.toLowerCase()));
  for (var i = 0; i < missing.length; i++) {
    var oneUrl = `${Gecko_BASE}/networks/${network}/pools/multi/${encodeURIComponent(missing[i])}?include_composition=true`;
    try {
      var oneRes = await extensionFetch(oneUrl, { headers: GECKO_HEADERS });
      if (oneRes.ok) add(JSON.parse(oneRes.body).data);
      else {
        logError('GeckoTerminal', 'Individual multi failed for pool ' + (i + 1), null, oneUrl, oneRes.status);
        if (oneRes.status === 429) break;
      }
    } catch (e) {
      logError('GeckoTerminal', 'Individual multi exception for pool ' + (i + 1), e, oneUrl);
    }
    if (i < missing.length - 1) await new Promise(function (r) { setTimeout(r, 100); });
  }
  return byAddress;
}

// Throws poolSourceError when the pairs cannot be loaded.
async function fetchDexscreenerPools(chainId, tokenAddress) {
  if (!chainId) return [];
  const url = `${DEXSCREENER_BASE}/token-pairs/v1/${chainId}/${tokenAddress}`;
  var res;
  try {
    res = await extensionFetch(url, {});
  } catch (e) {
    logError('Dexscreener', 'Fetch failed', e, url);
    throw poolSourceError('Dexscreener', 0);
  }
  if (!res.ok) {
    // A 429 is retried by requestWithRetry, which logs it if the source stays limited.
    if (res.status !== 429) logError('Dexscreener', 'Response not ok', null, url, res.status);
    throw poolSourceError('Dexscreener', res.status);
  }
  var pairs;
  try {
    pairs = JSON.parse(res.body);
  } catch (e) {
    logError('Dexscreener', 'Response is not JSON', e, url);
    throw poolSourceError('Dexscreener', res.status, 'Invalid response');
  }
  if (!Array.isArray(pairs)) return [];

  // All pairs, largest first (the API does not order them by liquidity). mergePools keeps the top
  // pools; the rest still tell which GeckoTerminal pools Dexscreener has token amounts for.
  return pairs
    .map((p) => {
      const base = p.baseToken?.symbol ?? '—';
      const quote = p.quoteToken?.symbol ?? '—';
      const baseAddr = (p.baseToken?.address || '').toLowerCase();
      const quoteAddr = (p.quoteToken?.address || '').toLowerCase();
      const liq = p.liquidity || {};
      const usd = typeof liq.usd === 'number' ? liq.usd : parseFloat(liq.usd) || 0;
      const baseAmount = liq.base != null ? formatNumber(liq.base) : '—';
      const quoteAmount = liq.quote != null ? formatNumber(liq.quote) : '—';
      const vol = p.volume || {};
      const tx24 = (p.txns || {}).h24 || {};
      return {
        poolAddress: p.pairAddress || '',
        volume24h: typeof vol.h24 === 'number' ? vol.h24 : parseFloat(vol.h24) || 0,
        buys24h: Number(tx24.buys) || 0,
        sells24h: Number(tx24.sells) || 0,
        pair: `${base} / ${quote}`,
        liquidityUsd: usd,
        baseSymbol: base,
        quoteSymbol: quote,
        baseAddress: baseAddr,
        quoteAddress: quoteAddr,
        baseAmount,
        quoteAmount,
        dex: p.dexId || '—',
        url: p.url || null,
        dexUrl: p.url || null,
        source: 'dexscreener',
        sources: ['dexscreener'],
      };
    })
    .sort((a, b) => b.liquidityUsd - a.liquidityUsd);
}

function parseHoneypotResponse(json) {
  const sim = json.simulationResult || {};
  const summary = json.summary || {};
  return {
    isHoneypot: !!(json.honeypotResult && json.honeypotResult.isHoneypot),
    honeypotReason: json.honeypotResult && json.honeypotResult.honeypotReason ? String(json.honeypotResult.honeypotReason) : '',
    simulationSuccess: json.simulationSuccess !== false,
    simulationError: json.simulationError ? String(json.simulationError) : '',
    buyTax: sim.buyTax != null ? Number(sim.buyTax) : null,
    sellTax: sim.sellTax != null ? Number(sim.sellTax) : null,
    transferTax: sim.transferTax != null ? Number(sim.transferTax) : null,
    flags: Array.isArray(summary.flags) ? summary.flags.map(function (f) { return typeof f === 'string' ? f : (f && (f.description || f.flag || f.name)) || ''; }).filter(Boolean) : [],
    openSource: json.contractCode ? json.contractCode.openSource !== false : null,
    pairName: json.pair && json.pair.pair && json.pair.pair.name ? String(json.pair.pair.name) : '',
    pairAddress: json.pairAddress ? String(json.pairAddress).toLowerCase() : '',
    tokenSymbol: json.token && json.token.symbol ? String(json.token.symbol) : '',
  };
}

async function honeypotRequest(chainId, tokenAddress, pairAddress) {
  var url = `${HONEYPOT_BASE}/v2/IsHoneypot?address=${encodeURIComponent(tokenAddress)}&chainID=${encodeURIComponent(chainId)}`;
  if (pairAddress) url += '&pair=' + encodeURIComponent(pairAddress);
  var res;
  try {
    res = await extensionFetch(url, { headers: { Accept: 'application/json' } });
  } catch (e) {
    logError('Honeypot', 'Fetch failed', e, url);
    throw e;
  }
  var json = null;
  try { json = JSON.parse(res.body); } catch (_) { json = null; }
  if (!res.ok) {
    logError('Honeypot', 'Response not ok', null, url, res.status);
    var msg = json && (json.message || json.error) ? String(json.message || json.error) : 'HTTP ' + res.status;
    throw new Error(msg);
  }
  if (!json || typeof json !== 'object') throw new Error('Invalid response');
  return parseHoneypotResponse(json);
}

async function fetchHoneypotPairs(chainId, tokenAddress) {
  const url = `${HONEYPOT_BASE}/v1/GetPairs?address=${encodeURIComponent(tokenAddress)}&chainID=${encodeURIComponent(chainId)}`;
  try {
    const res = await extensionFetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      logError('Honeypot', 'GetPairs not ok', null, url, res.status);
      return [];
    }
    const list = JSON.parse(res.body);
    if (!Array.isArray(list)) return [];
    return list
      .map(function (p) {
        const pair = p && p.Pair ? p.Pair : {};
        return { address: pair.Address ? String(pair.Address).toLowerCase() : '', name: pair.Name || '', liquidity: Number(p.Liquidity) || 0 };
      })
      .filter(function (p) { return p.address; })
      .sort(function (a, b) { return b.liquidity - a.liquidity; });
  } catch (e) {
    logError('Honeypot', 'GetPairs failed', e, url);
    return [];
  }
}

async function fetchHoneypot(chainId, tokenAddress) {
  const first = await honeypotRequest(chainId, tokenAddress, null);
  if (first.simulationSuccess) return first;

  // Default pair failed to simulate: retry on the next most liquid pools.
  const pairs = await fetchHoneypotPairs(chainId, tokenAddress);
  const candidates = pairs.filter(function (p) { return p.address !== first.pairAddress; }).slice(0, HONEYPOT_FALLBACK_PAIRS);
  var last = first;
  for (var i = 0; i < candidates.length; i++) {
    try {
      const r = await honeypotRequest(chainId, tokenAddress, candidates[i].address);
      if (r.simulationSuccess) {
        r.fallbackPair = true;
        r.failedPairName = first.pairName;
        return r;
      }
      last = r;
    } catch (e) {
      logError('Honeypot', 'Fallback pair ' + (i + 1) + ' failed', e, candidates[i].address);
    }
  }
  last.triedPairs = 1 + candidates.length;
  return last;
}

function goplusPct(v) {
  if (v === '' || v == null) return null;
  const x = parseFloat(v);
  return Number.isNaN(x) ? null : x * 100;
}

async function fetchGoPlus(chainId, tokenAddress) {
  const url = `${GOPLUS_BASE}/token_security/${encodeURIComponent(chainId)}?contract_addresses=${encodeURIComponent(tokenAddress)}`;
  var res;
  try {
    res = await extensionFetch(url, { headers: { Accept: 'application/json' } });
  } catch (e) {
    logError('GoPlus', 'Fetch failed', e, url);
    throw e;
  }
  var json = null;
  try { json = JSON.parse(res.body); } catch (_) { json = null; }
  if (!res.ok) {
    logError('GoPlus', 'Response not ok', null, url, res.status);
    throw new Error(json && json.message ? String(json.message) : 'HTTP ' + res.status);
  }
  if (!json || typeof json !== 'object') throw new Error('Invalid response');
  if (json.code !== 1 && json.code !== '1') throw new Error(json.message ? String(json.message) : 'GoPlus error');
  const result = json.result || {};
  const key = Object.keys(result).find(function (k) { return k.toLowerCase() === tokenAddress.toLowerCase(); }) || Object.keys(result)[0];
  const t = key ? result[key] : null;
  if (!t) return { simulationSuccess: false, simulationError: 'Token not found on GoPlus', buyTax: null, sellTax: null, transferTax: null, flags: [], openSource: null, pairName: '', isHoneypot: false, honeypotReason: '' };

  const buyTax = goplusPct(t.buy_tax);
  const sellTax = goplusPct(t.sell_tax);
  const transferTax = goplusPct(t.transfer_tax);
  const flags = [];
  if (t.cannot_sell_all === '1') flags.push('Cannot sell all tokens at once');
  if (t.honeypot_with_same_creator === '1') flags.push('Creator has deployed honeypots before');
  if (t.is_mintable === '1') flags.push('Mintable');
  if (t.can_take_back_ownership === '1') flags.push('Ownership can be taken back');
  if (t.is_blacklisted === '1') flags.push('Has blacklist');
  if (t.transfer_pausable === '1') flags.push('Transfers can be paused');
  if (t.slippage_modifiable === '1') flags.push('Tax can be modified');
  if (t.is_proxy === '1') flags.push('Proxy contract');
  const hasTax = buyTax != null || sellTax != null;
  return {
    isHoneypot: t.is_honeypot === '1',
    honeypotReason: t.is_honeypot === '1' ? 'GoPlus flagged this token as a honeypot' : '',
    simulationSuccess: hasTax,
    simulationError: hasTax ? '' : (t.is_open_source === '0' ? 'Closed-source contract, tax unknown' : 'Tax unknown'),
    buyTax: buyTax,
    sellTax: sellTax,
    transferTax: transferTax,
    flags: flags,
    openSource: t.is_open_source == null || t.is_open_source === '' ? null : t.is_open_source === '1',
    pairName: '',
    tokenSymbol: t.token_symbol ? String(t.token_symbol) : '',
  };
}

// Finds the Hyperliquid spot token linked to a HyperEVM contract.
// json is the spotMetaAndAssetCtxs response: [spotMeta, assetCtxs].
// Matches on the exact evmContract address only; returns null when the
// contract is not linked or the token has no spot market.
function findHyperliquidSpotToken(json, evmAddress) {
  const meta = Array.isArray(json) ? json[0] : null;
  const ctxs = Array.isArray(json) && Array.isArray(json[1]) ? json[1] : [];
  if (!meta || !Array.isArray(meta.tokens) || !Array.isArray(meta.universe)) return null;
  const addr = String(evmAddress || '').toLowerCase();
  if (!addr) return null;
  const token = meta.tokens.find(function (t) {
    return t && t.evmContract && String(t.evmContract.address || '').toLowerCase() === addr;
  });
  if (!token) return null;

  const nameByIndex = new Map();
  meta.tokens.forEach(function (t) { if (t) nameByIndex.set(t.index, t.name); });
  const volumeByCoin = new Map();
  ctxs.forEach(function (c) { if (c && c.coin) volumeByCoin.set(c.coin, parseFloat(c.dayNtlVlm) || 0); });

  const pairs = meta.universe
    .filter(function (u) { return u && Array.isArray(u.tokens) && u.tokens.indexOf(token.index) !== -1; })
    .map(function (u) {
      return {
        name: (nameByIndex.get(u.tokens[0]) || '?') + '/' + (nameByIndex.get(u.tokens[1]) || '?'),
        isBase: u.tokens[0] === token.index,
        isUsdcQuote: u.tokens[0] === token.index && u.tokens[1] === HYPERLIQUID_USDC_INDEX,
        volume24h: volumeByCoin.get(u.name) || 0,
      };
    })
    .sort(function (a, b) { return (b.isBase - a.isBase) || (b.volume24h - a.volume24h); });
  if (!pairs.length) return null;

  const hasUsdcPair = pairs.some(function (p) { return p.isUsdcQuote; });
  return {
    name: token.name,
    fullName: token.fullName || '',
    tokenId: token.tokenId,
    pairs: pairs,
    volume24h: pairs.reduce(function (s, p) { return s + p.volume24h; }, 0),
    // The app opens a token's USDC market from its token id; without one, fall back to the token page.
    url: hasUsdcPair
      ? HYPERLIQUID_APP + '/trade/' + encodeURIComponent(token.tokenId)
      : HYPERLIQUID_APP + '/explorer/token/' + encodeURIComponent(token.tokenId),
  };
}

async function fetchHyperliquidSpotToken(evmAddress) {
  const res = await extensionFetch(HYPERLIQUID_INFO_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'spotMetaAndAssetCtxs' }),
  });
  if (!res.ok) {
    logError('Hyperliquid', 'Response not ok', null, HYPERLIQUID_INFO_URL, res.status);
    throw new Error('HTTP ' + res.status);
  }
  return findHyperliquidSpotToken(JSON.parse(res.body), evmAddress);
}
