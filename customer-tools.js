// Pure helpers (no DOM) — exported so they can be unit-tested in Node.

export const idPhotoSizes = [
  { name: '1 × 1 inch', slug: '1x1', width: 1, height: 1 },
  { name: '2 × 2 inches', slug: '2x2', width: 2, height: 2 },
  { name: '3 × 3 inches', slug: '3x3', width: 3, height: 3 },
  { name: 'Passport (3.5 × 4.5 cm)', slug: 'passport', width: 3.5 / 2.54, height: 4.5 / 2.54 },
];

export function stem(file) {
  return file.name.replace(/\.[^.]+$/, '') || 'inkweld';
}

// Returns the crop rectangle (in source pixels) and output pixel size for a
// target physical photo size. Handles both square and rectangular (passport)
// sizes. `x`/`y` are 0-100 position percentages; `zoom` > 1 magnifies.
export function computeCrop({
  sourceWidth, sourceHeight, width, height, dpi = 300, zoom = 1, x = 50, y = 50,
}) {
  const ratio = width / height;
  const scale = 1 / zoom;
  // Largest box with the target aspect ratio that still fits the source.
  const boxH = Math.min(sourceHeight, sourceWidth / ratio) * scale;
  const boxW = boxH * ratio;
  return {
    left: (sourceWidth - boxW) * x / 100,
    top: (sourceHeight - boxH) * y / 100,
    boxW,
    boxH,
    outW: Math.round(width * dpi),
    outH: Math.round(height * dpi),
  };
}

