/* 通用右键菜单：主菜单 + 最多两级向右展开的浮层，画布块、连线都从这里弹。
 * 用法：openMenu(x, y, [{ label, onClick, danger, swatch, trailing, color, children, colorPicker, slider }])
 *   trailing    —— 行尾的当前值指示，纯展示、不响应指针，color 给圆点当填充色。
 *   children    —— 下一级菜单：鼠标移到这一行就在右边展开，移开收掉；点一下也开着。
 *   colorPicker —— 颜色行：悬停就在下一级展开取色板，选色实时回调，收起时 onDone 落库。
 *   slider      —— 滑条行：悬停就在下一级展开一根滑条（音量），拖动实时回调，收起时 onDone 落库。
 *   coverGallery—— 封面行：下一级展开三列封面画廊（预制封面 + 自定义封面），点选立即应用。
 * 主菜单行的 children/colorPicker/slider 开二级；二级行的开三级；三级只放叶子。
 * 菜单项点击后自己 stopPropagation —— 下面挂在 document 上的「点外部关菜单」，
 * 不挡住的话刚弹出的东西会被误当成「点到了外面」。 */

import { closeColorPicker, createColorPanel } from "./color-picker.js";
import { createCanvasColorPanel } from "./canvas-color-panel.js";
import { createCoverPanel } from "./cover-picker.js";

/* 鼠标从父行挪到子菜单要跨过中间那条缝，收起留一点缓冲，别让子菜单一抖就没了 */
const SUBMENU_CLOSE_DELAY = 160;

/* 没显式传 label 的菜单，按 kind 给一个头部标题；没有label也没有kind就不显示标题 */
const KIND_LABELS = {
  tools: "工具",
  "gen-select": "选择模型",
  "gen-size": "画面尺寸",
  "video-preset": "视频预设",
};

let closeTimer = 0;
/* 拖滑条时指针会离开浮层，这时不能按「鼠标走了」把菜单收掉 */
let sliderDragging = false;
/* 本次打开的主菜单及其子菜单是否按内容自适应宽度（工具条弹出的小菜单用） */
let autoWidthMenu = false;

/* 每一级子菜单一个浮层槽位；[0] 空着，对应主菜单 #ctx-menu。
   「选择下层」会把一整块菜单挂成子菜单，边框/背景再往下还有取色板，所以开到第四列。 */
const slots = [
  null,
  { el: null, row: null, commit: null },
  { el: null, row: null, commit: null },
  { el: null, row: null, commit: null },
  { el: null, row: null, commit: null },
];

function cancelClose() {
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = 0;
  }
}

/* 收起一列：先把它的临时改动按确定落库，再藏起来 */
function commitSlot(slot) {
  if (!slot) return;
  const { el, row, commit } = slot;
  slot.row = null;
  slot.commit = null;
  row?.classList.remove("is-open");
  if (el) el.hidden = true;
  commit?.();
}

/* 只收比 fromLevel 更深的那几列，当前这一列留着 */
function closeDeeper(fromLevel) {
  for (let level = slots.length - 1; level >= fromLevel; level -= 1) commitSlot(slots[level]);
}

function closeSubmenu() {
  cancelClose();
  closeDeeper(1);
}

function scheduleClose() {
  cancelClose();
  if (sliderDragging) return;
  closeTimer = setTimeout(() => {
    closeTimer = 0;
    closeSubmenu();
  }, SUBMENU_CLOSE_DELAY);
}

/* 全屏元素在顶层，body 里的浮层会被它整个盖住；菜单得搬进那一层里 */
function menuHost() {
  return document.fullscreenElement || document.body;
}

