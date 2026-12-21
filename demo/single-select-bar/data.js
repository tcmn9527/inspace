/* 单选浮动工具条 demo 数据：
 * 每种面板一组「从右键菜单里挑出来的常用动作」，按组排（组与组之间留分隔）。
 * 文字 / 图片 / 音乐三套，每套 7 枚圆钮，三个文件共用这份数据保证方案对比一致。
 */

window.SSB = {
  ICONS: {
    palette:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.6a7.4 7.4 0 1 0 0 14.8c1 0 1.8-.7 1.8-1.6 0-.4-.2-.8-.4-1.1-.2-.3-.4-.6-.4-1 0-.9.7-1.5 1.6-1.5h1.9A2.9 2.9 0 0 0 17.4 9.3C17.4 5.5 14.1 2.6 10 2.6Z"/><circle cx="6.3" cy="8" r=".9" fill="currentColor" stroke="none"/><circle cx="8.4" cy="5.7" r=".9" fill="currentColor" stroke="none"/><circle cx="11.8" cy="5.5" r=".9" fill="currentColor" stroke="none"/></svg>',
    fontSize:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.6 15 6.4 4.4h1l3.8 10.6M4.2 11.6h6.4"/><path d="M15.4 4.2v11.6M13.5 6.2l1.9-2 1.9 2M13.5 13.8l1.9 2 1.9-2"/></svg>',
    align:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 5h13.2M3.4 10h8.6M3.4 15h13.2"/></svg>',
    copy:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9.3" height="9.3" rx="1.7"/><path d="M13 4.7v-.5A1.8 1.8 0 0 0 11.2 2.4H4.5a1.8 1.8 0 0 0-1.8 1.8v6.7A1.8 1.8 0 0 0 4.5 12.7h.4"/></svg>',
    lock:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.4" y="9" width="11.2" height="8" rx="1.9"/><path d="M7.1 9V6.6a2.9 2.9 0 0 1 5.8 0V9"/></svg>',
    more:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="4.6" cy="10" r="1.45" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="1.45" fill="currentColor" stroke="none"/><circle cx="15.4" cy="10" r="1.45" fill="currentColor" stroke="none"/></svg>',
    trash:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.8 5.6h12.4M7.6 5.6V4.2c0-.5.4-.9.9-.9h3c.5 0 .9.4.9.9v1.4M5.6 5.6l.7 10.2c.1.7.7 1.2 1.4 1.2h4.6c.7 0 1.3-.5 1.4-1.2l.7-10.2M8.2 9v4.8M11.8 9v4.8"/></svg>',
    eye:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.3 10S5.1 5.1 10 5.1 17.7 10 17.7 10 14.9 14.9 10 14.9 2.3 10 2.3 10Z"/><circle cx="10" cy="10" r="2.5"/></svg>',
    copyImage:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.6" y="6.4" width="11" height="9.8" rx="1.8"/><circle cx="6.4" cy="9.4" r="1.1"/><path d="m4.6 14.8 3-2.8 2.1 2 1.4-1.3 2.2 2.1"/><path d="M6.6 3.2h9A1.8 1.8 0 0 1 17.4 5v9"/></svg>',
    download:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v9.2M6.4 8.8 10 12.4l3.6-3.6M4 16.2h12"/></svg>',
    layers:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m10 3 7 3.8L10 10.6 3 6.8 10 3Z"/><path d="m3.6 10.2 6.4 3.4 6.4-3.4"/><path d="m3.6 13.4 6.4 3.4 6.4-3.4"/></svg>',
    play:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.2"/><path d="M8.4 6.7 13.6 10l-5.2 3.3V6.7Z" fill="currentColor" stroke="none"/></svg>',
    pencil:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12.8 3.7 3.5 3.5L7.6 15.9l-4.3.8.8-4.3 8.7-8.7Z"/><path d="m11.3 5.2 3.5 3.5"/></svg>',
    radius:
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 4H9.4A5.4 5.4 0 0 0 4 9.4V16h12V4Z"/></svg>',
  },

  TYPES: {
    text: {
      label: "文字",
      groups: [
        [
          { id: "color", label: "文字颜色", icon: "palette" },
          { id: "size", label: "字号", icon: "fontSize" },
          { id: "align", label: "对齐", icon: "align" },
        ],
        [
          { id: "copy", label: "复制", icon: "copy" },
          { id: "lock", label: "锁定", icon: "lock" },
          { id: "more", label: "更多（完整右键菜单）", icon: "more" },
        ],
        [{ id: "delete", label: "删除", icon: "trash", danger: true }],
      ],
    },
    image: {
      label: "图片",
      groups: [
        [
          { id: "view", label: "查看", icon: "eye" },
          { id: "copyImage", label: "复制图片", icon: "copyImage" },
          { id: "saveAs", label: "另存为…", icon: "download" },
        ],
        [
          { id: "layer", label: "层级", icon: "layers" },
          { id: "lock", label: "锁定", icon: "lock" },
          { id: "more", label: "更多（完整右键菜单）", icon: "more" },
        ],
        [{ id: "delete", label: "删除", icon: "trash", danger: true }],
      ],
    },
    audio: {
      label: "音乐",
      groups: [
        [
          { id: "play", label: "播放器", icon: "play" },
          { id: "rename", label: "修改歌名…", icon: "pencil" },
          { id: "radius", label: "圆角", icon: "radius" },
        ],
        [
          { id: "copy", label: "复制", icon: "copy" },
          { id: "lock", label: "锁定", icon: "lock" },
          { id: "more", label: "更多（完整右键菜单）", icon: "more" },
        ],
        [{ id: "delete", label: "删除", icon: "trash", danger: true }],
      ],
    },
  },
};
