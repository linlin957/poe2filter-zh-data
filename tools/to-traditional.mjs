/**
 * to-traditional.mjs — 一次性把人工词条的简体译文转成繁体（国际服 zh-TW）
 *
 * 只转换 JSON 的字符串值，键名（英文原文 / 字段名）保持不动。
 * 原文件备份到 backup/simplified-before-zhTW/，可随时回退。
 *
 * 用法：node tools/to-traditional.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toHant } from './update/zh-hant.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  'data/ui.json',
  'data/terms.json',
  'data/patterns.json',
  'data/keep-english.json',
  'data/user-overrides.json',
  'data/user-overrides.backup-1796796295807.json',
  'tools/update/corpus.json',
  'tools/update/reports/latest.json',
  'tools/update/reports/official-comparison.json',
];
const backupDir = path.join(root, 'backup', 'simplified-before-zhTW');
fs.mkdirSync(backupDir, { recursive: true });

let total = 0;
for (const rel of files) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) continue;
  const raw = fs.readFileSync(p, 'utf8');
  const obj = JSON.parse(raw);
  let changed = 0;
  const walk = (v) => {
    if (typeof v === 'string') {
      const out = toHant(v);
      if (out !== v) changed++;
      return out;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) v[k] = walk(v[k]);
      return v;
    }
    return v;
  };
  walk(obj);
  if (!changed) continue;
  const backup = path.join(backupDir, rel.replace(/[\\/]/g, '__'));
  fs.copyFileSync(p, backup);
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  console.log(`${rel}：${changed} 条字符串已转繁体（备份 ${path.relative(root, backup)}）`);
  total += changed;
}
console.log(`\n合计 ${total} 条。英文键名未改动。`);
