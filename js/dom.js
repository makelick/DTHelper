'use strict';

function getSiteFamily() {
  const host = window.location.hostname.replace(/^www\./, '');
  if (host === 'solscan.io') return 'solscan';
  return 'etherscan';
}

function renderSourceIcons(sources, geckoUrl, dexUrl, geckoInvalid) {
  if (!sources || !sources.length) return '—';
  const parts = [];
  const gtImg = `<img src="${escapeAttr(Gecko_FAVICON)}" alt="GT" class="dthelper-src-img" width="16" height="16">`;
  const dxImg = `<img src="${escapeAttr(DEXSCREENER_FAVICON)}" alt="DX" class="dthelper-src-img" width="16" height="16">`;
  if (sources.includes('geckoterminal')) {
    const gt = geckoUrl
      ? `<a class="dthelper-src dthelper-src-gt" href="${escapeAttr(geckoUrl)}" target="_blank" rel="noopener" title="GeckoTerminal">${gtImg}</a>`
      : `<span class="dthelper-src dthelper-src-gt" title="GeckoTerminal">${gtImg}</span>`;
    parts.push(gt);
    if (geckoInvalid) {
      parts.push('<span class="dthelper-src-invalid" title="Pool page not found on GeckoTerminal">❌</span>');
    }
  }
  if (sources.includes('dexscreener')) {
    const dx = dexUrl
      ? `<a class="dthelper-src dthelper-src-dx" href="${escapeAttr(dexUrl)}" target="_blank" rel="noopener" title="Dexscreener">${dxImg}</a>`
      : `<span class="dthelper-src dthelper-src-dx" title="Dexscreener">${dxImg}</span>`;
    parts.push(dx);
  }
  return parts.length ? '<span class="dthelper-src-wrap">' + parts.join('') + '</span>' : '—';
}

function isViewedFirst(p, tokenAddress) {
  const addr = (tokenAddress || '').toLowerCase();
  if (!addr) return true;
  return p.baseAddress === addr;
}

function buildPairAndComposition(p, tokenAddress) {
  const viewedFirst = isViewedFirst(p, tokenAddress);
  const pair = viewedFirst
    ? `${p.baseSymbol} / ${p.quoteSymbol}`
    : `${p.quoteSymbol} / ${p.baseSymbol}`;
  const a1 = viewedFirst ? p.baseAmount : p.quoteAmount;
  const a2 = viewedFirst ? p.quoteAmount : p.baseAmount;
  const s1 = viewedFirst ? p.baseSymbol : p.quoteSymbol;
  const s2 = viewedFirst ? p.quoteSymbol : p.baseSymbol;
  const composition =
    a1 !== '—' && a2 !== '—' ? `${a1} ${s1} / ${a2} ${s2}` : (a1 !== '—' ? `${a1} ${s1}` : a2 !== '—' ? `${a2} ${s2}` : '—');
  const line1 = a1 !== '—' ? escapeHtml(a1 + ' ' + s1) : '—';
  const line2 = a2 !== '—' ? escapeHtml(a2 + ' ' + s2) : '—';
  const compositionHtml =
    `<span class="dthelper-pool-line">${line1}</span><br><span class="dthelper-pool-line">${line2}</span>`;
  return { pair, composition, compositionHtml };
}

// notices: status lines of the pool sources, [{ kind: 'waiting' | 'failed', text, onRetry? }].
function createPoolNotices(notices) {
  const box = document.createElement('div');
  box.className = 'dthelper-notices';
  notices.forEach(function (n) {
    const line = document.createElement('div');
    line.className = 'dthelper-notice dthelper-notice--' + n.kind;
    if (n.kind === 'waiting') {
      const spinner = document.createElement('span');
      spinner.className = 'dthelper-spinner';
      spinner.setAttribute('aria-hidden', 'true');
      line.appendChild(spinner);
    }
    const text = document.createElement('span');
    text.textContent = n.text;
    line.appendChild(text);
    if (n.onRetry) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dthelper-retry-btn';
      btn.textContent = 'Retry';
      btn.addEventListener('click', n.onRetry);
      line.appendChild(btn);
    }
    box.appendChild(line);
  });
  return box;
}

