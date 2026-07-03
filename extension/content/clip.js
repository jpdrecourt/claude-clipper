/*
 * Claude Clipper — content-script message bridge.
 * Injected on demand by the service worker, after the vendor libraries
 * and clip-core.js. Responds synchronously to clip requests.
 */
(function () {
  'use strict';
  if (window.__claudeClipperReady) return;
  window.__claudeClipperReady = true;

  chrome.runtime.onMessage.addListener(function (msg, _sender, sendResponse) {
    if (!msg || msg.type !== 'CLAUDE_CLIP') return;
    let result;
    try {
      result = ClaudeClipCore.clip(document, msg.mode || 'auto');
    } catch (e) {
      result = { ok: false, error: String((e && e.stack) || e) };
    }
    sendResponse(result);
  });
})();
