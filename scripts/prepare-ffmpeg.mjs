/* 打包的前置步骤：把 ffmpeg.exe 放到 src-tauri/resources/components/ffmpeg/。
 *
 * tauri.conf.json 的 bundle.resources 会把这个文件原样放进安装目录的 components\ffmpeg\，
 * 后端 ffmpeg::locate 的第一档就是那里，所以装完机不需要用户再折腾。
 *
 * 三种拿法，按省事程度排：
 *   1. 已经有本地文件：FFMPEG_EXE=D:\\path\\ffmpeg.exe node scripts/prepare-ffmpeg.mjs
 *   2. 什么都不传：从 gyan.dev 下 essentials 包（约 80MB），解压只挑 bin\\ffmpeg.exe
 *   3. 下不动（离线/被墙）：自己去 https://www.gyan.dev/ffmpeg/builds/ 下载后按 1 传路径
 *
 * 只认 ffmpeg.exe：探测和转码都是它一个干的，ffplay/ffprobe 带上纯属占地方。 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sevenZip from "7zip-bin";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TARGET_DIR = process.env.FFMPEG_TARGET_DIR
  ? path.resolve(process.env.FFMPEG_TARGET_DIR)
  : path.join(ROOT, "src-tauri", "resources", "components", "ffmpeg");
const TARGET_EXE = path.join(TARGET_DIR, "ffmpeg.exe");
/* 主源 gyan.dev 偶尔整站 503（2026-12-17 发版就撞上过），
   备用走 BtbN/FFmpeg-Builds 的 GitHub release，稳定但包大一些。 */
const SOURCE_URL = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";
const FALLBACK_API = "https://api.github.com/repositories/292087234/releases/latest";
const FALLBACK_ASSET = "ffmpeg-master-latest-win64-lgpl.zip";

function log(message) {
  console.log(`[ffmpeg] ${message}`);
}

function fail(message) {
  console.error(`[ffmpeg] ${message}`);
  process.exit(1);
}

/* 下下来的、拷过来的都算数，但得真能跑起来——半个文件比没有更坑。 */
function works(exe) {
  const run = spawnSync(exe, ["-version"], { encoding: "utf8", windowsHide: true, timeout: 20000 });
  return run.status === 0;
}

function installFrom(source) {
  fs.mkdirSync(TARGET_DIR, { recursive: true });
  if (path.resolve(source) !== path.resolve(TARGET_EXE)) {
    fs.copyFileSync(source, TARGET_EXE);
  }
  const size = fs.statSync(TARGET_EXE).size;
  log(`就绪：${TARGET_EXE}（${(size / 1024 / 1024).toFixed(1)} MB）`);
}

function download(url, file, depth = 0) {
  if (depth > 5) return Promise.reject(new Error(`重定向太多：${url}`));
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { "user-agent": "inspace-build" } }, (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume();
          resolve(download(new URL(response.headers.location, url).href, file, depth + 1));
          return;
        }
        if (status !== 200) {
          response.resume();
          reject(new Error(`HTTP ${status}`));
          return;
        }
        const total = Number(response.headers["content-length"] || 0);
        let got = 0;
        let lastMark = 0;
        const out = fs.createWriteStream(file);
        response.on("data", (chunk) => {
          got += chunk.length;
          if (total && got - lastMark > 8 * 1024 * 1024) {
            lastMark = got;
            log(`下载中 ${((got / total) * 100).toFixed(0)}%`);
          }
        });
        response.pipe(out);
        out.on("finish", () => out.close(() => resolve()));
        out.on("error", reject);
        response.on("error", reject);
      })
      .on("error", reject);
  });
}

/* 用项目自带的 7za 解压：CI 上 Expand-Archive 对这个 zip 会解不出 bin\ffmpeg.exe。 */
function unzip(zipFile, into) {
  fs.mkdirSync(into, { recursive: true });
  const run = spawnSync(sevenZip.path7za, ["x", zipFile, `-o${into}`, "-y"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 300000,
  });
  if (run.status !== 0) {
    throw new Error((run.stderr || run.stdout || "解压失败").trim());
  }
}

function findFfmpeg(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name === "ffmpeg.exe") return full;
    if (entry.isDirectory()) {
      const hit = findFfmpeg(full);
      if (hit) return hit;
    }
  }
  return null;
}

/* 拿 GitHub API 的 JSON（303/301 重定向到 repositories/<id>，download 那套只处理 zip） */
function fetchJson(url, depth = 0) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { "user-agent": "inspace-build", accept: "application/vnd.github+json" } }, (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          if (depth > 5) return reject(new Error("重定向太多"));
          res.resume();
          return resolve(fetchJson(new URL(res.headers.location, url).href, depth + 1));
        }
        if (status !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${status}`));
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))));
      })
      .on("error", reject);
  });
}

/* 主源挂了就走 GitHub release：问到资产直链再交给 download（它会跟 302）。 */
async function fallbackUrl() {
  const release = await fetchJson(FALLBACK_API);
  const asset = release.assets?.find((a) => a.name === FALLBACK_ASSET);
  if (!asset) throw new Error(`备用源里没有 ${FALLBACK_ASSET}`);
  return asset.browser_download_url;
}

async function main() {
  const local = process.env.FFMPEG_EXE;
  if (local) {
    const source = path.resolve(local);
    if (!fs.existsSync(source)) fail(`FFMPEG_EXE 指向的文件不存在：${source}`);
    installFrom(source);
    if (!works(TARGET_EXE)) fail("这个 ffmpeg.exe 跑不起来，换个完整的构建包。");
    return;
  }
  if (fs.existsSync(TARGET_EXE)) {
    if (works(TARGET_EXE)) {
      installFrom(TARGET_EXE);
      return;
    }
    log("已有的文件跑不起来，重新下载。");
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "ffmpeg-prepare-"));
  try {
    const zipFile = path.join(work, "ffmpeg.zip");
    let fromFallback = false;
    try {
      log(`下载 ${SOURCE_URL}`);
      await download(SOURCE_URL, zipFile);
    } catch (error) {
      /* gyan.dev 整站 503 是常事，别让整次发版卡在这儿 */
      log(`主源失败（${error.message}），改走 GitHub 备用源…`);
      const url = await fallbackUrl();
      log(`下载 ${url}`);
      await download(url, zipFile);
      fromFallback = true;
    }
    log("解压中…");
    unzip(zipFile, path.join(work, "unpacked"));
    const found = findFfmpeg(path.join(work, "unpacked"));
    if (!found) fail("解压结果里没找到 bin\\ffmpeg.exe。");
    installFrom(found);
    if (!works(TARGET_EXE)) fail("下载下来的 ffmpeg.exe 跑不起来，可能是包不完整。");
    if (fromFallback) log("用的备用源（BtbN/FFmpeg-Builds），已验证可用。");
  } catch (error) {
    fail(`${error.message}\n离线的话自己下载后这样跑：FFMPEG_EXE=<你的ffmpeg.exe路径> node scripts/prepare-ffmpeg.mjs`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main();
