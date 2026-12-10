/**
 * build-official.mjs — EN / TW 逐列对齐汇出 → 繁体中文官方词条
 *
 * 输入：tools/update/tables/English/<Table>.json 与
 *       tools/update/tables/Traditional Chinese/<Table>.json
 *       （由 pathofexile-dat CLI 按 config.json 导出，行号一一对应）
 * 输出：data/generated/official.json
 *
 * 安全策略与参考插件一致：
 *   - ui / desc 只做整节点精确匹配；name 的多字词才进入短语替换。
 *   - UI 限长 + denylist；跳过 DNT 行、含占位符/标记的行。
 *   - [Ref|显示文字] 用同一 RefId 对齐，挖掘内嵌名词对。
 *   - 官方 zh-TW 原样保留，不做简繁转换。
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { entriesFor, UI_MAXLEN, UI_GENERIC_DENY, CS_ID_PREFIXES, CS_TABLE } from './sources.mjs';
import { pairRows } from './pairing.mjs';
import { hasSimplified } from './zh-hant.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..');
const EN_DIR = path.join(here, 'tables', 'English');
const TW_DIR = path.join(here, 'tables', 'Traditional Chinese');
const OUT = path.join(ROOT, 'data', 'generated', 'official.json');

const stripRefs = (s) => String(s || '').replace(/\[([^\]]+)\]/g, (_, inner) => {
  const pipe = inner.indexOf('|');
  return pipe === -1 ? inner : inner.slice(pipe + 1);
});
const norm = (s) => stripRefs(s).replace(/\s+/g, ' ').trim();
const isCJK = (s) => /[\u3400-\u9fff\uf900-\ufaff]/.test(s);
const hasLetter = (s) => /[A-Za-z]/.test(s);
const isDNT = (s) => /\[DNT|\bDNT\b/i.test(s);
const hasMarkup = (s) => /[{}<>]/.test(s);

// 官方表偶尔混入简体行。跳过这些条目即可，不应让整轮构建失败。
let skippedSimplified = 0;
const simplifiedSamples = [];
function isSimplified(zh) {
  if (!hasSimplified(zh)) return false;
  skippedSimplified++;
  if (simplifiedSamples.length < 12) simplifiedSamples.push(zh);
  return true;
}

function loadTable(name) {
  const enPath = path.join(EN_DIR, name + '.json');
  const twPath = path.join(TW_DIR, name + '.json');
  if (!existsSync(enPath) || !existsSync(twPath)) {
    console.warn(`跳过 ${name}：缺少导出文件`);
    return null;
  }
  try {
    return {
      en: JSON.parse(readFileSync(enPath, 'utf8')),
      tw: JSON.parse(readFileSync(twPath, 'utf8')),
    };
  } catch (err) {
    console.warn(`跳过 ${name}：${err.message}`);
    return null;
  }
}

/** 通用逐列扫描。accept(en, zh) 决定这一对是否收录。 */
function sweep(map, name, columns, accept) {
  const t = loadTable(name);
  if (!t || !Array.isArray(t.en) || !Array.isArray(t.tw)) return 0;
  const cols = columns === '*'
    ? Object.keys(t.en[0] || {}).filter((c) => c !== '_index')
    : columns;
  // 防静默错位：Id 可用则 Id join；Id 不可用且列数不符则整表跳过。
  const { pairs, mode } = pairRows(t.en, t.tw);
  if (!pairs) { console.warn(`  ${name}（${mode}）：整表跳过`); return 0; }
  let added = 0;
  for (const [enRow, twRow] of pairs) {
    for (const col of cols) {
      const en = norm(enRow?.[col]);
      const tw = norm(twRow?.[col]);
      if (!en || !tw || en === tw) continue;
      if (!hasLetter(en) || !isCJK(tw)) continue;
      if (isDNT(en) || isDNT(tw) || hasMarkup(en) || hasMarkup(tw)) continue;
      if (isSimplified(tw)) continue;
      const key = accept(en, tw);
      if (!key || key in map) continue;
      map[key] = tw;
      added++;
    }
  }
  console.log(`  ${name}（${cols === '*' ? '全部 string 列' : cols.join('/')}, ${mode}）：新增 ${added}`);
  return added;
}

/** [RefId|显示文字] 按 RefId 对齐，挖掘没有独立名称表的新内容。 */
function collectRefs(s) {
  const out = new Map();
  const re = /\[([^|\]]+)\|([^\]]+)\]/g;
  let m;
  while ((m = re.exec(s))) {
    if (!out.has(m[1])) out.set(m[1], []);
    out.get(m[1]).push(m[2]);
  }
  return out;
}

