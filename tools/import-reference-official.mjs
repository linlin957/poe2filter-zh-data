/**
 * import-reference-official.mjs — 从参考插件的官方导出数据生成本项目的 official.json
 *
 * 参考项目 data/dict.json 的 names / descriptions / uiAuto 来自 pathofexile-dat
 * 官方 EN + zh-TW 逐列比对。国际服繁体用户：zh-TW 原样保留，不做简繁转换。
 * 按站点相关性过滤后写入：
 *   data/generated/official.json
 *   host/data/generated/official.json
 *   data/version.json / host/data/version.json（同步哈希与 build）
 *
 * 用法：node tools/import-reference-official.mjs <参考项目 dict.json 路径>
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { UI_GENERIC_DENY, UI_MAXLEN } from './update/sources.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const refPath = process.argv[2];
if (!refPath || !fs.existsSync(refPath)) {
  console.error('用法：node tools/import-reference-official.mjs <参考项目 data/dict.json 路径>');
  process.exit(1);
}
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const write = (rel, obj) => {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8');
};
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const ref = read(refPath);

// 站点文案全集：用于只保留站点真正会显示的官方词条，避免把整款游戏的对话都塞进插件。
const ui = read(path.join(root, 'data/ui.json'));
const terms = read(path.join(root, 'data/terms.json'));
const corpus = read(path.join(root, 'tools/update/corpus.json'));
const haystack = [
  ...Object.keys(ui.labels || {}),
  ...Object.keys(ui.descriptions || {}),
  ...Object.values(corpus.routes || {}).flat(),
  ...Object.keys(terms.exact || {}),
  ...Object.keys(terms.phrases || {}),
].join(' \n ').toLowerCase();

const labels = {};
for (const [en, zh] of Object.entries(ref.uiAuto || {})) {
  const key = norm(en).toLowerCase();
  if (!key || key.length > UI_MAXLEN || UI_GENERIC_DENY.has(key)) continue;
  labels[key] = norm(zh);
}

const exact = {};
for (const [en, zh] of Object.entries(ref.names || {})) {
  const key = norm(en);
  if (!key || !zh) continue;
  exact[key] = norm(zh);
}

// 长描述与多词短语只收站点文案里出现的，控制体积和误伤风险。
const descriptions = {};
for (const [en, zh] of Object.entries(ref.descriptions || {})) {
  const key = norm(en);
  if (!key || key.length < 12 || !key.includes(' ')) continue;
  if (!haystack.includes(key.toLowerCase())) continue;
  descriptions[key] = norm(zh);
}
const phrases = {};
for (const [en, zh] of Object.entries(ref.names || {})) {
  const key = norm(en);
  if (!key.includes(' ') || key.length < 5) continue;
  if (!haystack.includes(key.toLowerCase())) continue;
  phrases[key.toLowerCase()] = norm(zh);
}

const official = {
  _meta: {
    patch: process.env.PATCH || 'reference-0.5.5.10',
    generatedAt: new Date().toISOString(),
    source: 'pathofexile-dat official EN + zh-TW (via poe-ninja-pob-zh data/dict.json), zh-TW preserved as-is',
    counts: {
      labels: Object.keys(labels).length,
      descriptions: Object.keys(descriptions).length,
      exact: Object.keys(exact).length,
      phrases: Object.keys(phrases).length,
    },
  },
  labels,
  descriptions,
  exact,
  phrases,
};

write('data/generated/official.json', official);
write('host/data/generated/official.json', official);

const files = {};
for (const rel of ['data/generated/official.json', 'data/generated/stats.json']) {
  const buf = fs.readFileSync(path.join(root, rel));
  files[rel] = { sha256: createHash('sha256').update(buf).digest('hex'), size: buf.length };
}
const build = Math.max(Date.now(), Number(read(path.join(root, 'data/version.json')).build || 0) + 1);
const manifest = {
  build,
  patch: official._meta.patch,
  generatedAt: official._meta.generatedAt,
  files,
};
write('data/version.json', manifest);
write('host/data/version.json', manifest);

console.log('已导入官方繁体词条（原样保留，未转简体）：' + JSON.stringify(official._meta.counts));
console.log('新 build = ' + build + '（data/ 与 host/ 已同步）');
