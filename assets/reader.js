/* CET-4 Practice — reader: paper view, answers, audio, lookup, ink. */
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
  var paperWrap = document.getElementById("paper-wrap");
  var pdfLinks = document.getElementById("pdf-links");
  var audioEl = document.getElementById("audio");
  var audioNote = document.getElementById("audio-note");
  var playBtn = document.getElementById("play-btn");
  var seekEl = document.getElementById("seek");
  var timeLabel = document.getElementById("time-label");
  var doneBtn = document.getElementById("done-toggle");
  var modeBtn = document.getElementById("mode-toggle");
  var inkCanvas = document.getElementById("ink");
  var inkbar = document.getElementById("inkbar");

  var data = null;
  var inkMode = false;
  var lookupState = null; // {word, lang, trans}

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
    sizeCanvas();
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
  document.getElementById("font-minus").addEventListener("click", function () { C.bumpFont(-1); sizeCanvas(); });
  document.getElementById("font-plus").addEventListener("click", function () { C.bumpFont(1); sizeCanvas(); });

  function syncDoneBtn() {
    var done = C.isDone(slug);
    doneBtn.classList.toggle("on", done);
    doneBtn.textContent = done ? "✓ 已完成（点此取消）" : "✓ 标记已完成";
  }
  doneBtn.addEventListener("click", function () {
    C.setDone(slug, !C.isDone(slug));
    syncDoneBtn();
  });

  /* ---------- render ---------- */
  function renderPaper() {
    var html = "";
    data.sections.forEach(function (sec) {
      if (sec.key === "intro") {
        html += '<div class="sec-note">' + paragraphs(sec.text) + "</div>";
        return;
      }
      html += "<h2>" + esc(sec.title) + "</h2>" + paragraphs(sec.text);
    });
    paperView.innerHTML = html;
    C.tokenize(paperView);
  }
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

  /* long-press (450ms) on a word span */
  var lpTimer = null, lpTarget = null, lpStart = null;
  function cancelLP() {
    if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
    lpTarget = null; lpStart = null;
  }
  [paperView, answersView].forEach(function (view) {
    view.addEventListener("pointerdown", function (e) {
      if (inkMode) return; // drawing takes precedence in ink mode
      var span = e.target.closest ? e.target.closest(".w") : null;
      if (!span) return;
      lpTarget = span;
      lpStart = { x: e.clientX, y: e.clientY };
      lpTimer = setTimeout(function () {
        var lang = span.classList.contains("zh") ? "zh" : "en";
        showLookup(span.textContent, lang, span);
        cancelLP();
      }, 450);
    });
    view.addEventListener("pointermove", function (e) {
      if (lpTimer && lpStart && Math.hypot(e.clientX - lpStart.x, e.clientY - lpStart.y) > 12) cancelLP();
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

  /* ---------- ink annotation ---------- */
  var ctx = inkCanvas.getContext("2d");
  var strokes = [];
  var inkColor = "#1d1d1f";
  var inkWidth = 3;
  var drawing = false;
  var curStroke = null;
  var activePointerId = null;
  var INK_KEY = "cet4.ink." + slug;

  function loadInk() {
    try {
      var raw = localStorage.getItem(INK_KEY);
      strokes = raw ? (JSON.parse(raw).strokes || []) : [];
    } catch (e) { strokes = []; }
  }
  function saveInk() {
    try { localStorage.setItem(INK_KEY, JSON.stringify({ strokes: strokes })); } catch (e) {}
  }
  function sizeCanvas() {
    var rect = paperWrap.getBoundingClientRect();
    var dpr = window.devicePixelRatio || 1;
    inkCanvas.width = Math.max(1, Math.round(rect.width * dpr));
    inkCanvas.height = Math.max(1, Math.round(rect.height * dpr));
    inkCanvas.style.width = rect.width + "px";
    inkCanvas.style.height = rect.height + "px";
    redrawInk();
  }
  function drawStroke(stroke, scaleX, scaleY) {
    if (!stroke.points.length) return;
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width * (window.devicePixelRatio || 1);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    stroke.points.forEach(function (pt, i) {
      var x = pt[0] * scaleX, y = pt[1] * scaleY;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
  function redrawInk() {
    var rect = paperWrap.getBoundingClientRect();
    var dpr = window.devicePixelRatio || 1;
    ctx.clearRect(0, 0, inkCanvas.width, inkCanvas.height);
    strokes.forEach(function (s) { drawStroke(s, rect.width * dpr, rect.height * dpr); });
    if (curStroke) drawStroke(curStroke, rect.width * dpr, rect.height * dpr);
  }
  function inkPoint(e) {
    var rect = paperWrap.getBoundingClientRect();
    return [(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height];
  }
  inkCanvas.addEventListener("pointerdown", function (e) {
    if (!inkMode || drawing) return;
    e.preventDefault();
    drawing = true;
    activePointerId = e.pointerId;
    try { inkCanvas.setPointerCapture(e.pointerId); } catch (err) {}
    curStroke = { color: inkColor, width: inkWidth, points: [inkPoint(e)] };
    redrawInk();
  });
  inkCanvas.addEventListener("pointermove", function (e) {
    if (!drawing || e.pointerId !== activePointerId || !curStroke) return;
    e.preventDefault();
    curStroke.points.push(inkPoint(e));
    redrawInk();
  });
  function endStroke(e) {
    if (!drawing || (e && e.pointerId !== activePointerId)) return;
    drawing = false;
    activePointerId = null;
    if (curStroke && curStroke.points.length > 1) {
      strokes.push(curStroke);
      saveInk();
    }
    curStroke = null;
    redrawInk();
  }
  inkCanvas.addEventListener("pointerup", endStroke);
  inkCanvas.addEventListener("pointercancel", endStroke);

  modeBtn.addEventListener("click", function () {
    inkMode = !inkMode;
    inkCanvas.classList.toggle("off", !inkMode);
    inkbar.classList.toggle("hidden", !inkMode);
    modeBtn.classList.toggle("on", inkMode);
    modeBtn.textContent = inkMode ? "📖 阅读模式" : "✏️ 画笔模式";
    if (inkMode) { hideLookup(); sizeCanvas(); }
  });
  inkbar.addEventListener("click", function (e) {
    var sw = e.target.closest(".swatch");
    if (sw) {
      inkColor = sw.dataset.color;
      Array.prototype.forEach.call(inkbar.querySelectorAll(".swatch"), function (x) { x.classList.toggle("on", x === sw); });
    }
  });
  document.getElementById("ink-width").addEventListener("input", function (e) {
    inkWidth = parseInt(e.target.value, 10) || 3;
  });
  document.getElementById("ink-undo").addEventListener("click", function () {
    strokes.pop();
    saveInk();
    redrawInk();
  });
  document.getElementById("ink-clear").addEventListener("click", function () {
    if (!strokes.length) return;
    if (confirm("清除本套全部手写批注？")) {
      strokes = [];
      saveInk();
      redrawInk();
    }
  });
  window.addEventListener("resize", function () { if (inkMode) sizeCanvas(); });
  if (window.ResizeObserver) {
    new ResizeObserver(function () { if (inkMode) sizeCanvas(); }).observe(paperWrap);
  }

  /* ---------- load ---------- */
  if (!slug) {
    titleEl.textContent = "未指定试卷";
    paperView.innerHTML = '<div class="notice">请从首页选择一套试卷。</div>';
  } else {
    document.title = slug + " · 四级真题练习";
    C.loadJSON("data/" + slug + ".json", "data/" + slug + ".js", "__CET4_SET__")
      .then(function (d) {
        data = d;
        titleEl.textContent = d.label;
        renderPaper();
        renderAnswers();
        setupAudio();
        syncDoneBtn();
        loadInk();
        pdfLinks.innerHTML = '原站链接：<a href="' + d.pdf_url + '">试卷 PDF</a> · <a href="'
          + d.answers_pdf_url + '">答案 PDF</a> · <a href="' + d.page_url + '">原站试卷页</a>';
        sizeCanvas();
      })
      .catch(function (err) {
        titleEl.textContent = slug;
        paperView.innerHTML = '<div class="notice">加载试卷失败：' + err.message + "</div>";
      });
  }
})();
