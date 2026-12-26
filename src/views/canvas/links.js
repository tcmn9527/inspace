/* 从 canvas.js 拆出：跳转面板
 *
 * link 块是一块画布内的轻量文字超链接：单击文字，把镜头带到目标块。
 * 目标可以在本画布，也可以在别的画布——后者先落盘再切过去，切完再定位。
 * 按住拖动仍是移动块；悬停右上编辑柄只选中出浮条，不跳。
 * 不在这里重画卡片：数据同步仍走 canvas-items 的 syncItemElement，
 * 本模块只管「点击 → 找目标 → 移动镜头」与编辑柄入口。 */

import {
  agentFocusBlock,
  agentHighlight,
  applyCamera,
  current,
  findItem,
  flushBlockContents,
  flushCamera,
  flushItems,
  itemEls,
  openMenu,
  revealSingleToolbar,
  scheduleCameraSave,
  scheduleItemsSave,
  select,
  showError,
  showToast,
  commitEditing,
  syncItemElement,
  switchTo,
  ui,
  updateSelection,
} from "../canvas.js";
import { blurFieldOutside } from "./field-focus.js";
import { PANEL_TYPE_LABEL } from "./tree.js";
import * as store from "../canvas-store.js";

/* 返回上一跳只记在当前会话里，不写盘：它是「刚才在哪儿」，不是画布数据。 */
const history = [];
const HISTORY_LIMIT = 50;
let inited = false;
let navigating = false;
let lastFollowAt = 0;

const trimmed = (value) => (typeof value === "string" ? value.trim() : "");

function panelLabel(raw) {
  const seq = Number(raw?.seq) || 0;
  const name = trimmed(raw?.treeName) || trimmed(raw?.title) || trimmed(raw?.name) || trimmed(raw?.text).slice(0, 24);
  const kind = PANEL_TYPE_LABEL[raw?.type] || raw?.type || "面板";
  return `#${seq || "?"} ${name || kind}`;
}

function isTyping(target) {
  return Boolean(target?.closest?.("input, textarea, [contenteditable='true']"));
}

/* 跳转面板按超链接用：未选中时单击文字直接跳；拖动仍是移动块。
   悬停右上角的小编辑柄只选中并露出浮条，不跳；选中态里再点文字仍直接跳。
   浮条的「收起/露出」切换只对普通面板生效，链接块不让它抢走单击跳转。 */
export function initLinkEvents() {
  if (inited) return;
  inited = true;
  const activateEdit = (event, edit) => {
    const id = edit.closest?.(".canvas-item-link")?.dataset.id;
    if (!id) return false;
    event.preventDefault();
    event.stopPropagation();
    /* 编辑柄在捕获阶段接管了 pointerdown，原本由画布按下流程做的收尾这里补上：
       先提交正在编辑的文字、让别的输入框失焦，再选中链接露出浮条。 */
    commitEditing();
    blurFieldOutside(edit);
    select(id);
    revealSingleToolbar(id);
    return true;
  };
  /* 鼠标/触摸按下就接管：不交给画布起拖，也不触发单击跳转 */
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0) return;
      const edit = event.target?.closest?.(".canvas-link-edit");
      if (edit) activateEdit(event, edit);
    },
    true,
  );
  /* 键盘 Enter/空格激活时只有 click（detail 为 0），鼠标路径已经在 pointerdown 处理过 */
  document.addEventListener("click", (event) => {
    if (event.detail !== 0) return;
    const edit = event.target?.closest?.(".canvas-link-edit");
    if (edit) activateEdit(event, edit);
  });
  document.addEventListener("keydown", (event) => {
    if (event.altKey && event.key === "ArrowLeft" && !isTyping(event.target)) {
      event.preventDefault();
      void linkBack();
    }
  });
}

function rememberHere() {
  if (!current) return;
  history.push({
    space: current.meta.id,
    camera: { x: current.camera.x, y: current.camera.y, scale: current.camera.scale },
  });
  if (history.length > HISTORY_LIMIT) history.shift();
}

/* 切画布前先把当前画布的待写内容催下去：switchTo 也会做一次，
   这里显式等一遍，是怕跨画布目标索引读到的是旧 items.json。 */
async function commitForSwitch() {
  await Promise.all([flushBlockContents(), flushItems(), flushCamera()]);
}

