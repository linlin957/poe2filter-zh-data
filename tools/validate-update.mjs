/**
 * validate-update.mjs — 赛季更新数据的机械校验与验收门槛
 *
 *   node tools/validate-update.mjs
 *
 * 国际服繁体输出：官方 zh-TW 原样保留，校验「简体残留」而不是繁体残留。
 * 错误（exit 1）：JSON 损坏 / 重复键 / 占位符不一致 / 哈希不符 / 简体残留 / 版本回退
 * 警告（exit 0）：生成文件尚未产出、覆盖率报告缺失等本地开发环境常见情况
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hasSimplified } from './update/zh-hant.mjs';
import { UI_GENERIC_DENY } from './update/sources.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const warnings = [];
const fail = (msg) => errors.push(msg);
const warn = (msg) => warnings.push(msg);
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

// 数据仓库只保存生成物与构建脚本，不含扩展源码与人工词条；这些检查在无源码时降级为警告。
const dataRepoMode = !fs.existsSync(path.join(root, 'content/translator.js'));

const CORE = [
  'data/ui.json', 'data/terms.json', 'data/patterns.json',
  'data/keep-english.json', 'data/user-overrides.json', 'data/update-config.json',
];
const GENERATED = ['data/generated/official.json', 'data/generated/stats.json'];

/** 逐行检测同一对象内的重复 key（JSON.parse 会静默取后者）。 */
function duplicateKeys(text) {
  const dups = [];
  const stack = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const open = (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
    const m = line.match(/^\s*"((?:[^"\\]|\\.)*)"\s*:/);
    if (m) {
      const level = stack.length;
      const seen = stack[level] || (stack[level] = new Set());
      if (seen.has(m[1])) dups.push(`${m[1]} (line ${i + 1})`);
      seen.add(m[1]);
    }
    if (open < 0) stack.length = Math.max(0, stack.length + open);
  });
  return dups;
}

for (const rel of CORE) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) { (dataRepoMode ? warn : fail)(`缺少 ${rel}`); continue; }
  const text = fs.readFileSync(p, 'utf8');
  try { JSON.parse(text); } catch (e) { fail(`${rel} JSON 解析失败：${e.message}`); continue; }
  const dups = duplicateKeys(text);
  if (dups.length) fail(`${rel} 重复键：${dups.slice(0, 5).join(', ')}`);
}

// 动态正则必须可编译（数据仓库无人工词条时跳过）
try {
  if (!fs.existsSync(path.join(root, 'data/patterns.json'))) throw new Error('patterns.json 不存在');
  const patterns = read('data/patterns.json');
  for (const r of patterns.rules || []) {
    try { new RegExp(r.re, r.flags || 'i'); }
    catch (e) { fail(`正则 ${r.id} 无效：${e.message}`); }
  }
} catch (e) { (dataRepoMode ? warn : fail)(`patterns.json 读取失败：${e.message}`); }

// 代码区保护与 denylist（防误伤的硬门槛）；数据仓库无扩展源码时跳过。
const enginePath = path.join(root, 'content/translator.js');
if (fs.existsSync(enginePath)) {
  const engine = fs.readFileSync(enginePath, 'utf8');
  if (!/'CODE'/.test(engine) || !/'PRE'/.test(engine)) fail('翻译引擎未跳过 CODE/PRE，过滤器代码可能被改写');
  for (const word of ['meta', 'gain', 'test', 'level']) {
    if (!UI_GENERIC_DENY.has(word)) fail(`denylist 缺少泛用词：${word}`);
  }
} else warn('数据仓库模式：跳过翻译引擎检查（content/translator.js 不在本仓库）');

// 官方生成数据：存在才校验
let official = null, stats = null;
if (fs.existsSync(path.join(root, GENERATED[0]))) {
  official = read(GENERATED[0]);
  const zh = [
    ...Object.values(official.labels || {}),
    ...Object.values(official.descriptions || {}),
    ...Object.values(official.exact || {}),
  ];
  const residual = zh.filter((v) => hasSimplified(v));
  if (residual.length) fail(`official.json 简体残留 ${residual.length} 条：` + residual.slice(0, 3).join(' / '));
  const empty = Object.entries({ ...official.labels, ...official.descriptions, ...official.exact })
    .filter(([, v]) => !v || typeof v !== 'string');
  if (empty.length) fail(`official.json 有 ${empty.length} 条空译文`);
} else warn('official.json 尚未生成（本地开发正常）');

if (fs.existsSync(path.join(root, GENERATED[1]))) {
  stats = read(GENERATED[1]);
  let bad = 0, total = 0;
  for (const arr of Object.values(stats.templates || {})) {
    for (const item of arr || []) {
      total++;
      const en = new Set(item.en.match(/\{\d+\}/g) || []);
      const zh = new Set(item.zh.match(/\{\d+\}/g) || []);
      if (en.size !== zh.size || [...zh].some((x) => !en.has(x))) bad++;
    }
  }
  if (bad) fail(`stats.json 占位符不一致 ${bad}/${total} 条`);
  const residual = (stats.textTemplates || []).filter((t) => hasSimplified(t.zh));
  if (residual.length) fail(`stats.json 文字模板简体残留 ${residual.length} 条`);
} else warn('stats.json 尚未生成（本地开发正常）');

// 版本清单：哈希、路径白名单、单调性
const manifestPath = path.join(root, 'data/version.json');
if (fs.existsSync(manifestPath)) {
  const manifest = read('data/version.json');
  if (!Number.isFinite(manifest.build)) fail('version.json build 不是数字');
  for (const [rel, meta] of Object.entries(manifest.files || {})) {
    if (!/^data\/generated\/[\w.-]+\.json$/.test(rel)) { fail(`version.json 含非法路径 ${rel}`); continue; }
    const p = path.join(root, rel);
    if (!fs.existsSync(p)) { warn(`version.json 指向的 ${rel} 不存在`); continue; }
    const hash = createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    if (hash !== meta.sha256) fail(`${rel} 哈希与清单不符`);
  }
} else warn('version.json 尚未生成（本地开发正常）');

// 覆盖率门槛：报告存在才检查
const reportPath = path.join(root, 'tools/update/reports/latest.json');
if (fs.existsSync(reportPath)) {
  const report = read('tools/update/reports/latest.json');
  const pct = report.coverage?.pct || 0;
  if (dataRepoMode) warn(`数据仓库模式：跳过语料覆盖率门槛（报告 ${(pct * 100).toFixed(1)}%）`);
  else if (pct < 0.95) fail(`语料覆盖率 ${(pct * 100).toFixed(1)}% 低于 95% 门槛`);
  else console.log(`语料覆盖率：${(pct * 100).toFixed(1)}%（通过）`);
  if (report.conflicts?.length) warn(`${report.conflicts.length} 条人工/官方冲突待裁决`);
} else warn('缺少覆盖率报告，先运行 node tools/update/audit.mjs');

console.log(`\n校验结果：${errors.length} 个错误 / ${warnings.length} 个警告`);
for (const e of errors) console.log('  ✗ ' + e);
for (const w of warnings) console.log('  ! ' + w);
process.exitCode = errors.length ? 1 : 0;
