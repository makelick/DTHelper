# Chrome Web Store listing

Name: DT Helper
Category: Developer Tools
Language: English

## Summary (max 132 chars)
Liquidity pools, 24h volume/trades and token taxes (honeypot.is, GoPlus) on Etherscan-style explorers and Solscan token pages.

## Description

DT Helper adds the on-chain context you usually open three other tabs for, right on the block explorer token page.

On every token page it shows the largest pools for that token, merged from GeckoTerminal and Dexscreener by pool address.

On HyperEVM token pages an "HL Spot" badge shows when the token can be moved to HyperCore and traded on Hyperliquid spot, even if it has little DEX liquidity.

Next to the pools table it lists the centralized exchanges that trade the token, with deposit and withdrawal status where the exchange publishes it.

Under the token contract address it adds a compact row with buy / sell / transfer tax and a HONEYPOT warning.

On transaction pages it adds "Search at" buttons that open the same hash in popular bridge explorers.

Privacy
No accounts, no tracking. The extension only sends the token address from the page URL to public APIs.

## Single purpose
Show liquidity pools, exchange listings and token taxes for the token open on a block explorer page.

## Permission justifications

storage: saves the three settings from the popup.

Host permissions: the explorer sites run the content script that adds the pools card and tax row to token pages and the bridge buttons to transaction pages. The API hosts (GeckoTerminal, Dexscreener, honeypot.is, GoPlus, Hyperliquid, KuCoin, MEXC) return pool, tax, spot token and exchange listing data. Requests go from the service worker without cookies.

Remote code: no.

## Data usage
Collects no user data. The token addresses sent to the APIs come from the page URL and are public.

## Privacy policy URL
https://github.com/makelick/DTHelper/blob/main/PRIVACY.md

## Assets
- Icon: icons/icon128.png
- Screenshots 1280x800: store/screenshot-*.png
- Small promo tile 440x280: store/promo-440x280.png
