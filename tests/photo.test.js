import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, Script } from 'node:vm';

const idPhotoSource = readFileSync(new URL('../id-photo.js', import.meta.url), 'utf8');
const toolsSource = readFileSync(new URL('../customer-tools.js', import.meta.url), 'utf8');
const appSource = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

const idPhoto = new Script(`${idPhotoSource}\nidPhoto`).runInContext(createContext({ Uint8Array, Uint8ClampedArray }));
const { stem } = new Script(`${idPhotoSource}\n${toolsSource}\n({ stem })`).runInContext(createContext({ Uint8Array }));
const {
  sizes, computeCrop, cropPosition, dragCrop, zoomCrop, cropDpi, refineAlpha, refineAlphaChannel,
  maskCoverage, faceGeometry, fitCropToFace, reviewFaces, fitWarnings, packages, packagesFor,
  layoutSheet, applyJfifDpi, sizeBySlug,
} = idPhoto;

// Values built inside the vm context have that context's prototypes; compare as plain data.
const plain = value => JSON.parse(JSON.stringify(value));
const close = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);

// A face detection as MediaPipe returns it: pixel bounding box, normalized keypoints
// (right eye, left eye, nose tip, mouth, right ear, left ear).
function detection({ width, height, eyeX, eyeY, eyeGap = 120, eyeToMouth = 100, tiltY = 0, box = 260 }) {
  const point = (x, y) => ({ x: x / width, y: y / height });
  return {
    boundingBox: { originX: eyeX - box / 2, originY: eyeY - box * 0.4, width: box, height: box, angle: 0 },
    keypoints: [
      point(eyeX - eyeGap / 2, eyeY - tiltY / 2), point(eyeX + eyeGap / 2, eyeY + tiltY / 2),
      point(eyeX, eyeY + eyeToMouth * 0.6), point(eyeX, eyeY + eyeToMouth),
      point(eyeX - eyeGap, eyeY), point(eyeX + eyeGap, eyeY),
    ],
    categories: [{ score: 0.95 }],
  };
}

test('the page loads id-photo.js before customer-tools.js as classic deferred scripts', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const idPhotoTag = html.indexOf('<script defer src="id-photo.js"></script>');
  const toolsTag = html.indexOf('<script defer src="customer-tools.js"></script>');
  assert.ok(idPhotoTag > 0 && toolsTag > idPhotoTag);
});

