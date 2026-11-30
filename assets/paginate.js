/* CET-4 Practice — pure pagination helpers (no DOM dependency).
 *
 * chunkText() splits a long block of text into chunks that each fit one
 * page, using a caller-supplied measure(text) -> height in px callback.
 * The browser passes a real DOM measurement; node tests pass a model.
 * Guarantee: concatenating the returned chunks reproduces the input
 * exactly (no text is dropped, reordered or summarized).
 *
 * UMD-ish: window.CET4Paginate in the browser, module.exports in node. */
(function (global) {
  "use strict";

  /* Split text into sentences. Works for Chinese (。！？；) and English
   * (. ! ?). A trailing fragment without a terminator is kept as-is. */
  function splitSentences(text) {
    var m = text.match(/[^。！？；.!?\n]+[。！？；.!?]*\s*/g);
    if (m && m.length) return m;
    return [text];
  }

  /* Greedily pack sentences into chunks whose measured height <= maxH.
   * A single over-tall sentence is split by words (whitespace runs kept);
   * a single over-tall word is split by characters. Every input character
   * lands in exactly one chunk, in order. */
  function chunkText(text, maxH, measure) {
    var chunks = [];
    var cur = "";
    function flush() { if (cur) { chunks.push(cur); cur = ""; } }
    function pushPiece(piece) {
      var trial = cur + piece;
      if (measure(trial) <= maxH) { cur = trial; return; }
      flush();
      if (measure(piece) <= maxH) { cur = piece; return; }
      // sentence alone is too tall: split by words, keeping whitespace
      var words = piece.split(/(\s+)/);
      var wcur = "";
      words.forEach(function (w) {
        if (!w) return;
        var t = wcur + w;
        if (measure(t) <= maxH) { wcur = t; return; }
        if (wcur) chunks.push(wcur);
        if (measure(w) <= maxH) { wcur = w; return; }
        // single word alone is too tall: split by characters
        var ccur = "";
        w.split("").forEach(function (ch) {
          var t2 = ccur + ch;
          if (measure(t2) <= maxH) { ccur = t2; }
          else { if (ccur) chunks.push(ccur); ccur = ch; }
        });
        wcur = ccur;
      });
      cur = wcur;
    }
    splitSentences(text).forEach(pushPiece);
    flush();
    return chunks;
  }

  /* ---------- gesture & lookup helpers (pure / DOM-light) ---------- */

  /* Fast-swipe page-turn decision.
   * dx, dy: total displacement in CSS px from gesture start.
   * dtMs: elapsed ms since gesture start.
   * canPan: true when a slow drag already means something else (move mode /
   * zoomed-in pan, or drawing) — then only a fast flick turns the page.
   * Returns "next" | "prev" | null.
   * Thresholds: min 30px horizontal, horizontal-dominant (>= 1.2x the
   * vertical travel), fast = >= 0.35 px/ms (~350 px/s). In reading mode a
   * slow drag of >= 60px also turns (keeps the old behaviour). */
  function decideSwipe(dx, dy, dtMs, canPan) {
    var adx = Math.abs(dx), ady = Math.abs(dy);
    if (adx < 30) return null;
    if (adx < ady * 1.2) return null;
    var speed = adx / Math.max(dtMs, 1);
    if (speed >= 0.35) return dx < 0 ? "next" : "prev";
    if (!canPan && adx >= 60) return dx < 0 ? "next" : "prev";
    return null;
  }

  /* Clamp one pan axis after a zoom/pan change. If the content fits the
   * viewport it is centred; otherwise the offset is clamped so the content
   * always covers the viewport and can never be panned out of sight.
   * Pure — same formula the reader's clampPan() applies per axis. */
  function clampPanValue(pos, viewSize, contentSize) {
    if (contentSize <= viewSize) return (viewSize - contentSize) / 2;
    return Math.max(viewSize - contentSize, Math.min(0, pos));
  }

  /* Double-tap decision for the app-level zoom toggle: two taps within
   * 300ms and 24px of each other. Pure. */
  function matchDoubleTap(prev, cur) {
    if (!prev || !cur) return false;
    var dt = cur.t - prev.t;
    if (dt <= 0 || dt > 300) return false;
    return Math.hypot(cur.x - prev.x, cur.y - prev.y) <= 24;
  }

  /* Find the word span (.w) at a screen point, for long-press lookup.
   * doc is the Document (passed in so the function stays unit-testable).
   * Tries elementFromPoint first, then caretRangeFromPoint /
   * caretPositionFromPoint, and only accepts a caret hit when the point is
   * actually inside (or within 4px of) the word's rect, so a tap in a gap
   * between words does not translate the neighbour. */
  function pickWordAtPoint(x, y, doc) {
    var w = null, el, range, node, parent, rect;
    if (doc.elementFromPoint) {
      el = doc.elementFromPoint(x, y);
      if (el && el.closest) {
        w = el.closest(".w");
        if (w) return w;
      }
    }
    range = null;
    if (doc.caretRangeFromPoint) range = doc.caretRangeFromPoint(x, y);
    else if (doc.caretPositionFromPoint) {
      var pos = doc.caretPositionFromPoint(x, y);
      if (pos) range = { startContainer: pos.offsetNode };
    }
    if (!range) return null;
    node = range.startContainer;
    if (!node) return null;
    parent = node.nodeType === 1 ? node : node.parentElement;
    if (!parent || !parent.closest) return null;
    w = parent.closest(".w");
    if (!w) return null;
    if (w.getBoundingClientRect) {
      rect = w.getBoundingClientRect();
      if (x < rect.left - 4 || x > rect.right + 4 || y < rect.top - 4 || y > rect.bottom + 4) return null;
    }
    return w;
  }

  var api = { splitSentences: splitSentences, chunkText: chunkText, decideSwipe: decideSwipe, pickWordAtPoint: pickWordAtPoint, clampPanValue: clampPanValue, matchDoubleTap: matchDoubleTap };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.CET4Paginate = api;
})(typeof window !== "undefined" ? window : global);
