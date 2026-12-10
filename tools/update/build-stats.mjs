/**
 * build-stats.mjs — 从游戏 stat_descriptions(.csd) 生成中英词缀模板
 *
 * 来源：bundle 内 data/statdescriptions 下递归的全部 .csd（UTF-16，含所有语言，{N} 占位符）
 * 产出：data/generated/stats.json
 *   { _meta, count, templates: { bucketKey: [{ en, zh }] }, textTemplates: [...] }
 *
 * 关键校验（与参考插件一致）：
 *   - zh 引用了 en 没有的占位符 → 丢弃（运行期无处填值，会残留 {0}）
 *   - EN / TW 占位符集合不一致 → 整段丢弃（来源错位，拆行会配出垃圾）
 *   - #ERROR! 变体丢弃，依靠同一 description 的健全变体覆盖正负号
 *   - 官方 zh-TW 原样保留，不做简繁转换
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasSimplified } from './zh-hant.mjs';
import { pairRows } from './pairing.mjs';
import { CS_TABLE } from './sources.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..');
const OUT = path.join(ROOT, 'data', 'generated', 'stats.json');
const STAT_DIR = 'data/statdescriptions';
const LANG = 'Traditional Chinese';
// 含范围写法（920-1104），与运行期 bucketKey 计算保持一致。
const NUM = '\\(?[+-]?\\d+(?:[.,]\\d+)*(?:\\s*-\\s*[+-]?\\d+(?:[.,]\\d+)*)?\\)?';

const stripRefs = (s) => String(s || '').replace(/\[([^\]]+)\]/g, (_, inner) => {
  const pipe = inner.indexOf('|');
  return pipe === -1 ? inner : inner.slice(pipe + 1);
});
const normPlaceholders = (s) => {
  let k = 0;
  return s.replace(/\{(\d+)(?::[^}]*)?\}/g, '{$1}').replace(/\{\}/g, () => '{' + (k++) + '}');
};
const clean = (s) => normPlaceholders(stripRefs(s)).replace(/\s+/g, ' ').trim();
const bucketize = (s) => s.replace(/\{\d+\}/g, '{}').replace(new RegExp(NUM, 'g'), '{}');
// 混入简体的官方行直接丢弃，避免繁体输出被污染（数量极少，不影响覆盖率）。
const isBroken = (s) => /#?ERROR!?/i.test(s) || hasSimplified(s);
const phSet = (s) => new Set(s.match(/\{\d+\}/g) || []);
const phEqual = (a, b) => {
  const A = phSet(a), B = phSet(b);
  if (A.size !== B.size) return false;
  for (const x of A) if (!B.has(x)) return false;
  return true;
};

function extractTemplate(line) {
  const first = line.indexOf('"');
  const last = line.lastIndexOf('"');
  if (first === -1 || last <= first) return null;
  return line.slice(first + 1, last);
}

function detectTextIdx(tail) {
  const idx = [];
  const re = /\b(?:specific_skill|display_indexable_support)\s+(\d+)/g;
  let m;
  while ((m = re.exec(tail || ''))) idx.push(Number(m[1]) - 1);
  return idx;
}

/** 解析单个 .csd 文本，把模板对累积到 acc / textAcc。 */
export function parseCsd(text, acc, textAcc) {
  const lines = text.split(/\r?\n/);
  let i = 0;
  const n = lines.length;
  const skipBlank = () => { while (i < n && lines[i].trim() === '') i++; };
  const readVariant = () => {
    skipBlank();
    const m = parseInt(lines[i]?.trim(), 10);
    i++;
    const out = [];
    for (let k = 0; k < m && i < n; k++, i++) {
      const line = lines[i];
      const last = line.lastIndexOf('"');
      out.push({
        tpl: extractTemplate(line) || '',
        tail: last === -1 ? '' : line.slice(last + 1).trim(),
      });
    }
    return out;
  };
  const addPair = (en, zh, textIdx) => {
    if (!en || !zh || isBroken(zh)) return;
    if (!/\{\d+\}/.test(en) && en === zh) return;
    const enPh = phSet(en);
    for (const ph of phSet(zh)) if (!enPh.has(ph)) return;
    if (!phEqual(en, zh)) return;
    if (textIdx && textIdx.length) {
      if (!textAcc.some((e) => e.en === en)) textAcc.push({ en, zh, text: textIdx });
      return;
    }
    const key = bucketize(en);
    if (!acc.has(key)) acc.set(key, []);
    if (!acc.get(key).some((e) => e.en === en)) acc.get(key).push({ en, zh });
  };

  while (i < n) {
    if (lines[i].trim() !== 'description') { i++; continue; }
    i++;
    if (i >= n) break;
    i++; // id 行，不使用
    if (i >= n) break;
    const en = readVariant();
    let zh = null;
    skipBlank();
    while (i < n && /^\s*lang\s+"/.test(lines[i])) {
      const langName = lines[i].match(/^\s*lang\s+"([^"]+)"/)[1];
      i++;
      const variant = readVariant();
      if (langName === LANG) zh = variant;
      skipBlank();
    }
    if (!zh) continue;
    for (let k = 0; k < en.length && k < zh.length; k++) {
      const enC = clean(en[k].tpl);
      const zhC = clean(zh[k].tpl);
      const textIdx = detectTextIdx(en[k].tail);
      if (!phEqual(enC, zhC)) continue; // 整段错位，整段丢弃
      addPair(enC, zhC, textIdx);
      const NL = /\\n|\n/;
      if (NL.test(enC) && NL.test(zhC)) {
        const es = enC.split(NL), zs = zhC.split(NL);
        if (es.length === zs.length) {
          for (let j = 0; j < es.length; j++) addPair(es[j].trim(), zs[j].trim(), []);
        }
      }
      if (NL.test(enC) || NL.test(zhC)) {
        const join = (s) => s.replace(/\\n|\n/g, ' ').replace(/\s+/g, ' ').trim();
        addPair(join(enC), join(zhC), textIdx);
      }
    }
  }
}