function ensureSlot(level) {
  const slot = slots[level];
  if (!slot.el) {
    const el = document.createElement("div");
    el.className = "ctx-menu ctx-submenu";
    /* 主菜单的 CSS 是 z-index:300，这里必须比它高还得留出每级递增的空间：
       早先写成 50 + level（二级 51）会被父菜单整个盖住，看着像「点了没反应」 */
    el.style.zIndex = String(300 + level);
    el.hidden = true;
    el.addEventListener("mouseenter", cancelClose);
    /* 在这一列里挪动（含行与行之间的缝）都算没离开 */
    el.addEventListener("pointermove", cancelClose);
    el.addEventListener("mouseleave", scheduleClose);
    document.body.append(el);
    slot.el = el;
  }
  /* 全屏时顶层元素盖住 body：整列得搬进全屏层里才看得见 */
  const host = menuHost();
  if (slot.el.parentElement !== host) host.append(slot.el);
  return slot;
}

export function closeMenu() {
  closeSubmenu();
  hideThumbPreview();
  const menu = document.getElementById("ctx-menu");
  if (menu) {
    for (const el of menu.querySelectorAll("button.is-open")) el.classList.remove("is-open");
    menu.hidden = true;
  }
  /* 右键打开时给来源行加的悬停保持，菜单一收就撤 */
  document.dispatchEvent(new CustomEvent("inspace:menu-closed"));
}

/* 主菜单是不是正开着。给「同一个按钮再点一下收起」那种入口用；
   传 kind 就只认这一类菜单，免得把别人刚弹出的右键菜单误收掉。 */
export function isMenuOpen(kind) {
  const menu = document.getElementById("ctx-menu");
  if (!menu || menu.hidden) return false;
  return kind ? menu.dataset.kind === kind : true;
}

/* 浮层从父菜单的边框外侧出来，不是从行的右边：行和菜单边之间还隔着内边距和边框。
   右边放不下就翻到左边，上下收进视口。 */
function placePanel(box, row) {
  const rowRect = row.getBoundingClientRect();
  const menuRect = row.closest(".ctx-menu")?.getBoundingClientRect() ?? rowRect;
  const rect = box.getBoundingClientRect();
  /* 已展开的其它菜单（正在定位的自己除外）：子菜单不能压在它们上面。
     三级取色盘放在二级菜单右侧时，往往正好盖住更右更宽的一级菜单。 */
  const others = [...document.querySelectorAll(".ctx-menu:not([hidden])")]
    .filter((menu) => menu !== box)
    .map((menu) => menu.getBoundingClientRect())
    .filter((r) => r.width);
  const top = Math.max(8, Math.min(rowRect.top - 5, window.innerHeight - rect.height - 8));
  /* 重叠检测：横向区间相交 且 纵向区间相交（用刚算好的 top 估子菜单纵向位置） */
  const overlaps = (x) =>
    others.some((r) =>
      x < r.right + 2 && x + rect.width > r.left - 2 &&
      top < r.bottom + 2 && top + rect.height > r.top - 2);
  const fits = (x) => x >= 8 && x + rect.width <= window.innerWidth - 8 && !overlaps(x);
  const rightX = menuRect.right + 4;
  const leftX = menuRect.left - rect.width - 4;
  /* 优先右、其次左，都压菜单就贴父行下方 */
  let left = fits(rightX) ? rightX : fits(leftX) ? leftX : Math.max(8, rowRect.left);
  box.style.left = `${Math.max(8, left)}px`;
  box.style.top = `${top}px`;
}

/* 可搜索菜单列表的默认封顶高度：长列表不把整块面板撑到贴满屏幕，
   标题和搜索框固定在顶部，下面的行在列表里自己滚。 */
const SEARCH_LIST_MAX_HEIGHT = 320;

/* 可搜索菜单里的列表按剩余空间收紧：菜单本体不滚（搜索框得留在上面），
   只收列表。窗口矮或者菜单贴着底边开时，不至于把最后几行切在窗口外面。 */
