/**
 * import-reference-stats.mjs — 导入参考项目的官方词缀模板（stat_descriptions .csd）
 *
 * 国际服繁体用户：官方 zh-TW 模板原样保留，不做简繁转换。
 * 用法：node tools/import-reference-stats.mjs <参考项目 data/stat-templates.json 路径>
 * 输出：data/generated/stats.json 与 host/ 同名文件，并刷新 version.json 哈希与 build。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const refPath = process.argv[2];
if (!refPath || !fs.existsSync(refPath)) {
  console.error('用法：node tools/import-reference-stats.mjs <参考项目 stat-templates.json 路径>');
  process.exit(1);
}
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const write = (rel, obj) => {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8');
};
const NUM = '\\(?[+-]?\\d+(?:[.,]\\d+)*(?:\\s*-\\s*[+-]?\\d+(?:[.,]\\d+)*)?\\)?';
const bucketize = (en) => en.replace(/\{\d+\}/g, '{}').replace(new RegExp(NUM, 'g'), '{}');
const ph = (s) => new Set(s.match(/\{\d+\}/g) || []);
const parity = (en, zh) => {
  const a = ph(en), b = ph(zh);
  if (a.size !== b.size) return false;
  return [...b].every((x) => a.has(x));
};

const ref = read(refPath);
const templates = {};
let count = 0, dropped = 0;
for (const arr of Object.values(ref.templates || {})) {
  for (const item of arr || []) {
    if (!item?.en || !item?.zh) continue;
    const zh = String(item.zh).replace(/\s+/g, ' ').trim();
    if (!parity(item.en, zh)) { dropped++; continue; }
    const key = bucketize(item.en);
    if (!templates[key]) templates[key] = [];
    if (!templates[key].some((x) => x.en === item.en)) {
      templates[key].push({ en: item.en, zh });
      count++;
    }
  }
}
const textTemplates = [];
for (const t of ref.textTemplates || []) {
  if (!t?.en || !t?.zh) continue;
  const zh = String(t.zh).replace(/\s+/g, ' ').trim();
  if (!parity(t.en, zh)) { dropped++; continue; }
  textTemplates.push({ en: t.en, zh, text: t.text || [] });
}

const stats = {
  _meta: {
    patch: process.env.PATCH || 'reference-0.5.5.10',
    generatedAt: new Date().toISOString(),
    source: 'PoE2 stat_descriptions .csd via poe-ninja-pob-zh, zh-TW preserved as-is',
  },
  count,
  buckets: Object.keys(templates).length,
  templates,
  textTemplates,
};
write('data/generated/stats.json', stats);
write('host/data/generated/stats.json', stats);

const files = {};
for (const rel of ['data/generated/official.json', 'data/generated/stats.json']) {
  const buf = fs.readFileSync(path.join(root, rel));
  files[rel] = { sha256: createHash('sha256').update(buf).digest('hex'), size: buf.length };
}
const build = Math.max(Date.now(), Number(read(path.join(root, 'data/version.json')).build || 0) + 1);
const manifest = { build, patch: stats._meta.patch, generatedAt: stats._meta.generatedAt, files };
write('data/version.json', manifest);
write('host/data/version.json', manifest);

console.log(`已导入 ${count} 条官方繁体词缀模板 / ${textTemplates.length} 条文字占位符模板（丢弃 ${dropped} 条占位符不一致）`);
console.log('新 build = ' + build + '（data/ 与 host/ 已同步）');