function mineRefs(map, name, columns) {
  const t = loadTable(name);
  if (!t) return 0;
  const cols = columns === '*'
    ? Object.keys(t.en[0] || {}).filter((c) => c !== '_index')
    : columns;
  const { pairs, mode } = pairRows(t.en, t.tw);
  if (!pairs) { console.warn(`  ${name}（Ref 挖掘，${mode}）：整表跳过`); return 0; }
  let added = 0;
  for (const [enRow, twRow] of pairs) {
    for (const col of cols) {
      const em = collectRefs(String(enRow?.[col] || ''));
      const zm = collectRefs(String(twRow?.[col] || ''));
      for (const [id, list] of em) {
        const zl = zm.get(id);
        if (!zl) continue;
        const count = Math.min(list.length, zl.length);
        for (let k = 0; k < count; k++) {
          const en = norm(list[k]);
          const tw = norm(zl[k]);
          if (!en || !tw || en === tw || !hasLetter(en) || !isCJK(tw)) continue;
          if (isSimplified(tw)) continue;
          if (en.length > UI_MAXLEN || /[{}<>[\]]/.test(en) || /[{}<>[\]]/.test(tw)) continue;
          const key = en.toLowerCase();
          if (!key.includes(' ') && key.length < 6) continue; // 短单字风险高，不收
          if (UI_GENERIC_DENY.has(key) || key in map) continue;
          map[key] = tw;
          added++;
        }
      }
    }
  }
  console.log(`  ${name}（Ref 挖掘, ${mode}）：新增 ${added}`);
  return added;
}

/** ClientStrings 只按 Id 前缀精选，整表噪音太大不收。 */
function sweepClientStrings(map) {
  const t = loadTable(CS_TABLE);
  if (!t) return 0;
  const { pairs, mode } = pairRows(t.en, t.tw);
  if (!pairs) { console.warn(`  ClientStrings（${mode}）：整表跳过`); return 0; }
  let added = 0;
  for (const [enRow, twRow] of pairs) {
    const id = String(enRow.Id || '');
    if (!CS_ID_PREFIXES.some((p) => id.startsWith(p))) continue;
    const en = norm(enRow.Text);
    const tw = norm(twRow.Text);
    if (!en || !tw || en === tw || !hasLetter(en) || !isCJK(tw)) continue;
    if (isSimplified(tw)) continue;
    if (hasMarkup(en) || en.length > UI_MAXLEN) continue;
    const key = en.toLowerCase();
    if (UI_GENERIC_DENY.has(key) || key in map) continue;
    map[key] = tw;
    added++;
  }
  console.log(`  ClientStrings（Id 前缀 ${CS_ID_PREFIXES.join('/')}, ${mode}）：新增 ${added}`);
  return added;
}

const ui = {};
const desc = {};
const exact = {};
const phrases = {};

console.log('构建官方词条（保留官方繁体 zh-TW）：');
for (const { table, columns } of entriesFor('ui')) {
  sweep(ui, table, columns, (en, tw) => {
    const key = en.toLowerCase();
    if (en.length > UI_MAXLEN || UI_GENERIC_DENY.has(key)) return null;
    return key;
  });
}
sweepClientStrings(ui);
for (const { table, columns } of entriesFor('desc')) {
  sweep(desc, table, columns, (en) => en); // 整句、区分大小写
}
for (const { table, columns } of entriesFor('name')) {
  sweep(exact, table, columns, (en, tw) => {
    if (tw.length < 2) return null;
    return en;
  });
}
// 多字专有名词才进短语替换，单字名只走精确匹配。
for (const [en, zh] of Object.entries(exact)) {
  if (en.includes(' ') && en.length >= 5) phrases[en.toLowerCase()] = zh;
}
// Ref 挖掘放在字段扫描之后，字段来源优先。
for (const { table, columns } of entriesFor('ui')) mineRefs(ui, table, columns);
for (const { table, columns } of entriesFor('desc')) mineRefs(ui, table, columns);

const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
const meta = {
  patch: process.env.PATCH || process.env.POE2_PATCH || '',
  generatedAt: new Date().toISOString(),
  source: 'pathofexile-dat (English + Traditional Chinese, row-aligned), zh-TW preserved as-is',
  counts: {
    labels: Object.keys(ui).length,
    descriptions: Object.keys(desc).length,
    exact: Object.keys(exact).length,
    phrases: Object.keys(phrases).length,
  },
};
writeFileSync(OUT, JSON.stringify({
  _meta: meta,
  labels: sorted(ui),
  descriptions: sorted(desc),
  exact: sorted(exact),
  phrases: sorted(phrases),
}, null, 2), 'utf8');

const residualSamples = [...Object.values(ui), ...Object.values(desc)]
  .filter((v) => hasSimplified(v));
console.log(`\n已写出 ${path.relative(ROOT, OUT)}：${JSON.stringify(meta.counts)}`);
console.log(`简体残留检测：${residualSamples.length} 条`);
if (residualSamples.length) {
  console.warn(`  官方表混入简体，样本：${residualSamples.slice(0, 5).join(' / ')}`);
}
if (skippedSimplified) {
  console.log(`收集阶段已剔除简体译文 ${skippedSimplified} 条：` +
    `${simplifiedSamples.slice(0, 5).join(' / ')}`);
}
