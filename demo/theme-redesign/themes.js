/* 主题重设计 demo 共用数据：按「自然 / 科技 / 渐变 / 经典」分组的新主题体系。
   每套主题直接给完整的 CSS 变量（--bg / --bg-image / --surface / --surface-2 /
   --line / --fg / --muted / --accent / --accent-fg / --danger），
   渐变主题用 --bg-image 叠在 --bg 纯色上（color-mix 仍可安全读 --bg）。 */

export const GROUPS = [
  { id: "nature", name: "自然", sub: "森林、海岸、沙丘与樱野" },
  { id: "tech", name: "科技", sub: "终端、赛博、量子与全息" },
  { id: "grad", name: "渐变", sub: "晨雾、霞光、极光与星云" },
  { id: "classic", name: "经典", sub: "雪白、湖蓝、石墨与影院金" },
];

const v = (bg, bgImage, surface, surface2, line, fg, muted, accent, accentFg, danger) => ({
  "--bg": bg,
  "--bg-image": bgImage || "none",
  "--surface": surface,
  "--surface-2": surface2,
  "--line": line,
  "--fg": fg,
  "--muted": muted,
  "--accent": accent,
  "--accent-fg": accentFg,
  "--danger": danger || "#d64545",
});

export const THEMES = [
  /* ---------- 自然 ---------- */
  { id: "forest", name: "森林", group: "nature", mode: "dark", desc: "苔绿与深林", vars: v("#0e1b14", null, "#14261c", "#1a3125", "#2c4a3a", "#e4f0e8", "#8cab97", "#5fc98a", "#07160d") },
  { id: "moss", name: "苔原", group: "nature", mode: "light", desc: "灰绿草地", vars: v("#eef2e8", null, "#f6f8f1", "#e3e9d9", "#c2cdb3", "#1f2a19", "#56644a", "#5b8a3c", "#ffffff") },
  { id: "coast", name: "海岸", group: "nature", mode: "light", desc: "海盐与浅浪", vars: v("#e7f3f5", null, "#f2fafb", "#d9ecef", "#b0cfd6", "#102a30", "#45646c", "#0f7f92", "#ffffff") },
  { id: "dune", name: "沙丘", group: "nature", mode: "light", desc: "暖沙与陶土", vars: v("#f4ecdc", null, "#fbf6ea", "#eadfc8", "#d2c0a0", "#2e2414", "#6f5e45", "#b07832", "#ffffff") },
  { id: "sakura", name: "樱野", group: "nature", mode: "light", desc: "淡樱与花影", vars: v("#f9edf1", null, "#fdf7f9", "#f1dfe6", "#dbbcc8", "#31202a", "#75566a", "#c0507a", "#ffffff") },
  { id: "nightsky", name: "星野", group: "nature", mode: "dark", desc: "夜空与星黄", vars: v("#0f1526", null, "#172036", "#1f2b47", "#33456b", "#e6ecfa", "#92a2c4", "#e8c66a", "#201603") },

  /* ---------- 科技 ---------- */
  { id: "cyber", name: "赛博", group: "tech", mode: "dark", desc: "霓虹青电", vars: v("#0a0f1d", null, "#101a33", "#16244a", "#2a3d6b", "#e4f2ff", "#8ba4cc", "#2fe6ff", "#031018") },
  { id: "terminal", name: "终端", group: "tech", mode: "dark", desc: "荧光绿字", vars: v("#0a120e", null, "#11201a", "#173026", "#2a4a3b", "#d8f7e6", "#84b39d", "#3ce47f", "#04160b") },
  { id: "quantum", name: "量子", group: "tech", mode: "dark", desc: "电光紫", vars: v("#120f26", null, "#1c1738", "#271f4f", "#43397a", "#ece6ff", "#a498d4", "#a78bfa", "#120a2a") },
  { id: "starship", name: "星舰", group: "tech", mode: "dark", desc: "冰蓝舷窗", vars: v("#0c1420", null, "#132033", "#1a2b45", "#2d4766", "#e6f0fb", "#8ba1ba", "#4cc3ff", "#04121c") },
  { id: "matrix", name: "矩阵", group: "tech", mode: "dark", desc: "墨黑青绿", vars: v("#080d0b", null, "#0f1a15", "#14241c", "#244536", "#d9f8e8", "#7fae98", "#2ee6a6", "#041710") },
  { id: "hologram", name: "全息", group: "tech", mode: "light", desc: "冷白电蓝", vars: v("#eef3fb", null, "#f7faff", "#e3ecf9", "#b9cbe6", "#14233c", "#53688a", "#2563eb", "#ffffff") },

  /* ---------- 渐变 ---------- */
  { id: "dawn", name: "晨雾", group: "grad", mode: "light", grad: true, desc: "浅蓝到雾紫", vars: v("#f0f4f8", "linear-gradient(155deg, #f2f7fb, #e8eef7 55%, #eef0f8)", "#ffffff", "#e8eef5", "#c3cfdd", "#182430", "#55677b", "#3f78c9", "#ffffff") },
  { id: "dusk", name: "霞光", group: "grad", mode: "light", grad: true, desc: "暖杏到粉紫", vars: v("#faeef0", "linear-gradient(155deg, #fdf3ea, #f9e8ee 55%, #f3e7f6)", "#fffaf8", "#f2e4e8", "#d9bfc8", "#33212a", "#7a5a66", "#c2624c", "#ffffff") },
  { id: "mint", name: "薄荷", group: "grad", mode: "light", grad: true, desc: "薄荷到浅紫", vars: v("#ecf7f2", "linear-gradient(155deg, #edfaf4, #e9f4fb 60%, #f2f0fb)", "#fafdff", "#e1eff1", "#b8d2d4", "#132a29", "#4d6d6c", "#159d86", "#ffffff") },
  { id: "aurora", name: "极光", group: "grad", mode: "dark", grad: true, desc: "青绿极光", vars: v("#0a171d", "linear-gradient(150deg, #07171b, #12213a 48%, #241a3d)", "#10202b", "#152b3a", "#2c4b5f", "#e6f5f5", "#90aeb6", "#52e0c4", "#031714") },
  { id: "nebula", name: "星云", group: "grad", mode: "dark", grad: true, desc: "深紫星云", vars: v("#17122b", "linear-gradient(150deg, #141026, #1e1538 52%, #2b1233)", "#1c1838", "#262148", "#463a76", "#eee9ff", "#a99cd0", "#c084fc", "#16082a") },
  { id: "tide", name: "潮汐", group: "grad", mode: "dark", grad: true, desc: "深蓝海潮", vars: v("#0d1f2c", "linear-gradient(150deg, #0b1a26, #0f2637 50%, #123a4a)", "#102735", "#163343", "#27506a", "#e2f1f9", "#8aa9bb", "#38bdf8", "#03131e") },

  /* ---------- 经典（原有精选） ---------- */
  { id: "snow", name: "雪白", group: "classic", mode: "light", desc: "纯白极简", vars: v("#ffffff", null, "#f7f8fa", "#edf1f5", "#d5dce4", "#1b2430", "#5b6878", "#2f7fe0", "#ffffff") },
  { id: "lake", name: "湖蓝", group: "classic", mode: "light", desc: "默认湖蓝", vars: v("#f2f6fa", null, "#f8fbfd", "#e6eef5", "#b9c9d8", "#16242f", "#516173", "#1f7fb8", "#ffffff") },
  { id: "cream", name: "米白", group: "classic", mode: "light", desc: "暖纸米白", vars: v("#faf7f1", null, "#fffdf8", "#f2ede2", "#d7cdbb", "#2c261b", "#6d6350", "#a87332", "#ffffff") },
  { id: "graphite", name: "石墨", group: "classic", mode: "dark", desc: "中性深灰", vars: v("#14171c", null, "#1c2129", "#232932", "#353d49", "#e7ebf1", "#97a2b2", "#6ea8f0", "#0b111a") },
  { id: "ocean", name: "深海", group: "classic", mode: "dark", desc: "沉稳海蓝", vars: v("#0b1724", null, "#102133", "#162c42", "#25415c", "#e3effa", "#8aa4bf", "#46b3e8", "#06121c") },
  { id: "cinema", name: "影院金", group: "classic", mode: "dark", desc: "黑金质感", vars: v("#0e0e10", null, "#17171a", "#202024", "#34343a", "#f2ece1", "#a09786", "#e0b466", "#201607") },
];

