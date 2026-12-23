'use strict';

function getSiteFamily() {
  const host = window.location.hostname.replace(/^www\./, '');
  if (host === 'solscan.io') return 'solscan';
  return 'etherscan';
}

function renderSourceLink(kind, name, icon, url) {
  const href = safeHttpsUrl(url);
  if (!href) return '';
  return `<a class="dthelper-src dthelper-src-${kind}" href="${escapeAttr(href)}" target="_blank" rel="noopener" title="${name}"><img src="${escapeAttr(icon)}" alt="${name}" class="dthelper-src-img" width="16" height="16"></a>`;
}

function isViewedFirst(p, tokenAddress) {
  const addr = (tokenAddress || '').toLowerCase();
  // Compared with the quote token, so a pool without token addresses keeps its own order.
  return !addr || p.quoteAddress !== addr;
}

function buildPairAndComposition(p, tokenAddress) {
  const viewedFirst = isViewedFirst(p, tokenAddress);
  const a1 = viewedFirst ? p.baseAmount : p.quoteAmount;
  const a2 = viewedFirst ? p.quoteAmount : p.baseAmount;
  const s1 = viewedFirst ? p.baseSymbol : p.quoteSymbol;
  const s2 = viewedFirst ? p.quoteSymbol : p.baseSymbol;
  const pairHtml = `<span class="dthelper-strong">${escapeHtml(s1)}</span> <span class="dthelper-muted">/ ${escapeHtml(s2)}</span>`;
  // Amounts and tokens in a column each, so they line up from pool to pool.
  const lines = function (a, b) { return `<span class="dthelper-pool-line">${escapeHtml(a)}</span><span class="dthelper-pool-line">${escapeHtml(b)}</span>`; };
  return { pairHtml, amountsHtml: lines(a1, a2), tokensHtml: lines(s1, s2) };
}

