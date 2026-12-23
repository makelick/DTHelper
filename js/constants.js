'use strict';

const GECKO_BASE = 'https://api.geckoterminal.com/api/v2';
const DEXSCREENER_BASE = 'https://api.dexscreener.com';
const HONEYPOT_BASE = 'https://api.honeypot.is';
const HONEYPOT_FAVICON = chrome.runtime.getURL('icons/honeypot.png');
const GECKO_FAVICON = chrome.runtime.getURL('icons/geckoterminal.png');
const DEXSCREENER_FAVICON = chrome.runtime.getURL('icons/dexscreener.png');
const MAX_POOLS = 5;
const POOL_ID = 'dthelper-liquidity-panel';
const HONEYPOT_ID = 'dthelper-honeypot-panel';
const HONEYPOT_FALLBACK_PAIRS = 3;
// A rate-limited pool source is asked again after 2s, 3s, 4s, then every 5s (plus up to 1s jitter),
// so its pools show as soon as it answers again; it gives up after RATE_LIMIT_MAX_WAIT_MS.
const RATE_LIMIT_FIRST_DELAY_MS = 2000;
const RATE_LIMIT_MAX_DELAY_MS = 5000;
const RATE_LIMIT_MAX_WAIT_MS = 90000;
// Any other failure of a pool source is retried once after this pause.
const ERROR_RETRY_DELAY_MS = 2000;
const GOPLUS_BASE = 'https://api.gopluslabs.io/api/v1';
const GOPLUS_FAVICON = chrome.runtime.getURL('icons/goplus.png');
const HYPERLIQUID_INFO_URL = 'https://api.hyperliquid.xyz/info';
const HYPERLIQUID_APP = 'https://app.hyperliquid.xyz';
const HYPERLIQUID_USDC_INDEX = 0;
const HYPERLIQUID_ICON = chrome.runtime.getURL('icons/hyperliquid.webp');
// Buy and sell taxes from this percentage on are red, smaller ones yellow.
const HIGH_TAX_PCT = 20;
const STORAGE_EXPANDED = 'dthelperExpanded';
const STORAGE_SHOW_CARD = 'dthelperShowCard';
const WRAPPER_ID = 'dthelper-wrapper';
const SEARCH_AT_ID = 'dthelper-search-at';

