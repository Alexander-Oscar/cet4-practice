/* CET-4 Practice — home page. */
(function () {
  "use strict";
  var C = window.CET4;
  C.applyTheme();
  C.applyFont();

  var listEl = document.getElementById("paper-list");
  var progEl = document.getElementById("progress-line");
  var themeBtn = document.getElementById("theme-toggle");

  themeBtn.addEventListener("click", function () {
    C.toggleTheme();
    themeBtn.textContent = document.documentElement.getAttribute("data-theme") === "dark" ? "☀️ 浅色" : "🌙 深色";
  });
  if (document.documentElement.getAttribute("data-theme") === "dark") themeBtn.textContent = "☀️ 浅色";

  function audioBadge(p) {
    if (p.has_audio) return '<span class="badge audio">🎧 有听力</span>';
    if (p.audio_for) {
      var n = p.audio_for.split("_").pop();
      return '<span class="badge shared">🎧 听力与第' + n + '套共用</span>';
    }
    return '<span class="badge none">无听力音频</span>';
  }

  function render(papers) {
    var done = C.getProgress();
    progEl.textContent = "已完成 " + done.length + " / " + papers.length + " 套";
    var byYear = {};
    papers.forEach(function (p) {
      (byYear[p.year] = byYear[p.year] || []).push(p);
    });
    var years = Object.keys(byYear).map(Number).sort(function (a, b) { return b - a; });
    var html = "";
    years.forEach(function (y) {
      html += '<section class="year-group"><h2>' + y + '年</h2><div class="set-grid">';
      byYear[y].forEach(function (p) {
        var isDone = done.indexOf(p.id) !== -1;
        html += '<a class="set-card" href="reader.html?set=' + encodeURIComponent(p.id) + '">'
          + "<h3>" + p.label + "</h3>"
          + '<div class="badges">' + audioBadge(p)
          + (isDone ? '<span class="badge done">✓ 已做</span>' : "")
          + "</div></a>";
      });
      html += "</div></section>";
    });
    listEl.innerHTML = html;
  }

  C.loadJSON("data/papers.json", "data/papers.js", "__CET4_PAPERS__")
    .then(render)
    .catch(function (err) {
      listEl.innerHTML = '<div class="notice">加载试卷列表失败：' + err.message
        + "。请确认 data/papers.json 存在，或用本地服务器打开本站。</div>";
    });
})();