async function deps() {
  return {
    loaders: await import('./node_modules/pathofexile-dat/dist/cli/bundle-loaders.js'),
    index: await import('./node_modules/pathofexile-dat/dist/bundles/index-bundle.js'),
    paths: await import('./node_modules/pathofexile-dat/dist/bundles/index-paths.js'),
    bundle: await import('./node_modules/pathofexile-dat/dist/bundles/bundle.js'),
  };
}

async function listCsdFiles(cdn, d) {
  const indexBin = await cdn.fetchFile('_.index.bin');
  const ib = new Uint8Array(d.bundle.decompressedBundleSize(indexBin));
  d.bundle.decompressSliceInBundle(indexBin, 0, ib);
  const idx = d.index.readIndexBundle(ib);
  const pr = new Uint8Array(d.bundle.decompressedBundleSize(idx.pathRepsBundle));
  d.bundle.decompressSliceInBundle(idx.pathRepsBundle, 0, pr);
  const out = [];
  const visit = (dir) => {
    let c;
    try { c = d.paths.getDirContent(dir, pr, idx.dirsInfo); } catch { return; }
    for (const f of c.files || []) if (String(f).endsWith('.csd')) out.push(f);
    for (const sub of c.dirs || []) visit(sub);
  };
  visit(STAT_DIR);
  return out.sort();
}

async function main() {
  const patch = process.env.POE2_PATCH || process.env.PATCH || '';
  if (!patch) throw new Error('请先设置 POE2_PATCH=<版本>');
  const d = await deps();
  const cdn = await d.loaders.CdnBundleLoader.create(path.join(here, '.cache'), patch);
  const loader = await d.loaders.FileLoader.create(cdn);
  const files = await listCsdFiles(cdn, d);
  console.log(`自动探索到 ${files.length} 个 .csd`);

  const acc = new Map();
  const textAcc = [];
  for (const f of files) {
    const data = await loader.tryGetFileContents(f);
    if (!data) continue;
    parseCsd(Buffer.from(data).toString('utf16le'), acc, textAcc);
  }

  // ClientStrings 里的药剂/护符模板与珠宝嵌套词缀（.csd 没有）
  const csEnPath = path.join(here, 'tables', 'English', CS_TABLE + '.json');
  const csTwPath = path.join(here, 'tables', 'Traditional Chinese', CS_TABLE + '.json');
  if (existsSync(csEnPath) && existsSync(csTwPath)) {
    const csEn = JSON.parse(readFileSync(csEnPath, 'utf8'));
    const csTw = JSON.parse(readFileSync(csTwPath, 'utf8'));
    const { pairs, mode } = pairRows(csEn, csTw);
    if (!pairs) {
      console.warn(`ClientStrings 模板（${mode}）：整表跳过`);
    } else {
      const CS_TPL = [
        /^Recovers \{0\} (?:Life|Mana|Energy Shield) (?:over|every) \{1\} Seconds?$/,
        /^Consumes \{0\} of \{1\} Charges? on use$/,
        /^Currently has \{0\}(?: of \{1\})? Charges?$/,
        /^Lasts \{0\} Seconds?$/,
        /^Grants \{0\} Charges? on use$/,
      ];
      for (const [csEnRow, csTwRow] of pairs) {
        const enRaw = normPlaceholders(String(csEnRow.Text || '').trim());
        const en = clean(csEnRow.Text);
        const zh = clean(csTwRow.Text);
        if (!en || !zh || isBroken(zh)) continue;
        if (!phEqual(en, zh)) continue;
        if (CS_TPL.some((re) => re.test(enRaw))) {
          const key = bucketize(en);
          if (!acc.has(key)) acc.set(key, []);
          if (!acc.get(key).some((e) => e.en === en)) acc.get(key).push({ en, zh });
        }
        if (['ModStatJewelAddToNotable', 'ModStatJewelAddToSmall'].includes(String(csEnRow.Id || ''))) {
          if (!textAcc.some((t) => t.en === en)) textAcc.push({ en, zh, text: [0] });
        }
      }
      console.log(`ClientStrings 模板（${mode}）`);
    }
  }

  const templates = {};
  let count = 0;
  for (const [k, v] of acc) { templates[k] = v; count += v.length; }
  writeFileSync(OUT, JSON.stringify({
    _meta: { patch, generatedAt: new Date().toISOString(), source: 'PoE2 stat_descriptions .csd, zh-TW preserved as-is' },
    count,
    buckets: acc.size,
    templates,
    textTemplates: textAcc,
  }, null, 2), 'utf8');
  console.log(`完成：${acc.size} 个桶 / ${count} 条模板 + ${textAcc.length} 条文字占位符模板 → ${path.relative(ROOT, OUT)}`);
}

if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1]).replace(/\\/g, '/')}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
