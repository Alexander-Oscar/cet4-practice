/* CET-4 Practice — vocab book page. */
(function () {
  "use strict";
  var C = window.CET4;
  C.applyTheme();
  C.applyFont();

  var listEl = document.getElementById("vocab-list");
  var countEl = document.getElementById("count-line");
  var themeBtn = document.getElementById("theme-toggle");

  function syncThemeBtn() {
    themeBtn.textContent = document.documentElement.getAttribute("data-theme") === "dark" ? "☀️ 浅色" : "🌙 深色";
  }
  themeBtn.addEventListener("click", function () { C.toggleTheme(); syncThemeBtn(); });
  syncThemeBtn();

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function render() {
    var list = C.getVocab();
    countEl.textContent = list.length ? ("共 " + list.length + " 条") : "";
    if (!list.length) {
      listEl.innerHTML = '<div class="notice">生词本还是空的。在做题时，长按英文单词或选中中文词，就能查翻译并加入生词本。</div>';
      return;
    }
    listEl.innerHTML = list.map(function (e, i) {
      var date = e.savedAt ? new Date(e.savedAt).toLocaleDateString() : "";
      return '<div class="vocab-item" data-i="' + i + '">'
        + "<h3>" + esc(e.word) + "</h3>"
        + '<div class="meta">' + (e.lang === "zh" ? "中文 → 英文" : "英文 → 中文")
        + (e.set ? " · 来自 " + esc(e.set) : "") + (date ? " · " + date : "") + "</div>"
        + '<div class="trans">' + esc(e.trans || "（未保存翻译）") + "</div>"
        + '<div class="row">'
        + (e.lang !== "zh" ? '<button type="button" data-act="speak">🔊 朗读</button>' : "")
        + '<button type="button" data-act="del">删除</button>'
        + "</div></div>";
    }).join("");
  }

  listEl.addEventListener("click", function (e) {
    var btn = e.target.closest("button[data-act]");
    if (!btn) return;
    var item = e.target.closest(".vocab-item");
    if (!item) return;
    var entry = C.getVocab()[parseInt(item.dataset.i, 10)];
    if (!entry) return;
    if (btn.dataset.act === "del") {
      C.removeVocab(entry.word, entry.lang);
      render();
    } else if (btn.dataset.act === "speak") {
      C.speak(entry.word, "en-US");
    }
  });

  document.getElementById("clear-all").addEventListener("click", function () {
    if (C.getVocab().length && confirm("清空全部生词？")) {
      C.clearVocab();
      render();
    }
  });

  render();
})();
