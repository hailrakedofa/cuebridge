# Verification

## Checked

- **13 Node test suites** covering 6,800 generated timing, conversion and index scenarios, plus exact hand cases: malformed SRT and Unicode, out-of-order and overlapping cues, correction with one/two anchors, millisecond rounding, zero clipping, out-of-range anchors, and parse/export roundtrips.
- **149 offline Chromium assertions** against the compiled `file:` HTML, including **23 viewport widths** (320–1920 px), **7 axe scans**, real file pickers, a locally generated WebM decoded to actual pixels, play/pause/seeking, touch track selection, an exact exported SRT opened again, unsupported media and invalid subtitle recovery, markup displayed as literal text, and comparison at the same playhead.
- No HTTP(S) requests or page errors during the browser test. Desktop and mobile screenshots were captured from the distribution file and visually inspected.

The included sample exercises a known two-point correction, not speech recognition. Firefox, Safari, physical mobile devices and other video codecs were not verified. Automated axe scans do not replace manual accessibility testing.

## Repeat

Use a modern Node.js, Python 3.10+, Python Playwright, ffmpeg with VP9/Opus encoders, and Chromium.

```sh
npm run build
npm test
python -m pip install playwright
python -m playwright install chromium
python tests/browser.py
```

For a particular Chromium binary or an installed copy of axe-core, set `CHROMIUM_PATH` or `AXE_PATH` to its path. Set `CUEBRIDGE_HTML` to test a downloaded HTML copy, and `CUEBRIDGE_SCREEN_DIR` to capture screenshots in an existing directory. The test makes its video locally; it needs no network once the test dependencies are installed and requires no external media.

