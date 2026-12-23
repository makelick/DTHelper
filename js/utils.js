'use strict';

function sleep(ms) {
  return new Promise(function (r) { setTimeout(r, ms); });
}

// Resolves to undefined when the value is missing or the extension was reloaded under the page.
function storageGet(key) {
  return new Promise(function (resolve) {
    try {
      chrome.storage.local.get([key], function (r) { resolve(r ? r[key] : undefined); });
    } catch (e) {
      resolve(undefined);
    }
  });
}

function storageSet(key, value) {
  try {
    chrome.storage.local.set({ [key]: value });
  } catch (e) { /* extension reloaded: nothing to keep */ }
}

// Links from the APIs (and from storage) become hrefs only when they are plain https.
function safeHttpsUrl(url) {
  try {
    const u = new URL(String(url || ''));
    return u.protocol === 'https:' ? u.href : null;
  } catch (e) {
    return null;
  }
}

function toHumanDex(dexId) {
  if (!dexId) return '—';
  const lower = String(dexId).toLowerCase();
  return DEX_NAMES[lower] || lower.split(/[-_]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function normAddr(id) {
  if (!id) return '';
  const s = String(id);
  // GeckoTerminal ids are "<network>_<address>" and network ids can contain "_" (polygon_pos).
  const i = s.lastIndexOf('_');
  return i >= 0 ? s.slice(i + 1).toLowerCase() : s.toLowerCase();
}

const NUMBER_UNITS = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];

// 1234567 -> "1.23M"; null below 1000. A value that would round up to 1000 takes the next unit.
function compactNumber(x, digits) {
  const unit = NUMBER_UNITS.find((u) => Number((x / u[0]).toFixed(digits)) >= 1);
  return unit ? (x / unit[0]).toFixed(digits) + unit[1] : null;
}

function formatNumber(n) {
  const x = Number(n);
  if (n == null || Number.isNaN(x)) return '—';
  if (x === 0) return '0';
  if (x < 0.0001) return '<0.0001';
  if (x < 1) return String(Number(x.toPrecision(3)));
  return (x >= 999 && compactNumber(x, 2)) || x.toFixed(2);
}

function formatUsd(n) {
  const x = Number(n) || 0;
  if (x > 0 && x < 1) return '<$1';
  return '$' + ((x >= 999.5 && compactNumber(x, 2)) || Math.round(x));
}

// Token price with four significant digits; long runs of zeros are counted: $0.0₅387 = $0.00000387.
function formatPrice(n) {
  const x = Number(n);
  if (!(x > 0)) return '—';
  if (x >= 1) return '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: x < 10 ? 4 : 2 });
  const [digits, exponent] = x.toExponential(3).split('e');
  const zeros = -Number(exponent) - 1;
  if (zeros < 0) return '$1.00';
  const significant = digits.replace('.', '').replace(/0+$/, '');
  if (zeros === 0) return '$0.' + significant.padEnd(2, '0');
  if (zeros < 4) return '$0.' + '0'.repeat(zeros) + significant;
  return '$0.0' + String(zeros).replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'[d]) + significant;
}

function formatCount(n) {
  const x = Number(n) || 0;
  return (x >= 1e4 && compactNumber(x, 1)) || String(x);
}

function escapeHtml(s) {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatTaxPct(t) {
  if (t == null || Number.isNaN(Number(t))) return '—';
  return (Math.round(Number(t) * 100) / 100) + '%';
}

// Any transfer tax is a red flag: it is charged for moving the token between one's own wallets too.
function taxLevelClass(t, isTransfer) {
  if (t == null || Number.isNaN(Number(t))) return '';
  // As rounded by formatTaxPct, so what reads 0% is never marked.
  const x = Math.round(Number(t) * 100) / 100;
  if (x <= 0) return 'dthelper-tax-ok';
  return isTransfer || x >= HIGH_TAX_PCT ? 'dthelper-tax-bad' : 'dthelper-tax-warn';
}
