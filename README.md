# CleanPic

[![CI](https://github.com/Pratwhou/cleanpic/actions/workflows/ci.yml/badge.svg)](https://github.com/Pratwhou/cleanpic/actions/workflows/ci.yml)
[![Live App](https://img.shields.io/badge/Live%20App-GitHub%20Pages-2563eb.svg)](https://pratwhou.github.io/cleanpic/)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)

Inspect hidden GPS/EXIF metadata, blur sensitive details by dragging on the image, and compress photos under exact KB limits (50 KB, 100 KB, 200 KB, 500 KB, or custom) — **100% inside your browser with zero uploads**.

**[Open Live App → https://pratwhou.github.io/cleanpic/](https://pratwhou.github.io/cleanpic/)**

## Features

- **Privacy X-Ray:** custom binary JPEG `APP1` EXIF/TIFF parser reads Camera Make, Model, Software, DateTime, and GPS coordinates (both little-endian and big-endian), and warns when location data is embedded.
- **Automatic Metadata Stripping:** re-encodes cleanly via Canvas so EXIF, GPS location, camera serials, and timestamps are removed before download.
- **Drag-to-Redact:** draw pixelate or blackout boxes directly on phone or desktop to hide faces, addresses, phone numbers, or license plates before sharing.
- **Hit Exact KB Limits:** deterministic binary search picks the highest visual quality under your target size (with optional dimension presets like Passport 600×600 or HD 1280px).
- **Batch ZIP Export:** Select or drop multiple photos, apply one size limit and format, and download the cleaned images together as a ZIP with per-photo size summaries.
- **Try Sample Photo:** test instantly using a synthetic delivery-label JPEG containing sample EXIF/GPS tags without selecting any personal file.

## Run Locally & Test

```bash
git clone https://github.com/Pratwhou/cleanpic.git
cd cleanpic
npm test
```

Open `docs/index.html` directly or serve `docs` locally with `python -m http.server 8000 --directory docs`. The checked-in browser script works in both modes. After editing `docs/app.mjs` or `docs/src`, run `npm run build` to refresh it.

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) and open `good first issue` tickets.

## License

GNU AGPLv3 © 2026 Pratwhou — see [LICENSE](LICENSE). Open-source contributions are welcome; derivative works and modified hosted services must remain open source under AGPLv3.