function fitSearchList(panel, room) {
  const list = panel.querySelector(".menu-list");
  if (!list) return;
  const listRect = list.getBoundingClientRect();
  if (!listRect.height) return;
  /* 除列表以外的固定部分：内边距、搜索框、标题 */
  const chrome = panel.getBoundingClientRect().height - listRect.height;
  const fit = Math.round(Math.max(88, Math.min(listRect.height, room - chrome)));
  if (fit < listRect.height) list.style.maxHeight = `${fit}px`;
}

/* 三级浮层里的滑条：只负责一根轨道和实时回调，收起时由调用方的 onDone 落库 */
function createSliderPanel({ value = 0, onChange } = {}) {
  const clamp = (v) => Math.min(1, Math.max(0, Number.isFinite(Number(v)) ? Number(v) : 0));
  const wrap = document.createElement("div");
  wrap.className = "menu-slider";
  wrap.innerHTML = `
    <div class="menu-slider-rail" role="slider" aria-label="音量">
      <div class="menu-slider-fill"></div>
      <span class="menu-slider-knob"></span>
    </div>
    <span class="menu-slider-value"></span>`;
  const rail = wrap.querySelector(".menu-slider-rail");
  const fill = wrap.querySelector(".menu-slider-fill");
  const knob = wrap.querySelector(".menu-slider-knob");
  const label = wrap.querySelector(".menu-slider-value");
  let level = clamp(value);

  const render = () => {
    fill.style.width = `${level * 100}%`;
    knob.style.left = `${level * 100}%`;
    label.textContent = `${Math.round(level * 100)}%`;
    rail.setAttribute("aria-valuenow", String(Math.round(level * 100)));
  };

  const seek = (clientX) => {
    const rect = rail.getBoundingClientRect();
    if (!rect.width) return;
    level = clamp((clientX - rect.left) / rect.width);
    render();
    onChange?.(level);
  };

  rail.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    sliderDragging = true;
    seek(e.clientX);
    const move = (event) => seek(event.clientX);
    const up = () => {
      sliderDragging = false;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      /* 松手时指针已经不在任何一列菜单上，就把菜单收了；还在菜单里就留着 */
      const panels = [document.getElementById("ctx-menu"), ...slots.slice(1).map((slot) => slot?.el)];
      if (!panels.some((el) => el && !el.hidden && el.matches(":hover"))) closeMenu();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  });

  render();
  return {
    el: wrap,
    get value() {
      return level;
    },
  };
}

function markOpenRow(row) {
  if (!row) return;
  const parent = row.parentElement;
  if (parent) {
    for (const el of parent.querySelectorAll("button.is-open")) el.classList.remove("is-open");
  }
  row.classList.add("is-open");
}

