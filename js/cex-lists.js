'use strict';

// Spot listings on a few big exchanges, read from the coin lists they publish: the contract
// address of each coin per network, plus whether deposits and withdrawals are open there.
// Each list is one or two requests, kept in chrome.storage.local and refreshed after
// CEX_LIST_TTL_MS, so a token page needs no request of its own. Loaded by background.js.

const CEX_LIST_TTL_MS = 15 * 60 * 1000;
// After a failed download the exchange is not asked again for this long.
const CEX_LIST_RETRY_MS = 60 * 1000;
const CEX_LIST_TIMEOUT_MS = 15000;
const CEX_STORAGE_PREFIX = 'dthelperCexList:';

// Network names used by the exchanges (upper case, without spaces, dashes and underscores),
// mapped to the cexChain keys in config.js.
const CEX_NETWORK_CHAINS = {
  ETH: 'ethereum', ERC20: 'ethereum', ETHEREUM: 'ethereum',
  BSC: 'bsc', BEP20: 'bsc',
  MATIC: 'polygon', POLYGON: 'polygon', POLYGONPOS: 'polygon',
  BASE: 'base', BASEEVM: 'base',
  ARBITRUM: 'arbitrum', ARBITRUMONE: 'arbitrum', ARBEVM: 'arbitrum', ARB: 'arbitrum',
  AVAXC: 'avalanche', AVAXCCHAIN: 'avalanche', AVACCHAIN: 'avalanche', AVALANCHE: 'avalanche',
  OPTIMISM: 'optimism', OPETH: 'optimism',
  SOL: 'solana', SOLANA: 'solana',
  SONIC: 'sonic',
  ROBINHOOD: 'robinhood', ROBINHOODCHAIN: 'robinhood',
  BERA: 'berachain', BERACHAIN: 'berachain',
  // HyperCore token ids are not 20-byte addresses, so only HyperEVM contracts pass cexAddressKey.
  HYPEEVM: 'hyperevm', HYPEREVM: 'hyperevm', HYPE: 'hyperevm', HYPERLIQUID: 'hyperevm',
  UNICHAIN: 'unichain',
  GNOSIS: 'gnosis', XDAI: 'gnosis',
  ARC: 'arc',
};

function cexNetworkChain(network) {
  return CEX_NETWORK_CHAINS[String(network || '').toUpperCase().replace(/[\s_-]/g, '')] || null;
}

// Lookup form of an address: EVM addresses in lower case, Solana ones as they are.
// chain '*' (MEXC, which gives no network) accepts either form.
function cexAddressKey(chain, address) {
  const a = String(address || '').trim();
  const evm = /^0x[0-9a-fA-F]{40}$/.test(a);
  const sol = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);
  if (chain === 'solana') return sol ? a : null;
  if (chain === '*') return evm ? a.toLowerCase() : sol ? a : null;
  return evm ? a.toLowerCase() : null;
}

// 1 = open, 0 = suspended, -1 = the exchange does not say.
function cexFlag(v) {
  return v === undefined || v === null ? -1 : v ? 1 : 0;
}