// Rewrite or insert a JFIF APP0 segment marking the image as 300 dots per inch.
// APP0 layout after SOI + marker + length: "JFIF\0" (idx 6-10), version (11-12),
// units (13), Xdensity (14-15), Ydensity (16-17).
// units = 2 means "dots per inch"; 300 = 0x012C = [1, 44].
export function applyJfifDpi(bytes) {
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

if (typeof document !== 'undefined') {
  const byId = id => document.getElementById(id);
  const cdn = 'https://cdn.jsdelivr.net/npm/';
  const pdfBase = cdn + 'pdfjs-dist@5.4.624/';
  const tasksVisionBase = cdn + '@mediapipe/tasks-vision@1.2.3/';
  const selfieModel =
    'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';
  const maxFileBytes = 25 * 1024 * 1024;

  function status(element, message, error = false) {
    element.textContent = message;
    element.toggleAttribute('data-error', error);
  }

  function setupDropzone(type, process) {
    const drop = byId(type + '-drop');
    const input = byId(type + '-file');
    const choose = byId(type + '-choose');
    const feedback = byId(type + '-status');

    async function select(files) {
      if (!files.length || choose.disabled) return;
      if (files.length !== 1) {
        status(feedback, 'Choose one file at a time.', true);
        return;
      }
      choose.disabled = true;
      try {
        if (files[0].size > maxFileBytes) throw new Error('Choose a file smaller than 25 MB.');
        await process(files[0], feedback);
      } catch (error) {
        status(feedback, error.message || 'This file could not be processed.', true);
      } finally {
        choose.disabled = false;
      }
    }

    choose.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      select(input.files);
      input.value = '';
    });
    drop.addEventListener('dragover', event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = choose.disabled ? 'none' : 'copy';
      drop.setAttribute('data-dragging', '');
    });
    drop.addEventListener('dragleave', event => {
      if (!drop.contains(event.relatedTarget)) drop.removeAttribute('data-dragging');
    });
    drop.addEventListener('drop', event => {
      event.preventDefault();
      drop.removeAttribute('data-dragging');
      select(event.dataTransfer.files);
    });
  }

  // Prevent an accidental file drop elsewhere on the page from replacing it.
  for (const type of ['dragover', 'drop']) {
    window.addEventListener(type, event => {
      if (event.dataTransfer.types.includes('Files')) event.preventDefault();
    });
  }

  const wordDownload = byId('pdf-download');
  let wordUrl;

  async function convertPdf(file, feedback) {
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      throw new Error('Choose a PDF file.');
    }
    wordDownload.hidden = true;
    if (wordUrl) URL.revokeObjectURL(wordUrl);
    status(feedback, 'Loading the PDF converter…');
    let libraries;
    try {
      libraries = await Promise.all([
        import(pdfBase + 'build/pdf.min.mjs'),
        import(cdn + 'docx@9.5.1/+esm'),
      ]);
    } catch {
      throw new Error('Could not load the PDF converter. Check your internet connection and try again.');
    }
    const [pdf, { Document, Paragraph, Packer }] = libraries;
    pdf.GlobalWorkerOptions.workerSrc = pdfBase + 'build/pdf.worker.min.mjs';
    const loading = pdf.getDocument({
      data: await file.arrayBuffer(),
      cMapUrl: pdfBase + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: pdfBase + 'standard_fonts/',
      wasmUrl: pdfBase + 'wasm/',
    });
    const paragraphs = [];
    let skipped = 0;
    try {
      const document = await loading.promise;
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
        status(feedback, `Reading page ${pageNumber} of ${document.numPages}…`);
        const page = await document.getPage(pageNumber);
        const { items } = await page.getTextContent();
        const text = items.map(item => item.str === undefined ? '' : item.str + (item.hasEOL ? '\n' : ' ')).join('');
        const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
        if (!lines.length) skipped++;
        const pageBreak = paragraphs.length > 0;
        lines.forEach((line, index) => {
          paragraphs.push(new Paragraph({ text: line, pageBreakBefore: index === 0 && pageBreak, spacing: { after: 0 } }));
        });
        page.cleanup();
      }
    } catch (error) {
      if (error.name === 'PasswordException') throw new Error('Choose an unlocked copy of this PDF.');
      if (error.name === 'InvalidPDFException') throw new Error('This PDF could not be read. Try another copy.');
      throw new Error('Could not read the PDF. Try another file or reload the page.');
    } finally {
      await loading.destroy().catch(() => {});
    }
    if (!paragraphs.length) throw new Error('This PDF has no selectable text. Scanned pages require OCR before conversion.');

    const word = new Document({ sections: [{ children: paragraphs }] });
    wordUrl = URL.createObjectURL(await Packer.toBlob(word));
    wordDownload.href = wordUrl;
    wordDownload.download = stem(file) + '.docx';
    wordDownload.hidden = false;
    status(feedback, skipped
      ? `Word document ready. Pages without selectable text were skipped (${skipped}).`
      : 'Your Word document is ready.');
  }

  // Loads the current MediaPipe Tasks selfie-segmentation model (ImageSegmenter
  // + the selfie_segmenter model), falling back to the CPU delegate when WebGL
  // is unavailable. Cached between calls.
  let segmenterPromise;
  function loadSegmentation() {
    segmenterPromise ??= (async () => {
      const vision = await import(tasksVisionBase + '+esm');
      const fileset = await vision.FilesetResolver.forVisionTasks(tasksVisionBase + 'wasm');
      const options = {
        baseOptions: { modelAssetPath: selfieModel, delegate: 'GPU' },
        runningMode: 'IMAGE',
        outputConfidenceMasks: true,
      };
      try {
        return await vision.ImageSegmenter.createFromOptions(fileset, options);
      } catch (error) {
        if (options.baseOptions.delegate === 'CPU') throw error;
        options.baseOptions.delegate = 'CPU';
        return await vision.ImageSegmenter.createFromOptions(fileset, options);
      }
    })().catch(error => {
      segmenterPromise = undefined;
      throw new Error('Could not load the photo tool. Check your internet connection and try again.');
    });
    return segmenterPromise;
  }

  // Composites the segmentation mask (0..1 foreground probability per pixel)
  // over a white background.
  function compositeOverWhite(source, target, mask) {
    const sourceContext = source.getContext('2d');
    const sourceData = sourceContext.getImageData(0, 0, source.width, source.height);
    const alphaCanvas = document.createElement('canvas');
    alphaCanvas.width = source.width;
    alphaCanvas.height = source.height;
    const alphaContext = alphaCanvas.getContext('2d');
    const alphaImage = alphaContext.createImageData(source.width, source.height);
    alphaImage.data.set(sourceData.data);
    for (let i = 3, p = 0; i < alphaImage.data.length; i += 4, p++) {
      alphaImage.data[i] = Math.round(mask[p] * 255);
    }
    alphaContext.putImageData(alphaImage, 0, 0);
    const context = target.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, target.width, target.height);
    context.drawImage(alphaCanvas, 0, 0);
  }

  const editor = byId('photo-editor');
  const preview = byId('photo-preview');
  const size = byId('photo-size');
  const zoom = byId('photo-zoom');
  const horizontal = byId('photo-x');
  const vertical = byId('photo-y');
  const savePhoto = byId('photo-download');
  let portrait;
  let photoName;
  const selectedSize = () => idPhotoSizes[Number(size.value)] || idPhotoSizes[1];

  function drawCrop() {
    if (!portrait) return;
    const photoSize = selectedSize();
    const { left, top, boxW, boxH, outW, outH } = computeCrop({
      sourceWidth: portrait.width,
      sourceHeight: portrait.height,
      width: photoSize.width,
      height: photoSize.height,
      dpi: 300,
      zoom: Number(zoom.value),
      x: Number(horizontal.value),
      y: Number(vertical.value),
    });
    preview.width = outW;
    preview.height = outH;
    const context = preview.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(portrait, left, top, boxW, boxH, 0, 0, outW, outH);
    preview.setAttribute('aria-label',
      `Preview of your ${photoSize.name} ID photo on a white background`);
  }

  async function preparePhoto(file, feedback) {
    if (!/\.(jpe?g|png|webp)$/i.test(file.name) && !/^image\/(jpeg|png|webp)$/.test(file.type)) {
      throw new Error('Choose a JPG, PNG, or WebP photo.');
    }
    editor.hidden = true;
    portrait = undefined;
    status(feedback, 'Loading the photo tool…');
    const image = await createImageBitmap(file).catch(() => {
      throw new Error('This photo could not be opened. Try saving it again as a JPG or PNG.');
    });
    const source = document.createElement('canvas');
    const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
    source.width = Math.max(1, Math.round(image.width * scale));
    source.height = Math.max(1, Math.round(image.height * scale));
    try {
      source.getContext('2d').drawImage(image, 0, 0, source.width, source.height);
    } finally {
      image.close();
    }
    const segmenter = await loadSegmentation();
    status(feedback, 'Replacing the background with white…');
    const result = document.createElement('canvas');
    result.width = source.width;
    result.height = source.height;
    try {
      const segmentation = await segmenter.segment(source);
      const mask = segmentation.confidenceMasks?.[0]?.getAsFloat32Array?.();
      if (!mask) throw new Error('Missing segmentation result');
      compositeOverWhite(source, result, mask);
    } catch {
      throw new Error('Could not replace the background. Try another photo or use a browser with WebGL enabled.');
    } finally {
      await segmenter.close().catch(() => {});
    }
    portrait = result;
    photoName = stem(file);
    zoom.value = '1';
    horizontal.value = vertical.value = '50';
    drawCrop();
    editor.hidden = false;
    status(feedback, 'Background replaced. Adjust the crop before downloading.');
  }

  async function jpegAt300Dpi(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return new Blob([applyJfifDpi(bytes)], { type: 'image/jpeg' });
  }

  // Populate the size dropdown from a single source of truth.
  size.innerHTML = idPhotoSizes.map((photoSize, index) =>
    `<option value="${index}">${photoSize.name}</option>`).join('');
  size.value = '1'; // default to 2 × 2

  for (const control of [size, zoom, horizontal, vertical]) {
    control.addEventListener('input', drawCrop);
  }
  savePhoto.addEventListener('click', async () => {
    const filename = `${photoName}-${selectedSize().slug}.jpg`;
    savePhoto.disabled = true;
    try {
      const blob = await new Promise(resolve => preview.toBlob(resolve, 'image/jpeg', .95));
      if (!blob) throw new Error('Missing JPEG');
      const url = URL.createObjectURL(await jpegAt300Dpi(blob));
      const download = document.createElement('a');
      download.href = url;
      download.download = filename;
      download.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch {
      status(byId('photo-status'), 'Could not export the photo. Try again.', true);
    } finally {
      savePhoto.disabled = false;
    }
  });

  setupDropzone('pdf', convertPdf);
  setupDropzone('photo', preparePhoto);
}