test('customer tools register their handlers when index.html is opened directly', () => {
  const elements = new Map();
  const getElementById = id => {
    if (!elements.has(id)) {
      elements.set(id, {
        value: '',
        listeners: {},
        addEventListener(type, listener) { this.listeners[type] = listener; },
        click() { this.clicked = true; },
        removeAttribute() {},
      });
    }
    return elements.get(id);
  };
  new Script(`${idPhotoSource}\n${toolsSource}`).runInContext(createContext({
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

  // The size and print-sheet dropdowns are filled from id-photo.js.
  assert.equal((getElementById('photo-size').innerHTML.match(/<option/g) || []).length, sizes.length);
  assert.match(getElementById('photo-package').innerHTML, /Package 2 — 4 pcs \(2" × 2"\)/);
  assert.doesNotMatch(getElementById('photo-package').innerHTML, /Passport/);
});

test('stem strips the file extension and falls back for empty names', () => {
  assert.equal(stem({ name: 'photo.jpg' }), 'photo');
  assert.equal(stem({ name: 'a.b.c' }), 'a.b');
  assert.equal(stem({ name: 'noext' }), 'noext');
  assert.equal(stem({ name: '' }), 'inkweld');
});

test('sizes cover the standard Philippine sizes, each with a face guide', () => {
  assert.deepEqual(plain(sizes.map(size => size.slug)), ['1x1', '2x2', '3x3', 'passport']);
  const passport = sizeBySlug('passport');
  close(passport.width, 3.5 / 2.54);
  close(passport.height, 4.5 / 2.54);
  close(passport.guide.head[0], 32 / 45);
  close(passport.guide.head[1], 36 / 45);
  for (const size of sizes) {
    const [min, max] = size.guide.head;
    assert.ok(min < max && size.guide.crown + max < 1, `${size.slug} guide must fit inside the photo`);
  }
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
  close(crop.boxW / crop.boxH, 3.5 / 4.5);
});

test('computeCrop zoom shrinks the crop box to magnify', () => {
  const base = computeCrop({ sourceWidth: 1800, sourceHeight: 1800, width: 2, height: 2, zoom: 1 });
  const zoomed = computeCrop({ sourceWidth: 1800, sourceHeight: 1800, width: 2, height: 2, zoom: 2 });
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

test('cropPosition inverts computeCrop and clamps to the allowed range', () => {
  const options = { sourceWidth: 2400, sourceHeight: 3000, width: 2, height: 2, zoom: 1.7 };
  for (const [x, y] of [[0, 0], [25, 80], [50, 50], [100, 100]]) {
    const crop = computeCrop({ ...options, x, y });
    const position = cropPosition({ ...options, left: crop.left, top: crop.top });
    close(position.x, x);
    close(position.y, y);
  }
  assert.deepEqual(plain(cropPosition({ ...options, left: -5000, top: 99999 })), { x: 0, y: 100 });
  // No horizontal slack (square crop of a square photo): stay centred.
  assert.equal(cropPosition({ sourceWidth: 900, sourceHeight: 900, width: 1, height: 1, left: 0, top: 0 }).x, 50);
});

test('dragCrop moves the photo with the pointer', () => {
  const params = { sourceWidth: 3000, sourceHeight: 3000, width: 2, height: 2, zoom: 2, x: 50, y: 50 };
  const before = computeCrop(params);
  const moved = dragCrop(params, 24, -12, 240);
  const after = computeCrop({ ...params, ...moved });
  // 240 CSS px shows a 1500 px crop box, so 1 CSS px = 6.25 source px.
  close(after.left, before.left - 24 * 6.25);
  close(after.top, before.top + 12 * 6.25);
});

test('zoomCrop keeps the centre of the crop and clamps zoom to 1–3', () => {
  const params = { sourceWidth: 3000, sourceHeight: 2400, width: 2, height: 2, zoom: 1.2, x: 30, y: 60 };
  const before = computeCrop(params);
  const next = zoomCrop(params, 2);
  const after = computeCrop({ ...params, ...next });
  close(after.left + after.boxW / 2, before.left + before.boxW / 2);
  close(after.top + after.boxH / 2, before.top + before.boxH / 2);
  assert.equal(zoomCrop(params, 9).zoom, 3);
  assert.equal(zoomCrop(params, 0.2).zoom, 1);
});

test('cropDpi reports source pixels per printed inch', () => {
  const size = sizeBySlug('2x2');
  assert.equal(cropDpi(computeCrop({ sourceWidth: 1200, sourceHeight: 1600, ...size, width: 2, height: 2 }), size), 600);
  assert.equal(cropDpi(computeCrop({ sourceWidth: 1200, sourceHeight: 1600, width: 2, height: 2, zoom: 3 }), size), 200);
});

test('refineAlpha removes faint background and keeps the person solid', () => {
  assert.equal(refineAlpha(0), 0);
  assert.equal(refineAlpha(0.25), 0);
  close(refineAlpha(0.5), 0.5);
  assert.equal(refineAlpha(0.8), 1);
  assert.ok(refineAlpha(0.4) < refineAlpha(0.6));
  const pixels = new Uint8ClampedArray([9, 9, 9, 50, 9, 9, 9, 128, 9, 9, 9, 230]);
  refineAlphaChannel(pixels);
  assert.deepEqual([...pixels.slice(0, 3)], [9, 9, 9]); // colour is untouched
  assert.equal(pixels[3], 0);
  assert.ok(pixels[7] > 120 && pixels[7] < 136);
  assert.equal(pixels[11], 255);
});

test('maskCoverage measures how much of the photo is the person', () => {
  assert.equal(maskCoverage(new Float32Array([0, 0.1, 0.6, 0.9])), 0.5);
  assert.equal(maskCoverage(new Float32Array(16)), 0);
  assert.equal(maskCoverage(new Float32Array()), 0);
});

test('faceGeometry estimates the head from eye and mouth keypoints', () => {
  const face = faceGeometry(detection({ width: 2000, height: 3000, eyeX: 1000, eyeY: 1200 }), 2000, 3000);
  close(face.centerX, 1000, 1e-6);
  close(face.eyeY, 1200, 1e-6);
  close(face.headHeight, 320, 1e-6);
  close(face.crown, 1040, 1e-6);
  close(face.chin, 1360, 1e-6);
  close(face.tilt, 0, 1e-6);
  const tilted = faceGeometry(detection({ width: 2000, height: 3000, eyeX: 1000, eyeY: 1200, tiltY: 40 }), 2000, 3000);
  assert.ok(Math.abs(tilted.tilt) > 15);
  // Falls back to the bounding box when keypoints are missing.
  const boxOnly = faceGeometry({ boundingBox: { originX: 100, originY: 100, width: 200, height: 200 }, keypoints: [] }, 1000, 1000);
  close(boxOnly.centerX, 200);
  assert.equal(faceGeometry({ keypoints: [] }, 1000, 1000), null);
});

test('fitCropToFace places the head inside the guide for square and passport sizes', () => {
  const width = 2400;
  const height = 3200;
  const face = faceGeometry(detection({ width, height, eyeX: 1300, eyeY: 1400, eyeToMouth: 300 }), width, height);
  for (const size of [sizeBySlug('2x2'), sizeBySlug('passport')]) {
    const fit = fitCropToFace({ sourceWidth: width, sourceHeight: height, size, face });
    const crop = computeCrop({ sourceWidth: width, sourceHeight: height, width: size.width, height: size.height, ...fit });
    const [min, max] = size.guide.head;
    close(fit.headFraction, (min + max) / 2, 1e-6);
    close((face.crown - crop.top) / crop.boxH, size.guide.crown, 1e-6);
    close(crop.left + crop.boxW / 2, face.centerX, 1e-6);
    assert.deepEqual(plain(fitWarnings(fit, size)), []);
  }
});

test('fitCropToFace reports faces that are too close or too small for the zoom range', () => {
  const size = sizeBySlug('2x2');
  const near = faceGeometry(detection({ width: 1000, height: 1000, eyeX: 500, eyeY: 500, eyeToMouth: 300 }), 1000, 1000);
  const tooClose = fitCropToFace({ sourceWidth: 1000, sourceHeight: 1000, size, face: near });
  assert.equal(tooClose.zoom, 1);
  assert.match(fitWarnings(tooClose, size)[0], /too close/);
  const far = faceGeometry(detection({ width: 3000, height: 3000, eyeX: 1500, eyeY: 1500, eyeToMouth: 40 }), 3000, 3000);
  const tooSmall = fitCropToFace({ sourceWidth: 3000, sourceHeight: 3000, size, face: far });
  assert.equal(tooSmall.zoom, 3);
  assert.match(fitWarnings(tooSmall, size)[0], /small/);
});

test('reviewFaces picks the largest face and warns about missing, extra or tilted faces', () => {
  const main = detection({ width: 2000, height: 2000, eyeX: 1000, eyeY: 900, box: 500 });
  const poster = detection({ width: 2000, height: 2000, eyeX: 300, eyeY: 300, box: 80 });
  const second = detection({ width: 2000, height: 2000, eyeX: 1600, eyeY: 900, box: 400 });

  const single = reviewFaces([poster, main], 2000, 2000);
  assert.equal(single.faceCount, 1);
  close(single.face.centerX, 1000);
  assert.deepEqual(plain(single.warnings), []);

  assert.match(reviewFaces([main, second], 2000, 2000).warnings[0], /found 2 faces/);
  assert.match(reviewFaces([], 2000, 2000).warnings[0], /couldn’t find a face/);
  assert.match(reviewFaces(null, 2000, 2000).warnings[0], /unavailable/);
  const tilted = detection({ width: 2000, height: 2000, eyeX: 1000, eyeY: 900, tiltY: 50 });
  assert.match(reviewFaces([tilted], 2000, 2000).warnings[0], /tilted/);
});

test('print-sheet packages match the Rush ID packages in the price list', () => {
  const { services } = new Script(`${appSource}\n({ services })`).runInContext(createContext({ console }));
  const rushId = services.find(service => service.id === 'rush-id');
  assert.deepEqual(plain(packages.map(entry => [entry.name, entry.detail])), plain(rushId.labels));
  const count = entry => entry.items.reduce((sum, [, pieces]) => sum + pieces, 0);
  assert.deepEqual(plain(packages.map(count)), [8, 4, 4, 6, 12, 6]);
});

test('packagesFor offers only packages with the same photo shape', () => {
  assert.deepEqual(plain(packagesFor(sizeBySlug('2x2')).map(entry => entry.id)), ['package-1', 'package-2', 'package-4', 'package-5']);
  assert.deepEqual(plain(packagesFor(sizeBySlug('1x1')).map(entry => entry.id)), ['package-1', 'package-2', 'package-4', 'package-5']);
  assert.deepEqual(plain(packagesFor(sizeBySlug('passport')).map(entry => entry.id)), ['package-3', 'package-6']);
});

test('layoutSheet puts every package on the smallest paper, inside the margins, without overlaps', () => {
  const expectedPaper = { 'package-1': '4R', 'package-2': '5R', 'package-3': '4R', 'package-4': '5R', 'package-5': '5R', 'package-6': '4R' };
  for (const entry of packages) {
    const layout = layoutSheet(entry);
    assert.equal(layout.paper.name, expectedPaper[entry.id], entry.id);
    assert.equal(layout.width, layout.paper.width, `${entry.id} should be portrait`);
    for (const [slug, pieces] of entry.items) {
      assert.equal(layout.placements.filter(placement => placement.slug === slug).length, pieces);
    }
    for (const [index, a] of layout.placements.entries()) {
      assert.ok(a.x >= 0.1 - 1e-9 && a.y >= 0.1 - 1e-9, `${entry.id} margin`);
      assert.ok(a.x + a.width <= layout.width - 0.1 + 1e-9 && a.y + a.height <= layout.height - 0.1 + 1e-9, `${entry.id} margin`);
      for (const b of layout.placements.slice(index + 1)) {
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
        assert.ok(apart, `${entry.id} photos overlap`);
      }
    }
  }
});

test('layoutSheet returns null when a package cannot fit on any paper', () => {
  assert.equal(layoutSheet({ items: [['3x3', 200]] }), null);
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
  assert.equal(out[10], 0); // "JFIF\0" terminator
  assert.equal(out[13], 2); // units = dots per inch
  assert.equal(out[15], 44); // Xdensity -> 300
  assert.equal(out[17], 44); // Ydensity -> 300
});

test('applyJfifDpi does not mutate its input', () => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x04, 0x00, 0x00]);
  const snapshot = Array.from(bytes);
  applyJfifDpi(bytes);
  assert.deepEqual(Array.from(bytes), snapshot);
});