/** 跟着一块 link 走。silent=true 时不记历史（返回上一跳用）。 */
export async function followLink(id, silent = false) {
  if (navigating) return;
  /* 连点两下时 250ms 内的第二次直接丢掉，避免连跳两次 */
  const now = performance.now();
  if (now - lastFollowAt < 250) return;
  lastFollowAt = now;
  const source = findItem(id);
  if (!source || source.type !== "link") return;
  if (!source.targetId) {
    showToast("这块还没设置跳转目标，点右上角编辑柄设置");
    revealSingleToolbar(source.id);
    return;
  }
  if (!current) return;
  navigating = true;
  try {
    if (!silent) rememberHere();
    const from = current.meta.id;
    const to = trimmed(source.targetSpace) || from;
    if (to !== from) {
      await commitForSwitch();
      await switchTo(to);
      if (!current || current.meta.id !== to) {
        showToast("目标画布打不开");
        return;
      }
    }
    const target = findItem(source.targetId);
    if (!target) {
      showToast(source.targetLabel ? `目标「${source.targetLabel}」已不在画布里` : "目标面板已删除");
      /* 本画布同页失败时源块还在选中里，把浮条露出来好改目标；
         跨画布切走后源块已经不在当前页，reveal 会自己跳过 */
      revealSingleToolbar(source.id);
      return;
    }
    agentFocusBlock(target.id);
    select(target.id);
    agentHighlight([target.id], 1200);
  } catch (error) {
    showError(error);
  } finally {
    navigating = false;
  }
}

/** Alt+←：把镜头送回跳转前的位置；跨画布也跟着回去。 */
export async function linkBack() {
  if (navigating) return;
  const spot = history.pop();
  if (!spot) {
    showToast("没有上一跳");
    return;
  }
  if (!current) return;
  navigating = true;
  try {
    if (spot.space && spot.space !== current.meta.id) {
      await commitForSwitch();
      await switchTo(spot.space);
      if (!current || current.meta.id !== spot.space) {
        showToast("原来的画布打不开了");
        return;
      }
    }
    current.camera.x = spot.camera.x;
    current.camera.y = spot.camera.y;
    current.camera.scale = spot.camera.scale;
    applyCamera();
    scheduleCameraSave();
  } catch (error) {
    showError(error);
  } finally {
    navigating = false;
  }
}

function syncLink(id) {
  const item = findItem(id);
  const el = item && itemEls.get(id);
  if (item && el) syncItemElement(el, item);
  scheduleItemsSave();
}

/** 写回目标；只改目标缓存，不覆盖用户自定义的显示文字 text。 */
export function assignLinkTarget(item, { space = "", id = "", label = "" } = {}) {
  if (!item || item.type !== "link") return;
  item.targetSpace = trimmed(space);
  item.targetId = trimmed(id);
  item.targetLabel = trimmed(label);
  syncLink(item.id);
  /* 目标变了，浮条上的「立即跳转」按钮也要跟着出现/消失 */
  updateSelection();
}

async function panelsOf(spaceId, useCurrent = false) {
  if (useCurrent) {
    return (current?.items || [])
      .filter((item) => item.type !== "connector" && item.type !== "link")
      .map((item) => ({
        id: item.id,
        seq: item.seq,
        type: item.type,
        treeName: item.treeName || "",
        title: item.title || "",
        name: item.name || "",
        text: item.type === "text" ? item.text : "",
      }));
  }
  return await store.panelIndex(spaceId);
}

/** 右键「设置跳转目标…」：把本画布和其它画布的面板摊成一张可搜索的表。 */
export async function setLinkTargetFlow(item, x, y, menuOptions = {}) {
  if (!item || item.type !== "link") return;
  const here = current?.meta.id || "";
  const hereName = current?.meta.name || "当前画布";
  try {
    const entries = [];
    const local = await panelsOf(here, true);
    for (const panel of local) {
      entries.push({
        label: `本画布 / ${panelLabel(panel)}`,
        onClick: () => assignLinkTarget(item, { id: panel.id, label: panelLabel(panel) }),
      });
    }
    const canvases = await store.listCanvases();
    for (const canvas of canvases) {
      if (!canvas.id || canvas.id === here) continue;
      const panels = await panelsOf(canvas.id);
      for (const panel of panels) {
        entries.push({
          label: `${canvas.name} / ${panelLabel(panel)}`,
          onClick: () =>
            assignLinkTarget(item, { space: canvas.id, id: panel.id, label: `${canvas.name} / ${panelLabel(panel)}` }),
        });
      }
    }
    if (!entries.length) {
      showToast("还没有可以跳转的面板");
      return;
    }
    const px = Number.isFinite(x) ? x : (ui?.stage?.clientWidth || 200) / 2;
    const py = Number.isFinite(y) ? y : (ui?.stage?.clientHeight || 200) / 2;
    openMenu(px, py, entries, {
      searchable: true,
      label: "设置跳转目标",
      searchHint: "搜索画布或面板…",
      emptyHint: "没有匹配的面板",
      batch: 100,
      ...menuOptions,
    });
  } catch (error) {
    showError(error);
  }
}
