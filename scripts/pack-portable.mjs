/* 绿色免安装版打包：在主程序构建完成后跑。
 *
 * Tauri 没有 portable 这个 bundle target，所以自己把 exe + 内置资源按
 * resource_dir 期望的目录结构打成一个 zip，根目录再放一个 portable.txt。
 * 后端见到这个标记就把数据目录切到 exe 旁的 data/，于是整个文件夹拷到哪都能用。
 *
 * 用法：node scripts/pack-portable.mjs
 * 前置：先跑过 `tauri build`（或至少 `cargo build --release`），产出 target/release/inspace.exe。
 * 产物：target/release/bundle/portable/无限画布_<版本>_x64_绿色版.zip
 *
 * 注意：这个 zip 不进 updater 的 latest.json，安装版用户的自动更新照旧走 NSIS/MSI。 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import sevenZip from "7zip-bin";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TAURI_DIR = path.join(ROOT, "src-tauri");
const RELEASE_DIR = path.join(TAURI_DIR, "target", "release");
const RESOURCES_DIR = path.join(TAURI_DIR, "resources");
const OUT_DIR = path.join(RELEASE_DIR, "bundle", "portable");

function fail(message) {
  console.error(`[portable] ${message}`);
  process.exit(1);
}

function log(message) {
  console.log(`[portable] ${message}`);
}

/* 资源清单：目标路径是相对 exe 的，和 tauri.conf.json 的 bundle.resources 一一对应。
   后端找 ffmpeg/mpv 就是按这些相对路径，摆错位置绿色版会缺功能。 */
const FILES = [
  [path.join(RELEASE_DIR, "inspace.exe"), "inspace.exe"],
  [path.join(RESOURCES_DIR, "components", "ffmpeg", "ffmpeg.exe"), "components/ffmpeg/ffmpeg.exe"],
  [path.join(RESOURCES_DIR, "mpv", "mpv.exe"), "mpv/mpv.exe"],
  [path.join(RESOURCES_DIR, "mpv", "d3dcompiler_43.dll"), "mpv/d3dcompiler_43.dll"],
  [path.join(RESOURCES_DIR, "mpv", "input.conf"), "mpv/input.conf"],
  [path.join(RESOURCES_DIR, "mpv", "scripts", "inspace-osc.lua"), "mpv/scripts/inspace-osc.lua"],
];

function main() {
  const conf = JSON.parse(fs.readFileSync(path.join(TAURI_DIR, "tauri.conf.json"), "utf8"));
  const version = conf.version;
  if (!version) fail("tauri.conf.json 里没有 version");

  /* 缺的资源直接报错，别打出一个看着完整实则缺胳膊少腿的包。
     ffmpeg/mpv 由 prepare-*.mjs 下载，正常构建流程里早该就位。 */
  for (const [src] of FILES) {
    if (!fs.existsSync(src)) fail(`缺少文件：${src}（先跑 prepare-ffmpeg/prepare-mpv 和 tauri build）`);
  }

  const stage = path.join(OUT_DIR, "stage");
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });

  for (const [src, rel] of FILES) {
    const dest = path.join(stage, ...rel.split("/"));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }

  /* 这个标记决定后端走 portable 数据目录，是整个方案的关键，别漏。
     内容留一句说明，用户打开也能看懂这文件夹是干什么的。 */
  fs.writeFileSync(
    path.join(stage, "portable.txt"),
    "绿色免安装版。数据保存在同目录的 data 文件夹，整个文件夹可拷贝到任意位置使用。\r\n",
    "utf8",
  );

  const zipName = `无限画布_${version}_x64_绿色版.zip`;
  const zipPath = path.join(OUT_DIR, zipName);
  fs.rmSync(zipPath, { force: true });
  log(`打包 ${zipName}…`);
  const run = spawnSync(
    sevenZip.path7za,
    ["a", "-tzip", zipPath, ".", "-y"],
    { cwd: stage, encoding: "utf8", windowsHide: true, timeout: 300000 },
  );
  if (run.status !== 0) {
    fail(`压缩失败：${(run.stderr || run.stdout || `7za exit ${run.status}`).trim()}`);
  }
  fs.rmSync(stage, { recursive: true, force: true });

  const size = fs.statSync(zipPath).size;
  log(`完成：${zipPath}（${(size / 1024 / 1024).toFixed(1)} MB）`);
}

main();
