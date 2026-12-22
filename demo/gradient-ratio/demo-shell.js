/* 「渐变色盘 · 颜色占比」demo 公共壳
 * 只负责：主题切换（沿用 themes.js 的 24 套应用主题）+ 轻提示。
 * 两个方案页共用，业务逻辑（占比控件）各自写在页面内联脚本里。
 */
(function () {
  "use strict";

  var themeById = {};
  (window.SSB_THEMES || []).forEach(function (t) {
    themeById[t.id] = t;
  });

  var picker = document.getElementById("theme-picker");
  var themeToggle = document.getElementById("theme-toggle");
  var themePop = document.getElementById("theme-pop");
  var themeCur = document.getElementById("theme-cur");

  function renderThemePop() {
    if (!themePop) return;
    themePop.innerHTML = (window.SSB_THEME_GROUPS || [])
      .map(function (g) {
        var opts = (window.SSB_THEMES || [])
          .filter(function (t) {
            return t.group === g.id;
          })
          .map(function (t) {
            var sw = t.grad ? t.vars["--bg-image"] : t.vars["--bg"];
            return (
              '<button type="button" class="theme-opt" role="option" data-theme="' +
              t.id +
              '" title="' +
              t.name +
              " · " +
              t.desc +
              '">' +
              '<span class="theme-opt-sw" style="background:' +
              sw +
              '"><i style="background:' +
              t.vars["--accent"] +
              '"></i></span>' +
              '<span class="theme-opt-name">' +
              t.name +
              "</span></button>"
            );
          })
          .join("");
        return (
          '<div class="theme-group"><div class="theme-group-title">' +
          g.name +
          '</div><div class="theme-grid">' +
          opts +
          "</div></div>"
        );
      })
      .join("");
  }

  function applyTheme(id) {
    var t = themeById[id] || themeById.snow || (window.SSB_THEMES || [])[0];
    if (!t) return;
    Object.keys(t.vars).forEach(function (k) {
      document.documentElement.style.setProperty(k, t.vars[k]);
    });
    if (themeCur) themeCur.textContent = t.name;
    if (themePop) {
      Array.prototype.forEach.call(themePop.querySelectorAll(".theme-opt"), function (b) {
        var on = b.getAttribute("data-theme") === t.id;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-selected", String(on));
      });
    }
    try {
      localStorage.setItem("inspace.gradientRatioDemoTheme", t.id);
    } catch (err) {}
  }

  function setThemeOpen(open) {
    if (!themePop) return;
    themePop.hidden = !open;
    if (themeToggle) themeToggle.setAttribute("aria-expanded", String(open));
  }

  if (themeToggle && themePop) {
    themeToggle.addEventListener("click", function (e) {
      e.stopPropagation();
      setThemeOpen(themePop.hidden);
    });
    themePop.addEventListener("click", function (e) {
      var opt = e.target.closest(".theme-opt");
      if (!opt) return;
      applyTheme(opt.getAttribute("data-theme"));
      setThemeOpen(false);
    });
    document.addEventListener("pointerdown", function (e) {
      if (!themePop.hidden && picker && !picker.contains(e.target)) setThemeOpen(false);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !themePop.hidden) setThemeOpen(false);
    });
  }

  renderThemePop();

  var savedTheme = "snow";
  try {
    var qs = new URLSearchParams(location.search).get("theme");
    savedTheme =
      qs || localStorage.getItem("inspace.gradientRatioDemoTheme") || "snow";
  } catch (err) {}
  applyTheme(savedTheme);

  /* 轻提示 */
  var toast = document.getElementById("toast");
  var toastTimer = 0;
  window.GRToast = function (text) {
    if (!toast) return;
    toast.textContent = text;
    toast.classList.add("is-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toast.classList.remove("is-show");
    }, 1600);
  };
})();