export function themeById(id) {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}

/* 套用主题到任意元素（设置窗与主界面预览都用它，真应用落地时同步换 documentElement） */
export function applyTheme(el, theme) {
  for (const [k, val] of Object.entries(theme.vars)) el.style.setProperty(k, val);
  el.dataset.mode = theme.mode;
  el.dataset.theme = theme.id;
}

/* 色卡的小预览：一块该主题的底（含渐变）+ 表面浮层 + 发丝线 + 强调点。
   size: "sm"（默认 68×42）/ "lg"（换大尺寸由 CSS class 控制更合适，这里只给结构） */
export function swatchHtml(theme) {
  const vars = Object.entries(theme.vars)
    .map(([k, val]) => `${k}:${val}`)
    .join(";");
  return `<span class="tsw" style="${vars}">
    <span class="tsw-bar"></span>
    <span class="tsw-card"></span>
    <span class="tsw-dot"></span>
  </span>`;
}

/* 设置窗口的主题页外壳（4 套 demo 共用）：左侧导航 + 顶部切换按钮 + 内容挂载点。
   opts: { page: "settings" | "app" } 由页面脚本控制显示哪一层预览 */
export const NAV_ITEMS = ["主题", "字体", "数据", "AI 图片", "AI 视频", "Agent 连接（MCP）", "快捷键", "关于"];

