/**
 * audit.mjs — 差异 / 冲突 / 覆盖率稽核（只读，不改成品词条）
 *
 * 输出 tools/update/reports/latest.json，包含：
 *   coverage   站点语料覆盖率（按路由）
 *   conflicts  人工词条与官方新译不一致（需人工裁决）
 *   missing    人工词条在官方数据中找不到（通常是站点自有文案）
 *   gaps       官方有繁中但 sources.mjs 尚未接入的字段
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { curatedColumns } from './sources.mjs';
import { pairRows } from './pairing.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..');
const read = (rel, fallback = null) => {
  const p = path.join(ROOT, rel);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback;
};

const data = {
  ui: read('data/ui.json', {}),
  terms: read('data/terms.json', {}),
  patterns: read('data/patterns.json', {}),
  keep: read('data/keep-english.json', {}),
  user: read('data/user-overrides.json', {}),
  official: read('data/generated/official.json', null),
  stats: read('data/generated/stats.json', null),
};

// 用无浏览器 stub 载入真实翻译引擎，保证覆盖率算法与线上一致。
// 数据仓库只托管词条、不含扩展源码（content/translator.js）→ 跳过覆盖率，
// 其余稽核（冲突 / 缺口 / 统计）照常产出，绝不因缺少扩展源码而中断构建。
const enginePath = path.join(ROOT, 'content', 'translator.js');
let translate = null;
if (fs.existsSync(enginePath)) {
  try {
    const noop = () => {};
    const sandbox = {
      console: { log: noop, warn: noop, error: noop },
      setTimeout, clearTimeout, navigator: {},
      fetch: async () => ({ ok: true, json: async () => ({}) }),
      MutationObserver: class { observe() {} disconnect() {} },
      document: { readyState: 'loading', addEventListener: noop, body: null },
      chrome: {
        runtime: { getURL: (p) => p, onMessage: { addListener: noop } },
        storage: { onChanged: { addListener: noop }, local: { get: (_k, cb) => cb({}), set: noop } },
      },
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(enginePath, 'utf8'), sandbox, { filename: 'translator.js' });
    sandbox.__p2fDebug.buildIndexes(data);
    translate = sandbox.__p2fDebug.translate;
  } catch (err) {
    console.warn(`翻译引擎载入失败，跳过覆盖率计算：${err.message}`);
    translate = null;
  }
} else {
  console.warn('未找到 content/translator.js（数据仓库模式）：跳过覆盖率计算，其余稽核照常');
}

const corpus = read('tools/update/corpus.json', { routes: {} });
const coverage = { routes: {}, total: 0, translated: 0, pct: 0, misses: [], skipped: !translate };
if (translate) {
  for (const [route, strings] of Object.entries(corpus.routes || {})) {
    let hit = 0;
    const routeMisses = [];
    for (const s of strings) {
      if (translate(s)) hit++;
      else routeMisses.push(s);
    }
    coverage.routes[route] = { total: strings.length, translated: hit, pct: hit / strings.length };
    coverage.total += strings.length;
    coverage.translated += hit;
    coverage.misses.push(...routeMisses.map((s) => ({ route, text: s })));
  }
  coverage.pct = coverage.total ? coverage.translated / coverage.total : 0;
}

// 冲突：人工词条与官方新译对同一 EN key 给出不同中文。
const conflicts = [];
const officialLabels = data.official?.labels || {};
const officialDesc = data.official?.descriptions || {};
const officialExact = data.official?.exact || {};
const manualPairs = [
  ...Object.entries(data.ui?.labels || {}).map(([en, zh]) => ({ en, zh, source: 'ui.labels' })),
  ...Object.entries(data.ui?.descriptions || {}).map(([en, zh]) => ({ en, zh, source: 'ui.descriptions' })),
  ...Object.entries(data.terms?.exact || {}).map(([en, zh]) => ({ en, zh, source: 'terms.exact' })),
];
const userOverrides = new Set([
  ...Object.keys(data.user?.labels || {}),
  ...Object.keys(data.user?.terms || {}),
  ...Object.keys(data.user?.phrases || {}),
].map((k) => k.replace(/\s+/g, ' ').trim().toLowerCase()));

for (const { en, zh, source } of manualPairs) {
  const key = en.replace(/\s+/g, ' ').trim();
  // 用户覆盖层已经裁决过的条目不再算“待裁决冲突”。
  if (userOverrides.has(key.toLowerCase())) continue;
  const official = officialLabels[key.toLowerCase()] || officialDesc[key] || officialExact[key];
  if (!official || official === zh) continue;
  conflicts.push({ en: key, manual: zh, official, source });
}

// 遗漏：人工词条在官方数据中找不到（站点自有文案，正常），列出供人工确认。
const officialKeys = new Set([
  ...Object.keys(officialLabels),
  ...Object.keys(officialDesc).map((k) => k.toLowerCase()),
  ...Object.keys(officialExact).map((k) => k.toLowerCase()),
]);
const missing = manualPairs
  .filter(({ en }) => !officialKeys.has(en.replace(/\s+/g, ' ').trim().toLowerCase()))
  .map(({ en, zh, source }) => ({ en, zh, source }));

// 字段缺口：官方导出的表里有繁中但 sources.mjs 未路由的字段。
// 表级缺口：整张表含大量繁中但完全未列入 sources.mjs —— 新增表时看这里。
const gaps = [];
const tableGaps = [];
const enDir = path.join(here, 'tables', 'English');
const twDir = path.join(here, 'tables', 'Traditional Chinese');
if (fs.existsSync(enDir) && fs.existsSync(twDir)) {
  const curated = curatedColumns();
  const isCJK = (s) => /[\u3400-\u9fff\uf900-\ufaff]/.test(s);
  const stripRefs = (s) => String(s || '').replace(/\[([^\]]+)\]/g, (_, x) => x.includes('|') ? x.split('|')[1] : x);
  for (const file of fs.readdirSync(enDir).filter((f) => f.endsWith('.json'))) {
    const table = file.replace(/\.json$/, '');
    if (!fs.existsSync(path.join(twDir, file))) continue;
    let enRows, twRows;
    try {
      enRows = JSON.parse(fs.readFileSync(path.join(enDir, file), 'utf8'));
      twRows = JSON.parse(fs.readFileSync(path.join(twDir, file), 'utf8'));
    } catch { continue; }
    if (!Array.isArray(enRows) || !Array.isArray(twRows)) continue;
    // 稽核报告也必须防错位：否则 gaps 的样本会配到无关译文，误导人工裁决。
    const { pairs } = pairRows(enRows, twRows);
    if (!pairs) continue;
    const tableIsCurated = curated.has(`${table}.*`);
    let tableLocalized = 0;
    for (const col of Object.keys(enRows[0] || {})) {
      if (tableIsCurated || curated.has(`${table}.${col}`)) continue;
      let localized = 0;
      const samples = [];
      for (const [enRow, twRow] of pairs) {
        const ev = stripRefs(enRow?.[col] || '').trim();
        const zv = stripRefs(twRow?.[col] || '').trim();
        if (!ev || ev === zv || !/[A-Za-z]/.test(ev) || !isCJK(zv)) continue;
        localized++;
        if (samples.length < 2) samples.push(`${ev} → ${zv}`);
      }
      if (localized >= 3) {
        gaps.push({ field: `${table}.${col}`, localized, samples });
        tableLocalized += localized;
      }
    }
    // 整张表都没进 sources.mjs，却有明显官方繁中 → 提示人工判断是否纳入。
    const anyColumnCurated = Object.keys(enRows[0] || {})
      .some((col) => curated.has(`${table}.${col}`));
    if (!tableIsCurated && !anyColumnCurated && tableLocalized >= 10) {
      tableGaps.push({ table, localized: tableLocalized || enRows.length });
    }
  }
  gaps.sort((a, b) => b.localized - a.localized);
  tableGaps.sort((a, b) => b.localized - a.localized);
}

const report = {
  generatedAt: new Date().toISOString(),
  patch: data.official?._meta?.patch || read('data/version.json', {})?.patch || '',
  coverage,
  conflicts,
  missing,
  gaps,
  tableGaps,
  stats: {
    officialLabels: Object.keys(officialLabels).length,
    officialDescriptions: Object.keys(officialDesc).length,
    officialExact: Object.keys(officialExact).length,
    officialTemplates: data.stats?.count || 0,
  },
};

const outDir = path.join(here, 'reports');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'latest.json'), JSON.stringify(report, null, 2), 'utf8');

if (coverage.skipped) {
  console.log('覆盖率：已跳过（无 content/translator.js，仅在扩展仓库本地运行）');
} else {
  console.log(`覆盖率：${coverage.translated}/${coverage.total} = ${(coverage.pct * 100).toFixed(1)}%`);
  for (const [route, v] of Object.entries(coverage.routes)) {
    console.log(`  ${route}: ${v.translated}/${v.total} (${(v.pct * 100).toFixed(0)}%)`);
  }
  for (const m of coverage.misses) console.log(`  ✗ [${m.route}] ${m.text}`);
}
console.log(`冲突 ${conflicts.length} 条 / 站点自有词条 ${missing.length} 条 / 未接入字段 ${gaps.length} 个 / 未接入整表 ${tableGaps.length} 张`);
for (const c of conflicts.slice(0, 20)) console.log(`  ! ${c.en}: ${c.manual} ↔ ${c.official}`);
console.log(`报告：${path.relative(ROOT, path.join(outDir, 'latest.json'))}`);
