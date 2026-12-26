# Changelog

## 0.4.0

- Release version is the plugin version, independent of the DSH version: plugin `0.4.0` supports DeepSeek Harness `0.3.0-rc.5` and `0.4.0-alpha.2`.
- Add `bilibili_cover`: download a video's cover through the shared HTTP client, validate that the response is an image, and save it locally (default `<outDir>/<BVID>/cover.jpg`; `out` overrides the path).
- Add `bilibili_comments`: standalone comment-section access with paging, `hot`/`time` ordering, minimum likes/length filters, bounded child replies and optional Markdown output. The list uses Bilibili's current WBI-signed cursor endpoint (`/x/v2/reply/wbi/main`): `hot` is mode 3, `time` is mode 2, pages follow `pagination_reply.next_offset`, the first page merges the pinned comment, `has_more` follows `cursor.is_end`, and `total` is `cursor.all_count`. Risk-control rejections (business codes, HTTP 403/412/429, or a code-0 `data.v_voucher` challenge) are explicit errors rather than empty pages. The existing `bilibili_video_info` comment fallback keeps its original summary shape and thresholds.
- `bilibili_series` now walks consecutive pages for `uploads` and collection `videos` up to `limit` (default 30, maximum 500), returns `total` / `returned` / `truncated`, and formats colon-style listing durations correctly. `collections` and the existing default behavior are preserved. `uploads` needs the stored sign-in; signed-out calls may be rejected outright or return risk-control responses (an anonymous probe observed HTTP 412), so the docs no longer claim `-101` is the only signed-out answer.
- Add `bilibili_search`: WBI-signed site-wide video search with `query`, `page` and `order` (`totalrank` / `pubdate` / `click`), normalized titles with highlight HTML removed, normalized durations and counters, and Markdown output. Intended for finding reuploads, clips and live replays of removed videos. A code-0 risk-control challenge (`data.v_voucher`) is reported as an explicit error rather than an empty result, and WBI keys are still read from signed-out `nav` responses (code -101).
- Update the 12-tool documentation and skill workflow: comments may be quoted as reader opinions even when subtitles exist, covers must be downloaded locally with `bilibili_cover`, and a removed original is searched through `bilibili_search` plus full `bilibili_series` upload listings before reporting it unavailable.
- Tests grow from 187 to 214, all passing with `npm run test:inprocess`. Anonymous live probes on 2026-12-27 verified: WBI keys are usable from a signed-out `nav` response (`-101`); the comment endpoint returns 20 comments per page with `mode` 3/2, cursor paging with no overlap, pinned comments in `top_replies`, and working child replies; a code-0 search response carrying `data.v_voucher` is reported as a risk-control error; and signed-out upload listings return HTTP 412 rather than only `-101`.

## 0.3.2

- Compatibility release only; production logic is unchanged. `engines.dsh` now declares `^0.3.0-rc.5 || ^0.4.0-alpha.2`, so both DSH 0.3.0-rc.5 and DSH 0.4.0-alpha.2 satisfy the plugin's declared DSH requirement.
- Peer dependencies now cover both target runtimes: `@deepseek-ai/dsh-tools` `^0.3.0-rc.5 || ^0.4.0-alpha.2`, `@deepseek-ai/cordis` `^4.0.4 || ^4.2.2-alpha.4`, and `@deepseek-ai/schemastery` `^3.18.4 || ^3.20.2-alpha.4`. For cordis and schemastery, the first arm keeps the previously declared range, which already accepts the stable versions shipped with DSH 0.3.0-rc.5 (cordis 4.2.1, schemastery 3.20.1); the prerelease arm accepts the versions shipped with DSH 0.4.0-alpha.2 (cordis 4.2.2-alpha.4, schemastery 3.20.2-alpha.4).
- `package-lock.json` was refreshed with npm: the root package version, `engines`, and peer ranges now match `package.json`, and the recorded peer tree resolves to the DSH 0.4.0-alpha.2 version set. Runtime dependencies are unchanged (`qrcode-generator` only).
- Both README banners and install example tarball names, and the `bilibili-video-analysis` skill metadata, now read 0.3.2. Both READMEs also state the declared DSH and peer compatibility.
- No production code or tests changed; the suite still contains 187 tests, all passing with `npm run test:inprocess`.

## 0.3.1

- Test hardening only; production code is unchanged. A new all-ASCII fixture (`word0` … `word199`, each 5–7 characters) pins `packParts()` to the count-based `blockRanges()`. Because `joinSegments()` inserts a space at every ASCII boundary, the old character walk consumed extra segments and misaligned every later range, so this regression now fails loudly instead of staying green.
- New oversized-block tests cover the separator rule at a boundary between two different source segments (reachable only with a small `maxChars`), plus the variant where the next segment does not fit and forces a flush. They assert exactly one space between the merged segments, no leading or trailing space on a flushed unit, lossless reconstruction, and `part.chars` counting raw text only.
- The unit suite grows from 184 to 187 tests.

