import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, Script } from 'node:vm';

const toolsSource = readFileSync(new URL('../customer-tools.js', import.meta.url), 'utf8');
const { stem, computeCrop, applyJfifDpi, idPhotoSizes } = new Script(`${toolsSource}
  ({ stem, computeCrop, applyJfifDpi, idPhotoSizes })
`).runInContext(createContext({ Uint8Array }));

test('customer tools register their handlers when index.html is opened directly', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<script defer src="customer-tools\.js"><\/script>/);

  const elements = new Map();
  const getElementById = id => {
    if (!elements.has(id)) {
      elements.set(id, {
        listeners: {},
        addEventListener(type, listener) { this.listeners[type] = listener; },
        click() { this.clicked = true; },
        removeAttribute() {},
      });
    }
    return elements.get(id);
  };
  new Script(toolsSource).runInContext(createContext({
    document: { getElementById },
    window: { addEventListener() {} },
  }));

  getElementById('photo-choose').listeners.click();
  assert.equal(getElementById('photo-file').clicked, true);

  let prevented = false;
  getElementById('photo-drop').listeners.drop({
    preventDefault() { prevented = true; },
    dataTransfer: { files: [] },
  });
  assert.equal(prevented, true);
});

test('stem strips the file extension and falls back for empty names', () => {
  assert.equal(stem({ name: 'photo.jpg' }), 'photo');
  assert.equal(stem({ name: 'a.b.c' }), 'a.b');
  assert.equal(stem({ name: 'noext' }), 'noext');
  assert.equal(stem({ name: '' }), 'inkweld');
});

test('idPhotoSizes covers the standard Philippine sizes', () => {
  assert.equal(idPhotoSizes.length, 4);
  const passport = idPhotoSizes.find(size => size.slug === 'passport');
  assert.ok(Math.abs(passport.width - 3.5 / 2.54) < 1e-9);
  assert.ok(Math.abs(passport.height - 4.5 / 2.54) < 1e-9);
});

test('computeCrop produces the correct square output at 300 dpi', () => {
  const crop = computeCrop({ sourceWidth: 1800, sourceHeight: 1200, width: 2, height: 2, dpi: 300 });
  assert.equal(crop.outW, 600);
  assert.equal(crop.outH, 600);
  assert.ok(crop.boxW <= 1800 && crop.boxH <= 1200);
});

test('computeCrop produces passport output (413 × 531) with a rectangular aspect', () => {
  const crop = computeCrop({ sourceWidth: 1800, sourceHeight: 1200, width: 3.5 / 2.54, height: 4.5 / 2.54, dpi: 300 });
  assert.equal(crop.outW, 413);
  assert.equal(crop.outH, 531);
  assert.ok(Math.abs(crop.boxW / crop.boxH - ((3.5 / 2.54) / (4.5 / 2.54))) < 1e-9);
});

test('computeCrop zoom shrinks the crop box to magnify', () => {
  const base = computeCrop({ sourceWidth: 1800, sourceHeight: 1800, width: 2, height: 2, dpi: 300, zoom: 1 });
  const zoomed = computeCrop({ sourceWidth: 1800, sourceHeight: 1800, width: 2, height: 2, dpi: 300, zoom: 2 });
  assert.ok(zoomed.boxW < base.boxW);
});

test('vertical crop can move at default zoom when the crop spans the photo height', () => {
  const options = { sourceWidth: 1800, sourceHeight: 1200, width: 2, height: 2 };
  assert.equal(computeCrop({ ...options, y: 0 }).top, -180);
  assert.equal(computeCrop(options).top, 0);
  assert.equal(computeCrop({ ...options, y: 100 }).top, 180);
});

test('vertical crop uses the available image when there is room to move', () => {
  const options = { sourceWidth: 1200, sourceHeight: 1800, width: 2, height: 2 };
  assert.equal(computeCrop({ ...options, y: 0 }).top, 0);
  assert.equal(computeCrop(options).top, 300);
  assert.equal(computeCrop({ ...options, y: 100 }).top, 600);
});

test('applyJfifDpi updates an existing JFIF header to 300 dpi', () => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 74, 70, 73, 70, 0, 1, 1, 1, 72, 0, 72, 0, 0, 0]);
  const out = applyJfifDpi(bytes);
  assert.equal(out[13], 2); // units = dots per inch
  assert.equal(out[14], 1); // Xdensity high
  assert.equal(out[15], 44); // Xdensity low -> 300
  assert.equal(out[16], 1); // Ydensity high
  assert.equal(out[17], 44); // Ydensity low -> 300
  assert.equal(out.length, bytes.length);
});

test('applyJfifDpi inserts a JFIF header when absent', () => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x04, 0x00, 0x00]);
  const out = applyJfifDpi(bytes);
  assert.equal(out.length, bytes.length + 18);
  assert.equal(out[2], 0xff); // APP0 marker
  assert.equal(out[3], 0xe0);
  assert.equal(out[10], 0);  // "JFIF\0" terminator
  assert.equal(out[13], 2);  // units = dots per inch
  assert.equal(out[15], 44); // Xdensity -> 300
  assert.equal(out[17], 44); // Ydensity -> 300
});

test('applyJfifDpi does not mutate its input', () => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x04, 0x00, 0x00]);
  const snapshot = Array.from(bytes);
  applyJfifDpi(bytes);
  assert.deepEqual(Array.from(bytes), snapshot);
});
