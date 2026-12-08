// Lanxu Modules 目录同步脚本（零依赖，Node 18+）
// 每日运行：逐条核查目录中 "author" 条目的上游原文件。
//   - 抓取成功：刷新 cache/ 里的 last-known-good 副本（内容哈希变化才写），
//     并按文件头 #!version= 更新条目的 version / updatedAt。
//   - 抓取失败（404 / 网络错误）：若 cache/ 有副本，把条目翻转为 "mirror"，
//     副本进入 m/，rawUrl 改指本站镜像；没有副本则保留 author 并告警，绝不删条目。
//   - "mirror" 条目只校验 m/ 文件存在且非空（可用 cache/ 副本修复），永不自动翻回。
//   - 播种（一次性）：mirror 条目 m/ 与 cache/ 均无可用文件时，从旧托管站取回其最后
//     托管版本（校验非空且含 #!name= 或节标题）写入 m/ 与 cache/；取不到则回退本机
//     旧镜像目录，两处都失败只告警保留条目，不中止、不删条目。
// 守卫：结果条目数低于输入的 95% 时中止且不写任何文件。
// 用法：node scripts/sync.mjs [--dry-run]   （--dry-run 只报告，不写文件）
import { readFile, writeFile, mkdir, copyFile, stat, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
const REPO = 'Valiumlove/lanxu-modules';
const RAW = `https://raw.githubusercontent.com/${REPO}/main`;
const DRY = process.argv.includes('--dry-run');
const CONCURRENCY = 8;
const RETRIES = 3;

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function fetchBuf(url, timeoutMs = 45000) {
  let lastErr;
  for (let i = 0; i < RETRIES; i++) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeoutMs);
      const res = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers: { 'user-agent': 'lanxu-modules-sync/1.0' } });
      clearTimeout(t);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) { lastErr = e; await new Promise(r => setTimeout(r, 1000 * (i + 1))); }
  }
  throw lastErr;
}

async function pool(items, size, fn) {
  let next = 0;
  async function worker() { while (next < items.length) { const i = next++; await fn(items[i], i); } }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
}

async function writeIfChanged(file, buf) {
  if (existsSync(file)) {
    const old = await readFile(file);
    if (sha256(old) === sha256(buf)) return false;
  }
  if (!DRY) await writeFile(file, buf);
  return true;
}

// 语义比较：条目按 slug 排序、键递归排序后序列化，忽略顺序噪声
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = canonical(value[k]);
    return out;
  }
  return value;
}
const semanticOf = (entries) =>
  JSON.stringify(canonical([...entries].sort((a, b) => a.slug.localeCompare(b.slug))));

function versionHeader(buf) {
  const head = buf.toString('utf8', 0, 8192);
  const m = head.match(/^#!version\s*=\s*(.+)$/m);
  return m ? m[1].trim() : null;
}

// 一次性播种（bootstrap）：本仓库首建时，少数 mirror 条目在作者处失效且本地无副本，
// 首轮同步从旧托管站取回其最后托管版本写入 m/ 与 cache/，使仓库只上传小文件即可
// 由首轮 Actions 补齐。该地址仅用于这一轮补齐，日常同步不依赖它。
const SEED_BASE = 'https://son.zhiaon.top/m';
const LOCAL_MIRROR_DIR = path.join(homedir(), 'workspace', 'lanxu-module-mirror');

function validModule(buf) {
  if (!buf || buf.length === 0) return false;
  const text = buf.toString('utf8');
  return text.includes('#!name=') || /^\s*\[[^\]\r\n]+\]/m.test(text);
}

let localIndex = null; // Map<文件名, 绝对路径>，首次需要本机回退时才构建
async function findLocalCopy(slug) {
  if (!existsSync(LOCAL_MIRROR_DIR)) return null;
  if (!localIndex) {
    localIndex = new Map();
    for (const p of await readdir(LOCAL_MIRROR_DIR, { recursive: true })) {
      const base = path.basename(p);
      if (base.endsWith('.sgmodule') && !localIndex.has(base)) localIndex.set(base, path.join(LOCAL_MIRROR_DIR, p));
    }
  }
  const file = localIndex.get(`${slug}.sgmodule`);
  if (!file) return null;
  const buf = await readFile(file);
  return validModule(buf) ? buf : null;
}

// 播种一个 mirror 条目：成功返回来源说明，失败返回 null；dry-run 不抓取、不写，只报意向
async function seedMirror(slug, mirrorFile, cacheFile) {
  if (DRY) return 'dry-run';
  let buf = null, from = null;
  try {
    const fetched = await fetchBuf(`${SEED_BASE}/${slug}.sgmodule`);
    if (validModule(fetched)) { buf = fetched; from = '旧托管站'; }
  } catch { /* 落到本机回退 */ }
  if (!buf) {
    const local = await findLocalCopy(slug).catch(() => null);
    if (local) { buf = local; from = '本机旧镜像'; }
  }
  if (!buf) return null;
  await writeFile(mirrorFile, buf);
  await writeFile(cacheFile, buf);
  return from;
}