// parse(bodies, add): calls add(network, address, symbol, depositOpen, withdrawOpen) for every
// coin that trades on the exchange's spot market. network '*' means "any network".
const CEX_EXCHANGES = [
  {
    id: 'binance',
    name: 'Binance',
    urls: ['https://www.binance.com/bapi/capital/v1/public/capital/getNetworkCoinAll'],
    market: function (s) { return 'https://www.binance.com/en/trade/' + encodeURIComponent(s) + '_USDT'; },
    parse: function (bodies, add) {
      const coins = Array.isArray(bodies[0]) ? bodies[0] : bodies[0].data;
      coins.forEach(function (c) {
        if (!c.trading) return;
        (c.networkList || []).forEach(function (n) { add(n.network, n.contractAddress, c.coin, n.depositEnable, n.withdrawEnable); });
      });
    },
  },
  {
    id: 'coinbase',
    name: 'Coinbase',
    urls: ['https://api.exchange.coinbase.com/currencies'],
    market: function (s) { return 'https://www.coinbase.com/advanced-trade/spot/' + encodeURIComponent(s) + '-USD'; },
    parse: function (bodies, add) {
      bodies[0].forEach(function (c) {
        if (c.status !== 'online' || !c.details || c.details.type !== 'crypto') return;
        (c.supported_networks || []).forEach(function (n) {
          // Coinbase gives one status per network for both directions.
          const open = n.status === 'online';
          add(n.id, n.contract_address, c.id, open, open);
        });
      });
    },
  },
  {
    id: 'gate',
    name: 'Gate',
    urls: ['https://api.gateio.ws/api/v4/spot/currencies'],
    market: function (s) { return 'https://www.gate.com/trade/' + encodeURIComponent(s) + '_USDT'; },
    parse: function (bodies, add) {
      bodies[0].forEach(function (c) {
        if (c.delisted || c.trade_disabled) return;
        (c.chains || []).forEach(function (n) { add(n.name, n.addr, c.currency, !n.deposit_disabled, !n.withdraw_disabled); });
      });
    },
  },
  {
    id: 'bitget',
    name: 'Bitget',
    urls: ['https://api.bitget.com/api/v2/spot/public/coins', 'https://api.bitget.com/api/v2/spot/public/symbols'],
    market: function (s) { return 'https://www.bitget.com/spot/' + encodeURIComponent(s) + 'USDT'; },
    parse: function (bodies, add) {
      // The coin list also has coins without a spot market; keep those with an online pair.
      const traded = new Set();
      bodies[1].data.forEach(function (s) { if (s.status === 'online') traded.add(s.baseCoin); });
      bodies[0].data.forEach(function (c) {
        if (!traded.has(c.coin)) return;
        (c.chains || []).forEach(function (n) { add(n.chain, n.contractAddress, c.coin, n.rechargeable === 'true', n.withdrawable === 'true'); });
      });
    },
  },
  {
    id: 'htx',
    name: 'HTX',
    urls: ['https://api.huobi.pro/v2/reference/currencies'],
    market: function (s) { return 'https://www.htx.com/trade/' + encodeURIComponent(s.toLowerCase()) + '_usdt'; },
    parse: function (bodies, add) {
      bodies[0].data.forEach(function (c) {
        if (c.instStatus !== 'normal') return;
        (c.chains || []).forEach(function (n) {
          add(n.baseChain, n.contractAddress, String(c.currency).toUpperCase(), n.depositStatus === 'allowed', n.withdrawStatus === 'allowed');
        });
      });
    },
  },
  {
    id: 'kucoin',
    name: 'KuCoin',
    urls: ['https://api.kucoin.com/api/v3/currencies', 'https://api.kucoin.com/api/v2/symbols'],
    market: function (s) { return 'https://www.kucoin.com/trade/' + encodeURIComponent(s) + '-USDT'; },
    parse: function (bodies, add) {
      const traded = new Set();
      bodies[1].data.forEach(function (s) { if (s.enableTrading) traded.add(s.baseCurrency); });
      bodies[0].data.forEach(function (c) {
        if (!traded.has(c.currency)) return;
        (c.chains || []).forEach(function (n) { add(n.chainId, n.contractAddress, c.currency, n.isDepositEnabled, n.isWithdrawEnabled); });
      });
    },
  },
  {
    id: 'mexc',
    name: 'MEXC',
    urls: ['https://api.mexc.com/api/v3/exchangeInfo'],
    market: function (s) { return 'https://www.mexc.com/exchange/' + encodeURIComponent(s) + '_USDT'; },
    parse: function (bodies, add) {
      // Spot pairs carry the base coin's contract but no network and no deposit/withdrawal state.
      bodies[0].symbols.forEach(function (s) {
        if (s.status !== '1' || !s.isSpotTradingAllowed || !s.contractAddress) return;
        add('*', s.contractAddress, s.baseAsset, null, null);
      });
    },
  },
];

