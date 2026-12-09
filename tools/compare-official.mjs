/**
 * compare-official.mjs — 对比现有译法与参考插件的官方游戏词条
 *
 * 用法：
 *   node tools/compare-official.mjs <path-to-reference-dict.json>
 *
 * 参考数据来源：Orangeeewei/poe-ninja-pob-zh 的 data/dict.json
 *   names / descriptions / uiAuto 由 pathofexile-dat 汇出官方 EN + zh-TW 逐列比对。
 * 国际服繁体：官方 zh-TW 原样保留，与本项目（已转繁体）的 ui.json / terms.json 对比：
 *   - inconsistent    同一 EN 已有官方译法，但 ours 与之不同
 *   - notInOfficial   ours 的 key 在官方数据中不存在（多为站点自有文案）
 *   - missingCandidates 站点文案中出现、官方有译法但 ours 未收录的词条
 *
 * 输出：tools/update/reports/official-comparison.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const refPath = process.argv[2];
if (!refPath || !fs.existsSync(refPath)) {
  console.error('用法：node tools/compare-official.mjs <参考项目 data/dict.json 的路径>');
  process.exit(1);
}
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const ref = read(refPath);

// 官方索引：原样 zh-TW，同一 EN 取 names > uiAuto > descriptions。
const official = new Map();
const addOfficial = (obj, source) => {
  for (const [en, zh] of Object.entries(obj || {})) {
    if (!en || !zh) continue;
    const key = en.replace(/\s+/g, ' ').trim();
    const lower = key.toLowerCase();
    if (!official.has(lower)) {
      official.set(lower, { en: key, zh: String(zh).replace(/\s+/g, ' ').trim(), source });
    }
  }
};
addOfficial(ref.names, 'names');
addOfficial(ref.uiAuto, 'uiAuto');
addOfficial(ref.descriptions, 'descriptions');

const ui = read(path.join(root, 'data/ui.json'));
const terms = read(path.join(root, 'data/terms.json'));
const corpus = read(path.join(root, 'tools/update/corpus.json'));
const our = [];
for (const [en, zh] of Object.entries(ui.labels || {})) our.push({ en, zh, source: 'ui.labels' });
for (const [en, zh] of Object.entries(ui.descriptions || {})) our.push({ en, zh, source: 'ui.descriptions' });
for (const [en, zh] of Object.entries(terms.exact || {})) our.push({ en, zh, source: 'terms.exact' });
for (const [en, zh] of Object.entries(terms.phrases || {})) our.push({ en, zh, source: 'terms.phrases' });

const inconsistent = [];
const notInOfficial = [];
let matched = 0;
for (const item of our) {
  const key = item.en.replace(/\s+/g, ' ').trim().toLowerCase();
  const hit = official.get(key);
  if (!hit) { notInOfficial.push(item); continue; }
  matched++;
  const ours = String(item.zh).replace(/\s+/g, ' ').trim();
  if (ours !== hit.zh) {
    inconsistent.push({ en: item.en, ours, official: hit.zh, source: item.source, officialSource: hit.source });
  }
}

// 站点文案里出现、官方有译法、但 ours 完全没收录的候选。
const haystack = [
  ...Object.keys(ui.labels || {}),
  ...Object.keys(ui.descriptions || {}),
  ...Object.values(corpus.routes || {}).flat(),
].join(' \n ').toLowerCase();
const ourKeys = new Set(our.map((x) => x.en.replace(/\s+/g, ' ').trim().toLowerCase()));
const missingCandidates = [];
for (const [lower, hit] of official) {
  if (ourKeys.has(lower)) continue;
  if (hit.en.length < 5 || !/[a-z]/.test(hit.en)) continue;
  if (/["'{}<>|\\]/.test(hit.en)) continue;
  const hits = haystack.split(lower).length - 1;
  if (!hits) continue;
  missingCandidates.push({ en: hit.en, zh: hit.zh, hits, source: hit.source });
}
missingCandidates.sort((a, b) => b.hits - a.hits || b.en.length - a.en.length);

const report = {
  generatedAt: new Date().toISOString(),
  reference: path.resolve(refPath),
  language: 'zh-TW (official text preserved as-is)',
  referenceCounts: {
    names: Object.keys(ref.names || {}).length,
    descriptions: Object.keys(ref.descriptions || {}).length,
    uiAuto: Object.keys(ref.uiAuto || {}).length,
  },
  summary: {
    ourEntries: our.length,
    matchedOfficial: matched,
    inconsistent: inconsistent.length,
    notInOfficial: notInOfficial.length,
    missingCandidates: missingCandidates.length,
  },
  inconsistent,
  notInOfficial,
  missingCandidates: missingCandidates.slice(0, 300),
};
const outDir = path.join(root, 'tools/update/reports');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'official-comparison.json');
fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');

console.log(`现有词条 ${our.length} 条；命中官方 ${matched} 条`);
console.log(`不一致 ${inconsistent.length} 条 / 官方无对应 ${notInOfficial.length} 条 / 可能漏收 ${missingCandidates.length} 条`);
console.log('\n--- 不一致（前 30）---');
for (const x of inconsistent.slice(0, 30)) {
  console.log(`  ${x.en}\n    现译：${x.ours}\n    官方：${x.official}  [${x.source} ↔ ${x.officialSource}]`);
}
console.log('\n--- 可能漏收（前 30）---');
for (const x of missingCandidates.slice(0, 30)) console.log(`  ${x.en} → ${x.zh}  (出现 ${x.hits} 次)`);
console.log(`\n完整报告：${path.relative(root, outPath)}`);
