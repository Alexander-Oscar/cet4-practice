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

  var api = { splitSentences: splitSentences, chunkText: chunkText };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.CET4Paginate = api;
})(typeof window !== "undefined" ? window : global);
