# ascii.bloom & ascii.conv

A zero-build, pure client-side monochrome TUI creative suite with two browser tools:

- **`ascii.bloom`** (`index.html`) — Interactive 3D ASCII blooming flower studio with 13 species (including 4 orchid varieties and wrapped bouquets), shareable URL Gift Links, and 4K / Phone static & animated MP4/GIF wallpaper export.
- **`ascii.conv`** (`converter.html`) — Image, GIF, and MP4/WebM to ASCII/Braille converter with 5 rendering engines, local in-browser AI subject cutouts (`Photo subject + ASCII bg`, isolated cutouts, selective ASCII masks), Quick Mask, draggable split compare, clickable edit history, and PNG/SVG/GIF/MP4/TXT export.

Everything runs locally in the browser with no backend, no build step, and no accounts.

---

## Features

### `ascii.conv` — Media Converter & AI Subject Studio
- **Input:** Drag-and-drop, file picker (`O`), or clipboard paste (`Ctrl+V`) for PNG, JPG, WebP, animated GIF, MP4, and WebM.
- **5 Rendering Engines:** `6D Shape` (6-zone vector shape matching), `Brightness Ramp`, `Sobel Hybrid`, `Edges Only`, and `2×4 Braille`.
- **1-Click Style Presets:** `photo+ascii`, `color bloom`, `crt rgb`, `braille`, `terminal`, and `blueprint`, plus custom character ramps with optional ink-density auto-sorting and `Bayer 4×4` / `Atkinson` / `Floyd-Steinberg` dithering.
- **Local In-Browser AI Subject Detection (WebGPU with WASM fallback):**
  - **`RMBG-1.4`** (`briaai/RMBG-1.4`, q8) — animals, products, and fine interior cutouts.
  - **`MODNet`** (`Xenova/modnet`, q8) — fast human portrait isolation.
  - **`Consensus: RMBG + MODNet`** — dual-model geometric consensus to suppress single-model edge bleed.
  - **`Smart Click (SAM)`** (`Xenova/slimsam-77-uniform`, q8) — interactive left-click (`+`) / right-click (`-`) segmentation with cached image embeddings.
- **Color Bloom ("She Gives Life Color"):** Place touch points or drag contact lines (`T`) so color grows outward from where the subject touches the scene into a looping GIF or MP4. Supports 3 transitions (`Mono ASCII → Real photo`, `Mono ASCII → RGB ASCII`, `B&W photo → Real photo`), 5 spread modes (`Organic + Object-hugging`, `Organic ink bleed`, `Object-hugging flood`, `Radial + Object-hugging`, `Radial ripple`), 4 wave edges (`RGB-ASCII spark`, `Soft fade`, `Vivid glow`, `Crisp ink`), Simultaneous/Staggered multi-touch ripples, **Receive / Block object masks** (selectable via multi-object `SAM`, `Brush`, `Erase`, `Lasso`, `Wand`, or `Auto AI` with `Only selected targets` vs `Targets first, then spill` and water-around-rock Block barriers), and manual `Flow +` / `Flow -` topography brushing.
- **Masking & Refinement:** 4 mask modes (`Photo subject + ASCII bg`, `ASCII subject (cut bg)`, `Remove masked`, `ASCII on mask only`), fine-tip Brush (`B`, size `1–100`), Erase (`E`), Lasso (`L`), Magic Wand (`W`), Quick Mask overlay (`Q`), live `Cutoff` / `Edge` / `Feather` / `Edge snap` (guided filter), canvas zoom/pan (`Z`/`0`), draggable split-curtain compare (`C`), and full clickable **History** (`Ctrl+Z` / `Ctrl+Shift+Z`).
- **Export:** Animated `GIF`, H.264 `Video MP4`, `PNG 2×` (opaque or transparent), clipboard `Copy PNG`, vector `Save SVG`, `Copy text`, and `.txt`.