// Buys and sells of the last 24h, on both sides of a bar split in their proportion.
function renderTrades(buys, sells) {
  const share = Math.round((buys / (buys + sells)) * 100);
  return `<span class="dthelper-trades-total">${formatCount(buys + sells)}</span>
    <span class="dthelper-trades-split" title="${buys} buys, ${sells} sells">
      <span class="dthelper-buys">${formatCount(buys)}</span>
      <span class="dthelper-split-bar"><span style="width:${share}%"></span></span>
      <span class="dthelper-sells">${formatCount(sells)}</span>
    </span>`;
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

function createPanelElement(pools, loading, tokenAddress, startCollapsed, notices) {
  notices = notices || [];
  const root = document.createElement('div');
  root.id = POOL_ID;
  root.className = 'dthelper-panel';
  if (loading) root.dataset.loading = '1';

  const titleRow = document.createElement('div');
  titleRow.className = 'dthelper-title-row';
  const title = document.createElement('span');
  title.className = 'dthelper-title';
  title.textContent = 'Liquidity pools';
  const collapseBtn = document.createElement('button');
  collapseBtn.type = 'button';
  collapseBtn.className = 'dthelper-collapse-btn';
  function setCollapsed(collapsed) {
    root.classList.toggle('dthelper-collapsed', collapsed);
    collapseBtn.textContent = collapsed ? '+' : '−';
    collapseBtn.setAttribute('aria-expanded', String(!collapsed));
    collapseBtn.setAttribute('aria-label', collapsed ? 'Show liquidity pools' : 'Hide liquidity pools');
  }
  setCollapsed(startCollapsed);
  titleRow.appendChild(title);
  const confirmed = pools.filter(function (p) { return !isUnconfirmedPool(p); });
  if (confirmed.length) {
    const total = document.createElement('span');
    total.className = 'dthelper-figure dthelper-total';
    total.title = 'Liquidity of the pools shown' + (confirmed.length < pools.length ? ', without those only GeckoTerminal has and nobody traded in 24h' : '');
    total.textContent = formatUsd(confirmed.reduce(function (sum, p) { return sum + p.liquidityUsd; }, 0));
    titleRow.appendChild(total);
  }
  titleRow.appendChild(collapseBtn);

  const content = document.createElement('div');
  content.className = 'dthelper-content';

  if (loading) {
    content.innerHTML = '<div class="dthelper-message">Loading…</div>';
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
          <th class="dthelper-num">Liquidity</th>
          <th class="dthelper-center" colspan="2">In pool</th>
          <th class="dthelper-num">24h volume</th>
          <th class="dthelper-center">24h trades</th>
          <th>DEX</th>
          <th>Source</th>
        </tr>
      </thead>
      <tbody></tbody>
    `;
    const tbody = table.querySelector('tbody');
    const largest = Math.max.apply(null, (confirmed.length ? confirmed : pools).map(function (p) { return p.liquidityUsd; })) || 1;
    for (const p of pools) {
      const { pairHtml, amountsHtml, tokensHtml } = buildPairAndComposition(p, tokenAddress);
      const row = document.createElement('tr');
      const href = safeHttpsUrl(p.geckoUrl) || safeHttpsUrl(p.dexUrl);
      if (href) {
        row.dataset.href = href;
        row.className = 'dthelper-row-link';
      }
      const sourceIcons = renderSourceLink('gt', 'GeckoTerminal', GECKO_FAVICON, p.geckoUrl) + renderSourceLink('dx', 'Dexscreener', DEXSCREENER_FAVICON, p.dexUrl);
      const buys = p.buys24h || 0;
      const sells = p.sells24h || 0;
      const trades = buys + sells;
      const vol = p.volume24h || 0;
      if (vol <= 0 && trades <= 0) row.classList.add('dthelper-row-inactive');
      const volHtml = vol > 0 ? escapeHtml(formatUsd(vol)) : '<span class="dthelper-muted" title="No trading volume in the last 24h">—</span>';
      const tradesHtml = trades > 0
        ? renderTrades(buys, sells)
        : '<span class="dthelper-muted" title="No trades in the last 24h">—</span>';
      row.innerHTML = `
        <td>${pairHtml}</td>
        <td class="dthelper-num dthelper-liquidity">${escapeHtml(formatUsd(p.liquidityUsd))}<span class="dthelper-share-bar"><span style="width:${Math.min(p.liquidityUsd / largest, 1) * 100}%"></span></span></td>
        <td class="dthelper-num dthelper-amounts">${amountsHtml}</td>
        <td class="dthelper-tokens">${tokensHtml}</td>
        <td class="dthelper-num dthelper-strong">${volHtml}</td>
        <td class="dthelper-center">${tradesHtml}</td>
        <td>${escapeHtml(toHumanDex(p.dex))}</td>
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
    const collapse = !root.classList.contains('dthelper-collapsed');
    // Collapsed, the panel keeps the width its table had.
    root.style.width = collapse ? root.getBoundingClientRect().width + 'px' : '';
    setCollapsed(collapse);
  });

  root.appendChild(titleRow);
  root.appendChild(content);
  return root;
}

