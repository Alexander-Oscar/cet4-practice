/* CET-4 Practice — shared helpers (no dependencies). */
(function (global) {
  "use strict";

  var LS = {
    get: function (key, fallback) {
      try {
        var v = localStorage.getItem(key);
        return v === null ? fallback : JSON.parse(v);
      } catch (e) { return fallback; }
    },
    set: function (key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
    },
  };

  var KEYS = {
    theme: "cet4.theme",
    font: "cet4.fontSize",
    progress: "cet4.progress.v1",
    vocab: "cet4.vocab.v1",
  };

  /* ---- theme & font ---- */
  function applyTheme() {
    var t = LS.get(KEYS.theme, "light");
    document.documentElement.setAttribute("data-theme", t === "dark" ? "dark" : "light");
    return t;
  }
  function toggleTheme() {
    var next = applyTheme() === "dark" ? "light" : "dark";
    LS.set(KEYS.theme, next);
    document.documentElement.setAttribute("data-theme", next);
    return next;
  }
  function applyFont() {
    var fs = LS.get(KEYS.font, 19);
    document.documentElement.style.setProperty("--reader-fs", fs + "px");
    return fs;
  }
  function bumpFont(delta) {
    var fs = Math.min(24, Math.max(16, applyFont() + delta));
    LS.set(KEYS.font, fs);
    document.documentElement.style.setProperty("--reader-fs", fs + "px");
    return fs;
  }

  /* ---- progress ---- */
  function getProgress() { return LS.get(KEYS.progress, []); }
  function isDone(id) { return getProgress().indexOf(id) !== -1; }
  function setDone(id, done) {
    var p = getProgress().filter(function (x) { return x !== id; });
    if (done) p.push(id);
    LS.set(KEYS.progress, p);
    return done;
  }

  /* ---- vocab book ---- */
  function getVocab() { return LS.get(KEYS.vocab, []); }
  function addVocab(entry) {
    var list = getVocab();
    var key = (entry.lang || "en") + ":" + entry.word;
    var found = false;
    list = list.map(function (e) {
      if ((e.lang || "en") + ":" + e.word === key) {
        found = true;
        return Object.assign({}, e, entry, { savedAt: Date.now() });
      }
      return e;
    });
    if (!found) list.unshift(Object.assign({ savedAt: Date.now() }, entry));
    LS.set(KEYS.vocab, list);
    return list;
  }
  function removeVocab(word, lang) {
    var key = (lang || "en") + ":" + word;
    LS.set(KEYS.vocab, getVocab().filter(function (e) {
      return (e.lang || "en") + ":" + e.word !== key;
    }));
  }
  function clearVocab() { LS.set(KEYS.vocab, []); }

  /* ---- data loading: fetch JSON, fall back to <script> JSONP for file:// ---- */
  function loadJSON(jsonPath, jsPath, globalName) {
    return fetch(jsonPath).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).catch(function () {
      return new Promise(function (resolve, reject) {
        var s = document.createElement("script");
        s.src = jsPath;
        s.onload = function () {
          if (global[globalName] !== undefined) resolve(global[globalName]);
          else reject(new Error("no data in " + jsPath));
        };
        s.onerror = function () { reject(new Error("cannot load " + jsPath)); };
        document.head.appendChild(s);
      });
    });
  }

  /* ---- translation ---- */
  function googleTranslate(text, sl, tl) {
    var url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl="
      + sl + "&tl=" + tl + "&dt=t&q=" + encodeURIComponent(text);
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error("google " + r.status);
      return r.json();
    }).then(function (j) {
      var out = "";
      if (j && j[0]) {
        j[0].forEach(function (seg) { if (seg && seg[0]) out += seg[0]; });
      }
      if (!out) throw new Error("empty google result");
      return out;
    });
  }
  function myMemoryTranslate(text, langpair) {
    var url = "https://api.mymemory.translated.net/get?q="
      + encodeURIComponent(text) + "&langpair=" + langpair;
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error("mymemory " + r.status);
      return r.json();
    }).then(function (j) {
      var t = j && j.responseData && j.responseData.translatedText;
      if (!t || /QUERY LENGTH LIMIT|MYMEMORY WARNING|NO QUERY SPECIFIED/i.test(t)) throw new Error("mymemory empty");
      return t;
    });
  }
  function translate(text, sl, tl) {
    var pair = sl === "en" ? "en|zh-CN" : "zh-CN|en-GB";
    return googleTranslate(text, sl, tl).catch(function () {
      return myMemoryTranslate(text, pair);
    });
  }
  function dictionary(word) {
    return fetch("https://api.dictionaryapi.dev/api/v2/entries/en/"
      + encodeURIComponent(word.toLowerCase())).then(function (r) {
      if (!r.ok) throw new Error("dict " + r.status);
      return r.json();
    }).then(function (j) {
      if (!j || !j[0]) throw new Error("no entry");
      var e = j[0];
      var phon = (e.phonetic || (e.phonetics || []).map(function (p) { return p.text; }).filter(Boolean)[0] || "");
      var defs = [];
      (e.meanings || []).slice(0, 2).forEach(function (m) {
        (m.definitions || []).slice(0, 2).forEach(function (d) {
          if (d.definition) defs.push((m.partOfSpeech ? m.partOfSpeech + ". " : "") + d.definition);
        });
      });
      return { phonetic: phon, definitions: defs.slice(0, 4) };
    });
  }
  function speak(text, lang) {
    try {
      var u = new SpeechSynthesisUtterance(text);
      u.lang = lang || "en-US";
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } catch (e) {}
  }

  /* ---- text tokenization: wrap EN words and ZH runs in spans ---- */
  var EN_WORD = /^[A-Za-z]+(?:['\-][A-Za-z]+)*$/;
  var ZH_RUN = /[\u4e00-\u9fff]/;
  function tokenize(el) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (node) {
      var parent = node.parentElement;
      if (parent && parent.closest && parent.closest(".w")) return; // already tokenized
      var text = node.nodeValue;
      if (!/[A-Za-z\u4e00-\u9fff]/.test(text)) return;
      var frag = document.createDocumentFragment();
      var re = /([A-Za-z]+(?:['\-][A-Za-z]+)*)|([\u4e00-\u9fff]+)/g;
      var last = 0, m;
      while ((m = re.exec(text))) {
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        var span = document.createElement("span");
        span.className = "w " + (m[1] ? "en" : "zh");
        span.textContent = m[0];
        frag.appendChild(span);
        last = m.index + m[0].length;
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
  }
  function isEnglishWord(s) { return EN_WORD.test(s); }
  function isChinese(s) { return ZH_RUN.test(s); }

  global.CET4 = {
    LS: LS, KEYS: KEYS,
    applyTheme: applyTheme, toggleTheme: toggleTheme,
    applyFont: applyFont, bumpFont: bumpFont,
    getProgress: getProgress, isDone: isDone, setDone: setDone,
    getVocab: getVocab, addVocab: addVocab, removeVocab: removeVocab, clearVocab: clearVocab,
    loadJSON: loadJSON,
    translate: translate, dictionary: dictionary, speak: speak,
    tokenize: tokenize, isEnglishWord: isEnglishWord, isChinese: isChinese,
  };
})(window);
