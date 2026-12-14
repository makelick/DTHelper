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
- **Total liquidity** (USD)
- **Base / quote amounts** in the pool (when available from Dexscreener)
- **DEX** name
- **Pool fee** (when available from GeckoTerminal pool name, e.g. 0.05%)
- **24h volume** (USD) and **24h trades** (buys / sells), so you can see whether the pool is actually active
- **Link** to the pool on GeckoTerminal or Dexscreener

Pools with no volume and no trades in the last 24h are dimmed. Pools from both sources are merged by pool address. On Gnosis, pools come from GeckoTerminal only, because Dexscreener does not cover Gnosis.

GeckoTerminal's free API allows only a few requests at a time, so opening several token pages at once can hit its rate limit. The panel then shows the other source's pools right away with a "retrying…" line, and asks the limited source again every few seconds (up to 90 s) so its pools appear as soon as it answers. If it still fails, the panel says so, with a **Retry** button that reloads just that source. GeckoTerminal's second request (token amounts) is only made for pools Dexscreener has no amounts for, to use less of the limit.

On **HyperEVM** token pages an **HL Spot** badge appears next to the panel title when the token can be moved to HyperCore and traded on [Hyperliquid](https://app.hyperliquid.xyz/) spot, even if it has little or no DEX liquidity. The match is exact: the token's contract must be the one Hyperliquid links to a spot token (`evmContract` in the `spotMetaAndAssetCtxs` info response), and the token must have a spot market. Hover for the Hyperliquid ticker and 24h volume per pair; click to open the market. The badge is dimmed when there were no trades in the last 24h.

On EVM token pages a compact **tax row** is added under the token contract address (in the "Other Info" card): buy / sell / transfer tax and a HONEYPOT badge when flagged. Hover the source icon for details (flags, simulated pair).

- **Ethereum, BSC, Base**: [honeypot.is](https://honeypot.is/) simulation. If the default pool fails to simulate, the next three most liquid pools are tried.
- **Arbitrum, Polygon, Optimism, Avalanche, Gnosis, Unichain, Sonic, Berachain, Robinhood Chain, Arc**: [GoPlus](https://gopluslabs.io/) token security data. Shows NO TAX DATA when GoPlus has not analysed the token.
- Not available on Solana and HyperEVM.

Data is loaded automatically when you open a token page. Up to 10 of the largest pools are shown, merged from both APIs.

## Install (Chrome / Edge)

1. Clone or download this folder.
2. Open `chrome://extensions/` (or `edge://extensions/`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the `DTHelper` folder (the one containing `manifest.json`).

## Install (Firefox)

1. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on**.
2. Select the `manifest.json` file inside the `DTHelper` folder.

## Permissions

- **Host permissions** only for the block explorer domains listed above and for `api.geckoterminal.com`, `api.dexscreener.com`, `api.honeypot.is`, `api.gopluslabs.io` (to fetch pool and tax data) and `api.hyperliquid.xyz` (to fetch the public Hyperliquid spot token list on HyperEVM pages). No other permissions are requested.