/* 在下一级槽位里放内容：普通菜单项列表、一块取色板，或者一根滑条 */
function openSlot(level, row, item, closeAll) {
  cancelClose();
  /* 同一级换内容、或开更深一级之前，先把这一级和更深的旧面板收尾 */
  closeDeeper(level);
  const slot = ensureSlot(level);
  const el = slot.el;
  el.textContent = "";
  el.classList.remove("color-menu", "slider-menu", "cover-menu", "canvas-color-menu");
  /* 普通列表子菜单跟着主菜单一起自适应宽度；色板/滑条/封面画廊有自己的固定尺寸 */
  el.classList.toggle(
    "is-auto-width",
    autoWidthMenu && !item.colorPicker && !item.slider && !item.coverGallery && !item.searchable,
  );
  /* 所有右键菜单统一走紧凑外观，二级面板也一样 */
  el.classList.add("ctx-tools");
  if (item.colorPicker) {
    el.classList.add("color-menu");
    const config = item.colorPicker;
    const palette = config.palette === true;
    if (palette) el.classList.add("canvas-color-menu");
    /* 颜色行首那颗点就是当前色，色板里一动它就跟着变；行尾状态文字（主题/预设名/手动…）
       也跟着实时刷，否则选完色点变了、字还停在旧状态，看着像没刷新 */
    const handleColorChange = (color) => {
      const dot = row.querySelector(".menu-icon-dot");
      if (dot) dot.style.setProperty("--menu-icon-color", color || "transparent");
      const now = row.querySelector(".menu-row-now");
      if (now && typeof config.liveMeta === "function") now.textContent = config.liveMeta(color);
      config.onChange?.(color);
    };
    /* palette: true → 画布颜色专用的方案 B 色板（色系分组 + 自定义纯色/渐变）；
       其它取色仍用原色盘。面板展开/收起自定义区高度会变，重新摆一次二级浮层防溢出 */
    const panel = palette
      ? createCanvasColorPanel({
          value: config.value,
          onChange: handleColorChange,
          onLayout: () => {
            if (!el.hidden) placePanel(el, row);
          },
        })
      : createColorPanel({ ...config, onChange: handleColorChange });
    el.append(panel.el);
    /* current 随拖动变，收起时现取，交给颜色行自己的 onDone 落库 */
    slot.commit = () => item.colorPicker.onDone?.(panel.current);
  } else if (item.slider) {
    el.classList.add("slider-menu");
    const config = item.slider;
    const panel = createSliderPanel({
      ...config,
      onChange: (value) => {
        /* 声音行尾的百分比跟着滑条走，不用等收起才更新 */
        const show = row.querySelector(".menu-row-volume");
        if (show) show.textContent = `${Math.round(value * 100)}%`;
        config.onChange?.(value);
      },
    });
    el.append(panel.el);
    slot.commit = () => item.slider.onDone?.(panel.value);
  } else if (item.coverGallery) {
    el.classList.add("cover-menu");
    const config = item.coverGallery;
    const panel = createCoverPanel({
      ...config,
      onChange: (name) => {
        /* 行尾「现在用的是哪个」跟着选中的封面名字走 */
        const now = row.querySelector(".menu-row-now");
        if (now) now.textContent = name;
        config.onChange?.(name);
      },
    });
    el.append(panel.el);
  } else if (item.searchable && Array.isArray(item.children)) {
    fillSearchable(el, item.children, closeAll);
  } else {
    fill(el, item.children, closeAll, level);
  }
  slot.row = row;
  /* 子菜单展开时把父行按住高亮：鼠标跑到子菜单上，一级菜单里还得看得出是哪一项开着 */
  markOpenRow(row);
  el.hidden = false;
  placePanel(el, row);
  /* 长列表先按视口剩余高度收一收，再摆一次：第一次量到的高度是没收拾过的 */
  if (el.querySelector(".menu-list")) {
    fitSearchList(el, window.innerHeight - el.getBoundingClientRect().top - 8);
    placePanel(el, row);
  }
}

/* 可搜索的子菜单（「新建文件」这类长列表）：开头一行搜索框，下面固定高列表。
   行渲染仍走 fill，搜索只做过滤，不改变每行本来的样子。 */
function fillSearchable(container, items, closeAll) {
  container.textContent = "";
  const search = document.createElement("input");
  search.className = "menu-search";
  search.type = "text";
  search.spellcheck = false;
  search.placeholder = "搜索文件类型…";
  search.addEventListener("pointerdown", (event) => event.stopPropagation());
  container.append(search);
  const list = document.createElement("div");
  list.className = "menu-list";
  list.style.maxHeight = `${SEARCH_LIST_MAX_HEIGHT}px`;
  container.append(list);
  const render = (source) => {
    list.textContent = "";
    if (!source.length) {
      const empty = document.createElement("div");
      empty.className = "menu-empty";
      empty.textContent = "没有匹配的类型";
      list.append(empty);
      return;
    }
    fill(list, source, closeAll, 1);
  };
  render(items);
  search.addEventListener("input", () => {
    const needle = search.value.trim().toLowerCase();
    render(
      needle
        ? items.filter((one) => typeof one?.label === "string" && one.label.toLowerCase().includes(needle))
        : items,
    );
  });
}

