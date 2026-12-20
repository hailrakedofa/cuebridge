# Cuebridge

Cuebridge is an offline SRT subtitle sync tool for translators, video editors, and anyone matching a local subtitle file to a different cut or frame rate. Shift the entire file with one anchor, or correct growing drift with a second. Compare both tracks against local video and download a new SRT without rewriting the original.

![Cuebridge running the North Pier sample: two timing anchors, the corrected caption, and original vs. corrected tracks](docs/cuebridge-demo.webp)

**Try the built-in North Pier sample:** one offset aligns the first marked line but would leave the “The ferry’s here.” line **1.200 seconds early**. The second anchor matches it at **00:00:35.600**. Click **Original** and **Corrected** without moving the playhead to see the difference. Download the sample result with **Save fixed SRT**.

## Quick start

1. Open [dist/Cuebridge.html](dist/Cuebridge.html) on GitHub, click **Download raw file**, and open the downloaded HTML in a browser. There is nothing to install or serve.
2. Choose **Open SRT** and optionally **Add local video**. Search the cue list for an early line, then click **Use for A**. Scrub the video to the start of that spoken line and choose **Use playhead** for A, or type the target time. The two fine-seek buttons move 100 ms.
3. If the end still drifts, repeat with a much later line using B. Compare tracks and spot-check a cue in the middle of the file.
4. Click **Save fixed SRT**. Match the new file’s name to your video if your player relies on matching names, and keep the original as a backup.

Without a video, type known target timestamps such as `34.4` or `00:00:34.400`. The **North Pier** picture is a synthetic, silent scene embedded in the app. The sample input file is also available in [examples/north-pier.srt](examples/north-pier.srt).

## What the timing map changes

- **One anchor:** add `videoA − subtitleA` to each timestamp.
- **Two anchors:** for each timestamp `t`, compute `videoA + (t − subtitleA) × (videoB − videoA) / (subtitleB − subtitleA)`. Both cue endpoints use the same map, and each endpoint is rounded once to the nearest millisecond.
- **Example:** A changes from `4.000` to `4.400` seconds, and B from `34.000` to `35.600`. The time scale is **1.04×**, the offset at zero is **+240 ms**, and the sample’s final cue moves from **44.000–46.000 s** to **46.000–48.080 s**.
- Captions entirely before zero are omitted, captions crossing zero are trimmed, and a positive cue that rounds to zero length is kept at one millisecond. Cue text, line breaks, and timing-line settings are retained. Export is UTF-8 SubRip with sequential numbering and CRLF line endings.
- Piecewise jumps from inserted or cut scenes need separate timing passes. Cuebridge does not transcribe speech, detect matches automatically, alter the video, or edit text. It processes UTF-8 and BOM-tagged UTF-16 SRT only (up to 5 MiB, 12,000 cues) and can play only codecs supported by your browser. Loading another SRT resets its anchors. Refreshing clears the current session.

## Privacy and development

The app uses no uploads, backend, trackers, remote fonts, storage, account, or network calls. The optional local video is read by your browser through a temporary object URL. The bundled HTML is built from readable source.

```sh
npm run build
npm test
```

[Verification and reproducible browser checks](docs/verification.md) · [Mobile screenshot](docs/cuebridge-mobile.webp)

**Share:** “Cuebridge fixes both a constant subtitle delay and gradual drift. Drop in an SRT, match two spoken moments, and save a corrected subtitle. It’s one HTML file and works offline.”

