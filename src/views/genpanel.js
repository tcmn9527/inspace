/* 生图面板的显示层：把块上的字段和这一轮的运行态画出来。
 *
 * 出图发生在 Rust 那边，这儿只管两件事——画，以及把按钮的按下递出去。
 * 运行态（第几步、预览图、报错）故意不写在 item 上：它属于这一轮，
 *      重开画布就该没了，落盘的只有提示词、参数和最近那一张在哪。
 */
const runs = new Map(); // 块 id -> 这一轮的运行态
const feeds = new Map(); // 块 id -> 最近一次算好的进料

const IDLE_RUN = {
  phase: "idle",
  step: 0,
  steps: 0,
  seconds: 0,
  previewUrl: "",
  imageUrl: "",
  error: "",
  /* 这一轮是在哪个画布里发起的：出图是后台跑的，跑完时用户可能已经切走了，
     结果得落回发起时那一份，不能按「当前打开的画布」算 */
  canvasId: "",
};

export function genRunOf(id) {
  return runs.get(id) || IDLE_RUN;
}

// 改一点运行态；没人开过这一轮就从空态起。
export function patchGenRun(id, patch) {
  const next = { ...(runs.get(id) || IDLE_RUN), ...patch };
  runs.set(id, next);
  runChange?.();
  return next;
}

export function dropGenRun(id) {
  runs.delete(id);
  feeds.delete(id);
  runChange?.();
}

/* 运行态一变，canvas 那边要跟着刷新别的面板的「开始」灰化 */
let runChange = null;
export function onGenRunChange(listener) {
  runChange = listener;
}

/* 当前在跑的块（API 并行时可能不止一块，取第一块给老调用用）。 */
export function genBusyId() {
  for (const [id, run] of runs) {
    if (run.phase === "loading" || run.phase === "running") return id;
  }
  return "";
}

/* 取景窗里那句话：正常态最多一行小字，出问题或在等才多说。 */
function hintText(run, item, mode, info) {
  /* 远端没有步进：loading 是「请求发出去了」，running 是「在等接口回来」 */
  if (run.phase === "loading") return "提交中…";
  if (run.phase === "running") {
    if (!run.steps) return "生成中…";
    return `第 ${run.step} / ${run.steps} 步`;
  }
  if (run.phase === "failed") return run.error || "出图失败";
  if (run.phase === "canceled") return "已取消";
  /* 秒数只在刚出完这一张时报；重开画布接回来的那张没跑过，别报个 0.0 秒 */
  if (run.imageUrl && run.seconds) return `${run.seconds.toFixed(1)} 秒`;
  if (run.imageUrl) return "";
  /* 局部重绘的取景窗只固定提示入口：接了底图就引导点击设置区域，没接底图就提示待接入图片 */
  if (mode === "inpaint") {
    return info?.count ? "点击设置重绘区域" : "待接入图片";
  }
  /* 连着文字面板：提示词不在这儿重复显示，只报连接是否就位 */
  if (info?.bound) {
    if (info.promptEmpty) {
      if (mode === "edit") return "文字面板还是空的，写下要改成什么（可用图1、图2指代）";
      return "文字面板还是空的，先写几句画面描述";
    }
    return "文字已同步，点开始生成";
  }
  if (run.previewUrl || item.prompt) return "";
  if (mode === "edit") return "把图片连进来，写下要改成什么（可用图1、图2指代）";
  return "写下提示词，点开始";
}

/* 比例胶囊：常用档位直接报比例，任意自填的宽高只写「自定义」，不摆一串 200 : 189。 */
const KNOWN_RATIOS = [
  [1024, 1024, "1 : 1"],
  [1280, 960, "4 : 3"],
  [960, 1280, "3 : 4"],
  [1152, 896, "4 : 3"],
  [896, 1152, "3 : 4"],
  [1344, 768, "16 : 9"],
  [768, 1344, "9 : 16"],
  [1248, 832, "3 : 2"],
  [832, 1248, "2 : 3"],
];
function ratioLabel(w, h) {
  const hit = KNOWN_RATIOS.find(([rw, rh]) => rw === w && rh === h);
  if (hit) return hit[2];
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const g = gcd(w, h) || 1;
  return w / g <= 12 && h / g <= 12 ? `${w / g} : ${h / g}` : "自定义";
}

