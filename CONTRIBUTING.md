# Contributing to CleanPic

Thanks for helping protect people's photo privacy!

## Workflow

1. Run `npm test` (Node.js 22+).
2. Keep `docs/src/exif.mjs` and `docs/src/sizing.mjs` pure ES modules with zero runtime dependencies.
3. Add synthetic binary test cases in `test/cleanpic.test.mjs` — never commit personal photos containing real EXIF or GPS metadata.
