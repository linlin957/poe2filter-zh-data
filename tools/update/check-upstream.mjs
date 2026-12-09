/**
 * check-upstream.mjs — 探测官方数据源是否出现新版本（零第三方依赖，Node 18+）
 *
 * 信号源：
 *   1. patch：https://poe-versions.obsoleet.org → JSON 的 poe2 字段
 *      —— 由 poe-get-version 每分钟向 GGG 补丁服务器查询当前 CDN 版本。
 *         必须取 poe2：同响应的 poe 字段是 PoE1（3.x，走 patch.poecdn.com），
 *          PoE2 是 0.x / 4.x，走 patch-poe2.poecdn.com。用错会导出另一个游戏的数据。
 *   2. schema：https://api.github.com/repos/poe-tool-dev/dat-schema/releases/latest
 *      取 assets 中 schema.min.json 的 digest（sha256:...）作为字段结构指纹。
 *   3. 同 patch 下的热修：产物哈希由后续构建步骤比较，本脚本只负责“是否值得重建”。
 *
 * 用法：
 *   node tools/update/check-upstream.mjs [--force] [--dry-run]
 *
 * 输出：
 *   - stdout 一行 JSON（供 CI / 人工读取）
 *   - tools/update/reports/upstream.json   （本次探测报告）
 *   - tools/update/.upstream-state.json    （上次成功状态，--dry-run 不写）
 *   - 若设置 GITHUB_OUTPUT，追加 changed / patch / schemaDigest / checkedAt 四个输出
 *
 * 退出码：
 *   0 = 探测成功（无论 changed 是否为 true）
 *   2 = 探测失败（网络 / 格式异常）——调用方必须重试，不可当作“无更新”
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const STATE = path.join(here, '.upstream-state.json');
const REPORT_DIR = path.join(here, 'reports');
const REPORT = path.join(REPORT_DIR, 'upstream.json');
const VERSION_API = 'https://poe-versions.obsoleet.org';
const SCHEMA_URL = 'https://api.github.com/repos/poe-tool-dev/dat-schema/releases/latest';
const PATCH_RE = /^(\d+)(?:\.(\d+)){2,5}$/;
const FORCE = process.argv.includes('--force');
const DRY = process.argv.includes('--dry-run');

/** Windows 本机某些代理下 Node fetch 会 ECONNRESET，回退到系统 PowerShell 的 TLS 栈。 */
async function getTextViaPowerShell(url) {
  if (process.platform !== 'win32') return null;
  const { spawnSync } = await import('node:child_process');
  const ps = [
    '$ProgressPreference="SilentlyContinue";',
    'try {',
    `  $h=@{'User-Agent'='poe2filter-zh-auto-sync/1.0'};`,
    `  $r=Invoke-WebRequest -Uri '${url}' -UseBasicParsing -TimeoutSec 20 -Headers $h;`,
    '  [Console]::Out.Write($r.Content)',
    '} catch { exit 1 }',
  ].join('\n');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', ps], {
    encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  });
  if (r.status !== 0 || !r.stdout || !r.stdout.trim()) return null;
  return r.stdout;
}

/** 带指数退避的只读 GET；任何异常都会抛出，由上层转成退出码 2。 */
async function getText(url, { attempts = 3, baseDelay = 700 } = {}) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': 'poe2filter-zh-auto-sync/1.0', accept: 'application/json, text/plain' },
        signal: AbortSignal.timeout(15000),
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!text.trim()) throw new Error('empty response');
      return text;
    } catch (err) {
      last = err;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, baseDelay * 2 ** i));
    }
  }
  // Node fetch 全部失败后，Windows 上再试 PowerShell（CI/Linux 不需要）。
  const fallback = await getTextViaPowerShell(url);
  if (fallback) return fallback;
  throw last;
}

