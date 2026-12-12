/* 打包前置步骤：把 mpv.exe 和 d3dcompiler_43.dll 放到 src-tauri/resources/mpv/。
 * 这两个二进制体积大，仓库里只留 input.conf 和自绘 OSC 脚本，CI 构建前现下。
 *
 * 用法：node scripts/prepare-mpv.mjs
 * 源：shinchiro/mpv-winbuild-cmake 最新 release 的 mpv-x86_64-*.7z。
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import https from "node:https";
import { spawnSync } from "node:child_process";
import sevenZip from "7zip-bin";

const ROOT = path.resolve(import.meta.dirname, "..");
const TARGET_DIR = process.env.MPV_TARGET_DIR
  ? path.resolve(process.env.MPV_TARGET_DIR)
  : path.join(ROOT, "src-tauri", "resources", "mpv");
const TARGETS = ["mpv.exe", "d3dcompiler_43.dll"];
const API = "https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/latest";
const UA = "inspace-build/1.0";

function log(message) {
  console.log(`[mpv] ${message}`);
}

function fail(message) {
  console.error(`[mpv] ${message}`);
  process.exit(1);
}

function request(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { "User-Agent": UA, Accept: "application/vnd.github+json" },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        if (redirects >= 5) return reject(new Error("重定向次数过多"));
        res.resume();
        return resolve(request(new URL(res.headers.location, url).href, redirects + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}: ${url}`));
      }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve(Buffer.concat(chunks)));
    });
    req.on("error", reject);
  });
}

async function download(url, file, redirects = 0) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file);
    const req = https.get(url, { headers: { "User-Agent": UA } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        out.close();
        fs.unlinkSync(file);
        if (redirects >= 5) return reject(new Error("重定向次数过多"));
        return resolve(download(new URL(res.headers.location, url).href, file, redirects + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        out.close();
        fs.unlinkSync(file);
        return reject(new Error(`HTTP ${res.statusCode}: ${url}`));
      }
      res.pipe(out);
    });
    req.on("error", reject);
    out.on("finish", resolve);
  });
}

function findFile(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()) return full;
    if (entry.isDirectory()) {
      const hit = findFile(full, name);
      if (hit) return hit;
    }
  }
  return null;
}

async function main() {
  fs.mkdirSync(TARGET_DIR, { recursive: true });
  if (TARGETS.every((name) => fs.existsSync(path.join(TARGET_DIR, name)))) {
    log("mpv.exe 和 d3dcompiler_43.dll 已就绪，跳过下载");
    return;
  }

  log("查询 shinchiro/mpv-winbuild-cmake 最新 release…");
  const body = await request(API);
  const release = JSON.parse(body.toString("utf8"));
  const asset = release.assets?.find((a) => /^mpv-x86_64-\d{8}-git-[0-9a-f]+\.7z$/i.test(a.name));
  if (!asset) fail("最新 release 里没有找到 mpv-x86_64-*.7z 资产");
  log(`下载 ${asset.name}…`);

  const work = fs.mkdtempSync(path.join(os.tmpdir(), "mpv-prepare-"));
  const archive = path.join(work, asset.name);
  const unpacked = path.join(work, "unpacked");
  fs.mkdirSync(unpacked, { recursive: true });
  await download(asset.browser_download_url, archive);

  log("解压…");
  const result = spawnSync(sevenZip.path7za, ["x", archive, `-o${unpacked}`, "-y"], { stdio: "inherit" });
  if (result.status !== 0) fail(`解压失败：7za exit ${result.status}`);

  for (const name of TARGETS) {
    const found = findFile(unpacked, name);
    if (!found) fail(`压缩包里没找到 ${name}`);
    fs.copyFileSync(found, path.join(TARGET_DIR, name));
    log(`已放置 ${name}`);
  }
  log("完成");
}

main().catch((error) => fail(error?.stack || String(error)));
