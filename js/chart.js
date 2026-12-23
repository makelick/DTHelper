'use strict';

// Price line of the last 7 days, from the hourly prices in the CoinGecko answer cex.js already asks
// for, so it costs no request of its own.

const CHART_SPAN_MS = 7 * 24 * 60 * 60 * 1000;
// Room above and below the line, and at its end for the dot of the current price.
const CHART_PAD = 6;

// { prices, price, change, updatedAt } from a CoinGecko coin, or null when it has no price history.
function parsePriceChart(json) {
  const market = (json && json.market_data) || {};
  const prices = ((market.sparkline_7d || {}).price || [])
    .map(Number)
    .filter(function (p) { return p > 0 && Number.isFinite(p); })
    .map(function (p) { return Number(p.toPrecision(6)); });
  if (prices.length < 2) return null;
  const current = Number((market.current_price || {}).usd);
  if (current > 0) prices.push(current);
  const last = prices[prices.length - 1];
  return {
    prices: prices,
    price: last,
    change: (last / prices[0] - 1) * 100,
    updatedAt: Date.parse(market.last_updated || json.last_updated) || Date.now(),
  };
}

function formatChange(pct) {
  const x = Math.abs(pct) >= 100 ? Math.round(pct) : Math.round(pct * 10) / 10;
  return (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x) + '%';
}

function svgElement(name, attributes) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name);
  Object.keys(attributes).forEach(function (k) { el.setAttribute(k, attributes[k]); });
  return el;
}

function chartSpan(className, text) {
  const s = document.createElement('span');
  s.className = className;
  s.textContent = text;
  return s;
}

// The card's coloured row: price, change, and the week's range.
function fillPriceHead(row, chart) {
  row.appendChild(chartSpan('dthelper-figure dthelper-chart-price', ''));
  row.appendChild(chartSpan('dthelper-chart-change' + (chart.change < 0 ? ' dthelper-sells' : ' dthelper-buys'), formatChange(chart.change)));
  row.appendChild(chartSpan('dthelper-chart-note', ''));
  row.appendChild(chartSpan('dthelper-chart-range',
    'Low ' + formatPrice(Math.min.apply(null, chart.prices)) + '\u2002High ' + formatPrice(Math.max.apply(null, chart.prices))));
  showChartPoint(row, chart.price, '7 days');
}

function showChartPoint(card, price, note) {
  card.querySelector('.dthelper-chart-price').textContent = formatPrice(price);
  card.querySelector('.dthelper-chart-note').textContent = note;
}

// Empty until drawPriceChart, which needs the card's width.
function createChartPlot() {
  const plot = document.createElement('div');
  plot.className = 'dthelper-chart-plot';
  return plot;
}

// Pointing at the line shows that moment's price in the card's coloured row.
function drawPriceChart(card, chart, height) {
  const plot = card.querySelector('.dthelper-chart-plot');
  const width = plot.clientWidth;
  const prices = chart.prices;
  const min = Math.min.apply(null, prices);
  const max = Math.max.apply(null, prices);
  const x = function (i) { return (i / (prices.length - 1)) * (width - CHART_PAD); };
  const y = function (p) { return max === min ? height / 2 : CHART_PAD + ((max - p) / (max - min)) * (height - 2 * CHART_PAD); };
  const line = 'M' + prices.map(function (p, i) { return x(i).toFixed(1) + ' ' + y(p).toFixed(1); }).join('L');
  const last = prices.length - 1;

  const svg = svgElement('svg', {
    class: chart.change < 0 ? 'dthelper-chart--down' : 'dthelper-chart--up',
    width: width, height: height, role: 'img',
    'aria-label': 'Price over 7 days, now ' + formatPrice(chart.price) + ', ' + formatChange(chart.change),
  });
  svg.appendChild(svgElement('path', { class: 'dthelper-chart-area', d: line + 'V' + height + 'H0Z' }));
  // Where the week started, to read the change against.
  svg.appendChild(svgElement('line', { class: 'dthelper-chart-base', x1: 0, x2: width, y1: y(prices[0]), y2: y(prices[0]) }));
  svg.appendChild(svgElement('path', { class: 'dthelper-chart-line', d: line }));
  const cursor = svgElement('line', { class: 'dthelper-chart-cursor', y1: 0, y2: height, visibility: 'hidden' });
  const dot = svgElement('circle', { class: 'dthelper-chart-dot', r: 4 });
  svg.appendChild(cursor);
  svg.appendChild(dot);
  plot.replaceChildren(svg);

  function moveTo(i) {
    dot.setAttribute('cx', x(i));
    dot.setAttribute('cy', y(prices[i]));
    cursor.setAttribute('x1', x(i));
    cursor.setAttribute('x2', x(i));
  }
  moveTo(last);
  svg.addEventListener('pointermove', function (e) {
    const ratio = (e.clientX - svg.getBoundingClientRect().left) / (width - CHART_PAD);
    const i = Math.round(Math.min(Math.max(ratio, 0), 1) * last);
    moveTo(i);
    cursor.setAttribute('visibility', 'visible');
    // CoinGecko gives no time per price, only evenly spaced ones: to the hour is as exact as it gets.
    const at = new Date(chart.updatedAt - CHART_SPAN_MS * (1 - i / last));
    showChartPoint(card, prices[i], at.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric' }));
  });
  svg.addEventListener('pointerleave', function () {
    cursor.setAttribute('visibility', 'hidden');
    moveTo(last);
    showChartPoint(card, chart.price, '7 days');
  });
}
