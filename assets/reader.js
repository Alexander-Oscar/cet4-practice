/* CET-4 Practice — reader: paper spread (two-page booklet), answers, audio,
 * lookup, per-page ink with pan + zoom. */
(function () {
  "use strict";
  var C = window.CET4;
  C.applyTheme();
  C.applyFont();

  var params = new URLSearchParams(location.search);
  var slug = params.get("set") || "";
  var titleEl = document.getElementById("paper-title");
  var paperView = document.getElementById("paper-view");
  var answersView = document.getElementById("answers-view");
  var paperWrap = document.querySelector(".wrap");
  var pdfLinks = document.getElementById("pdf-links");
  var audioEl = document.getElementById("audio");
  var audioNote = document.getElementById("audio-note");
  var playBtn = document.getElementById("play-btn");
  var seekEl = document.getElementById("seek");
  var timeLabel = document.getElementById("time-label");
  var doneBtn = document.getElementById("done-toggle");
  var modeBtn = document.getElementById("mode-toggle");
  var inkbar = document.getElementById("inkbar");
  var stageViewport = document.getElementById("stage-viewport");
  var stage = document.getElementById("stage");
  var spreadLabel = document.getElementById("spread-label");
  var measureContent = document.getElementById("measure-content");
  var measureProbeWrap = document.getElementById("measure-probe-wrap");

  var data = null;
  var inkMode = false;
  var penSub = "draw"; // "draw" | "erase" | "move"
  var lookupState = null; // {word, lang, trans}

  /* ---------- sheet geometry (A4 ratio, CSS px) ---------- */
  var SHEET_W = 720, SHEET_H = 1018, SHEET_GAP = 24;
  var SPREAD_W = SHEET_W * 2 + SHEET_GAP;
  var PAD_T = 64, PAD_B = 56;
  var CONTENT_H = SHEET_H - PAD_T - PAD_B; // 898
  var BLOCK_MARGIN = { p: 16, h2: 32, note: 20, masthead: 18 };

  /* ---------- helpers ---------- */
  function esc(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function fmtTime(sec) {
    if (!isFinite(sec)) return "0:00";
    sec = Math.max(0, Math.floor(sec));
    return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
  }
  function paragraphs(text) {
    return text.split(/\n\s*\n/).map(function (chunk) {
      return "<p>" + esc(chunk).replace(/\n/g, "<br>") + "</p>";
    }).join("");
  }

  /* ---------- tabs ---------- */
  var tabPaper = document.getElementById("tab-paper");
  var tabAnswers = document.getElementById("tab-answers");
  function showTab(which) {
    var paper = which === "paper";
    paperView.classList.toggle("hidden", !paper);
    answersView.classList.toggle("hidden", paper);
    tabPaper.classList.toggle("on", paper);
    tabAnswers.classList.toggle("on", !paper);
    // paper mode is a fixed app-like viewport (no page scroll); answers scrolls normally
    document.body.style.overflow = paper ? "hidden" : "";
    if (paper) {
      // a leftover scroll offset pushes the stage up under the sticky
      // top bar and hides the first lines, with no pan range to recover
      window.scrollTo(0, 0);
      layoutViewport();
    }
    syncFab();
  }
  tabPaper.addEventListener("click", function () { showTab("paper"); });
  tabAnswers.addEventListener("click", function () { showTab("answers"); });

  /* ---------- theme / font / done ---------- */
  var themeBtn = document.getElementById("theme-toggle");
  function syncThemeBtn() {
    themeBtn.textContent = document.documentElement.getAttribute("data-theme") === "dark" ? "☀️ 浅色" : "🌙 深色";
  }
  themeBtn.addEventListener("click", function () { C.toggleTheme(); syncThemeBtn(); });
  syncThemeBtn();
  document.getElementById("font-minus").addEventListener("click", function () {
    C.bumpFont(-1); repaginate(); layoutViewport();
  });
  document.getElementById("font-plus").addEventListener("click", function () {
    C.bumpFont(1); repaginate(); layoutViewport();
  });

  function syncDoneBtn() {
    var done = C.isDone(slug);
    doneBtn.classList.toggle("on", done);
    doneBtn.textContent = done ? "✓ 已完成（点此取消）" : "✓ 标记已完成";
  }
  doneBtn.addEventListener("click", function () {
    C.setDone(slug, !C.isDone(slug));
    syncDoneBtn();
  });

  /* ---------- blocks & pagination ---------- */
  function buildBlocks() {
    var blocks = [];
    blocks.push({
      type: "masthead",
      html: '<div class="mast-cn">大学英语四级考试</div>'
        + '<div class="mast-en">COLLEGE ENGLISH TEST &mdash; BAND 4</div>'
        + '<div class="mast-sub">' + esc(data.label) + " &middot; 满分 710 分</div>",
    });
    data.sections.forEach(function (sec) {
      if (sec.key === "intro") { blocks.push({ type: "note", text: sec.text }); return; }
      blocks.push({ type: "h2", text: sec.title });
      sec.text.split("\n").forEach(function (line) {
        line = line.trim();
        if (line) blocks.push({ type: "p", text: line });
      });
    });
    return blocks;
  }
  function blockNode(b) {
    var el;
    if (b.type === "masthead") {
      el = document.createElement("div");
      el.className = "masthead";
      el.innerHTML = b.html;
    } else if (b.type === "h2") {
      el = document.createElement("h2");
      el.textContent = b.text;
    } else if (b.type === "note") {
      el = document.createElement("div");
      el.className = "sec-note";
      el.innerHTML = b.text.split("\n").map(function (l) { return esc(l.trim()); }).filter(Boolean).join("<br>");
    } else {
      el = document.createElement("p");
      el.textContent = b.text;
    }
    return el;
  }
  /* Height of one block's text rendered at sheet width (probe path, used
   * only when splitting an oversized block). */
  function measureTextHeight(type, text) {
    var tag = type === "h2" ? "h2" : (type === "note" ? "div" : "p");
    var el = document.createElement(tag);
    if (type === "note") el.className = "sec-note";
    el.textContent = text;
    measureProbeWrap.innerHTML = "";
    measureProbeWrap.appendChild(el);
    return el.offsetHeight + (BLOCK_MARGIN[type] || 0);
  }
  /* Flow blocks into pages of CONTENT_H using real layout measurement.
   * Never drops content: a block taller than one page is split by sentence
   * (then word, then character) via CET4Paginate.chunkText. */
  function chunkBlock(b) {
    var text = b.text || "";
    if (!text) return [];
    if (window.CET4Paginate) {
      return window.CET4Paginate.chunkText(text, CONTENT_H - 16, function (t) {
        return measureTextHeight(b.type, t);
      });
    }
    return [text];
  }
  function paginateBlocks(blocks) {
    var pagesOut = [];
    var cur = [];
    measureContent.innerHTML = "";
    function addBlock(b) {
      var node = blockNode(b);
      measureContent.appendChild(node);
      if (measureContent.scrollHeight <= CONTENT_H) { cur.push(b); return; }
      measureContent.removeChild(node);
      if (cur.length === 0) {
        var chunks = chunkBlock(b);
        chunks.forEach(function (ch, i) {
          var pb = { type: b.type, text: ch };
          if (i < chunks.length - 1) pagesOut.push([pb]);
          else {
            cur.push(pb);
            measureContent.appendChild(blockNode(pb));
          }
        });
        if (!chunks.length) { // safety: never drop a block (e.g. masthead)
          cur.push(b);
          measureContent.appendChild(node);
        }
      } else {
        pagesOut.push(cur);
        cur = [];
        measureContent.innerHTML = "";
        addBlock(b); // retry on a fresh page (now empty -> fits or splits)
      }
    }
    blocks.forEach(addBlock);
    if (cur.length) pagesOut.push(cur);
    // widow control: never end a page with a section heading
    for (var i = 0; i < pagesOut.length - 1; i++) {
      var last = pagesOut[i][pagesOut[i].length - 1];
      if (last && last.type === "h2") {
        pagesOut[i + 1].unshift(pagesOut[i].pop());
        if (!pagesOut[i].length) { pagesOut.splice(i, 1); i--; }
      }
    }
    return pagesOut;
  }

  var pages = []; // arrays of blocks
  var spreadIndex = 0; // view index: spread # in double mode, page # in single mode
  /* Single-page mode for phones: one sheet fills the screen instead of a
   * two-page spread shrunk to half width. Remembered per device; narrow
   * screens default to single, wide screens to double. */
  var viewMode = "spread";
  try {
    var savedMode = localStorage.getItem("cet4.viewMode");
    if (savedMode === "single" || savedMode === "spread") viewMode = savedMode;
    else if (window.innerWidth < 760) viewMode = "single";
  } catch (e) { if (window.innerWidth < 760) viewMode = "single"; }
  function isSingle() { return viewMode === "single"; }
  function viewWidth() { return isSingle() ? SHEET_W : SPREAD_W; }
  function firstPageIndex() { return isSingle() ? spreadIndex : spreadIndex * 2; }
  var turning = false; // page-turn animation in progress (locks re-entry)
  var reduceMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  function evtTime(e) {
    return (typeof e.timeStamp === "number" && e.timeStamp > 0) ? e.timeStamp : Date.now();
  }
  function totalSpreads() {
    return Math.max(1, isSingle() ? pages.length : Math.ceil(pages.length / 2));
  }
  function repaginate() {
    if (!data) return;
    var first = firstPageIndex();
    pages = paginateBlocks(buildBlocks());
    spreadIndex = Math.max(0, Math.min(totalSpreads() - 1,
      isSingle() ? first : Math.floor(first / 2)));
    renderSpread();
  }

  /* ---------- spread rendering ---------- */
  function makeSheet(blocks, pageIndex) {
    var sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.dataset.page = pageIndex;
    var content = document.createElement("div");
    content.className = "sheet-content";
    if (blocks) blocks.forEach(function (b) { content.appendChild(blockNode(b)); });
    else content.innerHTML = '<div class="sheet-blank"></div>';
    var footer = document.createElement("div");
    footer.className = "sheet-footer";
    footer.textContent = "— 第 " + (pageIndex + 1) + " 页 —";
    var canvas = document.createElement("canvas");
    canvas.className = "ink-sheet";
    canvas.dataset.page = pageIndex;
    var dpr = window.devicePixelRatio || 1;
    canvas.width = SHEET_W * dpr;
    canvas.height = SHEET_H * dpr;
    canvas.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0);
    sheet.appendChild(content);
    sheet.appendChild(footer);
    sheet.appendChild(canvas);
    return sheet;
  }
  function renderSpread() {
    stage.innerHTML = "";
    stage.classList.toggle("single", isSingle());
    var spread = document.createElement("div");
    spread.className = "spread" + (isSingle() ? " single" : "");
    var i1 = firstPageIndex(), i2 = i1 + 1;
    spread.appendChild(makeSheet(pages[i1], i1));
    if (!isSingle()) spread.appendChild(makeSheet(pages[i2], i2));
    stage.appendChild(spread);
    C.tokenize(stage);
    setupSheetCanvases();
    updateSpreadLabel();
    applyView();
  }
  function updateSpreadLabel() {
    if (isSingle()) {
      spreadLabel.textContent = "第 " + (spreadIndex + 1) + " 页 / 共 " + pages.length + " 页";
    } else {
      var first = spreadIndex * 2 + 1;
      var last = Math.min(first + 1, pages.length);
      spreadLabel.textContent = pages.length > 1
        ? "第 " + first + "–" + last + " 页 / 共 " + pages.length + " 页"
        : "第 1 页 / 共 1 页";
    }
    document.getElementById("spread-prev").textContent = isSingle() ? "‹ 上一页" : "‹ 上一跨页";
    document.getElementById("spread-next").textContent = isSingle() ? "下一页 ›" : "下一跨页 ›";
    document.getElementById("spread-prev").disabled = spreadIndex <= 0;
    document.getElementById("spread-next").disabled = spreadIndex >= totalSpreads() - 1;
  }
  /* Page turn with a book-like animation: the current spread slides out
   * with a slight 3D tilt (~180ms, ease-in), the new spread slides in from
   * the other side (~220ms, ease-out), ~400ms total. The animation only
   * moves the .spread element's transform — sheet content and ink canvases
   * are untouched, so strokes stay glued to their pages. A swipe that
   * lands mid-animation is no longer swallowed: the latest requested
   * direction is queued (pendingTurn) and runs as soon as the animation
   * finishes; reduced-motion users get an instant switch. */
  var pendingTurn = 0; // queued turn direction (+1 / -1) while `turning`
  function goSpread(i, animate) {
    var next = Math.max(0, Math.min(totalSpreads() - 1, i));
    if (next === spreadIndex) return;
    if (animate === false || reduceMotion) {
      spreadIndex = next;
      pendingTurn = 0;
      renderSpread();
      return;
    }
    if (turning) {
      pendingTurn = next > spreadIndex ? 1 : -1;
      return;
    }
    var dir = next > spreadIndex ? "next" : "prev";
    turning = true;
    cancelLP();
    var outClass = dir === "next" ? "turn-out-next" : "turn-out-prev";
    var inClass = dir === "next" ? "turn-in-next" : "turn-in-prev";
    var spreadEl = stage.querySelector(".spread");
    function finishTurn() {
      spreadIndex = next;
      renderSpread();
      var newSpread = stage.querySelector(".spread");
      if (newSpread) {
        newSpread.classList.add(inClass);
        void newSpread.offsetWidth; // force reflow so the transition runs
        newSpread.classList.remove(inClass);
      }
      setTimeout(function () {
        turning = false;
        var p = pendingTurn;
        pendingTurn = 0;
        if (p) goSpread(spreadIndex + p);
      }, 220);
    }
    if (spreadEl) {
      spreadEl.classList.add(outClass);
      setTimeout(finishTurn, 180);
    } else {
      finishTurn();
    }
  }
  document.getElementById("spread-prev").addEventListener("click", function () { goSpread(spreadIndex - 1); });
  document.getElementById("spread-next").addEventListener("click", function () { goSpread(spreadIndex + 1); });
  function syncViewModeBtn() {
    var b = document.getElementById("view-mode-toggle");
    b.textContent = isSingle() ? "📱 单面" : "📖 双面";
    b.classList.toggle("on", isSingle());
  }
  document.getElementById("view-mode-toggle").addEventListener("click", function () {
    var first = firstPageIndex(); // keep the same page in view across modes
    viewMode = isSingle() ? "spread" : "single";
    try { localStorage.setItem("cet4.viewMode", viewMode); } catch (e) {}
    spreadIndex = isSingle()
      ? Math.min(first, Math.max(0, pages.length - 1))
      : Math.floor(first / 2);
    syncViewModeBtn();
    renderSpread();
    layoutViewport();
    resetView();
  });
  syncViewModeBtn();
  document.addEventListener("keydown", function (e) {
    if (paperView.classList.contains("hidden")) return;
    var t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
    if (e.key === "ArrowLeft") goSpread(spreadIndex - 1);
    else if (e.key === "ArrowRight") goSpread(spreadIndex + 1);
  });

  /* ---------- view: fit / zoom / pan ---------- */
  var view = { fit: 1, zoom: 1, tx: 0, ty: 0 };
  function layoutViewport() {
    if (paperView.classList.contains("hidden")) return;
    var top = stageViewport.getBoundingClientRect().top;
    var reserve = 24;
    var nav = document.getElementById("spread-nav");
    if (nav && nav.offsetHeight) reserve += nav.offsetHeight + 12;
    if (!inkbar.classList.contains("hidden")) reserve += inkbar.offsetHeight + 8;
    if (pdfLinks) reserve += pdfLinks.offsetHeight + 8;
    var h = Math.max(320, Math.floor(window.innerHeight - top - reserve));
    if (Math.abs(stageViewport.clientHeight - h) > 1) stageViewport.style.height = h + "px";
    computeFit();
    applyView();
  }
  function computeFit() {
    var vw = stageViewport.clientWidth, vh = stageViewport.clientHeight;
    if (vw <= 0 || vh <= 0) { view.fit = 1; return; }
    view.fit = Math.min(vw / viewWidth(), vh / SHEET_H, 1.5);
    if (!(view.fit > 0)) view.fit = 1;
  }
  function contentSize() {
    var t = view.fit * view.zoom;
    return { w: viewWidth() * t, h: SHEET_H * t, total: t };
  }
  function contentOverflows() {
    var cs = contentSize();
    return cs.w > stageViewport.clientWidth + 1 || cs.h > stageViewport.clientHeight + 1;
  }
  function clampPan() {
    // The spread can never be panned or zoomed out of sight (bug 3 safety
    // net), but allow ~140px of slack past the fitted/clamped position:
    // when the spread fits exactly, a hard centre-lock means the top
    // lines cannot be dragged into view if the stage sits partly under
    // the page chrome — previously only zooming in unlocked movement.
    var vw = stageViewport.clientWidth, vh = stageViewport.clientHeight;
    var cs = contentSize();
    var M = 140;
    function range(pos, vs, csz) {
      var lo = csz <= vs ? (vs - csz) / 2 : vs - csz;
      var hi = csz <= vs ? (vs - csz) / 2 : 0;
      return Math.max(lo - M, Math.min(hi + M, pos));
    }
    view.tx = range(view.tx, vw, cs.w);
    view.ty = range(view.ty, vh, cs.h);
    if (!isFinite(view.tx)) view.tx = 0;
    if (!isFinite(view.ty)) view.ty = 0;
  }
  function applyView() {
    clampPan();
    var t = view.fit * view.zoom;
    stage.style.transform = "translate(" + view.tx + "px," + view.ty + "px) scale(" + t + ")";
    var zl = document.getElementById("zoom-label");
    if (zl) zl.textContent = Math.round(view.zoom * 100) + "%";
    var izl = document.getElementById("ink-zoom-label");
    if (izl) izl.textContent = Math.round(view.zoom * 100) + "%";
    syncFab(); // reset-view button also appears after panning off-centre
  }
  function setZoom(nz, cx, cy) {
    if (!isFinite(nz)) return;
    nz = Math.max(0.5, Math.min(3, nz));
    var vw = stageViewport.clientWidth, vh = stageViewport.clientHeight;
    cx = (cx === undefined) ? vw / 2 : cx;
    cy = (cy === undefined) ? vh / 2 : cy;
    var oldT = view.fit * view.zoom, newT = view.fit * nz;
    if (oldT <= 0) oldT = 1;
    view.tx = cx - (cx - view.tx) * (newT / oldT);
    view.ty = cy - (cy - view.ty) * (newT / oldT);
    view.zoom = nz;
    applyView();
    syncFab(); // the reset-view button appears whenever zoom != 100%
  }
  /* Back to 100% and centred — the always-available escape hatch if the
   * view ever ends up somewhere unexpected. Centres explicitly: with pan
   * slack, setZoom(1) alone would keep an off-centre offset. */
  function resetView() {
    view.zoom = 1;
    var cs = contentSize();
    view.tx = (stageViewport.clientWidth - cs.w) / 2;
    view.ty = (stageViewport.clientHeight - cs.h) / 2;
    applyView();
  }
  document.getElementById("zoom-in").addEventListener("click", function () { setZoom(view.zoom * 1.25); });
  document.getElementById("zoom-out").addEventListener("click", function () { setZoom(view.zoom / 1.25); });
  document.getElementById("zoom-reset").addEventListener("click", function () { setZoom(1); });
  // zoom buttons inside the ink toolbar too: the spread nav (with its own
  // zoom controls) auto-collapses in ink mode, so without these there is
  // no button zoom while holding the pen
  document.getElementById("ink-zoom-in").addEventListener("click", function () { setZoom(view.zoom * 1.25); });
  document.getElementById("ink-zoom-out").addEventListener("click", function () { setZoom(view.zoom / 1.25); });

  /* ---------- gestures: swipe to turn, drag to pan, pinch to zoom ---------- */
  var pointers = new Map(); // id -> {x, y}
  var pinch = null; // {d0, zoom0}
  var gesture = null; // {startX, startY, lastX, lastY, turned, canPan}
  stageViewport.addEventListener("pointerdown", function (e) {
    // NB: no `if (turning) return` here on purpose — a swipe that starts
    // mid-animation must still be recorded so goSpread() can queue it
    // instead of swallowing it (bug 2); drawing still refuses to start
    // mid-turn in the canvas handler below.
    if (e.target.closest && e.target.closest("button")) return;
    if (inkMode && penSub !== "move") {
      // canvas owns drawing/erasing; the viewport only tracks the pointer
      // so a second finger landing on the background can start a pinch
      inkPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (inkPointers.size === 2) beginInkPinch();
      return;
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      var pts = Array.from(pointers.values());
      pinch = {
        d0: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        zoom0: view.zoom,
      };
      if (curStroke) { curStroke = null; redrawVisibleInk(); } // cancel in-progress stroke
      cancelLP();
      gesture = null;
      return;
    }
    if (pointers.size > 2) return;
    gesture = {
      startX: e.clientX, startY: e.clientY,
      lastX: e.clientX, lastY: e.clientY,
      startTime: evtTime(e),
      turned: false,
      canPan: (inkMode && penSub === "move") || contentOverflows(),
    };
    try { stageViewport.setPointerCapture(e.pointerId); } catch (err) {}
  });
  stageViewport.addEventListener("pointermove", function (e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      var pts = Array.from(pointers.values());
      var d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (pinch.d0 > 0) {
        var rect = stageViewport.getBoundingClientRect();
        setZoom(
          pinch.zoom0 * d / pinch.d0,
          (pts[0].x + pts[1].x) / 2 - rect.left,
          (pts[0].y + pts[1].y) / 2 - rect.top
        );
      }
      return;
    }
    if (!gesture) return;
    var dx = e.clientX - gesture.lastX, dy = e.clientY - gesture.lastY;
    gesture.lastX = e.clientX;
    gesture.lastY = e.clientY;
    if (gesture.canPan) {
      view.tx += dx;
      view.ty += dy;
      applyView();
    }
    // fast flick = turn (pen or finger: pointerType is not checked, a
    // capacitive pen reports as touch and works the same way). This runs
    // in both branches — previously it only ran when canPan was false, so
    // in move mode and in zoomed-in reading a flick did nothing but pan
    // (bug 2's main cause). Slow drags still pan in move mode and turn in
    // reading mode (see decideSwipe).
    if (!gesture.turned && window.CET4Paginate) {
      var dir = window.CET4Paginate.decideSwipe(
        e.clientX - gesture.startX, e.clientY - gesture.startY,
        evtTime(e) - gesture.startTime, gesture.canPan);
      if (dir) {
        gesture.turned = true;
        cancelLP(); // a swipe must never pop up a lookup
        goSpread(dir === "next" ? spreadIndex + 1 : spreadIndex - 1);
      }
    }
  });
  /* Double-tap zoom toggle (app-level, replaces Safari's broken
   * double-tap viewport zoom — see bug 3): two short, near-stationary
   * taps on the paper within 300ms toggle between 100% and ~175%,
   * anchored at the tap point. Only in reading / move mode: in draw mode
   * a double-tap is two dots, and it must never zoom. */
  var lastTap = null; // {x, y, t} of the previous single tap
  function handleTap(x, y) {
    if (inkMode && penSub !== "move") return;
    if (paperView.classList.contains("hidden")) return;
    if (!lookup.classList.contains("hidden")) return; // this tap closed the popup
    var now = Date.now();
    var cur = { x: x, y: y, t: now };
    if (window.CET4Paginate && window.CET4Paginate.matchDoubleTap(lastTap, cur)) {
      lastTap = null;
      var rect = stageViewport.getBoundingClientRect();
      if (view.zoom < 1.5) setZoom(1.75, x - rect.left, y - rect.top);
      else resetView();
    } else {
      lastTap = cur;
    }
  }
  function endPointer(e) {
    // a tap is a short, near-stationary press; anything else (draw, pan,
    // pinch, flick) is not a tap and must not feed the double-tap detector
    var tap = null;
    if (gesture && !gesture.turned && !pinch) {
      var dt = evtTime(e) - gesture.startTime;
      var moved = Math.max(Math.abs(e.clientX - gesture.startX), Math.abs(e.clientY - gesture.startY));
      if (dt < 300 && moved < 10) tap = { x: e.clientX, y: e.clientY };
    }
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) gesture = null;
    if (tap && pointers.size === 0) handleTap(tap.x, tap.y);
  }
  stageViewport.addEventListener("pointerup", endPointer);
  stageViewport.addEventListener("pointercancel", endPointer);

  /* Last line of defence against Safari's double-tap viewport zoom (the
   * viewport meta + touch-action already disable it): a synthetic dblclick
   * on the paper must never zoom the browser viewport. */
  document.addEventListener("dblclick", function (e) {
    if (e.target.closest && e.target.closest("#stage-viewport")) e.preventDefault();
  }, { passive: false });

  /* ---------- render answers (unchanged layout) ---------- */
  function renderAnswers() {
    var html = "";
    var ans = data.answers || { groups: [], raw: "" };
    var groups = ans.groups || [];
    if (!groups.length) {
      html = '<div class="sec-note">本站暂未收录本套答案，可点下方链接查看原站答案 PDF。</div>';
    } else {
      groups.forEach(function (g, gi) {
        if (g.label) html += "<h2>" + esc(g.label) + "</h2>";
        if (g.shared_parts && g.shared_parts.length) {
          html += '<div class="sec-note">本套以下部分与<a href="reader.html?set='
            + esc(g.shared_parts[0]["with"]) + '">' + esc(g.shared_parts[0].with_label)
            + '</a>相同，答案与解析见该套：'
            + g.shared_parts.map(function (sp) { return esc(sp.part_cn); }).join("、")
            + "。</div>";
        }
        if (g.key && g.key.length) {
          html += "<h2>答案速查</h2><table><tr><th>题号</th><th>答案</th><th>题型</th></tr>";
          g.key.forEach(function (k) {
            html += "<tr><td>" + k.q + "</td><td>" + esc(k.a) + "</td><td>" + esc(k.type || "") + "</td></tr>";
          });
          html += "</table>";
        }
        if (g.analysis) {
          html += '<details class="analysis" data-gi="' + gi + '"><summary>查看完整解析（全文）</summary>'
            + '<div class="analysis-body">' + paragraphs(g.analysis) + "</div></details>";
        }
      });
    }
    answersView.innerHTML = html;
    C.tokenize(answersView);
  }

  /* ---------- audio ---------- */
  function setupAudio() {
    var src = null, note = "";
    if (data.has_audio && data.audio_url) {
      src = data.audio_url;
      note = "听力音频：本套原音";
      if (data.audio_duration_sec) note += "（约 " + Math.round(data.audio_duration_sec / 60) + " 分钟）";
    } else if (data.audio_for) {
      var n = data.audio_for.split("_").pop();
      src = "https://www.wehuster.com/static/cet4/cet4_" + data.audio_for + ".mp3";
      note = "本套无独立听力音频，听力与第 " + n + " 套共用 — 播放的是第 " + n + " 套的原音。";
    }
    if (src) {
      audioEl.src = src;
      audioNote.textContent = note;
      playBtn.disabled = false;
      seekEl.disabled = false;
    } else {
      audioNote.textContent = "本套无听力音频（原站也未提供）。可点下方链接查看原站 PDF，确认听力安排。";
      playBtn.disabled = true;
      seekEl.disabled = true;
      playBtn.textContent = "无听力音频";
    }
  }
  playBtn.addEventListener("click", function () {
    if (audioEl.paused) { audioEl.play().catch(function () {}); }
    else audioEl.pause();
  });
  audioEl.addEventListener("play", function () { playBtn.textContent = "⏸ 暂停"; });
  audioEl.addEventListener("pause", function () { playBtn.textContent = "▶ 播放听力"; });
  audioEl.addEventListener("loadedmetadata", function () {
    seekEl.max = audioEl.duration || 0;
    timeLabel.textContent = fmtTime(0) + " / " + fmtTime(audioEl.duration);
  });
  audioEl.addEventListener("timeupdate", function () {
    if (!seekEl.dragging) seekEl.value = audioEl.currentTime;
    timeLabel.textContent = fmtTime(audioEl.currentTime) + " / " + fmtTime(audioEl.duration);
  });
  audioEl.addEventListener("ended", function () { playBtn.textContent = "▶ 播放听力"; });
  seekEl.addEventListener("input", function () { audioEl.currentTime = parseFloat(seekEl.value) || 0; });
  seekEl.addEventListener("pointerdown", function () { seekEl.dragging = true; });
  seekEl.addEventListener("pointerup", function () { seekEl.dragging = false; });
  document.getElementById("speeds").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-rate]");
    if (!b) return;
    audioEl.playbackRate = parseFloat(b.dataset.rate);
    Array.prototype.forEach.call(this.querySelectorAll("button"), function (x) { x.classList.remove("on"); });
    b.classList.add("on");
  });

  /* ---------- lookup popup ---------- */
  var lookup = document.getElementById("lookup");
  var lookupWord = document.getElementById("lookup-word");
  var lookupPhon = document.getElementById("lookup-phon");
  var lookupTrans = document.getElementById("lookup-trans");
  var lookupDefs = document.getElementById("lookup-defs");
  var lookupSpeak = document.getElementById("lookup-speak");

  function hideLookup() {
    lookup.classList.add("hidden");
    lookupState = null;
    var marked = document.querySelector(".w.lp");
    if (marked) marked.classList.remove("lp");
    var sel = window.getSelection();
    if (sel) sel.removeAllRanges();
  }
  document.getElementById("lookup-close").addEventListener("click", hideLookup);

  function showLookup(word, lang, anchorEl) {
    if (anchorEl) anchorEl.classList.add("lp");
    lookup.classList.remove("hidden");
    lookupWord.textContent = word;
    lookupPhon.textContent = "";
    lookupDefs.textContent = "";
    lookupTrans.innerHTML = '<span class="loading">翻译中…</span>';
    lookupSpeak.style.display = lang === "en" ? "" : "none";
    lookupState = { word: word, lang: lang, trans: "" };
    var sl = lang === "en" ? "en" : "zh-CN";
    var tl = lang === "en" ? "zh-CN" : "en";
    C.translate(word, sl, tl).then(function (t) {
      if (!lookupState || lookupState.word !== word) return;
      lookupState.trans = t;
      lookupTrans.textContent = t;
    }).catch(function () {
      if (!lookupState || lookupState.word !== word) return;
      lookupTrans.textContent = "翻译服务暂时不可用，请稍后再试。";
    });
    if (lang === "en" && /^[A-Za-z]+(?:['\-][A-Za-z]+)*$/.test(word)) {
      C.dictionary(word).then(function (d) {
        if (!lookupState || lookupState.word !== word) return;
        lookupPhon.textContent = d.phonetic || "";
        lookupDefs.textContent = d.definitions.join("；");
      }).catch(function () {});
    }
  }

  document.getElementById("lookup-save").addEventListener("click", function () {
    if (!lookupState) return;
    C.addVocab({
      word: lookupState.word, lang: lookupState.lang,
      trans: lookupState.trans || "", set: slug,
    });
    this.textContent = "✓ 已加入生词本";
    var btn = this;
    setTimeout(function () { btn.textContent = "＋ 加入生词本"; }, 1500);
  });
  lookupSpeak.addEventListener("click", function () {
    if (lookupState) C.speak(lookupState.word, "en-US");
  });

  /* long-press (~300ms) on a word — word is picked at the exact touch
   * point (caretRangeFromPoint / elementFromPoint), not from system
   * selection (unreliable under touch-action: none). Fires only if the
   * finger/pen stays put (move > 10px cancels); drawing, panning and
   * fast swipes cancel it via cancelLP(). Works in ink mode too (bug 1):
   * the paper/answers view listener covers reading mode and move mode,
   * and the draw canvas arms the same timer directly (its pointerdown
   * stops propagation, so the view listener never sees it). */
  var lpTimer = null, lpStart = null;
  function cancelLP() {
    if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
    lpStart = null;
  }
  function armLP(x, y) {
    cancelLP();
    lpStart = { x: x, y: y };
    lpTimer = setTimeout(function () {
      var wordEl = null;
      if (window.CET4Paginate && window.CET4Paginate.pickWordAtPoint && lpStart) {
        wordEl = window.CET4Paginate.pickWordAtPoint(lpStart.x, lpStart.y, document);
      }
      if (!wordEl) { cancelLP(); return; }
      // a long-press in draw mode discards the stroke that was just
      // starting, so no stray dot is left on the page
      if (drawing && curStroke) {
        curStroke = null;
        drawing = false;
        activePointerId = null;
        strokeStart = null;
        redrawVisibleInk();
      }
      var lang = wordEl.classList.contains("zh") ? "zh" : "en";
      showLookup(wordEl.textContent, lang, wordEl);
      cancelLP();
    }, 300);
  }
  [paperView, answersView].forEach(function (view) {
    view.addEventListener("pointerdown", function (e) {
      armLP(e.clientX, e.clientY);
    });
    view.addEventListener("pointermove", function (e) {
      if (lpTimer && lpStart && Math.hypot(e.clientX - lpStart.x, e.clientY - lpStart.y) > 10) cancelLP();
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (evt) {
      view.addEventListener(evt, cancelLP);
    });
    view.addEventListener("contextmenu", function (e) {
      if (e.target.closest && e.target.closest(".w")) e.preventDefault();
    });
  });

  /* text selection -> translate (esp. Chinese phrases) */
  var selTimer = null;
  document.addEventListener("selectionchange", function () {
    if (inkMode) return;
    if (selTimer) clearTimeout(selTimer);
    selTimer = setTimeout(function () {
      var sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
      var text = sel.toString().trim();
      if (!text || text.length > 30) return;
      var range = sel.getRangeAt(0);
      var node = range.commonAncestorContainer;
      var el = node.nodeType === 1 ? node : node.parentElement;
      if (!el || !paperWrap.contains(el)) return;
      if (lookupState && lookupState.word === text) return;
      var lang = C.isChinese(text) ? "zh" : (C.isEnglishWord(text) ? "en" : null);
      if (!lang) return;
      showLookup(text, lang, null);
    }, 350);
  });
  // tap outside popup closes it
  document.addEventListener("pointerdown", function (e) {
    if (!lookup.classList.contains("hidden") && !lookup.contains(e.target)) hideLookup();
  });

  /* ---------- ink annotation (one canvas per sheet, page coordinates) ---------- */
  var inkPages = {}; // "pageIndex" -> [{color, width, points:[[x,y],...]}] in sheet CSS px
  var inkColor = "#1d1d1f";
  var inkWidth = 3;
  var drawing = false;
  var curStroke = null;
  var curStrokePage = null;
  var strokeStart = null; // {x, y, t} of the current stroke's first point
  var activePointerId = null;
  var lastStrokePage = null;
  var inkPointers = new Map(); // pointers down on paper while draw/erase
  var inkPinch = null; // {d0, zoom0} while pinching in draw/erase mode
  var inkPinchLock = false; // after a pinch, no drawing until all fingers lift
  function eraserWidth() { return Math.max(18, inkWidth * 7); }
  /* Second finger down while drawing/erasing: discard the in-progress
   * stroke (not yet committed, so stored ink is untouched — this holds
   * for the eraser too, whose preview only exists in the redraw) and
   * pinch-zoom instead. */
  function beginInkPinch() {
    cancelLP();
    if (drawing) {
      drawing = false;
      activePointerId = null;
      curStroke = null;
      strokeStart = null;
      redrawVisibleInk();
    }
    var pts = Array.from(inkPointers.values());
    inkPinch = {
      d0: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
      zoom0: view.zoom,
    };
    inkPinchLock = true;
  }
  window.addEventListener("pointermove", function (e) {
    if (!inkPointers.has(e.pointerId)) return;
    inkPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (inkPinch && inkPointers.size === 2) {
      var pts = Array.from(inkPointers.values());
      var d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (inkPinch.d0 > 0) {
        var rect = stageViewport.getBoundingClientRect();
        setZoom(
          inkPinch.zoom0 * d / inkPinch.d0,
          (pts[0].x + pts[1].x) / 2 - rect.left,
          (pts[0].y + pts[1].y) / 2 - rect.top
        );
      }
    }
  });
  function inkPointerEnd(e) {
    inkPointers.delete(e.pointerId);
    if (inkPointers.size < 2) inkPinch = null;
    if (inkPointers.size === 0) inkPinchLock = false;
  }
  window.addEventListener("pointerup", inkPointerEnd);
  window.addEventListener("pointercancel", inkPointerEnd);
  var INK_KEY_V2 = "cet4.ink.v2." + slug;
  var INK_KEY_V1 = "cet4.ink." + slug;

  function loadInk() {
    inkPages = {};
    try {
      var raw = localStorage.getItem(INK_KEY_V2);
      if (raw) {
        var v2 = JSON.parse(raw);
        inkPages = v2.pages || {};
        // sheet size changed (640x905 -> 720x1018): rescale stored points
        // so old strokes stay in the same relative place on the bigger sheet
        if (v2.sheetW && v2.sheetH && (v2.sheetW !== SHEET_W || v2.sheetH !== SHEET_H)) {
          var sx = SHEET_W / v2.sheetW, sy = SHEET_H / v2.sheetH;
          Object.keys(inkPages).forEach(function (k) {
            (inkPages[k] || []).forEach(function (s) {
              s.points = s.points.map(function (pt) { return [pt[0] * sx, pt[1] * sy]; });
            });
          });
          saveInk(); // persist the rescaled coordinates
        }
      } else {
        // migrate v1 (points normalized 0..1 to the old scrolling paper column)
        // onto page 0 scaled to sheet size; approximate, but keeps old notes
        var raw1 = localStorage.getItem(INK_KEY_V1);
        if (raw1) {
          var v1 = JSON.parse(raw1);
          var list = v1.strokes || [];
          if (list.length) {
            inkPages["0"] = list.map(function (s) {
              return {
                color: s.color, width: s.width,
                points: s.points.map(function (pt) {
                  return [pt[0] * SHEET_W, pt[1] * SHEET_H];
                }),
                migrated: true,
              };
            });
            saveInk();
          }
        }
      }
    } catch (e) { inkPages = {}; }
  }
  function saveInk() {
    try { localStorage.setItem(INK_KEY_V2, JSON.stringify({ version: 2, sheetW: SHEET_W, sheetH: SHEET_H, pages: inkPages })); } catch (e) {}
  }
  function sheetPoint(canvas, e) {
    // client coords -> sheet CSS px, correct under any zoom/pan transform
    var rect = canvas.getBoundingClientRect();
    return [
      (e.clientX - rect.left) / rect.width * SHEET_W,
      (e.clientY - rect.top) / rect.height * SHEET_H,
    ];
  }
  function drawStrokeOn(ctx, stroke) {
    if (!stroke.points.length) return;
    // eraser strokes punch ink out of the canvas only (destination-out);
    // the paper text is DOM underneath and is never touched. They are
    // stored like pen strokes, so undo/clear/save all work unchanged.
    ctx.globalCompositeOperation = stroke.tool === "erase" ? "destination-out" : "source-over";
    ctx.strokeStyle = stroke.color || "#000";
    ctx.fillStyle = stroke.color || "#000";
    ctx.lineWidth = stroke.width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (stroke.points.length === 1) {
      ctx.beginPath();
      ctx.arc(stroke.points[0][0], stroke.points[0][1], stroke.width / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      stroke.points.forEach(function (pt, i) {
        if (i === 0) ctx.moveTo(pt[0], pt[1]);
        else ctx.lineTo(pt[0], pt[1]);
      });
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
  }
  function redrawSheetCanvas(canvas) {
    var page = parseInt(canvas.dataset.page, 10);
    var ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    (inkPages[String(page)] || []).forEach(function (s) { drawStrokeOn(ctx, s); });
    if (curStroke && curStrokePage === page) drawStrokeOn(ctx, curStroke);
  }
  function redrawVisibleInk() {
    Array.prototype.forEach.call(stage.querySelectorAll(".ink-sheet"), redrawSheetCanvas);
  }
  function setupSheetCanvases() {
    Array.prototype.forEach.call(stage.querySelectorAll(".ink-sheet"), function (canvas) {
      var page = parseInt(canvas.dataset.page, 10);
      redrawSheetCanvas(canvas);
      canvas.addEventListener("pointerdown", function (e) {
        if (turning) return;
        if (!inkMode || penSub === "move") return;
        e.preventDefault();
        e.stopPropagation(); // keep the viewport gesture system out of drawing
        inkPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
        if (inkPointers.size === 2) { beginInkPinch(); return; }
        if (inkPointers.size > 2 || inkPinchLock || drawing) return;
        drawing = true;
        activePointerId = e.pointerId;
        curStrokePage = page;
        strokeStart = { x: e.clientX, y: e.clientY, t: evtTime(e) };
        curStroke = penSub === "erase"
          ? { tool: "erase", width: eraserWidth(), points: [sheetPoint(canvas, e)] }
          : { color: inkColor, width: inkWidth, points: [sheetPoint(canvas, e)] };
        redrawSheetCanvas(canvas);
        // long-press lookup works in draw mode too (bug 1): hold still
        // 300ms and the word under the pen is looked up (the stroke is
        // discarded); moving > 10px cancels it and draws as usual.
        // Erasing never arms it — holding the eraser still must just erase.
        if (penSub === "draw") armLP(e.clientX, e.clientY);
      });
      canvas.addEventListener("pointermove", function (e) {
        if (!drawing || e.pointerId !== activePointerId || !curStroke) return;
        e.preventDefault();
        // fast horizontal flick = turn the page (pen or finger); a slow
        // stroke keeps drawing. The stroke is only committed on pointerup,
        // so cancelling here loses no ink. Draw mode only: a fast eraser
        // sweep must erase, never turn the page.
        if (penSub === "draw" && strokeStart && window.CET4Paginate) {
          var sdir = window.CET4Paginate.decideSwipe(
            e.clientX - strokeStart.x, e.clientY - strokeStart.y,
            evtTime(e) - strokeStart.t, true);
          if (sdir) {
            drawing = false;
            activePointerId = null;
            curStroke = null;
            strokeStart = null;
            cancelLP();
            redrawSheetCanvas(canvas);
            goSpread(sdir === "next" ? spreadIndex + 1 : spreadIndex - 1);
            return;
          }
        }
        curStroke.points.push(sheetPoint(canvas, e));
        redrawSheetCanvas(canvas);
      });
      function endStroke(e) {
        if (!drawing || (e && e.pointerId !== activePointerId)) return;
        drawing = false;
        activePointerId = null;
        strokeStart = null;
        if (curStroke && (curStroke.points.length > 1 || curStroke.tool === "erase")) {
          var key = String(curStrokePage);
          (inkPages[key] = inkPages[key] || []).push(curStroke);
          lastStrokePage = curStrokePage;
          saveInk();
        }
        curStroke = null;
        redrawVisibleInk();
      }
      canvas.addEventListener("pointerup", endStroke);
      canvas.addEventListener("pointercancel", endStroke);
    });
  }

  /* ---------- collapsible bars (audio bar + spread nav) ---------- */
  var audiobar = document.getElementById("audiobar");
  var spreadNav = document.getElementById("spread-nav");
  var restoreFab = document.getElementById("restore-fab");
  var fabAudio = document.getElementById("fab-audio");
  var fabNav = document.getElementById("fab-nav");
  var fabReset = document.getElementById("fab-reset");
  var fabInk = document.getElementById("fab-ink");
  var barState = { audio: true, nav: true }; // true = expanded
  var preInkBars = null; // bar state snapshot taken on entering ink mode
  var inkbarCollapsed = false; // ink toolbar hidden by its 收起 button
  function syncFab() {
    if (!restoreFab || typeof barState === "undefined" || !fabInk) return;
    var paperTab = !paperView.classList.contains("hidden");
    // the reset-view button shows whenever the view is off its default
    // (zoomed or panned off-centre) so there is always a way back
    var cs = contentSize();
    var viewOffDefault = !!(view && (Math.abs(view.zoom - 1) > 0.001
      || Math.abs(view.tx - (stageViewport.clientWidth - cs.w) / 2) > 2
      || Math.abs(view.ty - (stageViewport.clientHeight - cs.h) / 2) > 2));
    var inkFab = inkMode && inkbarCollapsed && paperTab;
    fabAudio.classList.toggle("hidden", barState.audio);
    fabNav.classList.toggle("hidden", barState.nav || !paperTab);
    fabReset.classList.toggle("hidden", !viewOffDefault || !paperTab);
    fabInk.classList.toggle("hidden", !inkFab);
    restoreFab.classList.toggle("hidden",
      barState.audio && (barState.nav || !paperTab) && !viewOffDefault && !inkFab);
  }
  function setInkbarCollapsed(v) {
    inkbarCollapsed = !!v;
    inkbar.classList.toggle("hidden", !inkMode || inkbarCollapsed);
    document.body.classList.toggle("inkbar-collapsed", inkMode && inkbarCollapsed);
    syncFab();
    layoutViewport(); // stage grows/shrinks with the toolbar
  }
  function setBar(name, expanded) {
    barState[name] = !!expanded;
    if (name === "audio") audiobar.classList.toggle("collapsed", !expanded);
    else spreadNav.classList.toggle("collapsed", !expanded);
    syncFab();
    layoutViewport();
  }
  document.getElementById("audio-collapse").addEventListener("click", function () {
    setBar("audio", !barState.audio);
  });
  document.getElementById("nav-collapse").addEventListener("click", function () {
    setBar("nav", !barState.nav);
  });
  fabAudio.addEventListener("click", function () { setBar("audio", true); });
  fabNav.addEventListener("click", function () { setBar("nav", true); });
  fabReset.addEventListener("click", function () { resetView(); });
  fabInk.addEventListener("click", function () { setInkbarCollapsed(false); });
  document.getElementById("ink-collapse").addEventListener("click", function () {
    setInkbarCollapsed(true);
  });
  inkbar.addEventListener("contextmenu", function (e) { e.preventDefault(); });

  /* ---------- pen mode (draw / move) ---------- */
  function syncPenMode() {
    stageViewport.classList.toggle("pen-draw", inkMode && penSub === "draw");
    stageViewport.classList.toggle("pen-erase", inkMode && penSub === "erase");
    stageViewport.classList.toggle("pen-move", inkMode && penSub === "move");
    document.getElementById("pen-draw").classList.toggle("on", penSub === "draw");
    document.getElementById("pen-erase").classList.toggle("on", penSub === "erase");
    document.getElementById("pen-move").classList.toggle("on", penSub === "move");
  }
  modeBtn.addEventListener("click", function () {
    inkMode = !inkMode;
    modeBtn.classList.toggle("on", inkMode);
    modeBtn.textContent = inkMode ? "📖 阅读模式" : "✏️ 画笔模式";
    if (inkMode) {
      hideLookup(); penSub = "draw"; syncPenMode();
      window.scrollTo(0, 0); // stage must not sit under the sticky top bar
      // auto-collapse both bars so only the paper + ink toolbar show;
      // remember the pre-ink state to restore on exit
      preInkBars = { audio: barState.audio, nav: barState.nav };
      setBar("audio", false);
      setBar("nav", false);
      document.body.classList.add("ink-on");
      setInkbarCollapsed(false); // toolbar starts visible, 收起 hides it
    } else {
      inkbar.classList.add("hidden");
      document.body.classList.remove("ink-on");
      document.body.classList.remove("inkbar-collapsed");
      if (preInkBars) {
        setBar("audio", preInkBars.audio);
        setBar("nav", preInkBars.nav);
        preInkBars = null;
      }
      syncFab();
      layoutViewport();
    }
  });
  document.getElementById("ink-view-reset").addEventListener("click", resetView);
  document.getElementById("pen-draw").addEventListener("click", function () {
    penSub = "draw"; syncPenMode();
  });
  document.getElementById("pen-erase").addEventListener("click", function () {
    penSub = "erase"; syncPenMode();
  });
  document.getElementById("pen-move").addEventListener("click", function () {
    penSub = "move"; syncPenMode();
  });
  inkbar.addEventListener("click", function (e) {
    var sw = e.target.closest(".swatch");
    if (sw) {
      inkColor = sw.dataset.color;
      Array.prototype.forEach.call(inkbar.querySelectorAll(".swatch"), function (x) { x.classList.toggle("on", x === sw); });
      if (penSub === "erase") { penSub = "draw"; syncPenMode(); } // picking a colour means drawing again
    }
  });
  document.getElementById("ink-width").addEventListener("input", function (e) {
    inkWidth = parseInt(e.target.value, 10) || 3;
  });
  document.getElementById("ink-undo").addEventListener("click", function () {
    var page = lastStrokePage;
    if (page === null || !(inkPages[String(page)] || []).length) {
      var keys = Object.keys(inkPages).map(Number).sort(function (a, b) { return b - a; });
      page = null;
      for (var i = 0; i < keys.length; i++) {
        if ((inkPages[String(keys[i])] || []).length) { page = keys[i]; break; }
      }
    }
    if (page === null) return;
    inkPages[String(page)].pop();
    saveInk();
    redrawVisibleInk();
  });
  document.getElementById("ink-clear").addEventListener("click", function () {
    if (!Object.keys(inkPages).some(function (k) { return (inkPages[k] || []).length; })) return;
    if (confirm("清除本套全部手写批注？")) {
      inkPages = {};
      saveInk();
      redrawVisibleInk();
    }
  });

  /* ---------- resize / orientation ---------- */
  var resizeTimer = null;
  window.addEventListener("resize", function () {
    layoutViewport();
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { if (data) repaginate(); }, 300);
  });
  if (window.ResizeObserver) {
    new ResizeObserver(function () { layoutViewport(); }).observe(stageViewport);
  }

  /* ---------- load ---------- */
  if (!slug) {
    titleEl.textContent = "未指定试卷";
    stage.innerHTML = '<div class="notice">请从首页选择一套试卷。</div>';
  } else {
    document.title = slug + " · 四级真题练习";
    C.loadJSON("data/" + slug + ".json", "data/" + slug + ".js", "__CET4_SET__")
      .then(function (d) {
        data = d;
        titleEl.textContent = d.label;
        repaginate();
        renderAnswers();
        setupAudio();
        syncDoneBtn();
        loadInk();
        redrawVisibleInk();
        pdfLinks.innerHTML = '原站链接：<a href="' + d.pdf_url + '">试卷 PDF</a> · <a href="'
          + d.answers_pdf_url + '">答案 PDF</a> · <a href="' + d.page_url + '">原站试卷页</a>';
        layoutViewport();
      })
      .catch(function (err) {
        titleEl.textContent = slug;
        stage.innerHTML = '<div class="notice">加载试卷失败：' + err.message + "</div>";
      });
  }
})();
