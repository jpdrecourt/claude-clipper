/*
 * Claude Clipper — shared clipping core.
 *
 * Loaded in three contexts:
 *   - injected into pages as a content script (after vendor/Readability.js,
 *     vendor/turndown.js and vendor/turndown-plugin-gfm.js)
 *   - imported by the service worker via importScripts (helpers only)
 *   - loaded by test/harness.html
 *
 * Must not touch `document` or `window` at load time — only inside functions
 * that receive a Document explicitly.
 */
(function (global) {
  'use strict';

  // Auto mode uses the Readability article view only when it provably loses
  // nothing: every substantial text block of the page must reappear in the
  // article text. Length ratios are not enough — Readability can pick a large
  // comments section and drop the article itself while keeping 90% of the
  // text. Completeness wins over cleanliness.
  const ARTICLE_MIN_CHARS = 400;
  const SUBSTANTIAL_BLOCK_CHARS = 60;
  const COVERAGE_MAX_CHARS = 1500000; // above this, skip the check and clip full
  const BLOCK_SELECTOR =
    'p, li, td, th, pre, blockquote, h1, h2, h3, h4, h5, h6, dd, dt, figcaption';

  const JUNK_SELECTOR =
    'script, style, noscript, template, svg, canvas, iframe, object, embed, link, meta';

  // ---------------------------------------------------------------------
  // Context-free helpers (also used by the service worker and tests)
  // ---------------------------------------------------------------------

  function sanitizeFilename(title) {
    let name = String(title || '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (name.length > 80) name = name.slice(0, 80).trim();
    name = name.replace(/[. ]+$/, '');
    if (!name) name = 'clip';
    if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(name)) name = 'clip-' + name;
    return name.replace(/ /g, '-');
  }

  function suggestFilename(title) {
    return sanitizeFilename(title) + '.md';
  }

  function b64EncodeUtf8(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  function localISO(d) {
    const pad = (n) => String(n).padStart(2, '0');
    const off = -d.getTimezoneOffset();
    const sign = off >= 0 ? '+' : '-';
    const abs = Math.abs(off);
    return (
      d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) +
      sign + pad(Math.floor(abs / 60)) + ':' + pad(abs % 60)
    );
  }

  function yamlQuote(s) {
    return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s+/g, ' ').trim() + '"';
  }

  function normalizeWS(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function normalizedLength(text) {
    return normalizeWS(text).length;
  }

  // True when every substantial text block of the cleaned page body is
  // present verbatim in the reader-view text.
  function readerViewLosesNothing(bodyClone, articleText) {
    const hay = normalizeWS(articleText);
    const seen = new Set();
    const blocks = bodyClone.querySelectorAll(BLOCK_SELECTOR);
    for (const block of blocks) {
      const text = normalizeWS(block.textContent);
      if (text.length < SUBSTANTIAL_BLOCK_CHARS || seen.has(text)) continue;
      seen.add(text);
      if (hay.indexOf(text) === -1) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------------
  // DOM preparation
  // ---------------------------------------------------------------------

  function stripJunk(root) {
    root.querySelectorAll(JUNK_SELECTOR).forEach((el) => el.remove());
  }

  function hydrateLazyImages(root) {
    root.querySelectorAll('img').forEach((img) => {
      const src = img.getAttribute('src') || '';
      if (src && !src.startsWith('data:')) return;
      const candidate =
        img.getAttribute('data-src') ||
        img.getAttribute('data-lazy-src') ||
        img.getAttribute('data-original');
      if (candidate) img.setAttribute('src', candidate);
    });
  }

  function absolutizeUrls(root, base) {
    if (!base) return;
    const rewrite = (el, attr) => {
      const v = el.getAttribute(attr);
      if (!v || /^(#|data:|javascript:|mailto:)/i.test(v)) return;
      try {
        el.setAttribute(attr, new URL(v, base).href);
      } catch (e) {
        /* leave unresolvable URLs as-is */
      }
    };
    root.querySelectorAll('a[href]').forEach((el) => rewrite(el, 'href'));
    root.querySelectorAll('img[src]').forEach((el) => rewrite(el, 'src'));
  }

  function cleanBodyClone(doc, url) {
    const body = doc.body.cloneNode(true);
    stripJunk(body);
    hydrateLazyImages(body);
    absolutizeUrls(body, url || doc.baseURI);
    return body;
  }

  // ---------------------------------------------------------------------
  // Conversion
  // ---------------------------------------------------------------------

  // Mirror of the gfm plugin's isHeadingRow/isFirstTbody test: true when the
  // plugin would convert this table to a GFM pipe table.
  function isGfmTable(table) {
    const row = table.rows && table.rows[0];
    if (!row) return false;
    const parent = row.parentNode;
    if (parent.nodeName === 'THEAD') return true;
    const prev = parent.previousSibling;
    const isFirstTbody =
      parent.nodeName === 'TBODY' &&
      (!prev || (prev.nodeName === 'THEAD' && /^\s*$/i.test(prev.textContent)));
    if (!(parent.firstChild === row && (parent.nodeName === 'TABLE' || isFirstTbody))) {
      return false;
    }
    for (const n of row.childNodes) {
      if (n.nodeName !== 'TH') return false;
    }
    return true;
  }

  function inLayoutTable(node) {
    const table = node.closest && node.closest('table');
    return !!table && !isGfmTable(table);
  }

  function makeTurndown() {
    const td = new global.TurndownService({
      headingStyle: 'atx',
      hr: '---',
      bulletListMarker: '-',
      codeBlockStyle: 'fenced',
      emDelimiter: '*',
    });
    if (global.turndownPluginGfm) td.use(global.turndownPluginGfm.gfm);
    td.remove(['script', 'style', 'noscript']);

    // The gfm plugin keeps tables without a heading row as raw HTML. Old
    // forum software (vBulletin & co) lays out entire posts with such
    // tables, turning a clip into 90% HTML soup. These rules are added
    // after the plugin, so they win, and flatten layout tables into block
    // content instead. Real data tables (with a heading row) still become
    // GFM pipe tables.
    td.addRule('layoutTable', {
      filter: (node) => node.nodeName === 'TABLE' && !isGfmTable(node),
      replacement: (content) => '\n\n' + content + '\n\n',
    });
    td.addRule('layoutTableChrome', {
      filter: (node) =>
        (node.nodeName === 'THEAD' ||
          node.nodeName === 'TBODY' ||
          node.nodeName === 'TFOOT' ||
          node.nodeName === 'TR') &&
        inLayoutTable(node),
      replacement: (content) => content,
    });
    td.addRule('layoutCell', {
      filter: (node) =>
        (node.nodeName === 'TD' || node.nodeName === 'TH') && inLayoutTable(node),
      replacement: (content) => {
        const trimmed = content.replace(/^\n+|\n+$/g, '');
        return trimmed ? trimmed + '\n\n' : '';
      },
    });
    return td;
  }

  function runReadability(doc) {
    if (typeof global.Readability !== 'function') return null;
    try {
      const article = new global.Readability(doc.cloneNode(true), { keepClasses: false }).parse();
      return article && article.content ? article : null;
    } catch (e) {
      return null;
    }
  }

  function metaContent(doc, selectors) {
    for (const sel of selectors) {
      const el = doc.querySelector(sel);
      const content = el && el.getAttribute('content');
      if (content && content.trim()) return content.trim();
    }
    return null;
  }

  function buildResult(doc, url, mode, markdown, article) {
    const title = (article && article.title) || doc.title || 'Untitled clip';
    const fields = [
      ['title', title],
      ['source', url],
      ['author', (article && article.byline) || metaContent(doc, ['meta[name="author"]'])],
      [
        'published',
        (article && article.publishedTime) ||
          metaContent(doc, ['meta[property="article:published_time"]']),
      ],
      ['site', (article && article.siteName) || metaContent(doc, ['meta[property="og:site_name"]'])],
      [
        'description',
        truncate(
          (article && article.excerpt) ||
            metaContent(doc, ['meta[name="description"]', 'meta[property="og:description"]']),
          300
        ),
      ],
      ['clipped', localISO(new Date())],
      ['mode', mode],
    ];
    let fm = '---\n';
    for (const [key, value] of fields) {
      if (value) fm += key + ': ' + yamlQuote(value) + '\n';
    }
    fm += '---\n';
    const body = markdown.replace(/\n{3,}/g, '\n\n').trim();
    return {
      ok: true,
      mode,
      title,
      url,
      fileName: suggestFilename(title),
      fileText: fm + '\n' + body + '\n',
      chars: body.length,
    };
  }

  function truncate(s, max) {
    if (!s) return null;
    s = s.replace(/\s+/g, ' ').trim();
    return s.length > max ? s.slice(0, max - 1).trim() + '…' : s;
  }

  // ---------------------------------------------------------------------
  // Modes
  // ---------------------------------------------------------------------

  function clipArticle(doc, url) {
    const article = runReadability(doc);
    if (!article) {
      return { ok: false, error: 'Readability could not find an article on this page — try "Clip full page".' };
    }
    const markdown = makeTurndown().turndown(article.content);
    return buildResult(doc, url, 'article', markdown, article);
  }

  function clipFull(doc, url, modeLabel, article) {
    const body = cleanBodyClone(doc, url);
    const markdown = makeTurndown().turndown(body);
    return buildResult(doc, url, modeLabel || 'full', markdown, article);
  }

  function clipAuto(doc, url) {
    const article = runReadability(doc);
    const body = cleanBodyClone(doc, url);
    const bodyLen = normalizedLength(body.textContent);
    if (
      article &&
      normalizedLength(article.textContent) >= ARTICLE_MIN_CHARS &&
      bodyLen <= COVERAGE_MAX_CHARS &&
      readerViewLosesNothing(body, article.textContent)
    ) {
      const markdown = makeTurndown().turndown(article.content);
      return buildResult(doc, url, 'article (auto)', markdown, article);
    }
    const markdown = makeTurndown().turndown(body);
    return buildResult(doc, url, 'full (auto)', markdown, article);
  }

  function clipSelection(doc, url, opts) {
    const sel = (opts && opts.selection) || (doc.getSelection ? doc.getSelection() : null);
    if (!sel || sel.rangeCount === 0) {
      return { ok: false, error: 'Nothing is selected on this page.' };
    }
    const container = doc.createElement('div');
    for (let i = 0; i < sel.rangeCount; i++) {
      container.appendChild(sel.getRangeAt(i).cloneContents());
    }
    if (!container.textContent.trim()) {
      return { ok: false, error: 'The selection is empty.' };
    }
    stripJunk(container);
    hydrateLazyImages(container);
    absolutizeUrls(container, url || doc.baseURI);
    const markdown = makeTurndown().turndown(container);
    return buildResult(doc, url, 'selection', markdown, null);
  }

  // ---------------------------------------------------------------------
  // Entry point
  // ---------------------------------------------------------------------

  function clip(doc, mode, opts) {
    opts = opts || {};
    const url = opts.url || (doc.location && doc.location.href) || doc.baseURI || '';
    try {
      switch (mode) {
        case 'article':
          return clipArticle(doc, url);
        case 'full':
          return clipFull(doc, url);
        case 'selection':
          return clipSelection(doc, url, opts);
        case 'auto':
        default:
          return clipAuto(doc, url);
      }
    } catch (e) {
      return { ok: false, error: String((e && e.stack) || e) };
    }
  }

  global.ClaudeClipCore = {
    clip,
    sanitizeFilename,
    suggestFilename,
    b64EncodeUtf8,
    localISO,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