/* 这块这一张会走哪一档；没算进料就退回块上存的那份。
   老块上可能还留着 upscale（本地放大已移除），当成 auto 重新推断，别让它卡死。 */
function genModeOf(item, info) {
  const stored = item.mode && item.mode !== "auto" && item.mode !== "upscale" ? item.mode : "";
  return info?.mode || stored;
}

export function syncGen(el, item, feed, options = {}) {
  const blocked = Boolean(options.blocked);
  const run = genRunOf(item.id);
  const image = el.querySelector(".canvas-gen-image");
  const hint = el.querySelector(".canvas-gen-hint");
  const chip = el.querySelector(".canvas-gen-chip");
  const title = el.querySelector(".canvas-gen-title");
  const ratioPill = el.querySelector(".canvas-gen-ratio");
  const placeholder = el.querySelector(".canvas-gen-placeholder");
  const doneState = el.querySelector(".canvas-gen-done");
  const linkedPill = el.querySelector(".canvas-gen-linked");
  const refsPill = el.querySelector(".canvas-gen-refs");
  const controls = el.querySelector(".canvas-gen-controls");
  const feedLine = el.querySelector(".canvas-gen-feed");
  const prompt = el.querySelector(".canvas-gen-prompt");
  const runButton = el.querySelector(".canvas-gen-run");
  const placeButton = el.querySelector(".canvas-gen-place");
  const stage = el.querySelector(".canvas-gen-stage");
  if (!image || !hint || !prompt || !runButton) return;

  /* 拖块、改边框那条路只刷元素，算不出连线数，所以不带 feed：沿用上一次的。
     一次都没算过时整块跳过——attachGenPanel 紧跟着会带真实的那份回来。 */
  if (feed) feeds.set(item.id, feed);
  const info = feeds.get(item.id);
  const mode = genModeOf(item, info);
  if (info) {
    /* 进料那一行：只说连接状态，不再重复档位/模型名——那已经由取景窗胶囊显示 */
    if (feedLine) {
      const text = info.count
        ? mode === "t2i"
          ? `连着 ${info.count} 张输入图，可文生图不喂图：想喂就换档位，或选「自动」`
          : mode === "edit"
            ? `接了 ${info.count} 张参考图 · 按接入顺序对应图1、图2…`
            : mode === "inpaint"
              ? info.bound
                ? "底图已就位，点击设置重绘区域"
                : "待接入文字面板"
              : `接了 ${info.count} 张输入图`
        : mode !== "t2i"
          ? "还没把图连进来"
          : "";
      feedLine.hidden = !text;
      feedLine.textContent = text;
    }
  }

  /* 04 骨架：取景窗档位胶囊、控制栏标题与比例、空态占位。
     标题只说这一张走哪一档，细项交给取景窗胶囊 / feedLine。 */
  const titles = { t2i: "文生图", i2i: "图生图", edit: "参考图编辑", inpaint: "局部重绘" };
  if (title) title.textContent = titles[mode] || "文生图";
  if (ratioPill) {
    const w = Number(item.imageW) || 1024;
    const h = Number(item.imageH) || 1024;
    ratioPill.textContent = ratioLabel(w, h);
  }
  /* 连着文字面板：头部胶囊只报连接状态，不把提示词再复述一遍 */
  if (linkedPill) {
    const bound = Boolean(info?.bound);
    linkedPill.hidden = !bound;
    if (bound) {
      const label = info.promptEmpty
        ? "等待文字面板"
        : info.sourceCount > 1
          ? `已连接 ${info.sourceName}`
          : `已连接「${info.sourceName}」`;
      linkedPill.querySelector("span").textContent = label;
      linkedPill.classList.toggle("is-waiting", info.promptEmpty);
    }
  }
  /* 右上角第二枚胶囊：当前接进来几张参考图/输入图；文生图没图时不显示，
     该吃图的档位（图生图、参考图编辑、局部重绘）还没接图时给个等待态 */
  if (refsPill) {
    const refCount = Number(info?.count) || 0;
    const refsLabel = refsPill.querySelector("span");
    if (mode === "t2i") {
      refsPill.hidden = true;
    } else if (refCount > 0) {
      refsPill.hidden = false;
      refsPill.classList.remove("is-waiting");
      if (refsLabel) refsLabel.textContent = `已接入 ${refCount} 张参考图`;
    } else {
      refsPill.hidden = false;
      refsPill.classList.add("is-waiting");
      if (refsLabel) refsLabel.textContent = "等待接入参考图";
    }
  }
  if (chip) {
    const core = titles[mode] || "文生图";
    let label = info?.label || core;
    /* 局部重绘档位只留档位 + 模型名，别把 "ComfyUI" 这种前缀也塞进来 */
    if (mode === "inpaint") {
      label = label.replace(/ComfyUI\s*/i, "").trim() || core;
    }
    chip.querySelector("span").textContent = label;
    chip.classList.toggle("is-running", run.phase === "loading" || run.phase === "running");
    chip.classList.toggle("is-error", run.phase === "failed");
  }
  const busy = run.phase === "loading" || run.phase === "running";
  /* 局部重绘还没出图时取景窗垫连线来的底图，好让人对着它涂遮罩 */
  const baseUrl = mode === "inpaint" ? info?.baseUrl || "" : "";
  /* 逐步预览先垫上，成品到了才换下来——两张都不在的时候这块是空的 */
  const shown = run.imageUrl || run.previewUrl || baseUrl;
  /* 出图完成：结果已经是一块普通图片面板落在右侧了，取景窗只报完成，不再把图重复垫一遍。
     局部重绘要继续在底图上涂，所以这一档仍把图留在取景窗里。 */
  const hasResult = Boolean(run.imageUrl || item.src);
  /* 失败 / 取消时即使接回上一张，也要把取景窗留给报错和上一张图，不能误报「生成完成」 */
  const showDone =
    hasResult &&
    !busy &&
    !run.previewUrl &&
    run.phase !== "failed" &&
    run.phase !== "canceled" &&
    mode !== "inpaint";
  image.hidden = showDone || !shown;
  if (shown && image.dataset.src !== shown) {
    /* 和别的图一样走懒加载：地址挂 data-src，进视野才真的解码。
       取景窗本身可能已经被裁掉了（gen 也进了 CULL_TYPES），
       这时只记地址，等它回到视野由 syncLazyImages 接上。 */
    image.dataset.src = shown;
    const host = el.closest(".canvas-item");
    if (host && !host.classList.contains("is-culled")) {
      image.setAttribute("src", shown);
      host.__imgReady = true;
    } else {
      image.removeAttribute("src");
    }
  }
  /* 预览帧本来就一两百像素，按自身尺寸摆就是张邮票漂在空取景窗里；拉满这一格
     才看得出是同一张图在逐渐变清晰。成品到了再按成品的尺寸铺。 */
  image.classList.toggle("is-preview", Boolean(shown) && !run.imageUrl);
  el.classList.toggle("has-image", Boolean(shown) && !showDone);
  el.classList.toggle("is-done", showDone);
  if (doneState) doneState.hidden = !showDone;
  /* 占位只在没有可见图、也没完成时显示 */
  if (placeholder) placeholder.hidden = showDone || Boolean(shown);

  const maskCanvas = el.querySelector(".canvas-gen-mask");
  if (maskCanvas) maskCanvas.hidden = mode !== "inpaint";
  /* 局部重绘面板的取景窗本身就是工作台入口，点击预览总是进入重绘工作台 */
  if (stage) stage.classList.toggle("is-inpaint", mode === "inpaint");
  const text = hintText(run, item, mode, info);
  hint.hidden = !text;
  hint.textContent = text;
  hint.title = text;
  hint.classList.toggle("is-error", run.phase === "failed");

  /* 提示词区域：局部重绘不设面板内输入框，提示词只从接入的文字面板来；其它档位连着文字面板时同样收起输入框 */
  if (controls) controls.hidden = false;
  const bound = Boolean(info?.bound);
  const showPromptBox = mode !== "inpaint" && !bound;
  const promptWrap = el.querySelector(".canvas-gen-prompt-wrap");
  if (promptWrap) promptWrap.hidden = !showPromptBox;
  prompt.hidden = !showPromptBox;
  /* 正在打字的时候不拿块上的值去盖光标 */
  if (showPromptBox && document.activeElement !== prompt && prompt.value !== item.prompt) {
    prompt.value = item.prompt || "";
  }
  prompt.disabled = !showPromptBox;

  runButton.textContent = busy ? "停止" : hasResult ? "再生成一张" : "开始生成";
  /* 本地引擎一次只吃一张：别的面板在跑时这块的开始灰掉；API 通道按并行数放开 */
  runButton.disabled = !busy && blocked;
  if (placeButton) placeButton.hidden = true;
}
