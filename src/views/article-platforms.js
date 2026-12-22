/* article-platforms.js —— 图文文章平台的能力描述。
 *
 * 公众号文章（wxarticle）与头条文章（ttarticle）共用同一套编辑交互，
 * 但文件后缀、图片资源目录、标题规则、预览宽度、导出路径不同。
 * 这里集中放两端都认的静态平台信息，避免各模块到处散落硬编码字符串。
 * 注意：这是叶子模块，不 import 任何业务模块（canvas-items / agent-tools 都会读它）。
 */

export const ARTICLE_PLATFORMS = {
  wechat: {
    id: "wechat",
    label: "公众号",
    blockType: "wxarticle",
    ext: "wxarticle",
    assetDir: "wx-assets",
    assetPrefix: "wxasset://",
    defaultTitle: "公众号",
    /* 公众号标题就是正文里的 h1 块，不设独立标题上限 */
    titleMax: 0,
    previewWidth: 677,
    mcpPrefix: "wx_article",
    /* 导出方式：选文件夹（弹目录选择框），源码 HTML + images/ + 说明.txt */
    exportSubdir: "",
  },
  toutiao: {
    id: "toutiao",
    label: "头条",
    blockType: "ttarticle",
    ext: "ttarticle",
    assetDir: "tt-assets",
    assetPrefix: "ttasset://",
    defaultTitle: "头条文章",
    /* 头条标题独立于正文，上限 30 字（超出只提示，不阻止保存） */
    titleMax: 30,
    previewWidth: 660,
    mcpPrefix: "tt_article",
    /* 导出方式：直接写到数据根 exports/头条文章/<标题>/，不再弹目录框 */
    exportSubdir: "exports/头条文章",
    /* 系统字体栈：预览与导出按头条读者看到的样子渲染，不带软件内文楷 */
    systemFont: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', Arial, sans-serif",
  },
  xhs: {
    id: "xhs",
    label: "小红书",
    blockType: "xhsarticle",
    ext: "xhsarticle",
    assetDir: "",
    assetPrefix: "",
    defaultTitle: "小红书笔记",
    /* 图文笔记标题最多 20 字，英文数字按半个字计 */
    titleMax: 20,
    previewWidth: 376,
    mcpPrefix: "xhs_article",
    exportSubdir: "",
  },
};

export function platformForBlockType(type) {
  if (type === ARTICLE_PLATFORMS.wechat.blockType) return ARTICLE_PLATFORMS.wechat;
  if (type === ARTICLE_PLATFORMS.toutiao.blockType) return ARTICLE_PLATFORMS.toutiao;
  if (type === ARTICLE_PLATFORMS.xhs.blockType) return ARTICLE_PLATFORMS.xhs;
  return null;
}
