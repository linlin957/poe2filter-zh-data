/**
 * promote.mjs — 未翻译文本 → 待审候选词条
 *
 * 默认只生成 tools/update/reports/candidates.json，绝不自动改正式词条。
 * 人工把候选条目的 status 改成 "approved" 并填写 zh 后，再执行：
 *   node tools/update/promote.mjs --apply
 * 才会写入 data/ui.json（并先备份）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..');
const readJson = (rel, fallback) => {
  const p = path.join(ROOT, rel);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback;
};
const writeJson = (rel, value) => {
  const p = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(value, null, 2), 'utf8');
};

const APPLY = process.argv.includes('--apply');
const candidatesPath = 'tools/update/reports/candidates.json';

if (APPLY) {
  const candidates = readJson(candidatesPath, []);
  const approved = candidates.filter((c) => c.status === 'approved' && c.zh);
  if (!approved.length) {
    console.log('没有 status=approved 且填了 zh 的候选，未做修改。');
    process.exit(0);
  }
  const uiPath = 'data/ui.json';
  const backup = `data/ui.backup-${Date.now()}.json`;
  const ui = readJson(uiPath, {});
  fs.copyFileSync(path.join(ROOT, uiPath), path.join(ROOT, backup));
  ui.labels = ui.labels || {};
  for (const c of approved) ui.labels[c.en] = c.zh;
  ui.labels = Object.fromEntries(Object.keys(ui.labels).sort().map((k) => [k, ui.labels[k]]));
  writeJson(uiPath, ui);
  console.log(`已写入 ${approved.length} 条词条到 ${uiPath}；备份：${backup}`);
  for (const c of approved) candidates.find((x) => x.en === c.en).status = 'applied';
  writeJson(candidatesPath, candidates);
  process.exit(0);
}

// 生成候选：优先扩展导出的未翻译文本，其次审计报告的语料漏翻。
const exported = readJson('data/misses.json', []);
const report = readJson('tools/update/reports/latest.json', null);
const fromReport = (report?.coverage?.misses || []).map((m) => m.text);
const strings = [...new Set([...exported, ...fromReport])]
  .filter((s) => typeof s === 'string' && /[A-Za-z]{2,}/.test(s))
  .filter((s) => s.length <= 300);

const official = readJson('data/generated/official.json', null);
const officialLabels = official?.labels || {};
const officialDesc = official?.descriptions || {};
const officialExact = official?.exact || {};

const candidates = strings.map((en) => {
  const key = en.replace(/\s+/g, ' ').trim();
  const prefill = officialExact[key] || officialDesc[key] || officialLabels[key.toLowerCase()] || '';
  return {
    en: key,
    zh: prefill,
    source: prefill ? 'official' : 'site',
    status: prefill ? 'suggested' : 'unreviewed',
    note: '',
  };
}).sort((a, b) => a.en.localeCompare(b.en));

writeJson(candidatesPath, candidates);
console.log(`已生成 ${candidates.length} 条候选 → ${candidatesPath}`);
console.log('人工填写 zh 并把 status 改为 approved 后，运行 node tools/update/promote.mjs --apply');
