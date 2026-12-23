# Chrome Web Store listing

Name: DT Helper
Category: Developer Tools
Language: English

## Summary (max 132 chars)
Liquidity pools, exchange listings, a price chart and token taxes right on Etherscan-style explorers and Solscan token pages.

## Description

DT Helper shows what you usually open three other tabs for, right on the token page of the block explorer:

- Largest liquidity pools with 24h volume and trades
- Exchanges that list the token, with deposit and withdrawal status where they publish it
- 7-day price chart
- Buy, sell and transfer tax, with a honeypot warning

On transaction pages it adds buttons that open the same hash in bridge explorers.

No accounts, no tracking. Only the token address from the page is sent to public APIs.

## Single purpose
Show liquidity pools, exchange listings, price and token taxes for the token open on a block explorer page.

## Permission justifications

storage: saves the two settings from the popup and caches exchange lists and prices.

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
