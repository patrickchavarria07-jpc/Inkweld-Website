# The Inkweld Studio — Website

The marketing site for **The Inkweld Studio**, a printing / photocopy / photo /
rush-ID studio in Talon Dos, Las Piñas City. It is a static site: **no build
step, no framework, no backend.**

## Files

- `index.html` — page structure and content.
- `app.js` — services & prices data, the pricing tabs, and the price estimator.
- `customer-tools.js` — browser wiring for the PDF-to-Word and white-background ID-photo tools.
- `id-photo.js` — pure ID-photo logic (sizes, crop math, mask clean-up, face fitting, print-sheet layout, 300 dpi JPEG tagging).
- `pdf-word-layout.js` — reconstructs editable Word layout from PDF coordinates and ruled grids.
- `styles.css` — styling.
- `assets/print-samples-circle.webp` — hero image (the print-samples circle from the shop banner, transparent background).
- `assets/print-samples.jpg` — social-share preview image (`og:image`).
- `assets/favicon.svg` — site icon.
- `tests/` — Node unit tests for the pricing, ID-photo, and PDF-layout logic.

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
- **Example images** also live in the `services` array. A service's `image`
  (plus `imageAlt`) is shown beside the panel title; a label row can carry a
  third value — a path under `assets/services/` — to show a thumbnail beside
  that price row (used by Document Printing and Photocopy). The tests check
  that every referenced file exists.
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
- **ID photo**: `@mediapipe/tasks-vision` (the current MediaPipe library; the
  old `@mediapipe/selfie_segmentation` package was archived) with two models
  from `storage.googleapis.com/mediapipe-models/`, both pinned to version `1`
  rather than `latest`:
  - `selfie_segmenter` — finds the person so the background can be replaced.
  - `blaze_face_short_range` — finds the face for automatic centering. This one
    is optional: if it fails to load, the tool still works and the customer
    lines the face up with the guide by hand.

If the CDN is unreachable, the tools report a connection error. Self-hosting
these libraries locally would remove that dependency (see "Known limitations").

### ID photo tool

- **Sizes**: 1×1, 2×2, 3×3 inches and Philippine **passport size**
  (3.5 × 4.5 cm). All sizes live in `idPhoto.sizes` in `id-photo.js`.
- **Automatic centering**: the detected face is zoomed and positioned to fit
  the size's face guide. Square sizes follow the common 2 × 2 rule (head 1 to
  1⅜ in); passport follows ICAO 9303 (head 32–36 mm). These are approximate
  guides — offices may have their own requirements.
- **Face guide**: a dashed oval, eye line, and pink chin-range marks are drawn
  on the preview only; they are never exported.
- **Adjusting**: drag the preview to move the photo, pinch (or the Zoom slider)
  to resize. Zoom keeps the crop centered.
- **Checks**: the tool refuses photos where no person is found, and warns about
  missing, extra, or tilted faces, faces too close/small for the guide, and
  crops below ~200 dpi (prints would look soft). Photos are processed at up to
  3000 px on the long side and phone (EXIF) rotation is applied.
- **Background edges**: the model's low-resolution mask is scaled up to the
  photo first and then sharpened, which removes faint "ghosts" of the old
  background and narrows halos around hair and shoulders.
- **Downloads**: a single photo, or a print-ready **sheet** for a Rush ID
  package (4R, 5R, or A4 — the smallest paper that fits — with cut lines).
  Package contents are in `idPhoto.packages` and a test keeps them in sync with
  the Rush ID price list in `app.js`. Every JPEG gets a JFIF header marking it
  as **300 dots per inch**, so print software reads the correct physical size.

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
