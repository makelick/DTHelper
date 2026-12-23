'use strict';

importScripts('cex-lists.js');

const FETCH_TIMEOUT_MS = 20000;

// read(response) runs under the same timeout, so a body that stalls does not hang either.
async function fetchWithTimeout(url, options, timeoutMs, read) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, timeoutMs);
  try {
    return await read(await fetch(url, Object.assign({ credentials: 'omit', signal: ctrl.signal }, options)));
  } finally {
    clearTimeout(timer);
  }
}

function proxyFetch(msg) {
  const options = msg.options || {};
  const init = { method: options.method || 'GET', headers: options.headers || {}, body: options.body };
  return fetchWithTimeout(msg.url, init, FETCH_TIMEOUT_MS, async function (res) {
    return { ok: res.ok, status: res.status, body: await res.text(), retryAfter: res.headers.get('retry-after') };
  });
}

chrome.runtime.onMessage.addListener(function (msg, _sender, sendResponse) {
  var answer;
  if (msg.type === 'cexLookup') answer = lookupCexListings(msg.chain, msg.address).then(function (result) { return { result: result }; });
  else if (msg.type === 'fetch') answer = proxyFetch(msg);
  else return false;
  answer.then(sendResponse, function (err) {
    sendResponse({ error: String((err && err.message) || err) });
  });
  return true;
});

// Keys older versions wrote: the debug logging setting and older forms of the CoinGecko cache.
chrome.runtime.onInstalled.addListener(function () {
  chrome.storage.local.remove(['dthelperDebug', 'dthelperCoinGeckoCache', 'dthelperCoinGeckoCache2', 'dthelperCoinGeckoCache3']);
});
