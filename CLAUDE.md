# Claude Clipper

MV3 Chrome/Brave extension: clips the current page (rendered DOM) to Markdown
in `~/Downloads/claude-clips/` so Claude can read human-accessible pages
(Cloudflare walls, login-only forums) directly from disk. See README.md for
the full design.

## Working on this repo

- No build step. The extension runs from `extension/` as-is; after edits the
  user reloads it at `brave://extensions`.
- All conversion logic lives in `extension/content/clip-core.js`, which is
  context-free (never touches `document`/`window` at load time) so the same
  file runs as a content script, in the service worker via `importScripts`,
  and in the test harness.
- **Run the tests after any change to clip-core.js**:

  ```bash
  "/c/Program Files/Google/Chrome/Application/chrome.exe" --headless --disable-gpu \
    --user-data-dir="$TEMP/clip-test-profile" --virtual-time-budget=5000 \
    --dump-dom "file:///C:/Users/jpdre/Documents/Projects/260703-Markdown-Clipper/test/harness.html" \
    | grep -E 'CLIP-TESTS|\[FAIL\]'
  ```

- Invariant to preserve: **auto mode must never silently lose page content**.
  Reader view is only used when every substantial text block reappears in it
  (see `readerViewLosesNothing`). Test T3b guards the failure mode where
  Readability picks a comments section and drops the article.
- Vendored libraries in `extension/vendor/` are pinned copies — do not edit
  them; update by re-downloading and re-running the harness.
- Gotcha (tooling, not code): writing `\uXXXX` escapes through the Write tool
  decodes them into literal control characters. Use `\xNN` textual escapes in
  source instead.
