/* 播放器独立主题：不读写画布的 workbench.theme，也不和主/设置窗口同步。 */

const STORAGE_KEY = "inspace.audio-player.theme";
const VARS_KEY = "inspace.audio-player.theme.vars";
const DEFAULT_THEME = "cloud";

/* [id, 名称, 底色色相, 饱和度, 强调色相, 底色明度] */
export const PLAYER_DARK_THEMES = [
  ["obsidian", "曜石", 220, 6, 210, 6],
  ["sea-glass", "海盐", 200, 20, 190, 10],
  ["pine", "松林", 150, 20, 150, 10],
  ["ember", "余烬", 20, 25, 28, 10],
  ["berry", "莓果", 340, 22, 335, 10],
  ["cobalt", "钴蓝", 230, 28, 220, 11],
];

export const PLAYER_LIGHT_THEMES = [
  ["cloud", "云白", 210, 6, 210, 97, "light"],
  ["cream", "奶油", 40, 18, 38, 96, "light"],
  ["fog", "薄雾", 220, 8, 220, 94, "light"],
  ["lake", "湖蓝", 196, 30, 195, 94, "light"],
  ["sage", "鼠尾草", 140, 18, 145, 94, "light"],
  ["blossom", "樱花", 335, 30, 335, 96, "light"],
];

export function playerPalette([, , hue, sat, accentHue, lightness, mode]) {
  const tint = (level) => `hsl(${hue} ${sat}% ${Math.min(99, Math.max(2, level))}%)`;
  const clamp = (level) => Math.min(99, Math.max(2, level));

  if (mode === "light") {
    return {
      "--bg": tint(lightness),
      "--surface": tint(lightness + 2),
      "--surface-2": tint(lightness - 4),
      "--line": `hsl(${hue} ${Math.min(sat + 8, 26)}% ${clamp(lightness - 24)}%)`,
      "--fg": `hsl(${hue} ${Math.min(sat + 14, 30)}% 16%)`,
      "--muted": `hsl(${hue} ${Math.min(sat + 8, 20)}% 38%)`,
      "--accent": `hsl(${accentHue} 66% 42%)`,
      "--accent-fg": `hsl(${accentHue} 80% 98%)`,
      "--danger": "hsl(4 68% 45%)",
    };
  }

  return {
    "--bg": tint(lightness),
    "--surface": tint(lightness + 4),
    "--surface-2": tint(lightness + 2),
    "--line": `hsl(${hue} ${Math.min(sat + 8, 22)}% 33%)`,
    "--fg": `hsl(${hue} ${Math.min(sat + 10, 26)}% 95%)`,
    "--muted": `hsl(${hue} ${Math.min(sat + 4, 16)}% 66%)`,
    "--accent": `hsl(${accentHue} 68% 62%)`,
    "--accent-fg": `hsl(${accentHue} 80% 10%)`,
    "--danger": "hsl(4 72% 63%)",
  };
}

const ALL_THEMES = [...PLAYER_DARK_THEMES, ...PLAYER_LIGHT_THEMES];
let currentId = null;

export function applyPlayerTheme(id, { persist = true } = {}) {
  const theme =
    ALL_THEMES.find((one) => one[0] === id) ||
    ALL_THEMES.find((one) => one[0] === DEFAULT_THEME);
  const vars = playerPalette(theme);
  for (const [name, value] of Object.entries(vars)) {
    document.documentElement.style.setProperty(name, value);
  }
  document.documentElement.dataset.audioTheme = theme[0];
  document.documentElement.dataset.audioThemeIsDark = theme[6] === "light" ? "0" : "1";
  currentId = theme[0];
  try {
    localStorage.setItem(VARS_KEY, JSON.stringify(vars));
    if (persist) localStorage.setItem(STORAGE_KEY, theme[0]);
  } catch {
    /* 写不进去时只在本次窗口内生效 */
  }
  document.dispatchEvent(
    new CustomEvent("player-themechange", { detail: { id: currentId } }),
  );
  return currentId;
}

export function currentPlayerTheme() {
  return currentId;
}

export function playerThemeById(id) {
  return ALL_THEMES.find((theme) => theme[0] === id) || null;
}

/* 歌单色调：名字哈希到 6 档固定色相，和播放列表封面的 data-tone 同一口径。
   选中某份歌单后，整个播放器（头部、强调色、列表）都换成这档颜色。 */
const PLAYLIST_HUES = [210, 135, 24, 278, 186, 40];
export function playlistTone(name) {
  let hash = 0;
  for (const char of String(name || "")) {
    hash = ((hash << 5) - hash + char.codePointAt(0)) | 0;
  }
  const tone = Math.abs(hash) % 6;
  const hue = PLAYLIST_HUES[tone];
  return {
    tone,
    hue,
    /* 强调色：亮暗主题通用，饱和度高一点才看得出差别 */
    accentLight: `hsl(${hue} 62% 58%)`,
    accentDark: `hsl(${hue} 68% 44%)`,
  };
}

let saved = null;
try {
  saved = localStorage.getItem(STORAGE_KEY);
} catch {
  saved = null;
}
applyPlayerTheme(saved || DEFAULT_THEME, { persist: false });