function findSolscanTitleBlock() {
  // Page container: <div class="my-0 mx-auto max-w-full ..."> whose first child is the title row. Only
  // its heading ("Token <name>") is checked: Solscan loads ads, with their scripts, into the same row.
  const containers = document.querySelectorAll('#__next div.mx-auto.max-w-full');
  for (let i = 0; i < containers.length; i++) {
    const first = containers[i].firstElementChild;
    if (!first || first.id === WRAPPER_ID) continue;
    if (first.closest('footer')) continue;
    const heading = first.querySelector('h1, h2, h3, h4');
    if (heading && /^\s*Token\b/.test(heading.textContent)) return first;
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

// The element with all panels of this page. Solscan redraws parts of the page and drops it with them,
// so it is kept here, filled even while it is off the page, and put back by placeWrapper().
var panelWrapper = null;

function removePanels() {
  if (panelWrapper) panelWrapper.remove();
  panelWrapper = null;
}

// Puts the panels in their place unless they are there already. Without a place yet they wait: never
// straight into <body>, where they would cover the corner of the page.
function placeWrapper() {
  if (!panelWrapper || panelWrapper.isConnected) return;
  const point = findInsertionPoint();
  const main = document.querySelector('main');
  if (point) point.refEl.insertAdjacentElement(point.position, panelWrapper);
  else if (main) main.insertBefore(panelWrapper, main.firstChild);
  else return;
  layoutCex();
}

function injectPanel(panelEl) {
  if (!panelWrapper) {
    panelWrapper = document.createElement('div');
    panelWrapper.id = WRAPPER_ID;
    // Picks the chain's colour (content.css).
    panelWrapper.dataset.chain = getScannerConfig().cexChain;
    panelWrapper.className = 'dthelper-wrapper' + (getSiteFamily() === 'etherscan' ? ' dthelper-wrapper-evm' : '');
  }
  placeWrapper();
  const wrapper = panelWrapper;
  var existing = panelEl.id ? wrapper.querySelector('#' + panelEl.id) : null;
  if (existing) {
    existing.replaceWith(panelEl);
  } else if (panelEl.id === POOL_ID) {
    // First in the wrapper, in a row of its own that the side card joins (cex.js).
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
  // The side card sits next to the pools panel and takes its height (cex.js).
  if (panelEl.id === POOL_ID) layoutCex();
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
  var wrap = document.createElement('div');
  wrap.id = SEARCH_AT_ID;
  wrap.className = 'dthelper-search-at' + (window.location.hostname === 'solscan.io' ? ' dthelper-search-at--solscan' : '');
  var label = document.createElement('span');
  label.className = 'dthelper-search-at-label';
  label.textContent = 'Search at';
  var btnRow = document.createElement('div');
  btnRow.className = 'dthelper-search-at-buttons';
  BRIDGE_SCANNERS.forEach(function (b) {
    var a = document.createElement('a');
    a.href = b.url(txHash);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'dthelper-bridge-btn';
    a.title = b.name;
    var img = document.createElement('img');
    img.src = chrome.runtime.getURL(b.logo);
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

function createHoneypotPanelElement(result, loading, error, provider) {
  const root = document.createElement('div');
  root.id = HONEYPOT_ID;
  root.className = 'dthelper-tax-inline';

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
    const item = (label, v, isTransfer) => `<span class="dthelper-tax-item"><span class="dthelper-tax-label">${label}</span><span class="dthelper-tax-value ${taxLevelClass(v, isTransfer)}">${escapeHtml(formatTaxPct(v))}</span></span>`;
    const parts = [];
    if (result.isHoneypot) {
      parts.push(`<span class="dthelper-tax-badge dthelper-tax-badge-bad" title="${escapeAttr(result.honeypotReason || provider.name + ' flagged this token as a honeypot')}">Honeypot</span>`);
    } else if (!result.simulationSuccess) {
      const failMsg = (result.simulationError || 'Simulation failed') + (result.triedPairs > 1 ? ' (tried ' + result.triedPairs + ' pools)' : '');
      const failLabel = provider.id === 'goplus' ? 'No tax data' : 'Simulation failed';
      parts.push(`<span class="dthelper-tax-badge dthelper-tax-badge-warn" title="${escapeAttr(failMsg)}">${failLabel}</span>`);
    }
    parts.push(item('Buy', result.buyTax), item('Sell', result.sellTax));
    if (result.transferTax != null || provider.id === 'honeypot') parts.push(item('Transfer', result.transferTax, true));
    inner = parts.join('');
  }

  const link = `<a class="dthelper-tax-link" href="${escapeAttr(provider.url)}" target="_blank" rel="noopener" title="${escapeAttr(['Taxes by ' + provider.name].concat(tooltipParts).join('\n'))}"><img src="${escapeAttr(provider.icon)}" alt="${escapeAttr(provider.name)}" class="dthelper-src-img" width="16" height="16"></a>`;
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