## 0.3.0

- Transcript assembly no longer glues adjacent English ASR segments together. `joinSegments()` inserts one space only when an ASCII word character follows another ASCII word character or closing punctuation (`. , ; : ! ? % ) ] } ' "`), and leaves CJK/CJK, CJK/English, English/CJK and punctuation/CJK boundaries verbatim. `groupSegments()` and `toPlainText()` now use it.
- `groupSegments()` records `count` per block, the number of source segments it covers; the character budget is enforced on the joined text. `packParts()` maps blocks back with that count instead of matching character lengths; the old character walk would have shifted every later range by one inserted space.
- `packParts()` splits oversized blocks at segment boundaries and joins the pieces with the same rule. Slices of one split segment are concatenated verbatim, so an English word is never cut by an invented space.
- `stats.chars` and `part.chars` still count **content characters**: the sum of the raw segment texts, without inserted separators. `transcript.json.text` can therefore be a few characters longer than `stats.chars`; the JSON `segments` remain losslessly reconstructible, and `packParts()` still emits every source segment that has text exactly once, in order.
- The optional faster-whisper fallback is now described as covering every Bcut failure — audio download, chunked upload, or poll `state 3` — instead of only a rejected poll, in both READMEs, the registered skill description (`index.js`), `NOTICE` and the `lib/asr.js` module note.
- Both README version banners now read 0.3.0, and the install example uses the tarball name `npm pack` writes for this version.

## 0.2.5

- The README version banners now read 0.2.5, and the install command uses the tarball name `npm pack` writes instead of a version hard-coded in the docs.
- The Bcut fallback wording in the system prompt, the `bilibili_transcribe` description and both READMEs now names every failure that falls back (audio download, part upload, or poll `state 3`), not only a rejected poll.
- New login tests cover the QR success path: `pollQrLogin` writes the file `resolveCookieFile` selected with `source: "qrcode"`, and the `bilibili_login` poll tool honours `BILIBILI_COOKIE_FILE` instead of the `$DSH_HOME` default.

## 0.2.4

- Bcut ASR now downloads the DASH audio and uploads it in `per_size` parts instead of POSTing the signed audio URL. The old submit form was rejected with poll `state 3` after about two seconds; the upload path returned 74 segments for a 191 s video in 3.3 s, 738 for 30 min in 11 s, and 1,547 for 66 min in 30.3 s. The 10-minute limit was never real and is removed from the docs.
- A progressive `durl` stream (video+audio) has no DASH audio track to upload: the tool reports that explicitly and suggests `provider: "faster-whisper"` instead of pretending to succeed.
- `BILIBILI_COOKIE_FILE` now governs reads, QR-login writes and device-id persistence (previously only `$DSH_HOME/.env` was consulted for reads, so a login write and a request read could use different files).
- A stored jar with only `buvid3`/`buvid4` is no longer discarded; `loadCredentials` returns it and reports `loggedIn` separately. Missing anonymous device ids are fetched from the SPI endpoint and merged into the jar, best-effort and without sending the session cookie.
- `saveCookieFile` validates its options and requires an explicit source; the old `(path, cookies)` mistake can no longer silently overwrite the default file with an empty jar.
- Login guidance and the `bilibili_login` description are path-based; `bilibili_series` and `bilibili_frames` document their sign-in requirements.
- `pickLowestAudio` falls back to ascending stream `id` when no candidate advertises a usable bandwidth.

## 0.2.3

- Retry only the Windows ffmpeg DLL-init failure (`0xC0000142` / `3221225794`) once.
- Report a final refinement failure as `skipped`, not `failed`; frames are still captured.
- Do not retry a genuine ffmpeg decode failure.

## 0.2.2

- Reader-facing frame-gallery hint; suitable-only frames and local `frames/` images.
- Multi-part frame links preserve `?p=<PAGE>&t=<seconds>`.
- Warn before Bcut when the video is longer than 600 seconds.
- Copy the cover locally as `frames/cover.jpg` for a network-free report.

## 0.2.1

- Login `poll` reads the last QR state file when `qrcode_key` is omitted.
- Regression tests for the login fallback.
- Version bump so a same-profile reinstall actually replaces 0.2.0.

## 0.2.0

- Fork of `dsh-bilibili-summary` 0.1.3 with the `bilibili-video-analysis` skill.
- Long-transcript parts, cursors, time index, gaps, and literal search.
- Picture-driven local/remote frame capture with scene alignment and sharpness refinement.
- Optional vision descriptions and citation hints.
- Bcut no-subtitle ASR with paged output; optional faster-whisper fallback.
- QR login, bilingual subtitle merge, Bilibili AI summary, comments fallback, series listing.
