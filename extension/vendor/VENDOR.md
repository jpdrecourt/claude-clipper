# Vendored libraries

Pinned copies, downloaded 2026-07-03 from jsdelivr. Do not edit; re-download
to update, then run test/harness.html.

| File | Package | Version | License |
|------|---------|---------|---------|
| Readability.js | @mozilla/readability | 0.6.0 | Apache-2.0 |
| turndown.js | turndown | 7.2.4 | MIT |
| turndown-plugin-gfm.js | turndown-plugin-gfm | 1.0.2 | MIT |

Sources:
- https://cdn.jsdelivr.net/npm/@mozilla/readability@0.6.0/Readability.js
- https://cdn.jsdelivr.net/npm/turndown@7.2.4/dist/turndown.js
- https://cdn.jsdelivr.net/npm/turndown-plugin-gfm@1.0.2/dist/turndown-plugin-gfm.js

All three load as plain scripts and expose the globals `Readability`,
`TurndownService` and `turndownPluginGfm`, which is what the content-script
injection in background.js relies on.
