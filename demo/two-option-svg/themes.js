/* 应用 theme.js 的 24 套主题（demo 副本）：在单选工具条 demo 里逐个切换核对主题适配。
   字段与 theme.js 的 THEME_LIST 一致，仅去掉模块导出、挂到 window 上。 */
(function () {
  function theme(id, name, group, mode, desc, values) {
    var bg = values[0];
    var bgImage = values[1];
    var surface = values[2];
    var surface2 = values[3];
    var line = values[4];
    var fg = values[5];
    var muted = values[6];
    var accent = values[7];
    var accentFg = values[8];
    return {
      id: id,
      name: name,
      group: group,
      mode: mode,
      grad: Boolean(bgImage),
      desc: desc,
      vars: {
        "--bg": bg,
        "--bg-image": bgImage || "none",
        "--surface": surface,
        "--surface-2": surface2,
        "--line": line,
        "--fg": fg,
        "--muted": muted,
        "--accent": accent,
        "--accent-fg": accentFg,
        "--danger": mode === "dark" ? "#f07178" : "#d64545",
      },
    };
  }

  window.SSB_THEME_GROUPS = [
    { id: "nature", name: "自然" },
    { id: "tech", name: "科技" },
    { id: "grad", name: "渐变" },
    { id: "classic", name: "经典" },
  ];

  window.SSB_THEMES = [
    /* 自然 */
    theme("forest", "森林", "nature", "dark", "苔绿与深林", ["#0e1b14", null, "#14261c", "#1a3125", "#2c4a3a", "#e4f0e8", "#8cab97", "#5fc98a", "#07160d"]),
    theme("moss", "苔原", "nature", "light", "灰绿草地", ["#eef2e8", null, "#f6f8f1", "#e3e9d9", "#c2cdb3", "#1f2a19", "#56644a", "#5b8a3c", "#ffffff"]),
    theme("coast", "海岸", "nature", "light", "海盐与浅浪", ["#e7f3f5", null, "#f2fafb", "#d9ecef", "#b0cfd6", "#102a30", "#45646c", "#0f7f92", "#ffffff"]),
    theme("dune", "沙丘", "nature", "light", "暖沙与陶土", ["#f4ecdc", null, "#fbf6ea", "#eadfc8", "#d2c0a0", "#2e2414", "#6f5e45", "#b07832", "#ffffff"]),
    theme("sakura", "樱野", "nature", "light", "淡樱与花影", ["#f9edf1", null, "#fdf7f9", "#f1dfe6", "#dbbcc8", "#31202a", "#75566a", "#c0507a", "#ffffff"]),
    theme("nightsky", "星野", "nature", "dark", "夜空与星黄", ["#0f1526", null, "#172036", "#1f2b47", "#33456b", "#e6ecfa", "#92a2c4", "#e8c66a", "#201603"]),

    /* 科技 */
    theme("cyber", "赛博", "tech", "dark", "霓虹青电", ["#0a0f1d", null, "#101a33", "#16244a", "#2a3d6b", "#e4f2ff", "#8ba4cc", "#2fe6ff", "#031018"]),
    theme("terminal", "终端", "tech", "dark", "荧光绿字", ["#0a120e", null, "#11201a", "#173026", "#2a4a3b", "#d8f7e6", "#84b39d", "#3ce47f", "#04160b"]),
    theme("quantum", "量子", "tech", "dark", "电光紫", ["#120f26", null, "#1c1738", "#271f4f", "#43397a", "#ece6ff", "#a498d4", "#a78bfa", "#120a2a"]),
    theme("starship", "星舰", "tech", "dark", "冰蓝舷窗", ["#0c1420", null, "#132033", "#1a2b45", "#2d4766", "#e6f0fb", "#8ba1ba", "#4cc3ff", "#04121c"]),
    theme("matrix", "矩阵", "tech", "dark", "墨黑青绿", ["#080d0b", null, "#0f1a15", "#14241c", "#244536", "#d9f8e8", "#7fae98", "#2ee6a6", "#041710"]),
    theme("hologram", "全息", "tech", "light", "冷白电蓝", ["#eef3fb", null, "#f7faff", "#e3ecf9", "#b9cbe6", "#14233c", "#53688a", "#2563eb", "#ffffff"]),

    /* 渐变 */
    theme("dawn", "晨雾", "grad", "light", "浅蓝到雾紫", ["#f0f4f8", "linear-gradient(155deg, #f2f7fb, #e8eef7 55%, #eef0f8)", "#ffffff", "#e8eef5", "#c3cfdd", "#182430", "#55677b", "#3f78c9", "#ffffff"]),
    theme("dusk", "霞光", "grad", "light", "暖杏到粉紫", ["#faeef0", "linear-gradient(155deg, #fdf3ea, #f9e8ee 55%, #f3e7f6)", "#fffaf8", "#f2e4e8", "#d9bfc8", "#33212a", "#7a5a66", "#c2624c", "#ffffff"]),
    theme("mint", "薄荷", "grad", "light", "薄荷到浅紫", ["#ecf7f2", "linear-gradient(155deg, #edfaf4, #e9f4fb 60%, #f2f0fb)", "#fafdff", "#e1eff1", "#b8d2d4", "#132a29", "#4d6d6c", "#159d86", "#ffffff"]),
    theme("aurora", "极光", "grad", "dark", "青绿极光", ["#0a171d", "linear-gradient(150deg, #07171b, #12213a 48%, #241a3d)", "#10202b", "#152b3a", "#2c4b5f", "#e6f5f5", "#90aeb6", "#52e0c4", "#031714"]),
    theme("nebula", "星云", "grad", "dark", "深紫星云", ["#17122b", "linear-gradient(150deg, #141026, #1e1538 52%, #2b1233)", "#1c1838", "#262148", "#463a76", "#eee9ff", "#a99cd0", "#c084fc", "#16082a"]),
    theme("tide", "潮汐", "grad", "dark", "深蓝海潮", ["#0d1f2c", "linear-gradient(150deg, #0b1a26, #0f2637 50%, #123a4a)", "#102735", "#163343", "#27506a", "#e2f1f9", "#8aa9bb", "#38bdf8", "#03131e"]),

    /* 经典 */
    theme("snow", "雪白", "classic", "light", "纯白极简", ["#ffffff", null, "#f7f8fa", "#edf1f5", "#d5dce4", "#1b2430", "#5b6878", "#2f7fe0", "#ffffff"]),
    theme("lake", "湖蓝", "classic", "light", "默认湖蓝", ["#f2f6fa", null, "#f8fbfd", "#e6eef5", "#b9c9d8", "#16242f", "#516173", "#1f7fb8", "#ffffff"]),
    theme("cream", "米白", "classic", "light", "暖纸米白", ["#faf7f1", null, "#fffdf8", "#f2ede2", "#d7cdbb", "#2c261b", "#6d6350", "#a87332", "#ffffff"]),
    theme("graphite", "石墨", "classic", "dark", "中性深灰", ["#14171c", null, "#1c2129", "#232932", "#353d49", "#e7ebf1", "#97a2b2", "#6ea8f0", "#0b111a"]),
    theme("ocean", "深海", "classic", "dark", "沉稳海蓝", ["#0b1724", null, "#102133", "#162c42", "#25415c", "#e3effa", "#8aa4bf", "#46b3e8", "#06121c"]),
    theme("cinema", "影院金", "classic", "dark", "黑金质感", ["#0e0e10", null, "#17171a", "#202024", "#34343a", "#f2ece1", "#a09786", "#e0b466", "#201607"]),
  ];
})();
