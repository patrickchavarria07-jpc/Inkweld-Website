import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createContext, Script } from 'node:vm';

const pricingSource = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const context = createContext({ console });
const {
  services, escapeHtml, renderTable, renderProducts, priceFor, estimateTotal, formatPeso,
} = new Script(`${pricingSource}
  ({ services, escapeHtml, renderTable, renderProducts, priceFor, estimateTotal, formatPeso })
`).runInContext(context);

test('pricing loads as a classic deferred script when index.html is opened directly', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<script defer src="app\.js"><\/script>/);
});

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

test('document and photocopy rows carry example images that exist on disk', () => {
  for (const id of ['document', 'photocopy']) {
    const service = services.find(service => service.id === id);
    for (const [label, , image] of service.labels) {
      assert.ok(image, `${id} row "${label}" is missing its example image`);
      assert.ok(existsSync(fileURLToPath(new URL(`../${image}`, import.meta.url))), `${image} does not exist`);
    }
  }
});

test('service header example images exist on disk', () => {
  for (const service of services) {
    if (!service.image) continue;
    assert.ok(existsSync(fileURLToPath(new URL(`../${service.image}`, import.meta.url))), `${service.image} does not exist`);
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
  assert.match(html, /<tr><th scope="row" class="has-thumb">Black &amp; White/);
  assert.match(html, /<td>₱4<\/td>/);
  assert.match(html, /<img class="row-thumb" src="assets\/services\/bw-text\.webp" alt=""/);
});

test('renderTable omits the thumbnail when a row has no example image', () => {
  const html = renderTable({ columns: ['A', 'B'], labels: [['x', 'detail']], prices: [[1]], id: 'x' });
  assert.match(html, /<tr><th scope="row">x/);
  assert.doesNotMatch(html, /row-thumb/);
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

test('the estimator adds document prints and a 2×2 Rush ID package to one total', () => {
  const elements = new Map();
  function get(id) {
    if (!elements.has(id)) elements.set(id, {
      value: '0', events: {}, focus() {},
      addEventListener(type, listener) { this.events[type] = listener; },
      querySelectorAll: () => [], querySelector: () => null,
    });
    return elements.get(id);
  }
  const service = get('est-service');
  service.value = 'document';
  get('est-qty').value = '3';
  new Script(pricingSource).runInContext(createContext({
    console,
    document: {
      querySelector: get,
      getElementById: id => id === 'est-type' && service.value === 'rush-id' ? null : get(id),
    },
  }));

  get('est-size').value = '1';
  get('est-back').checked = true;
  get('est-add').events.click();
  service.value = 'rush-id';
  service.events.change();
  get('est-size').value = '1';
  get('est-qty').value = '1';
  get('est-add').events.click();

  const list = get('est-items');
  assert.match(list.innerHTML, /Document Printing[\s\S]*A4 · Back-to-back · Qty 3/);
  assert.match(list.innerHTML, /Rush ID[\s\S]*Package 2/);
  assert.equal(get('est-total').textContent, '₱68');
  const remove = { target: { closest: () => ({ dataset: { index: '0' } }) } };
  list.events.click(remove);
  assert.equal(get('est-total').textContent, '₱50');
  list.events.click(remove);
  assert.equal(get('est-total').textContent, '₱0');
  assert.equal(get('est-empty').hidden, false);
});