function createPanelElement(pools, loading, error, tokenAddress, chainTheme, startCollapsed, notices) {
  notices = notices || [];
  const root = document.createElement('div');
  root.id = POOL_ID;
  root.className = 'dthelper-panel';
  if (chainTheme) root.dataset.chain = chainTheme;

  const titleRow = document.createElement('div');
  titleRow.className = 'dthelper-title-row';
  const title = document.createElement('span');
  title.className = 'dthelper-title';
  title.textContent = 'Liquidity pools';
  const collapseBtn = document.createElement('button');
  collapseBtn.type = 'button';
  collapseBtn.className = 'dthelper-collapse-btn';
  collapseBtn.setAttribute('aria-label', 'Collapse or expand');
  collapseBtn.textContent = startCollapsed ? '+' : '−';
  collapseBtn.dataset.expanded = startCollapsed ? '0' : '1';
  if (startCollapsed) root.classList.add('dthelper-collapsed');
  titleRow.appendChild(title);
  titleRow.appendChild(collapseBtn);
  appendHyperliquidBadge(titleRow, tokenAddress);

  const content = document.createElement('div');
  content.className = 'dthelper-content';

  if (error) {
    content.innerHTML = `<div class="dthelper-message dthelper-error">${escapeHtml(error)}</div>`;
  } else if (loading) {
    content.innerHTML = '<div class="dthelper-message dthelper-loading">Loading…</div>';
  } else if (!pools.length) {
    // With a source still failing or retrying, "No pools" would not be true.
    if (!notices.length) content.innerHTML = '<div class="dthelper-message">No pools found.</div>';
  } else {
    const table = document.createElement('table');
    table.className = 'dthelper-table';
    table.innerHTML = `
      <thead>
        <tr>
          <th>Pair</th>
          <th>Liquidity</th>
          <th>Pool</th>
          <th>Vol 24h</th>
          <th>Trades 24h</th>
          <th>DEX</th>
          <th>Source</th>
        </tr>
      </thead>
      <tbody></tbody>
    `;
    const tbody = table.querySelector('tbody');
    for (const p of pools) {
      const { pair, compositionHtml } = buildPairAndComposition(p, tokenAddress);
      const row = document.createElement('tr');
      if (p.url) {
        row.dataset.href = p.url;
        row.className = 'dthelper-row-link';
      }
      if (p.geckoUrl) row.dataset.geckoUrl = p.geckoUrl;
      const sourceIcons = renderSourceIcons(p.sources, p.geckoUrl, p.dexUrl, p.geckoInvalid);
      const buys = p.buys24h || 0;
      const sells = p.sells24h || 0;
      const trades = buys + sells;
      const vol = p.volume24h || 0;
      if (vol <= 0 && trades <= 0) row.classList.add('dthelper-row-inactive');
      const volHtml = vol > 0 ? formatUsd(vol) : '<span class="dthelper-muted" title="No trading volume in the last 24h">—</span>';
      const tradesHtml = trades > 0
        ? `<span class="dthelper-trades-total">${formatCount(trades)}</span><br><span class="dthelper-trades-split"><span class="dthelper-buys" title="Buys">${formatCount(buys)} B</span> / <span class="dthelper-sells" title="Sells">${formatCount(sells)} S</span></span>`
        : '<span class="dthelper-muted" title="No trades in the last 24h">—</span>';
      row.innerHTML = `
        <td class="dthelper-pair-cell">${escapeHtml(pair)}</td>
        <td class="dthelper-liquidity-cell">${formatUsd(p.liquidityUsd)}</td>
        <td class="dthelper-pool-cell">${compositionHtml}</td>
        <td class="dthelper-vol-cell">${volHtml}</td>
        <td class="dthelper-trades-cell">${tradesHtml}</td>
        <td class="dthelper-dex-cell">${escapeHtml(toHumanDex(p.dex))}</td>
        <td class="dthelper-src-cell">${sourceIcons}</td>
      `;
      tbody.appendChild(row);
    }
    tbody.addEventListener('click', function (e) {
      const row = e.target.closest('tr[data-href]');
      if (row && !e.target.closest('a')) {
        window.open(row.dataset.href, '_blank', 'noopener');
      }
    });
    content.appendChild(table);
  }
  if (notices.length) content.insertBefore(createPoolNotices(notices), content.firstChild);

  collapseBtn.addEventListener('click', function () {
    const isCurrentlyCollapsed = root.classList.contains('dthelper-collapsed');
    if (!isCurrentlyCollapsed) {
      const rect = root.getBoundingClientRect();
      root.style.width = rect.width + 'px';
      root.classList.add('dthelper-collapsed');
      collapseBtn.dataset.expanded = '0';
      collapseBtn.textContent = '+';
    } else {
      root.classList.remove('dthelper-collapsed');
      collapseBtn.dataset.expanded = '1';
      collapseBtn.textContent = '−';
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          const rect = root.getBoundingClientRect();
          root.style.width = rect.width + 'px';
        });
      });
    }
  });

  root.appendChild(titleRow);
  root.appendChild(content);
  return root;
}

