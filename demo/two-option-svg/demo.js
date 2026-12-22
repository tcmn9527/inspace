/* 「双选项弹层 → SVG 化」demo 公共脚本
   body[data-mode]：cards | segmented | direct | list
   负责：主题切换、工具条渲染、状态（矩形 / 容器）、各方案弹层的开关与切换。 */
(function () {
  var mode = document.body.getAttribute("data-mode") || "cards";
  var state = { type: "rect", open: false };

  /* ---------- 图标（来自应用 selection.js 的 SINGLE_ICONS，只取本 demo 用到的） ---------- */
  var ICONS = {
    presets:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.2" y="3.2" width="6" height="6" rx="1.6"/><rect x="10.8" y="3.2" width="6" height="6" rx="1.6" fill="currentColor" stroke="none"/><rect x="3.2" y="10.8" width="6" height="6" rx="1.6" fill="currentColor" stroke="none"/><rect x="10.8" y="10.8" width="6" height="6" rx="1.6"/></svg>',
    borderColor:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.2" y="3.6" width="11.4" height="11.4" rx="2.2"/><circle cx="14.7" cy="14.6" r="2.6" fill="currentColor" stroke="none"/></svg>',
    borderWidth:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.3" y="4.3" width="11.4" height="11.4" rx="2.2" stroke-width="2.6"/></svg>',
    radius:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 4H9.4A5.4 5.4 0 0 0 4 9.4V16h12V4Z"/></svg>',
    background:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 9.4 9 3.8l5.6 5.6-5.6 5.6-5.6-5.6Z"/><path d="M14.6 10.2c.8 1.1 1.2 1.9 1.2 2.6a1.6 1.6 0 0 1-3.2 0c0-.7.4-1.5 1.2-2.6Z"/></svg>',
    type:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="2.4"/><rect x="6.4" y="7.2" width="7.2" height="5.6" rx="1.2" stroke-dasharray="2 1.7"/></svg>',
    dropImage:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.2" y="2.8" width="13.6" height="10.4" rx="2.2"/><circle cx="6.8" cy="6.2" r="1.1"/><path d="m5.1 11.2 2.9-2.6 1.9 1.8 1.4-1.3 2.3 2.1"/><path d="M10 14.2v3.2M8.3 15.8 10 17.6l1.7-1.8"/></svg>',
    layers:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m10 3 7 3.8L10 10.6 3 6.8 10 3Z"/><path d="m3.6 10.2 6.4 3.4 6.4-3.4"/><path d="m3.6 13.4 6.4 3.4 6.4-3.4"/></svg>',
    copy:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9.3" height="9.3" rx="1.7"/><path d="M13 4.7v-.5A1.8 1.8 0 0 0 11.2 2.4H4.5a1.8 1.8 0 0 0-1.8 1.8v6.7A1.8 1.8 0 0 0 4.5 12.7h.4"/></svg>',
    lock:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.4" y="9" width="11.2" height="8" rx="1.9"/><path d="M7.1 9V6.6a2.9 2.9 0 0 1 5.8 0V9"/></svg>',
    info:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.1"/><path d="M10 9.2v4.2"/><circle cx="10" cy="6.6" r=".85" fill="currentColor" stroke="none"/></svg>',
    trash:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.8 5.6h12.4M7.6 5.6V4.2c0-.5.4-.9.9-.9h3c.5 0 .9.4.9.9v1.4M5.6 5.6l.7 10.2c.1.7.7 1.2 1.4 1.2h4.6c.7 0 1.3-.5 1.4-1.2l.7-10.2M8.2 9v4.8M11.8 9v4.8"/></svg>',
  };

  /* 方案 C 工具条按钮里随类型互换的两个图标 */
  var TYPE_ICONS = {
    rect: '<svg class="ic-rect" viewBox="0 0 20 20" aria-hidden="true"><rect x="3.4" y="5" width="13.2" height="10" rx="2.4"/><path d="M7 10h6" opacity=".55"/></svg>',
    container:
      '<svg class="ic-container" viewBox="0 0 20 20" aria-hidden="true"><rect x="2.8" y="4.4" width="14.4" height="11.2" rx="2.4" stroke-dasharray="2.6 2"/><rect x="5.3" y="7.2" width="3.4" height="6" rx="1.1" fill="currentColor" stroke="none" opacity=".85"/><rect x="10.1" y="7.2" width="4.6" height="2.4" rx="1" fill="currentColor" stroke="none" opacity=".7"/><rect x="10.1" y="10.8" width="3.2" height="2.4" rx="1" fill="currentColor" stroke="none" opacity=".5"/></svg>',
  };

  /* 选项示意 SVG */
  var OPT_ILL = {
    rect:
      '<svg class="opt-ill" viewBox="0 0 50 40" aria-hidden="true"><rect x="8.5" y="7.5" width="33" height="25" rx="6" fill="currentColor" fill-opacity=".14" stroke="currentColor" stroke-width="2"/></svg>',
    container:
      '<svg class="opt-ill" viewBox="0 0 50 40" aria-hidden="true"><rect x="5.5" y="5.5" width="39" height="29" rx="7" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="4.2 3.2"/><rect x="11" y="11" width="11" height="18" rx="3" fill="currentColor" fill-opacity=".32"/><rect x="25" y="11" width="14" height="8" rx="3" fill="currentColor" fill-opacity=".55"/><rect x="25" y="22" width="9" height="7" rx="2.5" fill="currentColor" fill-opacity=".38"/></svg>',
  };

  var OPT_SMALL = {
    rect:
      '<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="2.6" y="4" width="12.8" height="10" rx="2.6" fill="currentColor" fill-opacity=".16" stroke="currentColor" stroke-width="1.5"/><path d="M6.6 9h4.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity=".55"/></svg>',
    container:
      '<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="1.6" y="2.8" width="14.8" height="12.4" rx="3.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="2.4 1.9"/><rect x="4.2" y="5.6" width="3.6" height="6.8" rx="1.2" fill="currentColor"/><rect x="9.2" y="5.6" width="5" height="2.8" rx="1" fill="currentColor" opacity=".75"/><rect x="9.2" y="9.6" width="3.4" height="2.8" rx="1" fill="currentColor" opacity=".55"/></svg>',
  };

  var CHECK_SVG = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="m2.6 6.2 2.2 2.2 4.6-4.8"/></svg>';

  var OPTIONS = [
    { id: "rect", label: "矩形", desc: "普通面板" },
    { id: "container", label: "容器", desc: "框住内部成员一起移动" },
  ];

  function $(sel) {
    return document.querySelector(sel);
  }

  /* ---------- 主题切换（与单选框 demo 同一套 24 主题） ---------- */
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
      try { localStorage.setItem("inspace.twoOptionDemoTheme", t.id); } catch (err) {}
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
      saved = qs || localStorage.getItem("inspace.twoOptionDemoTheme") || "snow";
    } catch (err) {}
    apply(saved);
  }

  /* ---------- 工具条 ---------- */
  var TOOLBAR = [
    { id: "presets", icon: "presets", tip: "预制样式" },
    { id: "borderColor", icon: "borderColor", tip: "边框颜色" },
    { id: "borderWidth", icon: "borderWidth", tip: "边框宽度" },
    { id: "radius", icon: "radius", tip: "圆角" },
    { id: "background", icon: "background", tip: "背景" },
    "-",
    { id: "type", tip: "类型" },
    { id: "dropImage", icon: "dropImage", tip: "落图" },
    { id: "layers", icon: "layers", tip: "层级" },
    "-",
    { id: "copy", icon: "copy", tip: "复制" },
    { id: "lock", icon: "lock", tip: "锁定" },
    { id: "info", icon: "info", tip: "属性" },
    "-",
    { id: "trash", icon: "trash", tip: "删除" },
  ];

  function buildPopup() {
    if (mode === "cards") {
      return (
        '<div class="popup pop-cards" role="listbox" aria-label="面板类型">' +
        OPTIONS.map(function (o) {
          return (
            '<button type="button" class="pop-card" role="option" data-type="' + o.id + '" title="' + o.desc + '">' +
            OPT_ILL[o.id] +
            '<span class="opt-name">' + o.label + "</span>" +
            '<span class="opt-check" aria-hidden="true">' + CHECK_SVG + "</span></button>"
          );
        }).join("") +
        "</div>"
      );
    }
    if (mode === "segmented") {
      return (
        '<div class="popup pop-seg" role="radiogroup" aria-label="面板类型">' +
        OPTIONS.map(function (o) {
          return (
            '<button type="button" class="pop-seg-btn" role="radio" data-type="' + o.id + '" title="' + o.desc + '">' +
            OPT_SMALL[o.id] + "<span>" + o.label + "</span></button>"
          );
        }).join("") +
        "</div>"
      );
    }
    if (mode === "list") {
      return (
        '<div class="popup pop-list" role="listbox" aria-label="面板类型">' +
        OPTIONS.map(function (o) {
          return (
            '<button type="button" class="pop-row" role="option" data-type="' + o.id + '">' +
            OPT_SMALL[o.id] + "<span>" + o.label + "</span>" +
            '<span class="pop-check" aria-hidden="true">' + CHECK_SVG + "</span></button>"
          );
        }).join("") +
        "</div>"
      );
    }
    return "";
  }

  function renderToolbar() {
    var bar = $("#toolbar");
    if (!bar) return;
    bar.innerHTML = TOOLBAR.map(function (item) {
      if (item === "-") return '<span class="tb-sep" aria-hidden="true"></span>';
      if (item.id === "type") {
        var inner =
          mode === "direct"
            ? '<span class="type-icon-swap">' + TYPE_ICONS.rect + TYPE_ICONS.container + "</span>"
            : ICONS.type;
        return (
          '<span class="type-wrap" id="type-wrap">' +
          '<button type="button" class="tb-btn" id="type-btn" data-tip="类型" aria-haspopup="true" aria-expanded="false"></button>' +
          "</span>"
        ).replace("></button>", ">" + inner + "</button>");
      }
      return (
        '<button type="button" class="tb-btn" data-tool="' + item.id + '" data-tip="' + item.tip + '" aria-label="' + item.tip + '">' +
        ICONS[item.icon] + "</button>"
      );
    }).join("");

    if (mode !== "direct") {
      var wrap = $("#type-wrap");
      wrap.insertAdjacentHTML("beforeend", buildPopup());
      var pop = wrap.querySelector(".popup");
      if (pop) pop.hidden = true;
    }
  }

  /* ---------- 状态 ---------- */
  function toast(text) {
    var el = $("#toast");
    if (!el) return;
    el.textContent = text;
    el.classList.add("is-show");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("is-show"); }, 1400);
  }

  function updateHint() {
    var hint = $("#hint");
    if (!hint) return;
    var texts = {
      cards: "<b>方案 A · 双图标卡片</b> · 两个选项各配一张 SVG 示意图，点卡片切换",
      segmented: "<b>方案 B · 分段胶囊</b> · 紧凑的横向分段控件，SVG 小图标 + 名称",
      direct: "<b>方案 C · 直接切换</b> · 不弹菜单，点「类型」按钮在矩形 / 容器之间切换",
      list: "<b>方案 D · 图标列表</b> · 保留原竖排菜单，每项前面加 SVG 小图标",
    };
    hint.innerHTML =
      (texts[mode] || "") +
      '<span class="state-chip"><i></i>当前：' + (state.type === "rect" ? "矩形" : "容器") + "</span>";
  }

  function syncUI() {
    var isContainer = state.type === "container";
    var panel = $("#panel");
    panel.classList.toggle("is-container", isContainer);
    var cap = $("#panelCap");
    if (cap) cap.textContent = isContainer ? "容器" : "矩形";

    var btn = $("#type-btn");
    if (btn) {
      if (mode === "direct") {
        var next = isContainer ? "矩形" : "容器";
        btn.dataset.tip = "类型：" + (isContainer ? "容器" : "矩形") + "（点击切为" + next + "）";
        btn.setAttribute("aria-label", btn.dataset.tip);
        btn.classList.toggle("is-type-on", isContainer);
        btn.classList.add("is-container");
        // 让图标过渡动画生效：临时给按钮加类
        var wrap = $("#type-wrap");
        wrap.classList.toggle("is-container", isContainer);
        btn.style.color = isContainer ? "" : "";
      } else {
        btn.classList.toggle("is-open", state.open);
        btn.setAttribute("aria-expanded", String(state.open));
      }
    }
    Array.prototype.forEach.call(document.querySelectorAll("[data-type]"), function (o) {
      var on = o.getAttribute("data-type") === state.type;
      o.classList.toggle("is-on", on);
      if (o.hasAttribute("role") && o.getAttribute("role") === "option") {
        o.setAttribute("aria-selected", String(on));
      } else {
        o.setAttribute("aria-checked", String(on));
      }
    });
    updateHint();
  }

  function setType(type, opts) {
    opts = opts || {};
    var changed = state.type !== type;
    state.type = type;
    if (opts.close !== false) closePopup(false);
    syncUI();
    if (changed && mode !== "direct") {
      toast("已切换为" + (type === "container" ? "容器" : "矩形"));
    }
  }

  function openPopup() {
    if (mode === "direct") return;
    if (state.open) return;
    state.open = true;
    var pop = $(".popup");
    if (pop) pop.hidden = false;
    syncUI();
  }

  function closePopup(rerender) {
    if (!state.open) return;
    state.open = false;
    var pop = $(".popup");
    if (pop) pop.hidden = true;
    if (rerender !== false) {
      syncUI();
    } else {
      var btn = $("#type-btn");
      if (btn) {
        btn.classList.remove("is-open");
        btn.setAttribute("aria-expanded", "false");
      }
    }
  }

  function togglePopup() {
    if (state.open) closePopup();
    else openPopup();
  }

  /* ---------- 事件 ---------- */
  function bind() {
    var typeBtn = $("#type-btn");
    if (typeBtn) {
      typeBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (mode === "direct") {
          setType(state.type === "rect" ? "container" : "rect", { close: false });
        } else {
          togglePopup();
        }
      });
    }

    Array.prototype.forEach.call(document.querySelectorAll("[data-type]"), function (o) {
      o.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        setType(o.getAttribute("data-type"));
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll("[data-tool]"), function (b) {
      b.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        toast("演示中只开放「类型」按钮");
      });
    });

    document.addEventListener("pointerdown", function (e) {
      if (mode === "direct" || !state.open) return;
      var wrap = $("#type-wrap");
      if (wrap && wrap.contains(e.target)) return;
      closePopup();
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && state.open) closePopup();
    });
  }

  /* ---------- 启动 ---------- */
  initThemes();
  renderToolbar();
  bind();

  // 由 URL 预设状态：?type=container
  try {
    var qt = new URLSearchParams(location.search).get("type");
    if (qt === "container" || qt === "rect") state.type = qt;
  } catch (err) {}

  // 初始化时不弹 toast
  syncUI();

  // 标记当前导航项
  var nav = document.querySelector(".demo-nav");
  if (nav) {
    Array.prototype.forEach.call(nav.querySelectorAll("a"), function (a) {
      a.classList.toggle("is-active", a.getAttribute("data-nav") === mode);
    });
  }

  // 测试钩子
  window.__twoOptionDemo = {
    get mode() { return mode; },
    get type() { return state.type; },
    get open() { return state.open; },
    setType: setType,
    openPopup: openPopup,
    closePopup: closePopup,
  };
})();
