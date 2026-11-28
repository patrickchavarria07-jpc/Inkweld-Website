import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  services, escapeHtml, renderTable, renderProducts, priceFor, estimateTotal, formatPeso,
} from '../app.js';

test('escapeHtml escapes HTML-significant characters', () => {
  assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
});

test('price data rows match their labels for every priced service', () => {
  for (const service of services) {
    if (service.products) continue;
    assert.equal(service.labels.length, service.prices.length, `${service.id} labels/prices length mismatch`);
    for (const row of service.prices) {
      assert.ok(Array.isArray(row), `${service.id} price row must be an array`);
    }
  }
});

test('priceFor returns the correct unit price', () => {
  const document = services.find(service => service.id === 'document');
  assert.equal(priceFor(document, 0, 0), 4);  // Black & White / Text Only / Short
  assert.equal(priceFor(document, 5, 2), 15); // Full Image / Colored / Long
});

test('estimateTotal multiplies the unit price by quantity', () => {
  const document = services.find(service => service.id === 'document');
  assert.equal(estimateTotal({ service: document, rowIndex: 0, columnIndex: 0, quantity: 10 }), 40);
});

test('estimateTotal adds ₱1 per copy for back-to-back on document/photocopy only', () => {
  const document = services.find(service => service.id === 'document');
  assert.equal(
    estimateTotal({ service: document, rowIndex: 0, columnIndex: 0, quantity: 5, backToBack: true }),
    25,
  );
  const photo = services.find(service => service.id === 'photo');
  assert.equal(estimateTotal({ service: photo, rowIndex: 0, quantity: 5, backToBack: true }), 25);
});

test('estimateTotal returns null for custom products', () => {
  const custom = services.find(service => service.id === 'custom');
  assert.equal(estimateTotal({ service: custom, quantity: 1 }), null);
});

test('estimateTotal clamps quantity to at least one copy', () => {
  const photo = services.find(service => service.id === 'photo');
  assert.equal(estimateTotal({ service: photo, rowIndex: 0, quantity: 0 }), 5);
});

test('renderTable renders one row per label and escapes the data', () => {
  const document = services.find(service => service.id === 'document');
  const html = renderTable({ ...document, id: 'document' });
  assert.match(html, /<tr><th scope="row">Black &amp; White/);
  assert.match(html, /<td>₱4<\/td>/);
});

test('renderTable handles a missing price row without throwing', () => {
  const html = renderTable({ columns: ['A', 'B'], labels: [['x', 'detail']], prices: [], id: 'x' });
  assert.match(html, /<th scope="row">x/);
});

test('renderProducts escapes product names', () => {
  const html = renderProducts(['<b>x</b>']);
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
});

test('formatPeso adds a thousands separator', () => {
  assert.equal(formatPeso(1250), '₱1,250');
});