// Hyperliquid spot token for the token on this page, set once the lookup returns.
// The pools panel is re-created while loading, so the badge is re-added from here.
var hyperliquidSpot = null;

function setHyperliquidSpot(tokenAddress, info) {
  hyperliquidSpot = info ? { address: String(tokenAddress || '').toLowerCase(), info: info } : null;
  const panel = document.getElementById(POOL_ID);
  const titleRow = panel ? panel.querySelector('.dthelper-title-row') : null;
  if (titleRow) appendHyperliquidBadge(titleRow, tokenAddress);
}

function appendHyperliquidBadge(titleRow, tokenAddress) {
  if (!titleRow || titleRow.querySelector('.dthelper-hl-badge')) return;
  if (!hyperliquidSpot || hyperliquidSpot.address !== String(tokenAddress || '').toLowerCase()) return;
  const info = hyperliquidSpot.info;
  const lines = ['Tradable on Hyperliquid Spot as ' + info.name + (info.fullName && info.fullName !== info.name ? ' (' + info.fullName + ')' : '')];
  info.pairs.slice(0, 3).forEach(function (p) {
    lines.push(p.name + ': ' + (p.volume24h > 0 ? formatUsd(p.volume24h) + ' 24h volume' : 'no trades in 24h'));
  });
  lines.push('Move it from HyperEVM to HyperCore spot to trade');

  const badge = document.createElement('a');
  badge.className = 'dthelper-hl-badge' + (info.volume24h > 0 ? '' : ' dthelper-hl-badge--inactive');
  badge.href = info.url;
  badge.target = '_blank';
  badge.rel = 'noopener';
  badge.title = lines.join('\n');
  badge.textContent = 'HL Spot';
  const title = titleRow.querySelector('.dthelper-title');
  if (title) title.insertAdjacentElement('afterend', badge);
  else titleRow.insertBefore(badge, titleRow.firstChild);
}

function findSolscanTitleBlock() {
  // Page container: <div class="my-0 mx-auto max-w-full ..."> whose first child is the "Token <name>" title row.
  const containers = document.querySelectorAll('#__next div.mx-auto.max-w-full');
  for (let i = 0; i < containers.length; i++) {
    const first = containers[i].firstElementChild;
    if (!first || first.id === WRAPPER_ID) continue;
    if (first.closest('footer')) continue;
    const text = (first.textContent || '').trim();
    if (/^Token\b/.test(text) && text.length < 200) return first;
  }
  return null;
}

function findInsertionPoint() {
  if (getSiteFamily() === 'solscan') {
    const titleBlock = findSolscanTitleBlock();
    if (titleBlock) return { refEl: titleBlock, position: 'afterend' };
    const legacy = document.querySelector(
      '#__next div[class*="mx-auto"][class*="max-w"] > div[class*="items-start"][class*="mb-"]'
    );
    if (legacy) return { refEl: legacy, position: 'afterend' };
  } else {
    const header = document.querySelector('main#content > section.container-xxl');
    if (header) return { refEl: header, position: 'afterend' };
  }
  return null;
}

function ensureInsertionPoint(callback, attempts) {
  if (!attempts) attempts = 0;
  if (findInsertionPoint() || attempts >= 20) { callback(); return; }
  setTimeout(function () { ensureInsertionPoint(callback, attempts + 1); }, 250);
}

