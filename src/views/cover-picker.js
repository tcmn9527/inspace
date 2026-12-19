/* 右键「设置封面」二级画廊（封面画廊方案）：
 * 三列封面格（默认封面 + 4 套按文件类别定制的预制封面）+ 最后一格虚线「自定义封面」。
 *
 * 纯面板组件：不 import canvas.js，所有数据与动作由调用方（context-menu）通过回调传进来：
 *   createCoverPanel({ info, getThumb, getCustomThumb, onPick, onCustom, onChange })
 *   - info            { spec: { label, ext }, presets: [{ id, name }], selected: "" | "custom" | presetId }
 *   - getThumb(id)    → 缩略图地址（dataURL / asset URL，可为 Promise）
 *   - getCustomThumb()→ 当前自定义封面的缩略图地址（可为 Promise）
 *   - onPick(id)      → 应用预制封面（空串 = 默认封面），返回 Promise<boolean>
 *   - onCustom()      → 打开图片选择器并应用自定义封面，返回 Promise<boolean>
 *   - onChange(name)  → 选中项变化时把当前封面名字报给父菜单行尾
 */

const ICON_IMG_PLUS =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true">' +
  '<rect x="3.5" y="5" width="17" height="14" rx="3" stroke="currentColor" stroke-width="1.6"/>' +
  '<circle cx="8.6" cy="10" r="1.5" fill="currentColor"/>' +
  '<path d="m5.5 16.5 4.3-4 3.1 2.8 2.4-2.2 3.7 3.4" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>' +
  '<path d="M19 2.6v4M17 4.6h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

const ICON_CHECK =
  '<svg viewBox="0 0 12 12" width="9" height="9" aria-hidden="true">' +
  '<path d="M2.4 6.3 5 8.8l4.6-5.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function createCoverPanel({
  info,
  getThumb,
  getCustomThumb,
  onPick,
  onCustom,
  onChange,
} = {}) {
  const presets = Array.isArray(info?.presets) ? info.presets : [];
  let selected = info?.selected ?? "";
  let busy = false;
  let customThumb = null;

  const el = document.createElement("div");
  el.className = "cover-gallery";

  const head = document.createElement("div");
  head.className = "cg-head";
  const title = document.createElement("span");
  title.className = "cg-title";
  title.textContent = "设置封面";
  const type = document.createElement("span");
  type.className = "cg-type";
  type.textContent = info?.spec?.ext ? `${info.spec.label} · ${info.spec.ext}` : info?.spec?.label || "文件";
  head.append(title, type);

  const grid = document.createElement("div");
  grid.className = "cg-grid";

  const tiles = [];
  for (const preset of presets) {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "cg-tile";
    tile.dataset.preset = preset.id || "";
    tile.title = preset.name;
    tile.innerHTML =
      `<span class="cg-art"><img alt="" decoding="async"></span>` +
      `<span class="cg-check" hidden>${ICON_CHECK}</span>` +
      `<span class="cg-name"></span>`;
    tile.querySelector(".cg-name").textContent = preset.name;
    grid.append(tile);
    tiles.push(tile);
    loadThumb(tile, preset.id || "");
  }

  /* 最后一格：自定义封面（没选时是虚线占位 + 加号） */
  const customTile = document.createElement("button");
  customTile.type = "button";
  customTile.className = "cg-tile cg-tile-custom";
  customTile.dataset.custom = "1";
  customTile.title = "自定义封面";
  customTile.innerHTML =
    `<span class="cg-art cg-art-custom"></span>` +
    `<span class="cg-check" hidden>${ICON_CHECK}</span>` +
    `<span class="cg-name">自定义封面</span>`;
  grid.append(customTile);

  el.append(head, grid);

  function loadThumb(tile, presetId) {
    let pending;
    try {
      pending = getThumb?.(presetId);
    } catch {
      pending = null;
    }
    Promise.resolve(pending)
      .then((url) => {
        if (!url) return;
        const img = tile.querySelector(".cg-art img");
        if (!img || !img.isConnected) return;
        img.src = url;
        img.classList.add("is-ready");
      })
      .catch(() => {});
  }

  function paintCustomArt() {
    const art = customTile.querySelector(".cg-art");
    if (!art) return;
    const isSel = selected === "custom";
    if (isSel && customThumb) {
      art.className = "cg-art cg-art-custom is-photo";
      art.innerHTML = '<img alt="" decoding="async">';
      const img = art.querySelector("img");
      img.src = customThumb;
      img.classList.add("is-ready");
    } else {
      art.className = "cg-art cg-art-custom";
      art.innerHTML = `${ICON_IMG_PLUS}<small>选图片</small>`;
    }
  }

  function paintSelection() {
    for (const tile of tiles) {
      const on = selected !== "custom" && tile.dataset.preset === String(selected ?? "");
      tile.classList.toggle("is-selected", on);
      tile.setAttribute("aria-pressed", String(on));
      const check = tile.querySelector(".cg-check");
      if (check) check.hidden = !on;
    }
    const customOn = selected === "custom";
    customTile.classList.toggle("is-selected", customOn);
    customTile.setAttribute("aria-pressed", String(customOn));
    const ccheck = customTile.querySelector(".cg-check");
    if (ccheck) ccheck.hidden = !customOn;
    paintCustomArt();
  }

  async function loadCustomThumb() {
    if (selected !== "custom" || customThumb) {
      paintCustomArt();
      return;
    }
    let pending;
    try {
      pending = getCustomThumb?.();
    } catch {
      pending = null;
    }
    const url = await Promise.resolve(pending).catch(() => null);
    if (url) {
      customThumb = url;
      paintCustomArt();
    }
  }

  el.addEventListener("click", async (event) => {
    const tile = event.target.closest?.(".cg-tile");
    if (!tile || busy) return;
    if (tile === customTile) {
      busy = true;
      try {
        const ok = await onCustom?.();
        if (ok) {
          selected = "custom";
          customThumb = null;
          paintSelection();
          onChange?.("自定义");
          void loadCustomThumb();
        }
      } finally {
        busy = false;
      }
      return;
    }
    const presetId = tile.dataset.preset || "";
    if (selected === presetId) return;
    busy = true;
    try {
      const ok = await onPick?.(presetId);
      if (ok !== false) {
        selected = presetId;
        paintSelection();
        const preset = presets.find((p) => (p.id || "") === presetId);
        onChange?.(presetId === "" ? "默认封面" : preset?.name || "默认封面");
      }
    } finally {
      busy = false;
    }
  });

  paintSelection();
  if (selected === "custom") void loadCustomThumb();

  return { el };
}
