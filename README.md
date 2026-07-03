# Claude Clipper

> This extension was thought up by a human and written by **Fable 5**
> (Anthropic's Claude Fable 5 model) — no human wrote the code. Released into
> the public domain under [The Unlicense](LICENSE); do anything you like with it.

A minimal Chrome/Brave extension that replaces the unsupported MarkDownload
clipper for one specific job: **handing web pages to Claude**.

Claude (Code or claude.ai) often cannot fetch pages that a human can open
without thinking — Cloudflare "verify you are human" walls, login-only forums,
paywalls, JavaScript-rendered threads. This extension turns the page you are
looking at — the *rendered* DOM, after scripts, after login — into a Markdown
file in a fixed folder that Claude reads directly from disk.

## The loop

1. Claude hits a blocked page and asks: *"please clip `<URL>`"*.
2. You open the page in Brave/Chrome (clearing whatever wall it has) and press
   **Alt+Shift+M** — or click the clay toolbar icon.
3. The page lands as `~/Downloads/claude-clips/<Title>.md`, with YAML front
   matter recording the source URL, author, date and clip mode.
4. Claude reads the newest file(s) in that folder and continues. No copying,
   no pasting, no moving files.

The badge on the toolbar icon flashes **OK** (green) on success or **!** (red)
on failure — hover the icon to read the error.

## Install (one-time, ~30 seconds)

1. Open `brave://extensions` (or `chrome://extensions`).
2. Enable **Developer mode** (toggle, top right).
3. Click **Load unpacked** and select this project's `extension/` folder.
4. Optional: pin "Claude Clipper" to the toolbar.

The keyboard shortcut is Alt+Shift+M; change it at `brave://extensions/shortcuts`
if it collides with something.

> Updating later: edit the files, then hit the ↻ reload button on the
> extension card. No build step — the extension runs straight from source.

## Clip modes

| Mode | How to trigger | What it does |
|------|----------------|--------------|
| **Auto** | toolbar click / Alt+Shift+M | Reader view *only if it provably loses nothing*; otherwise full page |
| **Full page** | right-click → Clip full page | Whole `<body>` minus scripts/styles — for forums, docs, threads |
| **Article view** | right-click → Clip article view | Mozilla Readability reader mode — clean, but may drop sidebars/comments |
| **Selection** | select text → right-click → Clip selection | Just the selection |

Auto mode's rule is deliberately conservative: it compares every substantial
text block of the page against the reader view and falls back to full page if
*anything* is missing. A length ratio is not enough — Readability can pick a
large comments section and drop the short article itself while keeping 90% of
the text (this exact failure is covered in the test suite, T3b). For a
Claude handoff, noise is cheap; silent loss is catastrophic.

Everything is converted with absolute URLs, GFM tables, fenced code blocks
(with language tags), strikethrough, and lazy-loaded images resolved from
their `data-src` attributes. Layout tables — the kind vBulletin and other
old forum software build entire pages from — are flattened into readable
blocks instead of being kept as raw HTML (Turndown's default for tables
without a heading row); real data tables still become GFM pipe tables. On a
real vBulletin thread page this halved the clip size and removed all raw
HTML.

## Output format

```markdown
---
title: "Thread: modular routing questions"
source: "https://forum.example.com/t/1234"
author: "…"           # when detectable
published: "…"        # when detectable
site: "…"             # when detectable
description: "…"      # when detectable
clipped: "2026-07-03T09:41:12+01:00"
mode: "full (auto)"
---

…markdown body…
```

`conflictAction: uniquify` means repeated clips of the same title become
`Title (1).md`, `Title (2).md` — nothing is ever overwritten.

## For Claude (any session, any project)

- Clips live in `~/Downloads/claude-clips/` (on Windows, `%USERPROFILE%\Downloads\claude-clips\`).
- Newest first: `ls -t ~/Downloads/claude-clips | head`.
- The front matter `source:` field ties each file back to its URL; `mode:`
  tells you whether you're reading a reader view or a full page (full pages
  include nav/boilerplate noise — skim past it).
- When a clip belongs to a project's provenance, copy it into that project's
  `artefacts/` directory yourself; don't ask the user to move files.

Suggested paragraph for the global `~/.claude/CLAUDE.md` (replaces the
MarkDownload reference):

> **Blocked or empty fetches are a hard stop.** If a fetch fails (4xx, 5xx),
> returns a login wall, or loads but contains no useful content, do not
> continue, infer, or write conclusions based on partial sources. Stop, name
> the URL and what went wrong, and ask the user to clip it with the Claude
> Clipper extension (Alt+Shift+M). Clips arrive as Markdown in
> `~/Downloads/claude-clips/` — read the newest file there, then copy it into
> the project's `artefacts/` directory if it is part of the project's sources.
> Wait for the clip before proceeding. A 200 response is not the same as
> usable content.

## Development

```
extension/
  manifest.json            MV3, permissions: activeTab, scripting, downloads, contextMenus
  background.js            service worker: menus, injection, download, badge
  content/clip-core.js     all conversion logic (context-free, testable)
  content/clip.js          message bridge, injected on demand
  vendor/                  Readability 0.6.0, Turndown 7.2.4, turndown-plugin-gfm 1.0.2
  icons/                   generated by tools/make-icons.py
test/harness.html          47 assertions against the real pipeline
test/e2e/                  end-to-end test: real extension in headless Brave
tools/make-icons.py        icon generator (PIL)
```

No host permissions: scripts are injected only into the active tab, only when
you invoke the clipper (`activeTab` + `scripting`). Nothing runs on page load,
nothing phones home, the only output channel is the downloads API.

Run the tests headless:

```bash
"/c/Program Files/Google/Chrome/Application/chrome.exe" --headless --disable-gpu \
  --user-data-dir="$TEMP/clip-test-profile" --virtual-time-budget=5000 \
  --dump-dom "file://$(pwd)/test/harness.html" \
  | grep -E 'CLIP-TESTS|\[FAIL\]'
```

The page title reports `CLIP-TESTS PASS n/n`; failures are listed in the body.

The end-to-end test loads the real extension into headless Brave, clips a
live localhost page through the actual service worker, and verifies the
downloaded file (`E2E-RESULT: PASS`):

```bash
bash test/e2e/run.sh
```

(Brave, not Chrome: Chrome-branded builds removed `--load-extension`.)

### Known limitations (v1)

- Top frame only — content inside cross-origin iframes is not clipped.
- Hidden-but-real content (collapsed spoilers, inactive tab panels) is kept,
  which also means hidden boilerplate (cookie banners, menu templates) is
  kept in full-page mode. Deliberate: completeness over cleanliness.
- Chrome's "Ask where to save each file" setting, if enabled, will prompt on
  every clip. Leave it off for the seamless flow.
- Cannot clip browser-internal pages (`chrome://…`, the Web Store, PDF viewer).

### Ideas for later

- Native-messaging host so clips land directly in the current project's
  `artefacts/` (Claude would write the target path to a config file).
- Clipboard copy alongside the file, for claude.ai web sessions.
- Batch mode: clip all open tabs in a window.

## Credits & license

Thought up and directed by a human (Jean-Philippe Drecourt); written by
**Fable 5** — Anthropic's Claude Fable 5 model. No human wrote the code.

Released into the **public domain** under [The Unlicense](LICENSE). No
attribution required, no warranty. Copy it, fork it, sell it, do whatever
you want.