// Side card (cex.js) with the CEX listings and the price chart, next to the pools panel.
const CEX_BOX_ID = 'dthelper-cex-box';
const CEX_BOX_GAP = 12;
const CEX_BOX_MIN_WIDTH = 170;
// Next to a shorter pools panel (loading, "No pools found") a card without a chart becomes the
// compact chip in the panel title instead.
const CEX_BOX_MIN_HEIGHT = 84;
const CEX_BOX_MAX_WIDTH = 760;
// A card with a chart but no exchanges stays small. Without a chart too, it is as wide as its text.
const CEX_BOX_EMPTY_WIDTH = 420;
// The chart above the listings gets at least this share of the room below the coloured row, and what
// the rows of exchanges leave free.
const CEX_CHART_SHARE = 0.4;
const CEX_CHART_MIN_HEIGHT = 24;
// A card with a chart is as tall as the pools panel, but never shorter than this: room for the chart
// and two rows of exchanges even next to a single pool.
const CEX_CHART_CARD_MIN_HEIGHT = 190;
// Exchanges from largest to smallest, the order they are listed in. Each has a logo in
// icons/cex/<id>.webp; the others come last and show their first letter. From CoinGecko's exchange
// list of 2026-12-23: the twelve established majors by 24h volume, then the rest by volume times
// (trust score / 10)^3, because many small exchanges report volumes they do not have.
const CEX_BY_SIZE = [
  'binance', 'bybit_spot', 'gate', 'coinbase', 'okex', 'kraken', 'kucoin', 'htx', 'bitget', 'mexc', 'upbit',
  'crypto_com', 'pionex', 'bitazza', 'bullish_com', 'toobit', 'weex', 'biconomy', 'lbank', 'ourbit',
  'digifinex', 'whitebit', 'tapbit', 'xt', 'btcc', 'hotcoin_global', 'deribit_spot', 'niza-global', 'kcex',
  'azbit', 'blofin_spot', 'coinw', 'bitstamp', 'bitunix', 'bitvavo', 'zoomex', 'poloniex', 'bingx',
  'bit2me', 'deepcoin', 'bitrue', 'bithumb', 'bydfi', 'bigone', 'orangex', 'bitcoin_com', 'bitfinex',
  'coinstore', 'changelly', 'osl-exchange', 'aivora-exchange', 'hibt', 'coinup', 'phemex', 'byte-exchange',
  'btse', 'websea', 'paribu', 'btc_alpha', 'bitkan', 'bitdelta', 'hitbtc', 'coinone', 'fameex', 'hashkey',
  'binance_us', 'gemini', 'grovex', 'bitvenus_spot', 'cointr', 'bitbank', 'bitcastle', 'btcturk',
  'coinspro', 'cex', 'bitkub', 'gmo_japan', 'korbit', 'bitflyer', 'bitso', 'levex', 'bybit-eu', 'imbx',
  'cryptology', 'foxbit', 'coincheck', 'valr', 'ondo_global_markets', 'bitbaby-exchange', 'tokpie',
  'backpack_exchange', 'figure_markets', 'brasil-bitcoin', 'okcoin-japan', 'luno', 'bittime', 'xbo_com',
  'bitopro', 'koinpark', 'nonkyc_io', 'huobi_japan', 'webot', 'pointpay', 'max_maicoin', 'earnbit',
  'koinbazar', 'toko_crypto', 'kanga', 'catex', 'icrypex', 'coinjar', 'indodax', 'vindax', 'bitlo',
  'btcmarkets', 'coinzoom', 'bilaxy', 'bitexlive', 'bitpanda', 'tdax', 'dextrade', 'zaif', 'globe_exchange',
  'gate_us', 'hata', 'mudrex', 'coindcx', 'wazirx', 'buda', 'bitexen', 'upbit_indonesia', 'kinesis_money',
  'safe_trade', 'young-platform', 'paymium', 'nbx', 'cryptal', 'wootrade', 'inx_one', 'chainex', 'exmo',
  'delta_spot', 'blockchain_com',
];
const CEX_RANK = new Map(CEX_BY_SIZE.map((id, i) => [id, i]));
const COINGECKO_ICON = chrome.runtime.getURL('icons/coingecko.png');
const COINGECKO_BASE = 'https://api.coingecko.com/api/v3';
const STORAGE_CG_CACHE = 'dthelperCoinGeckoCache4';
const STORAGE_CG_BLOCKED_UNTIL = 'dthelperCoinGeckoBlockedUntil';
const CG_CACHE_TTL_MS = 60 * 60 * 1000;
const CG_CACHE_MAX_ENTRIES = 100;
// CoinGecko's free API refuses requests for the rest of the minute after about five. A refused
// token waits for the Retry-After it sends, up to CG_MAX_WAIT_MS in all, then offers a Retry button.
const CG_MAX_WAIT_MS = 130000;

const DEX_NAMES = {
  'uniswap_v2': 'Uniswap V2',
  'uniswap_v3': 'Uniswap V3',
  'uniswap-v2': 'Uniswap V2',
  'uniswap-v3': 'Uniswap V3',
  'uniswap-v4-ethereum': 'Uniswap V4',
  'uniswap-v4': 'Uniswap V4',
  'curve': 'Curve',
  'curve-dex': 'Curve',
  'pancakeswap_v2': 'PancakeSwap V2',
  'pancakeswap_v3': 'PancakeSwap V3',
  'pancakeswap-v2': 'PancakeSwap V2',
  'pancakeswap-v3': 'PancakeSwap V3',
  'raydium': 'Raydium',
  'raydium-amm': 'Raydium',
  'raydium-clmm': 'Raydium CLMM',
  'orca': 'Orca',
  'camelot-v3': 'Camelot V3',
  'camelot-v2': 'Camelot V2',
  'aerodrome': 'Aerodrome',
  'base-swap': 'BaseSwap',
  'sushiswap': 'SushiSwap',
  'kyberswap': 'KyberSwap',
  'balancer': 'Balancer',
  'velodrome': 'Velodrome',
  'trader-joe': 'Trader Joe',
  'quickswap': 'QuickSwap',
  'gm': 'GM',
};
