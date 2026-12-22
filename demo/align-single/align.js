/* 「对齐」单层菜单 demo 脚本
   body[data-mode]：matrix（九宫格）| rows（水平/垂直两行卡片）
   负责：主题切换、工具条、文本块对齐状态、单层弹层的构建与交互。 */
(function () {
  var mode = document.body.getAttribute("data-mode") || "matrix";
  var state = { h: "left", v: "top", open: false };

  var H_LABELS = { left: "左对齐", center: "居中", right: "右对齐" };
  var V_LABELS = { top: "顶端", middle: "居中", bottom: "底端" };
  var H_OPTS = [
    { value: "left", label: "左对齐" },
    { value: "center", label: "居中" },
    { value: "right", label: "右对齐" },
  ];
  var V_OPTS = [
    { value: "top", label: "顶端" },
    { value: "middle", label: "居中" },
    { value: "bottom", label: "底端" },
  ];
  var CHECK_SVG = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="m2.6 6.2 2.2 2.2 4.6-4.8"/></svg>';

  var ICONS = {
    presets:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.2" y="3.2" width="6" height="6" rx="1.6"/><rect x="10.8" y="3.2" width="6" height="6" rx="1.6" fill="currentColor" stroke="none"/><rect x="3.2" y="10.8" width="6" height="6" rx="1.6" fill="currentColor" stroke="none"/><rect x="10.8" y="10.8" width="6" height="6" rx="1.6"/></svg>',
    palette:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.6a7.4 7.4 0 1 0 0 14.8c1 0 1.8-.7 1.8-1.6 0-.4-.2-.8-.4-1.1-.2-.3-.4-.6-.4-1 0-.9.7-1.5 1.6-1.5h1.9A2.9 2.9 0 0 0 17.4 9.3C17.4 5.5 14.1 2.6 10 2.6Z"/><circle cx="6.3" cy="8" r=".9" fill="currentColor" stroke="none"/><circle cx="8.4" cy="5.7" r=".9" fill="currentColor" stroke="none"/><circle cx="11.8" cy="5.5" r=".9" fill="currentColor" stroke="none"/></svg>',
    fontSize:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.6 15 6.4 4.4h1l3.8 10.6M4.2 11.6h6.4"/><path d="M15.4 4.2v11.6M13.5 6.2l1.9-2 1.9 2M13.5 13.8l1.9 2 1.9-2"/></svg>',
    align:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 5h13.2M3.4 10h8.6M3.4 15h13.2"/></svg>',
    background:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 9.4 9 3.8l5.6 5.6-5.6 5.6-5.6-5.6Z"/><path d="M14.6 10.2c.8 1.1 1.2 1.9 1.2 2.6a1.6 1.6 0 0 1-3.2 0c0-.7.4-1.5 1.2-2.6Z"/></svg>',
    borderColor:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.2" y="3.6" width="11.4" height="11.4" rx="2.2"/><circle cx="14.7" cy="14.6" r="2.6" fill="currentColor" stroke="none"/></svg>',
    borderWidth:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.3" y="4.3" width="11.4" height="11.4" rx="2.2" stroke-width="2.6"/></svg>',
    radius:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 4H9.4A5.4 5.4 0 0 0 4 9.4V16h12V4Z"/></svg>',
    copy:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9.3" height="9.3" rx="1.7"/><path d="M13 4.7v-.5A1.8 1.8 0 0 0 11.2 2.4H4.5a1.8 1.8 0 0 0-1.8 1.8v6.7A1.8 1.8 0 0 0 4.5 12.7h.4"/></svg>',
    layers:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m10 3 7 3.8L10 10.6 3 6.8 10 3Z"/><path d="m3.6 10.2 6.4 3.4 6.4-3.4"/><path d="m3.6 13.4 6.4 3.4 6.4-3.4"/></svg>',
    lock:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.4" y="9" width="11.2" height="8" rx="1.9"/><path d="M7.1 9V6.6a2.9 2.9 0 0 1 5.8 0V9"/></svg>',
    info:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.1"/><path d="M10 9.2v4.2"/><circle cx="10" cy="6.6" r=".85" fill="currentColor" stroke="none"/></svg>',
    trash:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.8 5.6h12.4M7.6 5.6V4.2c0-.5.4-.9.9-.9h3c.5 0 .9.4.9.9v1.4M5.6 5.6l.7 10.2c.1.7.7 1.2 1.4 1.2h4.6c.7 0 1.3-.5 1.4-1.2l.7-10.2M8.2 9v4.8M11.8 9v4.8"/></svg>',
  };

  var TOOLBAR = [
    { id: "presets", icon: "presets", tip: "预制样式" },
    { id: "palette", icon: "palette", tip: "文字颜色" },
    { id: "fontSize", icon: "fontSize", tip: "字号" },
    { id: "align", tip: "对齐" },
    { id: "background", icon: "background", tip: "背景" },
    "-",
    { id: "borderColor", icon: "borderColor", tip: "边框颜色" },
    { id: "borderWidth", icon: "borderWidth", tip: "边框宽度" },
    { id: "radius", icon: "radius", tip: "圆角" },
    "-",
    { id: "copy", icon: "copy", tip: "复制" },
    { id: "layers", icon: "layers", tip: "层级" },
    { id: "lock", icon: "lock", tip: "锁定" },
    { id: "info", icon: "info", tip: "属性" },
    "-",
    { id: "trash", icon: "trash", tip: "删除" },
  ];

  function $(sel) {
    return document.querySelector(sel);
  }

  /* ---------- 主题切换（同其他 demo 的 24 主题） ---------- */
  function initThemes() {
    var picker = $("#theme-picker");
    if (!picker || !window.SSB_THEMES) return;
    picker.innerHTML =
      '<button type="button" class="theme-toggle" id="theme-toggle" aria-haspopup="listbox" aria-expanded="false" aria-controls="theme-pop">' +
      '<span class="theme-dot" aria-hidden="true"><i></i></span>' +
      '<span class="theme-cur" id="theme-cur">雪白</span>' +
      '<svg class="theme-caret" viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.6 2.9 2.9 2.9-2.9"/></svg>' +
      "</button>" +
      '<div class="theme-pop" id="theme-pop" role="listbox" aria-label="切换主题" hidden></div>';

    var toggle = $("#theme-toggle");
    var pop = $("#theme-pop");
    var cur = $("#theme-cur");
    var byId = {};
    SSB_THEMES.forEach(function (t) { byId[t.id] = t; });

    pop.innerHTML = SSB_THEME_GROUPS.map(function (g) {
      var opts = SSB_THEMES.filter(function (t) { return t.group === g.id; })
        .map(function (t) {
          var sw = t.grad ? t.vars["--bg-image"] : t.vars["--bg"];
          return (
            '<button type="button" class="theme-opt" role="option" data-theme="' + t.id + '" title="' + t.name + " · " + t.desc + '">' +
            '<span class="theme-opt-sw" style="background:' + sw + '"><i style="background:' + t.vars["--accent"] + '"></i></span>' +
            '<span class="theme-opt-name">' + t.name + "</span></button>"
          );
        })
        .join("");
      return '<div class="theme-group"><div class="theme-group-title">' + g.name + '</div><div class="theme-grid">' + opts + "</div></div>";
    }).join("");

    function apply(id) {
      var t = byId[id] || byId.snow;
      Object.keys(t.vars).forEach(function (k) {
        document.documentElement.style.setProperty(k, t.vars[k]);
      });
      cur.textContent = t.name;
      Array.prototype.forEach.call(pop.querySelectorAll(".theme-opt"), function (b) {
        var on = b.getAttribute("data-theme") === t.id;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-selected", String(on));
      });
      try { localStorage.setItem("inspace.alignDemoTheme", t.id); } catch (err) {}
    }
    function setOpen(open) {
      pop.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
    }

    toggle.addEventListener("click", function (e) {
      e.stopPropagation();
      setOpen(pop.hidden);
    });
    pop.addEventListener("click", function (e) {
      var opt = e.target.closest(".theme-opt");
      if (!opt) return;
      apply(opt.getAttribute("data-theme"));
      setOpen(false);
    });
    document.addEventListener("pointerdown", function (e) {
      if (!pop.hidden && !picker.contains(e.target)) setOpen(false);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !pop.hidden) setOpen(false);
    });

    var saved = "snow";
    try {
      var qs = new URLSearchParams(location.search).get("theme");
      saved = qs || localStorage.getItem("inspace.alignDemoTheme") || "snow";
    } catch (err) {}
    apply(saved);
  }

  /* ---------- 对齐示意 SVG（32×28 画布：圆角框 + 两行文字示意） ---------- */
  function alignArt(h, v) {
    var lineH = 2.4;
    var gap = 2.4;
    var totalH = lineH * 2 + gap;
    var x = h === "left" ? 7 : h === "center" ? 10 : 13;
    var y = v === "top" ? 6 : v === "middle" ? (28 - totalH) / 2 : 26 - 4 - totalH;
    return (
      '<svg viewBox="0 0 32 28" aria-hidden="true">' +
      '<rect x="3" y="2" width="26" height="24" rx="4.5" fill="none" stroke="currentColor" stroke-width="1.4" opacity=".45"/>' +
      '<rect x="' + x + '" y="' + y + '" width="12" height="' + lineH + '" rx="1.2" fill="currentColor"/>' +
      '<rect x="' + x + '" y="' + (y + lineH + gap) + '" width="12" height="' + lineH + '" rx="1.2" fill="currentColor"/>' +
      "</svg>"
    );
  }

  /* ---------- 工具条 ---------- */
  function renderToolbar() {
    var bar = $("#toolbar");
    bar.innerHTML = TOOLBAR.map(function (item) {
      if (item === "-") return '<span class="tb-sep" aria-hidden="true"></span>';
      var inner = ICONS[item.icon] || "";
      var cls = "tb-btn" + (item.id === "align" ? " js-align-btn" : "");
      var attrs =
        'type="button" class="' + cls + '" data-tip="' + item.tip + '" aria-label="' + item.tip + '"' +
        (item.id === "align" ? ' aria-haspopup="true" aria-expanded="false"' : ' data-tool="' + item.id + '"');
      return item.id === "align"
        ? '<span class="align-wrap" id="align-wrap"><button ' + attrs + ">" + inner + "</button></span>"
        : "<button " + attrs + ">" + inner + "</button>";
    }).join("");
  }

  /* ---------- 单层弹层 ---------- */
  function buildPopup() {
    if (mode === "matrix") {
      var cells = "";
      ["top", "middle", "bottom"].forEach(function (v) {
        ["left", "center", "right"].forEach(function (h) {
          cells +=
            '<button type="button" class="matrix-cell" data-h="' + h + '" data-v="' + v + '" title="' +
            H_LABELS[h] + " · " + V_LABELS[v] + '" aria-label="' + H_LABELS[h] + " · " + V_LABELS[v] + '">' +
            alignArt(h, v) + "</button>";
        });
      });
      return (
        '<div class="popup matrix-card" id="popup" role="group" aria-label="对齐">' +
        '<div class="popup-head"><span class="popup-title">对齐</span><span class="popup-now" id="popup-now"></span></div>' +
        '<div class="matrix-grid">' + cells + "</div></div>"
      );
    }
    function axisRow(axis, label, opts) {
      return (
        '<div class="axis-row" data-axis="' + axis + '">' +
        '<span class="axis-label">' + label + "</span>" +
        '<div class="axis-cards">' +
        opts.map(function (o) {
          return (
            '<button type="button" class="axis-card" data-axis="' + axis + '" data-value="' + o.value + '">' +
            alignArt(axis === "h" ? o.value : "center", axis === "v" ? o.value : "middle") +
            '<span class="axis-name">' + o.label + "</span>" +
            '<span class="axis-check" aria-hidden="true">' + CHECK_SVG + "</span></button>"
          );
        }).join("") +
        "</div></div>"
      );
    }
    return (
      '<div class="popup rows-card" id="popup" role="group" aria-label="对齐">' +
      '<div class="popup-head"><span class="popup-title">对齐</span><span class="popup-now" id="popup-now"></span></div>' +
      axisRow("h", "水平", H_OPTS) +
      axisRow("v", "垂直", V_OPTS) +
      "</div>"
    );
  }

  function applyState() {
    var panel = $("#panel");
    panel.className = "panel h-" + state.h + " v-" + state.v;
    var now = H_LABELS[state.h] + " · " + V_LABELS[state.v];
    var nowEl = $("#popup-now");
    if (nowEl) nowEl.textContent = now;

    Array.prototype.forEach.call(document.querySelectorAll(".matrix-cell"), function (c) {
      var on = c.getAttribute("data-h") === state.h && c.getAttribute("data-v") === state.v;
      c.classList.toggle("is-on", on);
      c.setAttribute("aria-pressed", String(on));
    });
    Array.prototype.forEach.call(document.querySelectorAll(".axis-card"), function (c) {
      var axis = c.getAttribute("data-axis");
      var on = c.getAttribute("data-value") === (axis === "h" ? state.h : state.v);
      c.classList.toggle("is-on", on);
      c.setAttribute("aria-pressed", String(on));
    });

    var btn = $(".js-align-btn");
    if (btn) {
      btn.classList.toggle("is-open", state.open);
      btn.setAttribute("aria-expanded", String(state.open));
    }
    var pop = $("#popup");
    if (pop) pop.hidden = !state.open;

    var hint = $("#hint");
    if (hint) {
      var text =
        mode === "matrix"
          ? "<b>方案 A · 九宫格对齐板</b> · 一格同时决定水平 + 垂直对齐"
          : "<b>方案 B · 双行对齐卡片</b> · 水平、垂直各一排，独立点选";
      hint.innerHTML =
        text + '<span class="state-chip"><i></i>当前：' + now + "</span>";
    }
  }

  function setOpen(open) {
    state.open = open;
    applyState();
  }

  function setAlign(next) {
    if (next.h) state.h = next.h;
    if (next.v) state.v = next.v;
    state.open = false;
    applyState();
  }

  /* ---------- 事件 ---------- */
  function bind() {
    var btn = $(".js-align-btn");
    btn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(!state.open);
    });

    document.querySelectorAll(".matrix-cell").forEach(function (cell) {
      cell.addEventListener("click", function (e) {
        e.stopPropagation();
        setAlign({ h: cell.getAttribute("data-h"), v: cell.getAttribute("data-v") });
      });
    });
    document.querySelectorAll(".axis-card").forEach(function (card) {
      card.addEventListener("click", function (e) {
        e.stopPropagation();
        var axis = card.getAttribute("data-axis");
        var val = card.getAttribute("data-value");
        setAlign(axis === "h" ? { h: val } : { v: val });
      });
    });

    document.querySelectorAll("[data-tool]").forEach(function (b) {
      b.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
      });
    });

    document.addEventListener("pointerdown", function (e) {
      if (!state.open) return;
      var wrap = $("#align-wrap");
      if (wrap && wrap.contains(e.target)) return;
      setOpen(false);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && state.open) setOpen(false);
    });
  }

  /* ---------- 启动 ---------- */
  initThemes();
  renderToolbar();
  var wrap = $("#align-wrap");
  wrap.insertAdjacentHTML("beforeend", buildPopup());
  bind();

  try {
    var qh = new URLSearchParams(location.search).get("h");
    var qv = new URLSearchParams(location.search).get("v");
    if (H_LABELS[qh]) state.h = qh;
    if (V_LABELS[qv]) state.v = qv;
  } catch (err) {}
  applyState();

  document.querySelectorAll(".demo-nav a").forEach(function (a) {
    a.classList.toggle("is-active", a.getAttribute("data-nav") === mode);
  });

  window.__alignDemo = {
    get mode() { return mode; },
    get h() { return state.h; },
    get v() { return state.v; },
    get open() { return state.open; },
    setOpen: setOpen,
    setAlign: setAlign,
  };
})();