// Builds { 'chain:address': [symbol, deposit, withdraw] } from an exchange's lists.
function buildCexIndex(ex, bodies) {
  const map = {};
  var count = 0;
  ex.parse(bodies, function (network, address, symbol, deposit, withdraw) {
    const chain = network === '*' ? '*' : cexNetworkChain(network);
    if (!chain) return;
    const key = cexAddressKey(chain, address);
    if (!key) return;
    const id = chain + ':' + key;
    const prev = map[id];
    const entry = [String(symbol || ''), cexFlag(deposit), cexFlag(withdraw)];
    if (!prev) {
      map[id] = entry;
      count++;
    } else {
      // The same contract under two coins (e.g. a renamed ticker): open if either is open.
      prev[1] = Math.max(prev[1], entry[1]);
      prev[2] = Math.max(prev[2], entry[2]);
    }
  });
  return { map: map, count: count };
}

function fetchCexJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, CEX_LIST_TIMEOUT_MS);
  return fetch(url, { credentials: 'omit', signal: ctrl.signal })
    .then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    })
    .finally(function () { clearTimeout(timer); });
}

// id -> { ts, count, map } as stored, plus failedAt/error after a failed refresh.
var cexLists = null;
var cexListsLoaded = null;
var cexDownloads = {};

function loadCexLists() {
  if (!cexListsLoaded) {
    cexListsLoaded = new Promise(function (resolve) {
      const keys = CEX_EXCHANGES.map(function (ex) { return CEX_STORAGE_PREFIX + ex.id; });
      chrome.storage.local.get(keys, function (stored) {
        cexLists = {};
        CEX_EXCHANGES.forEach(function (ex) { cexLists[ex.id] = (stored && stored[CEX_STORAGE_PREFIX + ex.id]) || null; });
        resolve();
      });
    });
  }
  return cexListsLoaded;
}

function downloadCexList(ex) {
  if (cexDownloads[ex.id]) return cexDownloads[ex.id];
  cexDownloads[ex.id] = Promise.all(ex.urls.map(fetchCexJson))
    .then(function (bodies) {
      const built = buildCexIndex(ex, bodies);
      const entry = { ts: Date.now(), count: built.count, map: built.map };
      cexLists[ex.id] = entry;
      const save = {};
      save[CEX_STORAGE_PREFIX + ex.id] = entry;
      chrome.storage.local.set(save);
    })
    .catch(function (e) {
      // Keep the older list if there is one; it is still better than nothing.
      const prev = cexLists[ex.id] || {};
      cexLists[ex.id] = { ts: prev.ts || 0, count: prev.count || 0, map: prev.map || null, failedAt: Date.now(), error: String(e && e.message ? e.message : e) };
      console.warn('[DTHelper] ' + ex.name + ' coin list failed:', cexLists[ex.id].error);
    })
    .finally(function () { delete cexDownloads[ex.id]; });
  return cexDownloads[ex.id];
}

function cexListIsDue(entry, now) {
  if (entry && entry.failedAt && now - entry.failedAt < CEX_LIST_RETRY_MS) return false;
  return !entry || !entry.map || now - entry.ts >= CEX_LIST_TTL_MS;
}

// The exchanges whose spot market trades the token at this address on this chain.
// Lists older than the TTL answer at once and are refreshed behind; missing ones are waited for.
async function lookupCexListings(chain, address) {
  await loadCexLists();
  const now = Date.now();
  const waits = [];
  CEX_EXCHANGES.forEach(function (ex) {
    const entry = cexLists[ex.id];
    if (!cexListIsDue(entry, now)) return;
    const download = downloadCexList(ex);
    if (!entry || !entry.map) waits.push(download);
  });
  if (waits.length) await Promise.all(waits);

  const key = cexAddressKey(chain, address);
  const anyKey = cexAddressKey('*', address);
  const listings = [];
  const failed = [];
  CEX_EXCHANGES.forEach(function (ex) {
    const entry = cexLists[ex.id];
    if (!entry || !entry.map) {
      failed.push(ex.name);
      return;
    }
    const hit = (key && entry.map[chain + ':' + key]) || (anyKey && entry.map['*:' + anyKey]);
    if (!hit) return;
    listings.push({ id: ex.id, name: ex.name, symbol: hit[0], deposit: hit[1], withdraw: hit[2], url: ex.market(hit[0]) });
  });
  return { listings: listings, failed: failed, exchanges: CEX_EXCHANGES.map(function (ex) { return ex.name; }) };
}
