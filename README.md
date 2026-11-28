# The Inkweld Studio — Website

The marketing site for **The Inkweld Studio**, a printing / photocopy / photo /
rush-ID studio in Talon Dos, Las Piñas City. It is a static site: **no build
step, no framework, no backend.**

## Files

- `index.html` — page structure and content.
- `app.js` — the services & prices data and the pricing tab interface.
- `customer-tools.js` — client-side PDF-to-Word and white-background ID-photo tools.
- `styles.css` — styling.
- `assets/print-samples.jpg` — hero image.

## Run it locally

Plain static files, so serve the folder with any static server:

```bash
python3 -m http.server 8000
```

then open <http://localhost:8000>. Opening `index.html` directly from disk also
works, but a local server is recommended because the customer tools fetch
libraries from a CDN.

## Editing the business details

- **Prices** live in the `services` array at the top of `app.js`. Each service
  has `labels` (rows) and `prices` (one array per row, one value per price
  column). Keep the two arrays in sync — the table degrades gracefully and logs
  a console warning if a row is missing, rather than failing to render.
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
- **ID photo background removal**: `@mediapipe/selfie_segmentation` (an
  archived MediaPipe package — see the note below)

If the CDN is unreachable, the tools report a connection error. Vendoring these
libraries into the repo would remove that dependency and the associated supply-
chain risk.

### ID photo export

The exporter writes a JFIF header marking the image as **300 dots per inch** so
print software reads the correct physical size.

## Known limitations

- PDF-to-Word extracts selectable text only: layout, images, and scanned
  (OCR-required) pages are not preserved.
- The ID photo tool offers 2×2 and 3×3 inch crops only.
- `Images/` contains design screenshots and is ignored by git.
