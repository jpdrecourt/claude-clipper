/*
 * Claude Clipper — service worker.
 * Injects the clipping scripts on demand, receives the markdown payload,
 * and saves it to Downloads/claude-clips/ via the downloads API.
 */
'use strict';

importScripts('content/clip-core.js');

const CLIP_DIR = 'claude-clips';

const INJECT_FILES = [
  'vendor/Readability.js',
  'vendor/turndown.js',
  'vendor/turndown-plugin-gfm.js',
  'content/clip-core.js',
  'content/clip.js',
];

const MENUS = [
  { id: 'clip-auto', title: 'Clip page (auto)', contexts: ['page', 'selection', 'link', 'image'] },
  { id: 'clip-full', title: 'Clip full page', contexts: ['page', 'selection', 'link', 'image'] },
  { id: 'clip-article', title: 'Clip article view (reader mode)', contexts: ['page', 'selection', 'link', 'image'] },
  { id: 'clip-selection', title: 'Clip selection', contexts: ['selection'] },
  { id: 'show-last-clip', title: 'Show last clip in folder', contexts: ['action'] },
];

const MENU_MODES = {
  'clip-auto': 'auto',
  'clip-full': 'full',
  'clip-article': 'article',
  'clip-selection': 'selection',
};

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const menu of MENUS) chrome.contextMenus.create(menu);
  });
});

chrome.action.onClicked.addListener((tab) => doClip(tab, 'auto'));

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'show-last-clip') return showLastClip();
  const mode = MENU_MODES[info.menuItemId];
  if (mode && tab && tab.id != null) doClip(tab, mode);
});

async function doClip(tab, mode) {
  try {
    const payload = await requestClip(tab.id, mode);
    if (!payload) throw new Error('No response from the page.');
    if (!payload.ok) throw new Error(payload.error || 'Clip failed.');
    const dataUrl =
      'data:text/markdown;charset=utf-8;base64,' + ClaudeClipCore.b64EncodeUtf8(payload.fileText);
    await chrome.downloads.download({
      url: dataUrl,
      filename: CLIP_DIR + '/' + payload.fileName,
      conflictAction: 'uniquify',
      saveAs: false,
    });
    flashBadge(tab.id, 'OK', '#1a7f37', 'Clipped (' + payload.mode + ') to Downloads/' + CLIP_DIR + '/' + payload.fileName);
  } catch (e) {
    console.error('[Claude Clipper]', e);
    flashBadge(tab.id, '!', '#cf222e', 'Clip failed: ' + ((e && e.message) || e));
  }
}

async function requestClip(tabId, mode) {
  const msg = { type: 'CLAUDE_CLIP', mode };
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch (_) {
    // Content scripts not present yet on this page — inject, then retry.
    await chrome.scripting.executeScript({ target: { tabId }, files: INJECT_FILES });
    return chrome.tabs.sendMessage(tabId, msg);
  }
}

function flashBadge(tabId, text, color, title) {
  const ignore = () => {};
  chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(ignore);
  chrome.action.setBadgeText({ tabId, text }).catch(ignore);
  if (title) chrome.action.setTitle({ tabId, title }).catch(ignore);
  setTimeout(() => {
    chrome.action.setBadgeText({ tabId, text: '' }).catch(ignore);
    chrome.action.setTitle({ tabId, title: '' }).catch(ignore);
  }, 4000);
}

function showLastClip() {
  chrome.downloads.search(
    {
      filenameRegex: 'claude.clips',
      orderBy: ['-startTime'],
      limit: 1,
      exists: true,
      state: 'complete',
    },
    (results) => {
      if (results && results.length) chrome.downloads.show(results[0].id);
      else chrome.downloads.showDefaultFolder();
    }
  );
}