var evmResizeListenerAdded = false;
function ensureEvmResizeListener() {
  if (evmResizeListenerAdded) return;
  evmResizeListenerAdded = true;
  window.addEventListener('resize', function () {
    var w = document.getElementById(WRAPPER_ID);
    if (w) applyEvmWrapperMargin(w);
  });
}

function applyEvmWrapperMargin(wrapper) {
  if (!wrapper || !wrapper.classList.contains('dthelper-wrapper-evm')) return;
  var ref = document.querySelector('main#content > section.container-xxl');
  var ml = ref ? window.getComputedStyle(ref).marginLeft : '';
  wrapper.style.marginLeft = ml;
}

function injectPanel(panelEl) {
  var wrapper = document.getElementById(WRAPPER_ID);
  if (!wrapper) {
    wrapper = document.createElement('div');
    wrapper.id = WRAPPER_ID;
    wrapper.className = 'dthelper-wrapper' + (getSiteFamily() === 'etherscan' ? ' dthelper-wrapper-evm' : '');
    var point = findInsertionPoint();
    if (point) {
      point.refEl.insertAdjacentElement(point.position, wrapper);
    } else {
      var fallback = document.querySelector('main') || document.body;
      fallback.insertBefore(wrapper, fallback.firstChild);
    }
  }
  var existing = panelEl.id ? wrapper.querySelector('#' + panelEl.id) : null;
  if (existing) {
    existing.replaceWith(panelEl);
  } else if (panelEl.id === POOL_ID) {
    // First in the wrapper, in a row of its own that the CEX box joins (cex.js).
    var row = wrapper.querySelector('.dthelper-pools-row');
    if (!row) {
      row = document.createElement('div');
      row.className = 'dthelper-pools-row';
      wrapper.insertBefore(row, wrapper.firstChild);
    }
    row.insertBefore(panelEl, row.firstChild);
  } else {
    wrapper.appendChild(panelEl);
  }
  if (wrapper.classList.contains('dthelper-wrapper-evm')) {
    applyEvmWrapperMargin(wrapper);
    ensureEvmResizeListener();
  }
  // The CEX box sits next to the pools panel and takes its height (cex.js).
  if (panelEl.id === POOL_ID && typeof layoutCex === 'function') layoutCex();
}

function findTxHashInsertionPoint() {
  if (getSiteFamily() === 'solscan') {
    var top = document.getElementById('top-tx-overview');
    if (!top) return null;
    var row = top.querySelector('div[class*="flex-row"][class*="flex-wrap"]');
    if (row) return { refEl: row, position: 'afterend' };
    return null;
  }
  var main = document.getElementById('ContentPlaceHolder1_maintable');
  if (!main) return null;
  var rows = main.querySelectorAll('.row.mb-4');
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].textContent.indexOf('Transaction Hash') !== -1) {
      return { refEl: rows[i], position: 'afterend' };
    }
  }
  return null;
}

function createSearchAtSection(txHash) {
  if (!txHash || typeof BRIDGE_SCANNERS === 'undefined') return null;
  var wrap = document.createElement('div');
  wrap.className = 'dthelper-search-at' + (window.location.hostname === 'solscan.io' ? ' dthelper-search-at--solscan' : '');
  var label = document.createElement('span');
  label.className = 'dthelper-search-at-label';
  label.textContent = 'Search at';
  var btnRow = document.createElement('div');
  btnRow.className = 'dthelper-search-at-buttons';
  BRIDGE_SCANNERS.forEach(function (b) {
    var href = typeof b.url === 'function' ? b.url(txHash) : (b.url || '#');
    var a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'dthelper-bridge-btn';
    a.title = b.name;
    var img = document.createElement('img');
    img.src = (b.logo && b.logo.startsWith('http') ? b.logo : (b.logo ? chrome.runtime.getURL(b.logo) : ''));
    img.alt = b.name;
    img.className = 'dthelper-bridge-btn-img';
    img.onerror = function () {
      var fallback = document.createElement('span');
      fallback.className = 'dthelper-bridge-btn-fallback';
      fallback.textContent = (b.name || '?').charAt(0);
      a.replaceChild(fallback, img);
    };
    a.appendChild(img);
    btnRow.appendChild(a);
  });
  wrap.appendChild(label);
  wrap.appendChild(btnRow);
  return wrap;
}

