# DT Helper — On-chain analysis browser extension

A browser extension that adds **liquidity pool data** from [GeckoTerminal](https://www.geckoterminal.com/) and [Dexscreener](https://dexscreener.com/) on token pages of supported block explorers.

## Supported sites

The extension only runs on these domains:

- https://solscan.io/
- https://etherscan.io/
- https://bscscan.com/
- https://polygonscan.com/
- https://basescan.org/
- https://arbiscan.io/
- https://snowscan.xyz/
- https://optimistic.etherscan.io/
- https://uniscan.xyz/
- https://berascan.com/
- https://gnosisscan.io/
- https://sonicscan.org/
- https://hyperevmscan.io/
- https://robin.etherscan.io/ (Robinhood Chain)
- https://arc.etherscan.io/ (Arc)

## What it does

On **token pages** (e.g. `etherscan.io/token/0x...` or `solscan.io/token/<address>`), it injects a panel that shows:

- **Token pair** (e.g. WETH / USDC)
- **Total liquidity** (USD), with a bar comparing it to the largest pool
- **Base / quote amounts** in the pool (when available from Dexscreener)
- **DEX** name
- **Pool fee** (when available from GeckoTerminal pool name, e.g. 0.05%)
- **24h volume** (USD) and **24h trades** (buys / sells, with a bar of their proportion), so you can see whether the pool is actually active
- **Link** to the pool on GeckoTerminal or Dexscreener

A GeckoTerminal icon that is greyed out and crossed means the pool has no page there. Pools with no volume and no trades in the last 24h are dimmed; those that only GeckoTerminal has come last and are left out of the total in the title, because nothing confirms the liquidity they report. Pools from both sources are merged by pool address. On Gnosis, pools come from GeckoTerminal only, because Dexscreener does not cover Gnosis.

GeckoTerminal's free API allows only a few requests at a time, so opening several token pages at once can hit its rate limit. The panel then shows the other source's pools right away with a "retrying…" line, and asks the limited source again every few seconds (up to 90 s) so its pools appear as soon as it answers. If it still fails, the panel says so, with a **Retry** button that reloads just that source. GeckoTerminal's second request (token amounts) is only made for pools Dexscreener has no amounts for, to use less of the limit.

A highlighted **Hyperliquid** tag next to the number of CEXes (in the pools title when that card is hidden) means the token trades on Hyperliquid spot. On **HyperEVM** token pages it appears when the token can be moved to HyperCore and traded on [Hyperliquid](https://app.hyperliquid.xyz/) spot, even if it has little or no DEX liquidity. The match is exact: the token's contract must be the one Hyperliquid links to a spot token (`evmContract` in the `spotMetaAndAssetCtxs` info response), and the token must have a spot market. Hover for the Hyperliquid ticker and 24h volume per pair; click to open the market. On other chains the tag comes from CoinGecko's tickers.

On token pages a card to the right of the pools table lists the **centralized exchanges** (CEX) that trade the token, with their logos, and draws a small **7-day price chart**. It is as tall as the pools table, but with a chart never shorter than 190 px, so there is room for it next to a single pool; without any exchange it stays small; exchanges that do not fit go behind a "+N more" button, which opens the whole list in place of the chart ("Show less" goes back), and when there is no room beside the table (narrow window, collapsed or short panel) it shrinks to a "CEX N" chip next to the panel title.

- **Exchange coin lists** (Binance, Coinbase, Gate, Bitget, HTX, KuCoin, MEXC): the extension downloads each exchange's public coin list (contract address per network, deposit and withdrawal state), keeps it for 15 minutes and matches the token's contract on this chain locally, so a token page makes no request of its own. After the exchange, ↓ is deposits and ↑ withdrawals: green means open, red and crossed out suspended. Exchanges without the marks do not publish it. MEXC publishes contract addresses but neither the network nor deposit/withdrawal state, so it is matched on the address alone.
- **CoinGecko**: one request per token (`/coins/{platform}/contract/{address}`), cached for an hour, adds the other exchanges CoinGecko tracks, without deposit/withdrawal state. DEX pairs are left out. CoinGecko's free API allows about five requests a minute; when it refuses, the box shows "CoinGecko limited, retrying…" and asks again when it allows (the wait is shared by all tabs), then offers a **Retry** button.
- **Order**: from the largest exchange to the smallest, by a ranking that ships with the extension (`CEX_BY_SIZE` in `js/constants.js`: the established majors by 24h volume, then the others by volume discounted by CoinGecko trust score). Exchanges not in it come last.
- **Price chart**: the 7-day prices come in that same CoinGecko answer, so the chart makes no request of its own. Point at it to see the price at a given hour. It sits above the exchanges, green when the week is up and red when it is down, and is left out when CoinGecko does not know the token or there is no room.
- The heading names a source only while it is loading or when it failed; its tooltip lists them all. The **CoinGecko** button in the coloured row opens the token's page there. Each exchange links to the exchange's market for the token; hover for the pair, 24h volume and source.

On EVM token pages a compact **tax row** is added under the token contract address (in the "Other Info" card): buy / sell / transfer tax and a Honeypot badge when flagged. Buy and sell taxes above 0% are yellow, from 20% red; any transfer tax is red. Hover the source icon for details (flags, simulated pair).

- **Ethereum, BSC, Base**: [honeypot.is](https://honeypot.is/) simulation. If the default pool fails to simulate, the next three most liquid pools are tried.
- **Arbitrum, Polygon, Optimism, Avalanche, Gnosis, Unichain, Sonic, Berachain, Robinhood Chain, Arc**: [GoPlus](https://gopluslabs.io/) token security data. Shows "No tax data" when GoPlus has not analysed the token.
- Not available on Solana and HyperEVM.

Data is loaded automatically when you open a token page. Up to 5 of the largest pools are shown, merged from both APIs.

## Install (Chrome / Edge)

1. Clone or download this folder.
2. Open `chrome://extensions/` (or `edge://extensions/`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the `DTHelper` folder (the one containing `manifest.json`).

## Install (Firefox)

1. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on**.
2. Select the `manifest.json` file inside the `DTHelper` folder.

## Permissions

- **Host permissions** only for the block explorer domains listed above and for `api.geckoterminal.com`, `api.dexscreener.com`, `api.honeypot.is`, `api.gopluslabs.io` (to fetch pool and tax data) `api.hyperliquid.xyz` (to fetch the public Hyperliquid spot token list on HyperEVM pages), and `api.kucoin.com`, `api.mexc.com` (their public coin lists, which do not allow cross-site requests). CoinGecko and the other exchanges' public APIs allow cross-site requests, so they need no host permission. No other permissions are requested.