/**
 * auto-sync.mjs — 无人值守全流程：探测上游 → 有变化才重建 → 校验 → 决定发布
 *
 * 设计目标：
 *   - 官方源出现新 patch / schema 变化时，无需人工干预即可重建词条并产出新版本。
 *   - 无变化时不重建、不产生无意义的版本 bump（generatedAt 变化会被回滚）。
 *   - 任一网络/构建步骤失败都自动重试（指数退避），最终失败返回非 0 让 CI 告警。
 *   - 版本单调保护完全交给 build-manifest.mjs（内容未变则沿用旧 build）。
 *
 * 用法：
 *   node tools/update/auto-sync.mjs [--force] [--dry-run] [--max-attempts=3]
 *
 * 环境变量：
 *   PATCH / POE2_PATCH      指定版本；缺省时用探测结果
 *   GITHUB_OUTPUT           CI 输出：changed / publish / build / patch / reason
 *
 * 退出码：0 = 成功（可能 changed=false）；非 0 = 失败（CI 应重试/告警）
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..');
const argv = process.argv.slice(2);
const FORCE = argv.includes('--force');
const DRY = argv.includes('--dry-run');
const MAX_ATTEMPTS = Number((argv.find((a) => a.startsWith('--max-attempts=')) || '').split('=')[1]) || 3;
const VERSION = path.join(ROOT, 'data', 'version.json');
const STATUS = path.join(here, 'reports', 'auto-sync.json');

const NODE = process.execPath;
const spawn = (file, extraArgs = [], cwd = ROOT, opts = {}) => spawnSync(NODE, [file, ...extraArgs], {
  cwd, stdio: 'inherit', env: process.env, ...opts,
});
const nodeRoot = (file, args = []) => spawn(file, args, ROOT);
const nodeUpdate = (file, args = []) => spawn(path.join(here, file), args, here);

function setOutput(kv) {
  const target = process.env.GITHUB_OUTPUT;
  if (!target) return;
  fs.appendFileSync(target, Object.entries(kv).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
}

function readBuild() {
  try { return Number(JSON.parse(fs.readFileSync(VERSION, 'utf8')).build || 0); } catch { return 0; }
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function runWithRetry(label, fn) {
  let last;
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    console.log(`\n=== ${label}（第 ${i + 1}/${MAX_ATTEMPTS} 次）===`);
    const r = fn();
    if (r.status === 0) return r;
    last = r.status;
    if (i < MAX_ATTEMPTS - 1) {
      const wait = 2000 * 2 ** i;
      console.warn(`${label} 失败（退出码 ${r.status}），${wait}ms 后重试…`);
      await sleep(wait);
    }
  }
  throw new Error(`${label} 连续 ${MAX_ATTEMPTS} 次失败（最后退出码 ${last}）`);
}

async function main() {
  const startedAt = new Date().toISOString();
  const buildBefore = readBuild();
  const versionBefore = fs.existsSync(VERSION) ? fs.readFileSync(VERSION, 'utf8') : null;

  // 1) 探测上游（本身带 3 次退避）
  const probePath = path.join(here, 'check-upstream.mjs');
  const probeArgs = ['--json'];
  if (FORCE) probeArgs.push('--force');
  if (DRY) probeArgs.push('--dry-run');
  const probe = spawnSync(NODE, [probePath, ...probeArgs], {
    cwd: ROOT, encoding: 'utf8', env: process.env,
  });
  if (probe.status !== 0) throw new Error(`上游探测失败（退出码 ${probe.status}）：${probe.stderr || ''}`);
  let state;
  try {
    state = JSON.parse(probe.stdout.trim().split('\n').pop());
  } catch {
    throw new Error(`无法解析上游探测结果：${probe.stdout}`);
  }

  const result = {
    startedAt,
    patch: state.patch,
    schemaDigest: state.schemaDigest,
    upstreamChanged: !!state.changed,
    reasons: state.reasons || [],
    force: FORCE,
    dryRun: DRY,
    buildBefore,
    steps: [],
  };

  if (!state.changed) {
    result.publish = false;
    result.reason = 'upstream-unchanged';
    result.finishedAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(STATUS), { recursive: true });
    fs.writeFileSync(STATUS, JSON.stringify(result, null, 2), 'utf8');
    setOutput({ changed: 'false', publish: 'false', build: String(buildBefore), patch: state.patch || '', reason: result.reason });
    console.log('\n[auto-sync] 上游无变化，跳过重建。');
    return;
  }

  if (DRY) {
    result.publish = false;
    result.reason = 'dry-run';
    result.finishedAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(STATUS), { recursive: true });
    fs.writeFileSync(STATUS, JSON.stringify(result, null, 2), 'utf8');
    setOutput({ changed: 'true', publish: 'false', build: String(buildBefore), patch: state.patch, reason: result.reason });
    console.log('\n[auto-sync] --dry-run：探测到变化但不执行重建。');
    return;
  }

  // 2) 生产重建（相对表 → 导出 → 建词条 → 建清单 → 稽核 → 校验）
  //    注意：走 run.mjs 的默认相对表路径，不用 --all（那是导出全部表的稽核模式）。
  if (state.patch) {
    process.env.PATCH = process.env.PATCH || state.patch;
    process.env.POE2_PATCH = process.env.POE2_PATCH || state.patch;
  }
  await runWithRetry('完整重建', () => nodeRoot(path.join(here, 'run.mjs'), []));
  result.steps.push('rebuild');

  // 3) 把真实官方产物复制到 host/ 镜像（不能用 make-host-snapshot，那个会生成空基线覆盖真数据）
  const copyToHost = () => {
    for (const rel of [
      'data/version.json',
      'data/generated/official.json',
      'data/generated/stats.json',
    ]) {
      const src = path.join(ROOT, rel);
      const dst = path.join(ROOT, 'host', rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
    }
    return { status: 0 };
  };
  await runWithRetry('刷新 host 镜像', copyToHost);
  result.steps.push('host-snapshot');

  // 4) 版本单调 + 内容变化判断：build 变大才值得发布
  const buildAfter = readBuild();
  result.buildAfter = buildAfter;
  const publish = buildAfter > buildBefore;
  result.publish = publish;
  result.reason = publish ? `new-build-${buildBefore}-to-${buildAfter}` : 'content-unchanged';

  if (!publish && versionBefore) {
    // 内容未变时 build-manifest 只改了 generatedAt；回滚避免无意义提交。
    fs.writeFileSync(VERSION, versionBefore, 'utf8');
    console.log('\n[auto-sync] 词条内容未变化，回滚 generatedAt，无需发布。');
  }

  result.finishedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(STATUS), { recursive: true });
  fs.writeFileSync(STATUS, JSON.stringify(result, null, 2), 'utf8');
  setOutput({
    changed: 'true',
    publish: publish ? 'true' : 'false',
    build: String(buildAfter),
    patch: state.patch || '',
    reason: result.reason,
  });
  console.log(`\n[auto-sync] 完成：${result.reason}`);
}

main().catch((err) => {
  const out = { error: String(err && err.message || err), publish: false, finishedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(STATUS), { recursive: true });
  fs.writeFileSync(STATUS, JSON.stringify(out, null, 2), 'utf8');
  setOutput({ changed: 'false', publish: 'false', reason: 'error' });
  console.error('[auto-sync] 失败：' + out.error);
  process.exitCode = 1;
});
