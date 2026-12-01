// Pure ID-photo logic (no DOM): photo sizes, crop math, mask clean-up, face
// fitting, print-sheet layout and JPEG DPI tagging. Loaded as a classic script
// before customer-tools.js, and by the Node tests.
const idPhoto = (() => {
  const dpi = 300;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  // Face guides. `head` is the chin-to-crown height as a fraction of the photo
  // height [min, max]; `crown` is where the top of the head sits, measured from
  // the top of the photo. Square sizes follow the common 2 × 2 rule (head 1 to
  // 1⅜ inches); passport follows ICAO 9303 (head 32–36 mm of 45 mm).
  // These are approximate guides — offices may have their own requirements.
  const squareGuide = { head: [0.5, 0.69], crown: 0.12 };
  const sizes = [
    { name: '1 × 1 inch', slug: '1x1', width: 1, height: 1, guide: squareGuide },
    { name: '2 × 2 inches', slug: '2x2', width: 2, height: 2, guide: squareGuide },
    { name: '3 × 3 inches', slug: '3x3', width: 3, height: 3, guide: squareGuide },
    {
      name: 'Passport (3.5 × 4.5 cm)', slug: 'passport', width: 3.5 / 2.54, height: 4.5 / 2.54,
      guide: { head: [32 / 45, 36 / 45], crown: 0.08 },
    },
  ];
  const sizeBySlug = slug => sizes.find(size => size.slug === slug);

  // Photo papers the studio prints on, smallest first.
  const papers = [
    { name: '4R', width: 4, height: 6 },
    { name: '5R', width: 5, height: 7 },
    { name: 'A4', width: 8.27, height: 11.69 },
  ];

  // Mirrors the Rush ID packages in app.js (a test keeps the two in sync).
  const packages = [
    { id: 'package-1', name: 'Package 1', detail: '8 pcs (1" × 1")', items: [['1x1', 8]] },
    { id: 'package-2', name: 'Package 2', detail: '4 pcs (2" × 2")', items: [['2x2', 4]] },
    { id: 'package-3', name: 'Package 3', detail: '4 pcs Passport Size', items: [['passport', 4]] },
    { id: 'package-4', name: 'Package 4', detail: '6 pcs (2" × 2")', items: [['2x2', 6]] },
    { id: 'package-5', name: 'Package 5', detail: '4 pcs (2" × 2"), 8 pcs (1" × 1")', items: [['2x2', 4], ['1x1', 8]] },
    { id: 'package-6', name: 'Package 6', detail: '6 pcs Passport Size', items: [['passport', 6]] },
  ];

  // Returns the crop rectangle (in source pixels) and output pixel size for a
  // target physical photo size. Handles both square and rectangular (passport)
  // sizes. `x`/`y` are 0-100 position percentages; `zoom` > 1 magnifies.
  function computeCrop({
    sourceWidth, sourceHeight, width, height, dpi: outputDpi = dpi, zoom = 1, x = 50, y = 50,
  }) {
    const ratio = width / height;
    const scale = 1 / zoom;
    // Largest box with the target aspect ratio that still fits the source.
    const boxH = Math.min(sourceHeight, sourceWidth / ratio) * scale;
    const boxW = boxH * ratio;
    const verticalSlack = sourceHeight - boxH;
    // Keep vertical positioning available even when the crop spans the full height.
    const verticalTravel = Math.max(verticalSlack, boxH * 0.3);
    return {
      left: (sourceWidth - boxW) * x / 100,
      top: verticalSlack / 2 + verticalTravel * (y / 100 - 0.5),
      boxW,
      boxH,
      outW: Math.round(width * outputDpi),
      outH: Math.round(height * outputDpi),
    };
  }

  // Inverse of computeCrop: the x/y percentages that place the crop box's
  // top-left corner at (left, top), clamped to the allowed range.
  function cropPosition({ sourceWidth, sourceHeight, width, height, zoom = 1, left, top }) {
    const { boxW, boxH } = computeCrop({ sourceWidth, sourceHeight, width, height, zoom });
    const horizontalSlack = sourceWidth - boxW;
    const verticalSlack = sourceHeight - boxH;
    const verticalTravel = Math.max(verticalSlack, boxH * 0.3);
    const x = horizontalSlack > 0.5 ? left / horizontalSlack * 100 : 50;
    const y = ((top - verticalSlack / 2) / verticalTravel + 0.5) * 100;
    return { x: clamp(x, 0, 100), y: clamp(y, 0, 100) };
  }

  // Move the photo under the crop by a pointer drag of (dx, dy) CSS pixels on a
  // preview that is `displayWidth` CSS pixels wide. Dragging right moves the
  // photo right, so the crop box moves left.
  function dragCrop(params, dx, dy, displayWidth) {
    const crop = computeCrop(params);
    const sourcePerCss = crop.boxW / Math.max(1, displayWidth);
    return cropPosition({ ...params, left: crop.left - dx * sourcePerCss, top: crop.top - dy * sourcePerCss });
  }

  // Change the zoom while keeping the centre of the crop where it was.
  function zoomCrop(params, zoom) {
    const nextZoom = clamp(zoom, 1, 3);
    const crop = computeCrop(params);
    const centerX = crop.left + crop.boxW / 2;
    const centerY = crop.top + crop.boxH / 2;
    const next = computeCrop({ ...params, zoom: nextZoom });
    return {
      zoom: nextZoom,
      ...cropPosition({ ...params, zoom: nextZoom, left: centerX - next.boxW / 2, top: centerY - next.boxH / 2 }),
    };
  }

  // Effective print resolution of a crop: source pixels per printed inch.
  const cropDpi = (crop, size) => crop.boxW / size.width;

  // Turn a soft person probability (0–1) into a cleaner alpha (0–1): below
  // `low` is background, above `high` is fully kept, smooth in between. This
  // removes the faint "ghost" of the old background and narrows edge halos.
  function refineAlpha(value, low = 0.3, high = 0.7) {
    const t = clamp((value - low) / (high - low), 0, 1);
    return t * t * (3 - 2 * t);
  }

  // ---------------------------------------------------------------------------
  // Background removal. The selfie model only sees a 256 × 256 copy of the
  // photo, so its mask is soft and blocky and can include stray patches of the
  // room. The steps below clean it up using the photo itself. All work on
  // single-channel Float32Arrays (0–1) and RGBA Uint8 pixel data.

  // Resize a single-channel image with bilinear sampling (pixel centres aligned).
  function resizeChannel(src, sw, sh, dw, dh) {
    const out = new Float32Array(dw * dh);
    const sx = sw / dw;
    const sy = sh / dh;
    for (let y = 0; y < dh; y++) {
      const fy = clamp((y + 0.5) * sy - 0.5, 0, sh - 1);
      const y0 = Math.floor(fy);
      const y1 = Math.min(sh - 1, y0 + 1);
      const wy = fy - y0;
      for (let x = 0; x < dw; x++) {
        const fx = clamp((x + 0.5) * sx - 0.5, 0, sw - 1);
        const x0 = Math.floor(fx);
        const x1 = Math.min(sw - 1, x0 + 1);
        const wx = fx - x0;
        const top = src[y0 * sw + x0] * (1 - wx) + src[y0 * sw + x1] * wx;
        const bottom = src[y1 * sw + x0] * (1 - wx) + src[y1 * sw + x1] * wx;
        out[y * dw + x] = top * (1 - wy) + bottom * wy;
      }
    }
    return out;
  }

  // Mean over a (2r + 1)² window, clipped at the borders. Separable running
  // sums, so the cost does not depend on r.
  function boxFilter(src, w, h, r, out = new Float32Array(src.length), tmp = new Float32Array(src.length)) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      for (let x = 0; x < Math.min(r, w - 1) + 1; x++) sum += src[row + x];
      for (let x = 0; x < w; x++) {
        const lo = Math.max(0, x - r);
        const hi = Math.min(w - 1, x + r);
        tmp[row + x] = sum / (hi - lo + 1);
        if (x + r + 1 < w) sum += src[row + x + r + 1];
        if (x - r >= 0) sum -= src[row + x - r];
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let y = 0; y < Math.min(r, h - 1) + 1; y++) sum += tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        const lo = Math.max(0, y - r);
        const hi = Math.min(h - 1, y + r);
        out[y * w + x] = sum / (hi - lo + 1);
        if (y + r + 1 < h) sum += tmp[(y + r + 1) * w + x];
        if (y - r >= 0) sum -= tmp[(y - r) * w + x];
      }
    }
    return out;
  }

  // Keep only the person: the connected region of the mask under `seed` (the
  // face centre, in mask pixels) or else the largest region, plus any region at
  // least a quarter of its size. Stray patches of the room are removed. The kept
  // area is grown by `grow` pixels so its soft edges survive.
  function keepMainPerson(mask, w, h, seed = null, grow = 2) {
    const labels = new Int32Array(w * h);
    const sizes = [0];
    const stack = new Int32Array(w * h);
    for (let start = 0; start < w * h; start++) {
      if (labels[start] || mask[start] < 0.5) continue;
      const label = sizes.length;
      let size = 0;
      let top = 0;
      stack[top++] = start;
      labels[start] = label;
      while (top) {
        const index = stack[--top];
        size++;
        const x = index % w;
        for (const next of [index - w, index + w, x > 0 ? index - 1 : -1, x < w - 1 ? index + 1 : -1]) {
          if (next >= 0 && next < w * h && !labels[next] && mask[next] >= 0.5) {
            labels[next] = label;
            stack[top++] = next;
          }
        }
      }
      sizes.push(size);
    }
    if (sizes.length === 1) return new Float32Array(w * h);
    let main = 0;
    if (seed) {
      const sx = clamp(Math.round(seed.x), 0, w - 1);
      const sy = clamp(Math.round(seed.y), 0, h - 1);
      main = labels[sy * w + sx];
    }
    if (!main) main = sizes.indexOf(Math.max(...sizes.slice(1)));
    const keep = sizes.map(size => size >= sizes[main] * 0.25);
    const kept = new Float32Array(w * h);
    for (let i = 0; i < kept.length; i++) kept[i] = labels[i] && keep[labels[i]] ? 1 : 0;
    const grown = grow > 0 ? boxFilter(kept, w, h, grow) : kept;
    const out = new Float32Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = grown[i] > 0 ? mask[i] : 0;
    return out;
  }

  // Edge-aware refinement: the guided image filter (He, Sun & Tang) with the
  // photo's colours as the guide. It snaps the soft, blocky mask to the real
  // edges of hair, face and clothes, giving a smooth outline. `r` is the window
  // radius in pixels; `eps` controls how strongly it follows colour edges.
  function guidedFilter(rgba, mask, w, h, r, eps = 1e-3) {
    const n = w * h;
    const channel = () => new Float32Array(n);
    const [red, green, blue] = [channel(), channel(), channel()];
    for (let i = 0; i < n; i++) {
      red[i] = rgba[i * 4] / 255;
      green[i] = rgba[i * 4 + 1] / 255;
      blue[i] = rgba[i * 4 + 2] / 255;
    }
    const tmp = channel();
    const scratch = channel();
    const box = (src, out = channel()) => boxFilter(src, w, h, r, out, tmp);
    const product = (a, b) => {
      for (let i = 0; i < n; i++) scratch[i] = a[i] * b[i];
      return box(scratch);
    };
    const meanR = box(red);
    const meanG = box(green);
    const meanB = box(blue);
    const meanP = box(mask);
    const covR = product(red, mask);
    const covG = product(green, mask);
    const covB = product(blue, mask);
    const rr = product(red, red);
    const rg = product(red, green);
    const rb = product(red, blue);
    const gg = product(green, green);
    const gb = product(green, blue);
    const bb = product(blue, blue);
    // Reuse the covariance arrays for the per-pixel linear model a·I + b.
    const aR = covR;
    const aG = covG;
    const aB = covB;
    const b = meanP.slice();
    for (let i = 0; i < n; i++) {
      const mr = meanR[i];
      const mg = meanG[i];
      const mb = meanB[i];
      const mp = meanP[i];
      const cr = covR[i] - mr * mp;
      const cg = covG[i] - mg * mp;
      const cb = covB[i] - mb * mp;
      const vrr = rr[i] - mr * mr + eps;
      const vrg = rg[i] - mr * mg;
      const vrb = rb[i] - mr * mb;
      const vgg = gg[i] - mg * mg + eps;
      const vgb = gb[i] - mg * mb;
      const vbb = bb[i] - mb * mb + eps;
      // Inverse of the symmetric 3 × 3 covariance matrix (adjugate / determinant).
      const i00 = vgg * vbb - vgb * vgb;
      const i01 = vrb * vgb - vrg * vbb;
      const i02 = vrg * vgb - vrb * vgg;
      const i11 = vrr * vbb - vrb * vrb;
      const i12 = vrb * vrg - vrr * vgb;
      const i22 = vrr * vgg - vrg * vrg;
      const det = vrr * i00 + vrg * i01 + vrb * i02;
      const ar = (i00 * cr + i01 * cg + i02 * cb) / det;
      const ag = (i01 * cr + i11 * cg + i12 * cb) / det;
      const ab = (i02 * cr + i12 * cg + i22 * cb) / det;
      aR[i] = ar;
      aG[i] = ag;
      aB[i] = ab;
      b[i] = mp - ar * mr - ag * mg - ab * mb;
    }
    const meanAR = box(aR, rr);
    const meanAG = box(aG, rg);
    const meanAB = box(aB, rb);
    const meanBias = box(b, gg);
    const out = channel();
    for (let i = 0; i < n; i++) {
      out[i] = clamp(meanAR[i] * red[i] + meanAG[i] * green[i] + meanAB[i] * blue[i] + meanBias[i], 0, 1);
    }
    return out;
  }

  // The full clean-up, tuned on real phone selfies against busy rooms, walls,
  // sky and sand: keep the person, smooth away the model's blockiness, snap the
  // outline to the photo's edges, then clear faint leftovers (patches of wall
  // near the shoulders) while keeping a smooth, anti-aliased edge.
  // A larger guided-filter window starts copying background texture, so keep
  // it small. Expects a photo of about 1024 px on the long side.
  function refineMatte(rgba, mask, w, h, seed = null) {
    const longSide = Math.max(w, h);
    const person = keepMainPerson(mask, w, h, seed, Math.max(2, Math.round(longSide / 256)));
    const smoothing = Math.max(1, Math.round(longSide / 150));
    const smooth = boxFilter(boxFilter(person, w, h, smoothing), w, h, smoothing);
    const alpha = guidedFilter(rgba, smooth, w, h, Math.max(2, Math.round(longSide / 120)), 1e-3);
    for (let i = 0; i < alpha.length; i++) alpha[i] = refineAlpha(alpha[i], 0.35, 0.85);
    return alpha;
  }

  // Colour of the old background next to the person, per pixel: a blur of the
  // photo weighted towards background pixels. Used to take that colour back
  // out of edge pixels so no coloured fringe is left on the white.
  function estimateBackground(rgba, alpha, w, h, r) {
    const n = w * h;
    const weight = new Float32Array(n);
    for (let i = 0; i < n; i++) weight[i] = 1 - alpha[i];
    const tmp = new Float32Array(n);
    const meanWeight = boxFilter(weight, w, h, r, new Float32Array(n), tmp);
    const background = new Float32Array(n * 3);
    const weighted = new Float32Array(n);
    const mean = new Float32Array(n);
    for (let c = 0; c < 3; c++) {
      for (let i = 0; i < n; i++) weighted[i] = rgba[i * 4 + c] * weight[i];
      boxFilter(weighted, w, h, r, mean, tmp);
      for (let i = 0; i < n; i++) background[i * 3 + c] = meanWeight[i] > 1e-3 ? mean[i] / meanWeight[i] : 255;
    }
    return background;
  }

  // Composite full-resolution RGBA pixels onto white, in place. `alpha` and
  // `background` are smaller maps (w × h) sampled bilinearly. Each pixel is
  // treated as a mix of person colour F and background colour B
  // (I = αF + (1 − α)B), so the output αF + (1 − α)·white has the old
  // background's colour removed from soft edges.
  function compositeOnWhite(pixels, width, height, alpha, background, w, h) {
    const sx = w / width;
    const sy = h / height;
    for (let y = 0; y < height; y++) {
      const fy = clamp((y + 0.5) * sy - 0.5, 0, h - 1);
      const y0 = Math.floor(fy);
      const y1 = Math.min(h - 1, y0 + 1);
      const wy = fy - y0;
      for (let x = 0; x < width; x++) {
        const fx = clamp((x + 0.5) * sx - 0.5, 0, w - 1);
        const x0 = Math.floor(fx);
        const x1 = Math.min(w - 1, x0 + 1);
        const wx = fx - x0;
        const i00 = y0 * w + x0;
        const i01 = y0 * w + x1;
        const i10 = y1 * w + x0;
        const i11 = y1 * w + x1;
        const w00 = (1 - wx) * (1 - wy);
        const w01 = wx * (1 - wy);
        const w10 = (1 - wx) * wy;
        const w11 = wx * wy;
        const a = alpha[i00] * w00 + alpha[i01] * w01 + alpha[i10] * w10 + alpha[i11] * w11;
        const p = (y * width + x) * 4;
        if (a >= 0.999) {
          pixels[p + 3] = 255;
          continue;
        }
        for (let c = 0; c < 3; c++) {
          const bg = background[i00 * 3 + c] * w00 + background[i01 * 3 + c] * w01 +
            background[i10 * 3 + c] * w10 + background[i11 * 3 + c] * w11;
          const foreground = clamp(pixels[p + c] - (1 - a) * bg, 0, 255 * a);
          pixels[p + c] = Math.round(foreground + (1 - a) * 255);
        }
        pixels[p + 3] = 255;
      }
    }
    return pixels;
  }

  // Fraction of the mask that is confidently "person".
  function maskCoverage(probabilities, threshold = 0.5) {
    if (!probabilities.length) return 0;
    let count = 0;
    for (let i = 0; i < probabilities.length; i++) if (probabilities[i] >= threshold) count++;
    return count / probabilities.length;
  }

  // Head position from a MediaPipe face detection (pixel bounding box and
  // normalized keypoints: right eye, left eye, nose tip, mouth, ears). The eyes
  // sit about halfway between the crown and the chin, and eye-to-chin is about
  // 1.6 × eye-to-mouth, so head height ≈ 3.2 × eye-to-mouth.
  function faceGeometry(detection, sourceWidth, sourceHeight) {
    const box = detection?.boundingBox;
    const [first, second, , mouthPoint] = detection?.keypoints ?? [];
    let eyeX;
    let eyeY;
    let eyeToMouth;
    let tilt = 0;
    if (first && second && mouthPoint) {
      const [left, right] = first.x <= second.x ? [first, second] : [second, first];
      const leftEye = { x: left.x * sourceWidth, y: left.y * sourceHeight };
      const rightEye = { x: right.x * sourceWidth, y: right.y * sourceHeight };
      const mouth = { x: mouthPoint.x * sourceWidth, y: mouthPoint.y * sourceHeight };
      eyeX = (leftEye.x + rightEye.x) / 2;
      eyeY = (leftEye.y + rightEye.y) / 2;
      eyeToMouth = Math.hypot(mouth.x - eyeX, mouth.y - eyeY);
      tilt = Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x) * 180 / Math.PI;
    } else if (box) {
      eyeX = box.originX + box.width / 2;
      eyeY = box.originY + box.height * 0.4;
      eyeToMouth = box.height * 0.35;
    } else {
      return null;
    }
    if (!(eyeToMouth > 0)) return null;
    const eyeToChin = eyeToMouth * 1.6;
    return {
      centerX: eyeX, eyeY, tilt,
      crown: eyeY - eyeToChin, chin: eyeY + eyeToChin, headHeight: eyeToChin * 2,
      area: box ? box.width * box.height : eyeToMouth * eyeToMouth,
    };
  }

  // Zoom and position that put the head inside the size's face guide.
  // `headFraction` is the head height / photo height actually achieved (zoom is
  // limited to 1–3), so callers can warn when the face is too big or small.
  function fitCropToFace({ sourceWidth, sourceHeight, size, face }) {
    const { head: [min, max], crown } = size.guide;
    const ratio = size.width / size.height;
    const fullBoxH = Math.min(sourceHeight, sourceWidth / ratio);
    const zoom = clamp(fullBoxH * ((min + max) / 2) / face.headHeight, 1, 3);
    const boxH = fullBoxH / zoom;
    const boxW = boxH * ratio;
    const position = cropPosition({
      sourceWidth, sourceHeight, width: size.width, height: size.height, zoom,
      left: face.centerX - boxW / 2,
      top: face.crown - crown * boxH,
    });
    return { zoom, ...position, headFraction: face.headHeight / boxH };
  }

  // Pick the main face from detector results and collect customer-facing
  // warnings. `detections === null` means face detection was unavailable.
  // Much smaller faces (posters, people far behind) do not count as extra people.
  function reviewFaces(detections, sourceWidth, sourceHeight) {
    if (!detections) {
      return { face: null, faceCount: 0, warnings: ['Automatic face centering is unavailable. Line up the face with the guide.'] };
    }
    const faces = detections.map(detection => faceGeometry(detection, sourceWidth, sourceHeight))
      .filter(Boolean).sort((a, b) => b.area - a.area);
    const [face = null] = faces;
    const faceCount = face ? faces.filter(other => other.area >= face.area * 0.2).length : 0;
    const warnings = [];
    if (!face) warnings.push('We couldn’t find a face. Use a clear, front-facing photo, or line up the face with the guide.');
    else if (faceCount > 1) warnings.push(`We found ${faceCount} faces. ID photos should show only one person.`);
    if (face && Math.abs(face.tilt) > 8) warnings.push('The head looks tilted. Keep the head level and face the camera directly.');
    return { face, faceCount, warnings };
  }

  // Warnings when the face cannot be made to fit the guide within the zoom range.
  function fitWarnings({ headFraction }, size) {
    const [min, max] = size.guide.head;
    if (headFraction > max * 1.05) {
      return ['The face is too close to fit the guide. Use a photo taken from a little farther away, with the shoulders showing.'];
    }
    if (headFraction < min * 0.95) {
      return ['The face is small in this photo. A closer photo will print sharper.'];
    }
    return [];
  }

  const sameShape = (a, b) => Math.abs(a.width / a.height - b.width / b.height) < 1e-6;

  // Packages whose photos all share the selected size's shape (square vs passport).
  const packagesFor = size => packages.filter(entry => entry.items.every(([slug]) => sameShape(sizeBySlug(slug), size)));

  // Rows of photos, one size per group of rows, each row centred. Returns null
  // when the photos do not fit on a `width` × `height` inch sheet.
  function shelfPack(items, width, height, margin, gap) {
    const placements = [];
    let y = 0;
    for (const { size, count } of items) {
      const perRow = Math.floor((width - 2 * margin + gap) / (size.width + gap));
      if (perRow < 1) return null;
      for (let row = 0; row * perRow < count; row++) {
        const inRow = Math.min(perRow, count - row * perRow);
        const rowWidth = inRow * size.width + (inRow - 1) * gap;
        for (let column = 0; column < inRow; column++) {
          placements.push({ slug: size.slug, x: (width - rowWidth) / 2 + column * (size.width + gap), y, width: size.width, height: size.height });
        }
        y += size.height + gap;
      }
    }
    const used = y - gap;
    if (used > height - 2 * margin + 1e-9) return null;
    const offset = (height - used) / 2;
    return placements.map(placement => ({ ...placement, y: placement.y + offset }));
  }

  // Lay a package out on the smallest photo paper it fits, in inches.
  function layoutSheet(entry, { margin = 0.1, gap = 0.08 } = {}) {
    const items = entry.items
      .map(([slug, count]) => ({ size: sizeBySlug(slug), count }))
      .sort((a, b) => b.size.height - a.size.height);
    for (const paper of papers) {
      for (const [width, height] of [[paper.width, paper.height], [paper.height, paper.width]]) {
        const placements = shelfPack(items, width, height, margin, gap);
        if (placements) return { paper, width, height, placements };
      }
    }
    return null;
  }

  // Rewrite or insert a JFIF APP0 segment marking the image as 300 dots per inch.
  // APP0 layout after SOI + marker + length: "JFIF\0" (idx 6-10), version (11-12),
  // units (13), Xdensity (14-15), Ydensity (16-17).
  // units = 2 means "dots per inch"; 300 = 0x012C = [1, 44].
  function applyJfifDpi(bytes) {
    const isJfif = bytes[2] === 0xff && bytes[3] === 0xe0 && bytes[6] === 74 &&
      bytes[7] === 70 && bytes[8] === 73 && bytes[9] === 70 && bytes[10] === 0;
    if (isJfif) {
      const out = bytes.slice();
      out.set([2, 1, 44, 1, 44], 13);
      return out;
    }
    const jfif = new Uint8Array([255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 2, 1, 44, 1, 44, 0, 0]);
    const out = new Uint8Array(bytes.length + jfif.length);
    out.set(bytes.subarray(0, 2), 0);
    out.set(jfif, 2);
    out.set(bytes.subarray(2), 2 + jfif.length);
    return out;
  }

  return {
    dpi, sizes, papers, packages, sizeBySlug,
    computeCrop, cropPosition, dragCrop, zoomCrop, cropDpi,
    refineAlpha, maskCoverage,
    resizeChannel, boxFilter, keepMainPerson, guidedFilter, refineMatte, estimateBackground, compositeOnWhite,
    faceGeometry, fitCropToFace, reviewFaces, fitWarnings, packagesFor, layoutSheet, applyJfifDpi,
  };
})();
