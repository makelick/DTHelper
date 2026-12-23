'use strict';

// Pools from the two sources are merged only when they refer to the same
// on-chain pool address. Pools without an address never merge.
function poolMergeKey(p, fallbackIndex) {
  const addr = (p.poolAddress || '').trim().toLowerCase();
  return addr ? 'addr:' + addr : 'nokey:' + (p.source || '') + ':' + fallbackIndex;
}

// A pool only GeckoTerminal has, without a trade in 24h: nothing backs the liquidity it reports, which
// can be millions for a dead pool. Listed after the others and not counted in the total.
function isUnconfirmedPool(p) {
  return !p.dexUrl && !(p.volume24h > 0) && !(p.buys24h + p.sells24h > 0);
}

function mergePools(geckoPools, dexscreenerPools) {
  const byKey = new Map();
  for (let i = 0; i < geckoPools.length; i++) {
    const p = geckoPools[i];
    const key = poolMergeKey(p, i);
    const copy = { ...p, sources: p.sources || [p.source] };
    if (!byKey.has(key) || byKey.get(key).liquidityUsd < p.liquidityUsd) byKey.set(key, copy);
  }
  for (let i = 0; i < dexscreenerPools.length; i++) {
    const p = dexscreenerPools[i];
    const key = poolMergeKey(p, i);
    const existing = byKey.get(key);
    const sources = p.sources || [p.source || 'dexscreener'];
    if (!existing) byKey.set(key, { ...p, sources });
    else {
      const merged = { ...existing, liquidityUsd: Math.max(existing.liquidityUsd, p.liquidityUsd) };
      merged.sources = [...new Set([...(existing.sources || [existing.source]), ...sources])];
      merged.geckoUrl = merged.geckoUrl || p.geckoUrl || null;
      merged.dexUrl = merged.dexUrl || p.dexUrl || null;
      merged.volume24h = Math.max(existing.volume24h || 0, p.volume24h || 0);
      if ((p.buys24h || 0) + (p.sells24h || 0) > (existing.buys24h || 0) + (existing.sells24h || 0)) {
        merged.buys24h = p.buys24h || 0;
        merged.sells24h = p.sells24h || 0;
      }
      if (p.baseAmount !== '—' || p.quoteAmount !== '—') {
        merged.baseAmount = p.baseAmount;
        merged.quoteAmount = p.quoteAmount;
        merged.baseSymbol = p.baseSymbol;
        merged.quoteSymbol = p.quoteSymbol;
        merged.baseAddress = p.baseAddress || merged.baseAddress;
        merged.quoteAddress = p.quoteAddress || merged.quoteAddress;
      }
      byKey.set(key, merged);
    }
  }
  return Array.from(byKey.values())
    .sort((a, b) => (isUnconfirmedPool(a) - isUnconfirmedPool(b)) || (b.liquidityUsd - a.liquidityUsd))
    .slice(0, MAX_POOLS);
}

// Addresses of shown GeckoTerminal pools that still have no token amounts: Dexscreener gave none for them.
// Only these need GeckoTerminal's second request, which saves its tight rate limit.
function poolsMissingAmounts(merged) {
  return merged
    .filter((p) => (p.sources || []).includes('geckoterminal') && p.baseAmount === '—' && p.quoteAmount === '—')
    .map((p) => p.poolAddress);
}

function applyGeckoComposition(geckoPools, byAddress) {
  geckoPools.forEach((p) => {
    const c = byAddress.get((p.poolAddress || '').toLowerCase());
    if (c) {
      p.baseAmount = c.baseAmount;
      p.quoteAmount = c.quoteAmount;
    }
  });
}

// GeckoTerminal pool page -> 'checking', 'ok' or 'missing'.
const geckoPageStatus = new Map();

// Marks the panel's GeckoTerminal links whose page does not exist, checking each page once.
function checkGeckoPoolPages() {
  const panel = panelWrapper && panelWrapper.querySelector('#' + POOL_ID);
  if (!panel) return;
  panel.querySelectorAll('a.dthelper-src-gt').forEach(function (link) {
    const url = link.href;
    const status = geckoPageStatus.get(url);
    if (status === 'missing') {
      link.classList.add('dthelper-src--missing');
      link.title = 'Pool page not found on GeckoTerminal';
    }
    if (status) return;
    geckoPageStatus.set(url, 'checking');
    extensionFetch(url, { method: 'HEAD' }).then(function (res) {
      // A rate limit says nothing about the pool: the next panel checks again.
      if (res.status === 404 || res.status === 410) geckoPageStatus.set(url, 'missing');
      else if (res.ok) geckoPageStatus.set(url, 'ok');
      else geckoPageStatus.delete(url);
      // The panel may have been redrawn meanwhile, so the link is looked up again.
      if (geckoPageStatus.get(url) === 'missing') checkGeckoPoolPages();
    }).catch(function () { geckoPageStatus.delete(url); });
  });
}