### `ascii.bloom` — 3D ASCII Flower Studio
- **13 Interactive 3D Species:** `lily`, `rose`, `tulip`, `daisy`, `sunflower`, `sakura`, `orchid` (`Phalaenopsis`, `Cattleya`, `Paphiopedilum`, `Dendrobium`), `lotus`, `datura`, `lily of valley`, `ghost flower`, `cravo`, and `bouquet` (with optional paper cone & ribbon).
- **Controls:** Drag to orbit, scroll to zoom, replay bloom (`B`), live wind/sway, 12 palettes + custom RGB, botanical/classic/minimal/blocks/custom charsets, and custom captions.
- **Gift Mode & Shareable Links:** Press `G` for clean presentation mode and copy a **Gift link** — the complete configuration and caption are encoded directly in the URL query string.
- **Wallpapers & Export:** `GIF`, `PNG 2×` (opaque or transparent), `.txt`, plus PC (`1080p`, `4K`, `Ultrawide`) and Phone (`1080×2400`, `iPhone`) **Wallpaper PNG**, **Wallpaper GIF**, and **Video MP4** exports.

---

## Run Locally

Serve the directory over any static HTTP server (ES modules require HTTP rather than `file://`):

```bash
# Python 3
python -m http.server 4173

# or Node.js
npx serve -l 4173 .
```

Then open:
- `http://localhost:4173/index.html` (`ascii.bloom`)
- `http://localhost:4173/converter.html` (`ascii.conv`)

---

## Deploy to GitHub Pages

No build step or GitHub Actions workflow is required (a `.nojekyll` file is already included):

1. Push this repository to GitHub.
2. Go to **Settings -> Pages**.
3. Under **Build and deployment**, select **Deploy from a branch**, choose `main` and `/ (root)`, and click **Save**.

Both `/index.html` and `/converter.html` will be served live automatically.

---

## Shortcuts (`ascii.conv`)

Press `?` inside `ascii.conv` for the in-app overlay.

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+V` / `O` | Paste clipboard image / open file |
| `Scroll` / `Alt+Scroll` / `Shift+Scroll` | Resize brush / adjust columns / adjust contrast |
| `1` – `5` | Switch rendering engine |
| `B` / `E` / `L` / `W` / `S` / `T` | Brush / Erase / Lasso / Magic Wand / Smart Click / Color Bloom Touch |
| `M` / `Q` / `X` | Toggle mask / Quick Mask overlay / cycle mask mode |
| `C` / `Z` / `0` | Split compare curtain / cycle zoom (`1×–3×`) / reset zoom |
| `Space` / `←` `→` | Play-pause / step frame |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / Redo |

---

## Tests

Requires Node.js 18+:

```bash
node tests/verify.mjs
node tests/verify-converter.mjs
```

---

## Third-Party Libraries & AI Models

### Bundled in `js/vendor/`
- [`gifenc`](https://github.com/mattdesl/gifenc) — MIT License
- [`omggif`](https://github.com/deanm/omggif) — MIT License
- [`mp4-muxer`](https://github.com/Vanilagy/mp4-muxer) — MIT License
- [`h264-mp4-encoder`](https://github.com/TrevorSundberg/h264-mp4-encoder) — MIT License (bundles OpenH264, BSD-2-Clause)

### Loaded On Demand in Browser (`ascii.conv` AI models)
- [`@huggingface/transformers`](https://github.com/huggingface/transformers.js) (via jsDelivr) — Apache-2.0
- [`Xenova/modnet`](https://huggingface.co/Xenova/modnet) — Apache-2.0
- [`Xenova/slimsam-77-uniform`](https://huggingface.co/Xenova/slimsam-77-uniform) — Apache-2.0
- [`briaai/RMBG-1.4`](https://huggingface.co/briaai/RMBG-1.4) — BRIA RMBG-1.4 Non-Commercial License *(free for personal, research, and non-commercial open-source use; commercial deployments require a license from BRIA AI or switching exclusively to `MODNet` / `SlimSAM`).*

## License

Project source code is released under the [MIT License](./LICENSE).
