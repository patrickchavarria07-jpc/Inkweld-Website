# The Inkweld Studio — Website

The marketing site for **The Inkweld Studio**, a printing / photocopy / photo /
rush-ID studio in Talon Dos, Las Piñas City. It is a static site: **no build
step, no framework, no backend.**

## Files

- `index.html` — page structure and content.
- `app.js` — services & prices data, the pricing tabs, and the price estimator.
- `customer-tools.js` — client-side PDF-to-Word and white-background ID-photo tools.
- `pdf-word-layout.js` — reconstructs editable Word layout from PDF coordinates and ruled grids.
- `styles.css` — styling.
- `assets/print-samples.jpg` — hero image.
- `assets/favicon.svg` — site icon.
- `tests/` — Node unit tests for the pure pricing/photo logic.

## Run it locally

Plain static files, so serve the folder with any static server:

```bash
python3 -m http.server 8000   # or: npm run serve
```

then open <http://localhost:8000>. You can also open `index.html` directly.
The customer tools need an internet connection to load their libraries.

## Run the tests

The pure pricing and photo-math logic is unit-tested with Node's built-in test
runner (no dependencies):

```bash
npm test
```

## Editing the business details

- **Prices** live in the `services` array at the top of `app.js`. Each service
  has `labels` (rows) and `prices` (one array per row, one value per price
  column). Keep the two arrays in sync — the table degrades gracefully and logs
  a console warning if a row is missing. The **price estimator** on the page uses
  the same data, so it stays in sync automatically.
- **Phone number** currently appears in `index.html` (header, note, footer) and
  in `renderProducts()` in `app.js`. Update every occurrence, or move it to one
  shared config.
- **Hours, address, and the "Send a File" links** are in `index.html`.

## ⚠️ Contact links are placeholders

The email (`printing@example.com`) and the Facebook link in the "Send a File"
section are **placeholders**. Replace them with the studio's real email and
Facebook URL before publishing — otherwise the primary call-to-action goes
nowhere.

## Customer tools

Both tools run entirely in the browser; uploaded files never leave the device.
They load third-party libraries from jsDelivr on demand:

- **PDF-to-Word**: `pdfjs-dist` + `docx`
- **ID photo background removal**: `@mediapipe/tasks-vision` (the current
  MediaPipe library; the old `@mediapipe/selfie_segmentation` package was
  archived)

If the CDN is unreachable, the tools report a connection error. Self-hosting
these libraries locally would remove that dependency (see "Known limitations").

### ID photo sizes

The size dropdown offers 1×1, 2×2, 3×3 inches and Philippine **passport size**
(3.5 × 4.5 cm). The exporter writes a JFIF header marking the image as
**300 dots per inch** so print software reads the correct physical size, and the
crop supports rectangular (passport) aspect ratios.

### Analytics

`index.html` has a guarded analytics hook. Set `window.INKWELD_MEASUREMENT_ID`
to a GA4 measurement ID to enable it; left empty, no third-party script loads.

## Known limitations

- PDF-to-Word uses text positions, font metadata, and straight vector lines to
  approximate margins, alignment, spacing, and simple ruled tables. Embedded
  fonts are referenced by name when available. Word may substitute fonts.
  Embedded photos, table screenshots, image-based scans, and vertical bar
  charts with recognizable axes and gridlines are copied as pictures near
  their original positions. Chart labels stay with the picture. Complex columns,
  merged cells, other vector graphics, and rotated text may differ or be omitted.
- The third-party libraries are still loaded from a CDN (jsDelivr). Vendoring
  them into the repo would remove the runtime dependency and supply-chain
  exposure, but is a deliberate, larger change: the MediaPipe model and the
  jsDelivr ESM build of `docx` are not part of the npm tarballs, so it needs a
  separate vendoring step.
- `Images/` contains design screenshots and is ignored by git.