/* 行尾的展开箭头：字符「›」太细太飘，用一枚圆头的 chevron */
export function createMenuArrow() {
  const arrow = document.createElement("span");
  arrow.className = "menu-arrow";
  arrow.innerHTML =
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<path d="M6.2 3.8 10.4 8l-4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.7" ' +
    'stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return arrow;
}

/* 统一的紧凑头部：文本只用 textContent，菜单标题里带尖括号也不会被当成 HTML */
function prependMenuHead(menu, text) {
  if (!text) return;
  const head = document.createElement("div");
  head.className = "menu-compact-head";
  const title = document.createElement("span");
  title.textContent = text;
  head.append(title);
  menu.prepend(head);
}

function fill(container, items, closeAll, level) {
  container.textContent = "";
  for (const item of items) {
    if (item === "-") {
      const sep = document.createElement("div");
      sep.className = "menu-sep";
      container.append(sep);
      continue;
    }
    /* 图标格：几枚只有图标的方块按钮（工具选择用），排成网格 */
    if (item.grid) {
      const grid = document.createElement("div");
      grid.className = "menu-icon-grid";
      for (const entry of item.grid) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "menu-grid-btn";
        if (entry.active) button.classList.add("is-active");
        button.title = entry.label;
        button.setAttribute("aria-label", entry.label);
        button.innerHTML = entry.icon;
        button.addEventListener("mouseenter", () => {
          cancelClose();
          closeDeeper(level + 1);
        });
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          closeAll();
          entry.onClick();
        });
        grid.append(button);
      }
      container.append(grid);
      continue;
    }
    /* 双选项卡片：SVG 示意图 + 名称，选中项带强调色边框和勾选圆点（「类型」矩形/容器用）。
       art 是 HTML 串（自带 SVG），active 决定选中态；层级的四个动作卡片没有选中态，
       只画示意图和名称，到顶/到底的那档用 disabled 置灰。 */
    if (item.cards) {
      const grid = document.createElement("div");
      grid.className = "menu-card-grid";
      const selectable = item.cards.some((entry) => typeof entry.active === "boolean");
      for (const entry of item.cards) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "menu-card";
        if (entry.disabled) {
          button.disabled = true;
          button.classList.add("is-disabled");
        }
        if (entry.active) button.classList.add("is-active");
        if (selectable) {
          button.setAttribute("role", "option");
          button.setAttribute("aria-selected", String(Boolean(entry.active)));
        }
        button.setAttribute("aria-label", entry.desc ? `${entry.label}：${entry.desc}` : entry.label);
        if (entry.desc) button.title = entry.desc;
        button.innerHTML =
          `<span class="menu-card-art" aria-hidden="true">${entry.art || ""}</span>` +
          `<span class="menu-card-name">${entry.label}</span>` +
          (selectable
            ? '<span class="menu-card-check" aria-hidden="true">' +
              '<svg viewBox="0 0 12 12"><path d="m2.6 6.2 2.2 2.2 4.6-4.8"/></svg></span>'
            : "");
        if (!entry.disabled) {
          button.addEventListener("mouseenter", () => {
            cancelClose();
            closeDeeper(level + 1);
          });
          button.addEventListener("click", (event) => {
            event.stopPropagation();
            closeAll();
            entry.onClick?.();
          });
        }
        grid.append(button);
      }
      container.append(grid);
      continue;
    }
    const button = document.createElement("button");
    button.type = "button";
    if (item.danger) button.classList.add("menu-danger");
    if (item.swatch) {
      const swatch = document.createElement("span");
      swatch.className = "menu-swatch";
      swatch.style.background = item.swatch;
      button.append(swatch);
    }
    /* 行首图标 / 勾选 / 颜色点统一先画，禁用项也能保留同样的对齐 */
    if (item.icon) {
      const icon = document.createElement("span");
      icon.className = "menu-row-icon";
      icon.innerHTML = item.icon;
      button.append(icon);
    }
    if (item.checked) {
      const tick = document.createElement("span");
      tick.className = "menu-check";
      tick.setAttribute("aria-hidden", "true");
      tick.innerHTML =
        '<svg viewBox="0 0 12 12"><path d="M2.2 6.3l2.6 2.6L9.8 3.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      button.append(tick);
      button.classList.add("is-checked");
    }
    if (item.colorPicker) {
      const dot = document.createElement("span");
      dot.className = "menu-icon-dot";
      dot.style.setProperty("--menu-icon-color", item.colorPicker.value || "transparent");
      button.append(dot);
    }
    if (item.disabled) {
      button.disabled = true;
      button.append(item.label);
      container.append(button);
      continue;
    }
    /* 缩略图：直接给 dataURL，或给一个会解析成 dataURL 的 Promise（慢慢渲出来的） */
    if (item.thumb) {
      button.classList.add("has-thumb");
      const thumb = document.createElement("img");
      thumb.className = "menu-thumb";
      thumb.alt = "";
      const pending = item.thumb;
      if (typeof pending === "string") {
        thumb.src = pending;
      } else if (pending?.then) {
        pending
          .then((src) => {
            if (src && thumb.isConnected) thumb.src = src;
          })
          .catch(() => {});
      }
      button.append(thumb);
      button.addEventListener("mouseenter", () => {
        cancelClose();
        showThumbPreview(button, item.thumb);
      });
    } else {
      button.addEventListener("mouseenter", hideThumbPreview);
    }
    button.append(item.label);

    const deeper = Boolean(item.colorPicker || item.slider || item.children || item.coverGallery) && level < 4;
    if (deeper) {
      /* 行尾只说「这行还有下一级」，不吃指针 */
      button.classList.add("has-trailing");
      const meta = document.createElement("span");
      meta.className = "menu-row-meta";
      if (item.slider) {
        /* 声音行尾先把当前音量报出来，滑条一动这里跟着变 */
        const show = document.createElement("span");
        show.className = "menu-row-volume";
        show.textContent = `${Math.round((Number(item.slider.value) || 0) * 100)}%`;
        meta.append(show);
      }
      if (item.meta) {
        /* 有下一级的行先说清楚「现在用的是哪个」：配色 / 图表模板这类多选一 */
        const now = document.createElement("span");
        now.className = "menu-row-now";
        now.textContent = item.meta;
        meta.append(now);
      }
      meta.append(createMenuArrow());
      button.append(meta);
      button.addEventListener("mouseenter", () => openSlot(level + 1, button, item, closeAll));
      /* 直接从这一行滑出去（没落到子菜单上）也要收 */
      button.addEventListener("mouseleave", scheduleClose);
      button.addEventListener("click", (event) => {
        /* 行自己带动作（「选择下层」里的层名行）：点它就算选中，整摞菜单收掉 */
        event.stopPropagation();
        if (item.onClick) {
          closeAll();
          item.onClick();
          return;
        }
        /* hover 时多半已经展开了；点一下也让它在，但别把菜单关掉 */
        openSlot(level + 1, button, item, closeAll);
      });
    } else {
      if (item.trailing) {
        /* 行尾的当前值指示：只说明这一行现在是什么，不吃指针，所以不跟「整行可点」抢反馈 */
        button.classList.add("has-trailing");
        const trailing = document.createElement("span");
        trailing.className = "menu-icon";
        trailing.innerHTML = item.trailing;
        if (item.color) trailing.style.setProperty("--menu-icon-color", item.color);
        button.append(trailing);
      }
      /* 挪到没有下一级的行上：比它深的那几列就该收了，当前这列留着。
         鼠标仍在菜单里走动，得把上一行 mouseleave 排下的收起取消掉。 */
      button.addEventListener("mouseenter", () => {
        cancelClose();
        closeDeeper(level + 1);
      });
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        closeAll();
        item.onClick();
      });
    }
    container.append(button);
  }
}