export function shellMarkup(activeId) {
  return `
  <div class="stage" id="stage">
    <div class="win" id="win">
      <header class="win-bar">
        <span class="win-title">设置</span>
        <span class="win-ctl"><i></i><i></i><i></i></span>
      </header>
      <div class="win-body">
        <nav class="nav" aria-label="设置导航">
          ${NAV_ITEMS.map((n) => `<span class="nav-item${n === "主题" ? " is-on" : ""}">${n}</span>`).join("")}
        </nav>
        <main class="main">
          <section class="card" id="theme-page"></section>
        </main>
      </div>
    </div>
    <div class="app-preview" id="app-preview" hidden>
      <div class="ap-tree">
        <div class="ap-brand"><span class="ap-brand-dot"></span>画布</div>
        <div class="ap-row is-on"><span class="ap-ico"></span>新画布</div>
        <div class="ap-group">分组</div>
        <div class="ap-row"><span class="ap-ico"></span>图书馆 · 书库</div>
        <div class="ap-row"><span class="ap-ico"></span>音乐厅 · 乐库</div>
        <div class="ap-row"><span class="ap-ico"></span>项目部 · 新项目</div>
      </div>
      <div class="ap-main">
        <div class="ap-bar">
          <span class="ap-path">项目部 \\ 新项目</span>
          <span class="ap-tools"><i></i><i></i><i></i></span>
        </div>
        <div class="ap-canvas">
          <div class="ap-note">
            <span class="ap-note-t">季度规划</span>
            <span class="ap-note-l"></span>
            <span class="ap-note-l short"></span>
          </div>
          <div class="ap-file">
            <span class="ap-file-cover"></span>
            <span class="ap-file-name">年度总结.md</span>
          </div>
          <div class="ap-chip">已自动保存</div>
        </div>
      </div>
    </div>
  </div>`;
}

/* 绑定「设置页 / 主界面预览」切换；切到预览时把主题套到预览壳上 */
export function bindModeToggle(getTheme) {
  const btn = document.getElementById("view-toggle");
  const win = document.getElementById("win");
  const app = document.getElementById("app-preview");
  if (!btn) return;
  let mode = "settings";
  const sync = () => {
    const isApp = mode === "app";
    win.hidden = isApp;
    app.hidden = !isApp;
    btn.textContent = isApp ? "返回设置页" : "预览主界面";
    btn.setAttribute("aria-pressed", String(isApp));
    if (isApp) applyTheme(app, getTheme());
  };
  btn.addEventListener("click", () => {
    mode = mode === "app" ? "settings" : "app";
    sync();
  });
  sync();
  return { refresh: () => { if (mode === "app") applyTheme(app, getTheme()); } };
}

/* 给 4 个 demo 用的顶部工具条（右上角切换按钮） */
export function topbarMarkup(hint) {
  return `<div class="topbar">
    <span class="topbar-title">主题 · 重新设计</span>
    <span class="topbar-hint">${hint}</span>
    <button class="topbar-btn" id="view-toggle" type="button" aria-pressed="false">预览主界面</button>
  </div>`;
}
