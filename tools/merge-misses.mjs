/**
 * 把页面导出的未翻译文本合并进 user-overrides.json（译文留空，等你填写）。
 * 用法：node tools/merge-misses.mjs misses.json
 *
 * misses.json 可以是字符串数组，也可以是 { "misses": [...] }。
 * 页面上 Alt+点击右下角「中 / EN」按钮即可导出。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const input = process.argv[2];
if (!input) {
  console.error('用法：node tools/merge-misses.mjs misses.json');
  process.exit(1);
}

let parsed;
try {
  parsed = JSON.parse(fs.readFileSync(path.resolve(input), 'utf8'));
} catch (e) {
  console.error('读取 misses.json 失败:', e.message);
  process.exit(1);
}
const list = Array.isArray(parsed) ? parsed : parsed.misses;
if (!Array.isArray(list)) {
  console.error('misses.json 必须是字符串数组或 { "misses": [...] }');
  process.exit(1);
}

const target = path.join(root, 'data', 'user-overrides.json');
const overrides = JSON.parse(fs.readFileSync(target, 'utf8'));
overrides.labels = overrides.labels || {};

let added = 0;
for (const s of list) {
  if (typeof s !== 'string' || !s.trim()) continue;
  const key = s.trim();
  if (key in overrides.labels) continue;
  overrides.labels[key] = '';
  added++;
}

fs.writeFileSync(target, JSON.stringify(overrides, null, 2) + '\n', 'utf8');
console.log('已合并 ' + added + ' 条到 data/user-overrides.json，请填写译文后刷新页面。');