export function openMenu(x, y, items, options = {}) {
  closeColorPicker(true);
  closeSubmenu();
  const menu = document.getElementById("ctx-menu");
  /* 全屏时把主菜单也搬进顶层，不然它被全屏元素压在下面 */
  const host = menuHost();
  if (menu.parentElement !== host) host.append(menu);
  if (!menu.__hoverGuard) {
    menu.__hoverGuard = true;
    menu.addEventListener("pointermove", cancelClose);
  }
  /* 所有 openMenu 菜单统一 04 紧凑外观；kind 要在 fill 之前定下来 */
  menu.classList.add("ctx-tools");
  /* 自适应宽度只给普通列表菜单：带搜索框的固定宽，色板/滑条/封面另算 */
  autoWidthMenu = Boolean(options.autoWidth) && !options.searchable;
  menu.classList.toggle("is-auto-width", autoWidthMenu);
  for (const slot of slots) slot?.el?.classList.remove("is-auto-width");
  if (options.kind) menu.dataset.kind = options.kind;
  else delete menu.dataset.kind;
  const headerText = options.label || KIND_LABELS[options.kind] || "";
  if (options.searchable) {
    /* 长列表（模型库这类）：标题和搜索框固定，列表自己滚动；
       先渲一页（batch 条），滚到接近底部再续下一页 */
    menu.textContent = "";
    prependMenuHead(menu, headerText);
    const search = document.createElement("input");
    search.className = "menu-search";
    search.type = "text";
    search.spellcheck = false;
    search.placeholder = options.searchHint || "搜索…";
    search.addEventListener("pointerdown", (event) => event.stopPropagation());
    menu.append(search);
    const list = document.createElement("div");
    list.className = "menu-list";
    /* 列表自己封顶才能滚动：不设高度时它会按内容无限撑开，
       overscroll-behavior: contain 又拦住滚轮往菜单本体传，滚轮就像失灵了一样。 */
    const listMax = Number(options.listMaxHeight) > 0 ? Math.round(Number(options.listMaxHeight)) : SEARCH_LIST_MAX_HEIGHT;
    list.style.maxHeight = `${listMax}px`;
    menu.append(list);
    const batch = Math.max(10, Math.floor(Number(options.batch) || 50));
    let loadMore = () => {};
    const setSource = (source) => {
      list.textContent = "";
      if (!source.length) {
        const empty = document.createElement("div");
        empty.className = "menu-empty";
        empty.textContent = options.emptyHint || "没有匹配的模型";
        list.append(empty);
        loadMore = () => {};
        return;
      }
      let rendered = 0;
      const more = () => {
        const slice = source.slice(rendered, rendered + batch);
        if (!slice.length) return;
        rendered += slice.length;
        const temp = document.createElement("div");
        fill(temp, slice, closeMenu, 0);
        while (temp.firstChild) list.append(temp.firstChild);
      };
      more();
      loadMore = more;
    };
    setSource(items);
    list.addEventListener(
      "scroll",
      () => {
        if (list.scrollTop + list.clientHeight >= list.scrollHeight - 200) {
          hideThumbPreview();
          loadMore();
        }
      },
      { passive: true },
    );
    search.addEventListener("input", () => {
      hideThumbPreview();
      const needle = search.value.trim().toLowerCase();
      setSource(
        needle
          ? items.filter((item) => typeof item?.label === "string" && item.label.toLowerCase().includes(needle))
          : items,
      );
    });
  } else {
    fill(menu, items, closeMenu, 0);
    prependMenuHead(menu, headerText);
  }
  menu.hidden = false;
  /* 可搜索的菜单：光标直接落在搜索框里，不用先点一下才能打字 */
  if (options.searchable) {
    const search = menu.querySelector(".menu-search");
    if (search) {
      search.focus({ preventScroll: true });
      search.select();
    }
  }
  /* 先按「打算摆的位置」算出还剩多少空间，把列表收进去，再真正落位。
     悬浮条上的菜单传了 aboveBottom：整张菜单摆在浮条上方，底边离浮条留 10px。 */
  const tall = menu.getBoundingClientRect().height;
  const aboveBottom = Number.isFinite(Number(options.aboveBottom))
    ? Math.max(8, Math.min(window.innerHeight - 8, Math.round(Number(options.aboveBottom)) - 10))
    : null;
  let top =
    aboveBottom != null
      ? Math.max(8, Math.round(aboveBottom - tall))
      : Math.max(8, Math.min(y, window.innerHeight - tall - 8));
  fitSearchList(menu, aboveBottom != null ? Math.max(96, aboveBottom - 8) : window.innerHeight - top - 8);
  const rect = menu.getBoundingClientRect();
  top =
    aboveBottom != null
      ? Math.max(8, Math.round(aboveBottom - rect.height))
      : Math.max(8, Math.min(top, window.innerHeight - rect.height - 8));
  /* center: true 时传入的 x 是目标中心点（工具条小菜单垂直对准按钮中心）；
     普通菜单 x 是左边缘。 */
  const left = options.center ? x - rect.width / 2 : x;
  menu.style.left = `${Math.max(8, Math.min(left, window.innerWidth - rect.width - 8))}px`;
  menu.style.top = `${top}px`;
  menu.style.right = "auto";
}