function createHoneypotPanelElement(result, loading, error, chainTheme, provider) {
  const honeypotUrl = provider && provider.url ? provider.url : '';
  const providerName = provider && provider.name ? provider.name : 'honeypot.is';
  const providerIcon = provider && provider.icon ? provider.icon : HONEYPOT_FAVICON;
  const root = document.createElement('div');
  root.id = HONEYPOT_ID;
  root.className = 'dthelper-tax-inline';
  if (chainTheme) root.dataset.chain = chainTheme;

  const tooltipParts = [];
  if (result) {
    if (result.openSource === false) tooltipParts.push('Contract not verified');
    if (result.pairName) tooltipParts.push('Simulated via ' + result.pairName);
    if (result.fallbackPair && result.failedPairName) tooltipParts.push('Default pool ' + result.failedPairName + ' failed to simulate');
    if (result.flags && result.flags.length) tooltipParts.push('Flags: ' + result.flags.slice(0, 5).join('; '));
  }

  let inner = '';
  if (error) {
    inner = `<span class="dthelper-tax-msg dthelper-error">${escapeHtml(error)}</span>`;
  } else if (loading) {
    inner = '<span class="dthelper-tax-msg dthelper-muted">Checking taxes…</span>';
  } else if (!result) {
    inner = '<span class="dthelper-tax-msg dthelper-muted">No tax data</span>';
  } else {
    const item = (label, v) => `<span class="dthelper-tax-item"><span class="dthelper-tax-label">${label}</span><span class="dthelper-tax-value ${taxLevelClass(v)}">${escapeHtml(formatTaxPct(v))}</span></span>`;
    const parts = [];
    if (result.isHoneypot) {
      parts.push(`<span class="dthelper-tax-badge dthelper-tax-badge-bad" title="${escapeAttr(result.honeypotReason || providerName + ' flagged this token as a honeypot')}">HONEYPOT</span>`);
    } else if (!result.simulationSuccess) {
      const failMsg = (result.simulationError || 'Simulation failed') + (result.triedPairs > 1 ? ' (tried ' + result.triedPairs + ' pools)' : '');
      const failLabel = provider && provider.id === 'goplus' ? 'NO TAX DATA' : 'SIM FAILED';
      parts.push(`<span class="dthelper-tax-badge dthelper-tax-badge-warn" title="${escapeAttr(failMsg)}">${failLabel}</span>`);
    }
    parts.push(item('Buy', result.buyTax), item('Sell', result.sellTax));
    if (result.transferTax != null || (provider && provider.id === 'honeypot')) parts.push(item('Transfer', result.transferTax));
    inner = parts.join('');
  }

  const link = honeypotUrl
    ? `<a class="dthelper-tax-link" href="${escapeAttr(honeypotUrl)}" target="_blank" rel="noopener" title="${escapeAttr(['Taxes by ' + providerName].concat(tooltipParts).join('\n'))}"><img src="${escapeAttr(providerIcon)}" alt="${escapeAttr(providerName)}" class="dthelper-src-img" width="14" height="14"></a>`
    : '';
  root.innerHTML = link + inner;
  return root;
}

function findContractInsertionPoint() {
  if (getSiteFamily() !== 'etherscan') return null;
  const headings = document.querySelectorAll('h4.text-cap');
  for (let i = 0; i < headings.length; i++) {
    if (!/contract/i.test(headings[i].textContent || '')) continue;
    const addrRow = headings[i].nextElementSibling;
    if (addrRow && addrRow.id !== HONEYPOT_ID) return { refEl: addrRow, position: 'afterend' };
    return { refEl: headings[i], position: 'afterend' };
  }
  return null;
}

function injectHoneypotPanel(el) {
  const existing = document.getElementById(HONEYPOT_ID);
  if (existing) {
    if (existing.classList.contains('dthelper-tax-inline--contract')) el.classList.add('dthelper-tax-inline--contract');
    existing.replaceWith(el);
    return;
  }
  const point = findContractInsertionPoint();
  if (point) {
    el.classList.add('dthelper-tax-inline--contract');
    point.refEl.insertAdjacentElement(point.position, el);
    return;
  }
  injectPanel(el);
}
