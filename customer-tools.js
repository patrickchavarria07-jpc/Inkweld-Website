(() => {
  const byId = id => document.getElementById(id);
  const cdn = 'https://cdn.jsdelivr.net/npm/';
  const pdfBase = cdn + 'pdfjs-dist@5.4.624/';
  const photoBase = cdn + '@mediapipe/selfie_segmentation@0.1.1675465747/';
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

  const stem = file => file.name.replace(/\.[^.]+$/, '') || 'inkweld';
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

  let scriptPromise;
  function loadSegmentation() {
    scriptPromise ??= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = photoBase + 'selfie_segmentation.js';
      script.crossOrigin = 'anonymous';
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error('Could not load the photo tool. Check your internet connection and try again.'));
      };
      document.head.append(script);
    }).catch(error => {
      scriptPromise = undefined;
      throw error;
    });
    return scriptPromise;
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

  function drawCrop() {
    if (!portrait) return;
    const pixels = Number(size.value) * 300;
    preview.width = preview.height = pixels;
    const edge = Math.min(portrait.width, portrait.height) / Number(zoom.value);
    const left = (portrait.width - edge) * Number(horizontal.value) / 100;
    const top = (portrait.height - edge) * Number(vertical.value) / 100;
    const context = preview.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(portrait, left, top, edge, edge, 0, 0, pixels, pixels);
    preview.setAttribute('aria-label',
      `Preview of your ${size.options[size.selectedIndex].text} ID photo on a white background`);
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
    await loadSegmentation();
    status(feedback, 'Replacing the background with white…');
    const segmenter = new window.SelfieSegmentation({ locateFile: file => photoBase + file });
    const result = document.createElement('canvas');
    result.width = source.width;
    result.height = source.height;
    let composited = false;
    segmenter.setOptions({ modelSelection: 0 });
    segmenter.onResults(({ segmentationMask }) => {
      const context = result.getContext('2d');
      context.drawImage(segmentationMask, 0, 0, result.width, result.height);
      context.globalCompositeOperation = 'source-in';
      context.drawImage(source, 0, 0);
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = '#fff';
      context.fillRect(0, 0, result.width, result.height);
      composited = true;
    });
    try {
      await segmenter.send({ image: source });
      if (!composited) throw new Error('Missing segmentation result');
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
    // Update the standard JFIF density fields when present.
    // APP0 layout after SOI + marker + length: "JFIF\0" (idx 6-10),
    // version (11-12), units (13), Xdensity (14-15), Ydensity (16-17).
    // units = 2 means "dots per inch"; 300 = 0x012C = [1, 44].
    if (bytes[2] === 0xff && bytes[3] === 0xe0 && bytes[6] === 74 &&
        bytes[7] === 70 && bytes[8] === 73 && bytes[9] === 70 && bytes[10] === 0) {
      bytes.set([2, 1, 44, 1, 44], 13);
      return new Blob([bytes], { type: 'image/jpeg' });
    }
    const jfif = new Uint8Array([255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 2, 1, 44, 1, 44, 0, 0]);
    return new Blob([bytes.subarray(0, 2), jfif, bytes.subarray(2)], { type: 'image/jpeg' });
  }

  for (const control of [size, zoom, horizontal, vertical]) {
    control.addEventListener('input', drawCrop);
  }
  savePhoto.addEventListener('click', async () => {
    const filename = `${photoName}-${size.value}x${size.value}.jpg`;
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
})();
