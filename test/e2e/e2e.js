/*
 * End-to-end test for the Claude Clipper extension.
 *
 * Two phases (see run.sh, which orchestrates them):
 *
 *   node e2e.js prepare   copies extension/ to a work dir and adds localhost
 *                         host_permissions (a programmatic clip has no user
 *                         gesture, hence no activeTab grant); prints the dir
 *
 *   node e2e.js run       serves a sample page, connects to a browser already
 *                         running with --remote-debugging-port=9223 and the
 *                         prepared extension loaded, clips through the real
 *                         service worker, and verifies the downloaded file
 *
 * The browser is launched externally (run.sh) because Chrome-branded builds
 * removed --load-extension (Brave kept it), and because spawning the browser
 * from node proved unreliable in sandboxed shells.
 *
 * Requires: npm install (puppeteer-core), Brave.
 */
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

const WORK = path.join(os.tmpdir(), 'claude-clipper-e2e');
const EXT_DIR = path.join(WORK, 'extension');
const DL_DIR = path.join(WORK, 'downloads');
const EXT_SRC = path.join(__dirname, '..', '..', 'extension');
const PORT = 18342;
const DEBUG_URL = 'http://127.0.0.1:9223';

const LOREM =
  'The quick brown fox jumps over the lazy dog while the orchestra tunes to a wandering A. ' +
  'Every window in the street holds a different weather, and the radio keeps time with the kettle. ';

const PAGE =
  '<!doctype html><html><head><meta charset="utf-8">' +
  '<title>E2E: Live Extension Clip Test</title>' +
  '<meta name="author" content="E2E Author"></head><body>' +
  '<nav><a href="/">Home</a></nav>' +
  '<article><h1>Live clip test</h1>' +
  '<p>E2E-FIRST-MARKER ' + LOREM + LOREM + '</p>' +
  '<p>E2E-SECOND-MARKER with a <a href="deep/relative.html">relative link</a>. ' + LOREM + '</p>' +
  '</article></body></html>';

let failures = 0;
function fail(msg) { failures++; console.log('[E2E-FAIL] ' + msg); }
function pass(msg) { console.log('[E2E-PASS] ' + msg); }

function prepare() {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(DL_DIR, { recursive: true });
  fs.cpSync(EXT_SRC, EXT_DIR, { recursive: true });
  const manifestPath = path.join(EXT_DIR, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.host_permissions = ['http://127.0.0.1/*'];
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(EXT_DIR);
}

async function run() {
  const puppeteer = require('puppeteer-core');

  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(PAGE);
  });
  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

  const browser = await puppeteer.connect({ browserURL: DEBUG_URL, protocolTimeout: 30000 });

  try {
    // must be set before the download starts; note that the CDP override
    // renames downloads, so file-path assertions use the extension's own
    // report (chrome.downloads.search) and content assertions use the file
    const cdp = await browser.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: DL_DIR,
      eventsEnabled: true,
    });

    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:' + PORT + '/post', { waitUntil: 'load' });

    const swTarget = await browser.waitForTarget(
      (t) => t.type() === 'service_worker' && t.url().indexOf('background.js') !== -1,
      { timeout: 15000 }
    );
    const worker = await swTarget.worker();

    const result = await worker.evaluate(async () => {
      const tabs = await chrome.tabs.query({ url: 'http://127.0.0.1/*' });
      if (!tabs.length) return { error: 'no matching tab' };
      const payload = await requestClip(tabs[0].id, 'auto');
      if (!payload) return { error: 'no payload' };
      if (!payload.ok) return { error: 'payload error: ' + payload.error };
      await doClip(tabs[0], 'auto');
      await new Promise((r) => setTimeout(r, 2000));
      const items = await chrome.downloads.search({ limit: 1, orderBy: ['-startTime'] });
      return {
        ok: true,
        mode: payload.mode,
        fileName: payload.fileName,
        chars: payload.chars,
        dlState: items[0] && items[0].state,
        dlError: items[0] && items[0].error,
      };
    });

    console.log('[E2E-info] worker result: ' + JSON.stringify(result));
    if (!result || !result.ok) {
      fail('service worker clip failed: ' + JSON.stringify(result));
      return;
    }
    pass('injection + messaging + conversion (mode=' + result.mode + ', ' + result.chars + ' chars)');

    if (result.dlState !== 'complete') {
      fail('download state: ' + result.dlState + ' (' + result.dlError + ')');
      return;
    }
    pass('download completed (extension chose claude-clips/' + result.fileName + ')');

    let file = null;
    for (let i = 0; i < 40; i++) {
      const found = fs
        .readdirSync(DL_DIR, { recursive: true })
        .filter((f) => String(f).endsWith('.md'));
      if (found.length) { file = path.join(DL_DIR, String(found[0])); break; }
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!file) { fail('no .md file appeared under ' + DL_DIR); return; }
    pass('file on disk: ' + path.basename(file));

    const text = fs.readFileSync(file, 'utf8');
    const checks = [
      ['front matter opens file', text.indexOf('---\n') === 0],
      ['title field', text.includes('title: "')],
      ['source is the live URL', text.includes('source: "http://127.0.0.1:' + PORT + '/post"')],
      ['author from meta', text.includes('author: "E2E Author"')],
      ['first marker present', text.includes('E2E-FIRST-MARKER')],
      ['second marker present', text.includes('E2E-SECOND-MARKER')],
      ['relative link absolutized', text.includes('http://127.0.0.1:' + PORT + '/deep/relative.html')],
    ];
    for (const [name, ok] of checks) (ok ? pass : fail)(name);
    console.log(failures === 0 ? 'E2E-RESULT: PASS' : 'E2E-RESULT: FAIL');
    if (failures) process.exitCode = 1;
  } finally {
    browser.disconnect();
    server.close();
  }
}

const phase = process.argv[2];
if (phase === 'prepare') prepare();
else if (phase === 'run') {
  run().catch((e) => {
    fail('unhandled: ' + (e && e.stack));
    console.log('E2E-RESULT: FAIL');
    process.exit(1);
  });
} else {
  console.log('usage: node e2e.js prepare|run   (see run.sh)');
  process.exit(2);
}