/* 模型缩略图的悬停大图：跟着带 thumb 的行走，不吃鼠标 */
let thumbPreview = null;

function showThumbPreview(button, thumb) {
  if (!thumbPreview) {
    thumbPreview = document.createElement("div");
    thumbPreview.className = "menu-thumb-preview";
    thumbPreview.innerHTML = '<img alt="" />';
    document.body.append(thumbPreview);
  }
  const img = thumbPreview.querySelector("img");
  img.removeAttribute("src");
  if (typeof thumb === "string") {
    img.src = thumb;
  } else if (thumb?.then) {
    thumb
      .then((src) => {
        if (src && thumbPreview) img.src = src;
      })
      .catch(() => {});
  }
  thumbPreview.hidden = false;
  const rect = button.getBoundingClientRect();
  const width = 232;
  const left = rect.right + 8 + width > window.innerWidth - 8 ? rect.left - width - 8 : rect.right + 8;
  thumbPreview.style.left = `${Math.max(8, left)}px`;
  thumbPreview.style.top = `${Math.max(8, Math.min(rect.top, window.innerHeight - width - 8))}px`;
}

function hideThumbPreview() {
  if (thumbPreview) thumbPreview.hidden = true;
}

/* 点菜单外部、按 Esc 都收起。用 composedPath 而不是 contains(e.target)：菜单项点击时
   可能已经重建/摘掉了被点的那颗按钮，contains 会误判成「外部点击」。
   用 pointerdown 的捕获阶段：画布那边 pointerdown 会 preventDefault 把 click 吞掉，
   挂在 click 上时点画布收不掉菜单。 */
document.addEventListener(
  "pointerdown",
  (e) => {
    const menu = document.getElementById("ctx-menu");
    if (!menu || menu.hidden) return;
    const path = e.composedPath();
    const inside = path.includes(menu) || slots.some((slot) => slot?.el && path.includes(slot.el));
    if (!inside) closeMenu();
  },
  true,
);
/* click 兜底：程序化点击（没有 pointerdown）也收 */
document.addEventListener("click", (e) => {
  const menu = document.getElementById("ctx-menu");
  if (!menu || menu.hidden) return;
  const path = e.composedPath();
  const inside = path.includes(menu) || slots.some((slot) => slot?.el && path.includes(slot.el));
  if (!inside) closeMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeMenu();
});