const catalogFile = path.join(ROOT, 'data/modules.json');
const cacheDir = path.join(ROOT, 'cache');
const mirrorDir = path.join(ROOT, 'm');
if (!DRY) {
  await mkdir(cacheDir, { recursive: true });
  await mkdir(mirrorDir, { recursive: true });
}

const entries = JSON.parse(await readFile(catalogFile, 'utf8'));
const inputCount = entries.length;
const beforeSemantic = semanticOf(entries);
const stats = { checked: 0, updated: 0, flipped: 0, failed: 0, mirrorOk: 0, mirrorRepaired: 0, seeded: 0, mirrorBroken: 0 };
const warnings = [];
const seedList = [];

await pool(entries, CONCURRENCY, async (entry) => {
  const slug = entry.slug;
  const cacheFile = path.join(cacheDir, `${slug}.sgmodule`);
  const mirrorFile = path.join(mirrorDir, `${slug}.sgmodule`);

  if (entry.source === 'mirror') {
    // 只校验，不翻回
    let ok = false;
    try { ok = existsSync(mirrorFile) && (await stat(mirrorFile)).size > 0; } catch { ok = false; }
    if (ok) { stats.mirrorOk++; return; }
    if (existsSync(cacheFile) && (await stat(cacheFile)).size > 0) {
      if (!DRY) await copyFile(cacheFile, mirrorFile);
      stats.mirrorRepaired++;
      warnings.push(`mirror 条目 ${slug} 的 m/ 文件缺失或为空，已用 cache/ 副本修复`);
    } else {
      // m/ 与 cache/ 都没有可用文件 → 一次性播种补齐（旧托管站 → 本机旧镜像）
      const seededFrom = await seedMirror(slug, mirrorFile, cacheFile);
      if (seededFrom) {
        stats.seeded++;
        seedList.push(slug);
        warnings.push(DRY
          ? `mirror 条目 ${slug} 的 m/ 与 cache/ 均无可用文件，正式运行将播种补齐`
          : `mirror 条目 ${slug} 已播种补齐（来源：${seededFrom}），写入 m/ 与 cache/`);
      } else {
        stats.mirrorBroken++;
        warnings.push(`mirror 条目 ${slug} 播种失败：旧托管站与本机旧镜像均无可用副本，保留条目待人工处理`);
      }
    }
    return;
  }

  // author 条目：抓上游
  stats.checked++;
  let buf = null;
  try {
    buf = await fetchBuf(entry.rawUrl);
    if (buf.length === 0) throw new Error('empty body');
  } catch (e) {
    buf = null;
    if (existsSync(cacheFile) && (await stat(cacheFile)).size > 0) {
      // 上游失效 → 翻转为本站镜像（用 last-known-good 副本）
      if (!DRY) await copyFile(cacheFile, mirrorFile);
      entry.source = 'mirror';
      entry.rawUrl = `${RAW}/m/${slug}.sgmodule`;
      stats.flipped++;
      warnings.push(`author 条目 ${slug} 上游抓取失败（${e.message}），已翻转为镜像`);
    } else {
      stats.failed++;
      warnings.push(`author 条目 ${slug} 上游抓取失败（${e.message}）且无 cache 副本，保留原条目`);
    }
  }
  if (buf) {
    const changed = await writeIfChanged(cacheFile, buf);
    if (changed) {
      stats.updated++;
      const v = versionHeader(buf);
      if (v && v !== entry.version) entry.version = v;
      entry.updatedAt = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    }
  }
});

// 守卫：条目数异常收缩则中止，不写目录
if (entries.length < Math.floor(inputCount * 0.95)) {
  console.error(`守卫触发：条目数 ${entries.length} 低于输入 ${inputCount} 的 95%，中止且不写目录`);
  process.exit(1);
}

let catalogWritten = false;
if (semanticOf(entries) !== beforeSemantic) {
  if (!DRY) await writeFile(catalogFile, JSON.stringify(entries, null, 1) + '\n');
  catalogWritten = true;
}

console.log(`模式：${DRY ? 'dry-run（不写文件）' : '正式写入'}`);
console.log(`条目：输入 ${inputCount} → 输出 ${entries.length}`);
console.log(`author 核查 ${stats.checked}：cache 更新 ${stats.updated}，翻转镜像 ${stats.flipped}，失败保留 ${stats.failed}`);
console.log(`mirror 校验：正常 ${stats.mirrorOk}，修复 ${stats.mirrorRepaired}，播种 ${stats.seeded}，损坏 ${stats.mirrorBroken}`);
if (seedList.length) console.log(`播种清单：${seedList.join(', ')}`);
console.log(`目录文件：${catalogWritten ? (DRY ? '将更新（dry-run 未写）' : '已更新') : '无变化'}`);
for (const w of warnings) console.log(`  ! ${w}`);