/** 只认 PoE2 版本：响应同时含 poe(PoE1) 与 poe2，绝不能拿 3.x 去 PoE2 构建。 */
async function resolvePoE2Patch() {
  const text = await getText(VERSION_API);
  let patch = '';
  try {
    const json = JSON.parse(text);
    patch = String(json.poe2 || '').trim();
  } catch {
    patch = text.trim().split(/\r?\n/)[0].trim();
  }
  if (!PATCH_RE.test(patch)) throw new Error(`PoE2 patch 格式异常：${patch}`);
  if (Number(patch.split('.')[0]) === 3) {
    throw new Error(`探测到 PoE1 版本 ${patch}，拒绝用于 PoE2 构建`);
  }
  return patch;
}

function comparePatch(a, b) {
  const pa = String(a || '').split('.').map(Number);
  const pb = String(b || '').split('.').map(Number);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

function readState() {
  try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return null; }
}

function writeOutputs(out) {
  const target = process.env.GITHUB_OUTPUT;
  if (!target) return;
  const lines = [
    `changed=${out.changed}`,
    `patch=${out.patch}`,
    `schemaDigest=${out.schemaDigest}`,
    `checkedAt=${out.checkedAt}`,
  ];
  fs.appendFileSync(target, lines.join('\n') + '\n');
}

async function main() {
  const checkedAt = new Date().toISOString();

  const patch = await resolvePoE2Patch();

  const schemaJson = JSON.parse(await getText(SCHEMA_URL));
  const asset = (schemaJson.assets || []).find((a) => a.name === 'schema.min.json');
  if (!asset || !asset.digest) throw new Error('schema release 缺少 schema.min.json digest');
  const schemaDigest = String(asset.digest);

  const prev = readState();
  const reasons = [];
  if (!prev) reasons.push('首次探测：无本地上游状态');
  else {
    if (comparePatch(patch, prev.patch) !== 0) {
      reasons.push(comparePatch(patch, prev.patch) > 0 ? `patch 升级 ${prev.patch} → ${patch}` : `patch 回退 ${prev.patch} → ${patch}`);
    }
    if (schemaDigest !== prev.schemaDigest) reasons.push('schema 指纹变化');
  }

  // 周期性复核：同一 patch 内仍可能有内容热修，patch/schema 信号抓不到。
  // 以 .upstream-state.json 的 checkedAt 为准，超过 7 天强制重建一次（内容未变则 auto-sync 不会发布）。
  const PERIODIC_MS = 7 * 24 * 60 * 60 * 1000;
  if (prev && prev.checkedAt && Date.now() - Date.parse(prev.checkedAt) >= PERIODIC_MS) {
    reasons.push('周期性复核（超过 7 天）');
  }

  // 回退同样视为“有变化”，让构建端重新生成并与版本单调保护保持一致。
  const changed = FORCE || reasons.length > 0;

  const out = {
    patch,
    schemaDigest,
    checkedAt,
    changed,
    forced: FORCE,
    reasons,
    previous: prev ? { patch: prev.patch, schemaDigest: prev.schemaDigest, checkedAt: prev.checkedAt } : null,
    sources: { patch: VERSION_API, schema: SCHEMA_URL },
  };

  if (!DRY) {
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(REPORT, JSON.stringify(out, null, 2), 'utf8');
    // 只有探测成功才推进状态；失败时保留旧状态，下一轮重试仍能识别真实变化。
    fs.writeFileSync(STATE, JSON.stringify({ patch, schemaDigest, checkedAt }, null, 2), 'utf8');
  }
  writeOutputs(out);
  process.stdout.write(JSON.stringify(out) + '\n');
}

main().catch((err) => {
  const out = { error: String(err && err.message || err), changed: false, checkedAt: new Date().toISOString() };
  writeOutputs({ ...out, patch: '', schemaDigest: '' });
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  fs.writeFileSync(REPORT, JSON.stringify(out, null, 2), 'utf8');
  process.stderr.write('[check-upstream] 探测失败：' + out.error + '\n');
  process.exitCode = 2;
});
