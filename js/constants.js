'use strict';

const Gecko_BASE = 'https://api.geckoterminal.com/api/v2';
const DEXSCREENER_BASE = 'https://api.dexscreener.com';
const HONEYPOT_BASE = 'https://api.honeypot.is';
const HONEYPOT_FAVICON = chrome.runtime.getURL('icons/honeypot.png');
const Gecko_FAVICON = 'https://www.geckoterminal.com/favicon.ico';
const DEXSCREENER_FAVICON = 'https://dexscreener.com/favicon.ico';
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
const STORAGE_DEBUG = 'dthelperDebug';
const STORAGE_EXPANDED = 'dthelperExpanded';
const STORAGE_SHOW_CARD = 'dthelperShowCard';
const WRAPPER_ID = 'dthelper-wrapper';

// CEX listings box (cex.js), next to the pools panel and never taller than it.
const CEX_BOX_ID = 'dthelper-cex-box';
const CEX_BOX_GAP = 12;
const CEX_BOX_MIN_WIDTH = 170;
const CEX_BOX_MAX_WIDTH = 360;
// Shorter panels (loading, "No pools found", collapsed) get the compact chip in their title instead.
const CEX_BOX_MIN_HEIGHT = 84;
const COINGECKO_BASE = 'https://api.coingecko.com/api/v3';
const STORAGE_CG_CACHE = 'dthelperCoinGeckoCache';
const STORAGE_CG_BLOCKED_UNTIL = 'dthelperCoinGeckoBlockedUntil';
const CG_CACHE_TTL_MS = 60 * 60 * 1000;
const CG_CACHE_MAX_ENTRIES = 200;
// Exchanges kept per cached token, most traded first.
const CG_CACHE_MAX_EXCHANGES = 30;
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
