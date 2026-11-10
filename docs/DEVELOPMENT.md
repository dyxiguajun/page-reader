# Development

Page Reader uses vanilla JavaScript modules and Chrome Manifest V3. There is no runtime dependency or bundler. Development uses Node.js, Playwright and Python 3 (for packaging).

```sh
npm ci
npx playwright install chromium
npm run check
npm test
npm run test:browser
npm run package
```

The ZIP is generated under `dist/`. Tests use local, synthetic pages. Playwright covers both the real toolbar popup's dimensions and capture/copy flows using a local fixture bridge. The automated suite does not claim compatibility with every authenticated site or browser.

To try a sample manually, run `node scripts/fixture-server.mjs` and open `http://127.0.0.1:4173/tests/fixtures/workspace.html`. With that server running, `npm run screenshots` generates previews and contrast samples under `test-results/`. Run `node scripts/report-results.mjs` after the browser suite for a compact summary there. Those generated files are excluded from Git and the package.

- `src/extractor.js`: read-only DOM capture, including visible text, links, table structure and accessible frames.
- `src/markdown.js`, `src/links.js`, `src/redact.js`: Markdown rendering, link rules and optional masking.
- `src/popup.*`, `src/surface.js`, `src/settings.js`: toolbar UI, sizing and local preferences.
- `src/chunks.js`: lossless splitting and completeness checks. Checksums detect copy errors; they are not signatures.

[UI guidelines](UI_GUIDELINES.md)
