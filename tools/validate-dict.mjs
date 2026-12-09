/**
 * 词条自检：node tools/validate-dict.mjs
 * 检查 JSON 语法、同一对象内重复键、空译文、正则合法性与占位符数量。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data');
let errors = 0;
let warnings = 0;

function error(msg) { errors++; console.error('  ✗ ' + msg); }
function warn(msg) { warnings++; console.warn('  ! ' + msg); }

const files = fs.readdirSync(dataDir).filter((f) => f.endsWith('.json')).sort();

for (const file of files) {
  const full = path.join(dataDir, file);
  const text = fs.readFileSync(full, 'utf8');
  console.log('\n' + file);

  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    error('JSON 解析失败: ' + e.message);
    continue;
  }

  // 用大括号深度近似定位同一对象内的重复键
  const stack = [];
  const seen = new Map();
  let anon = 0;
  text.split(/\r?\n/).forEach((line, i) => {
    const t = line.trim();
    if (t === '{') { stack.push('[]' + (++anon)); return; }
    if (t.startsWith('}')) { if (stack.length) stack.pop(); return; }
    const m = line.match(/^\s*"((?:[^"\\]|\\.)*)"\s*:\s*(.*)$/);
    if (!m) return;
    const key = m[1];
    const parent = stack.length ? stack.join('/') : 'root';
    const id = parent + '|' + key;
    if (seen.has(id)) error('第 ' + (i + 1) + ' 行重复键 "' + key + '"（首次在第 ' + seen.get(id) + ' 行）');
    seen.set(id, i + 1);
    if (m[2].trimStart().startsWith('{')) stack.push(key);
  });

  for (const section of ['labels', 'descriptions', 'exact', 'phrases']) {
    const map = data[section];
    if (!map) continue;
    for (const [key, value] of Object.entries(map)) {
      if (key.startsWith('_')) continue;
      if (typeof value !== 'string') error(section + '.' + key + ' 的值必须是字符串');
      else if (!value.trim()) warn(section + '.' + key + ' 的译文为空（该文件将忽略此条）');
      else if (value.trim() === key.trim()) warn(section + '.' + key + ' 的译文与原文相同');
    }
  }

  if (data.rules) {
    data.rules.forEach((rule) => {
      if (!rule.re || !rule.zh) { error('模板缺少 re 或 zh: ' + JSON.stringify(rule)); return; }
      let re;
      try { re = new RegExp(rule.re, rule.flags || 'i'); }
      catch (e) { error('正则无效 [' + rule.id + ']: ' + e.message); return; }
      const hit = ''.match(new RegExp(rule.re + '|', rule.flags || 'i'));
      const groupCount = hit ? hit.length - 1 : 0;
      const maxRef = Math.max(0, ...Array.from(rule.zh.matchAll(/\$([1-9])/g)).map((m) => Number(m[1])));
      if (maxRef > groupCount) {
        error('模板 [' + rule.id + '] 引用了 $' + maxRef + '，但正则只有 ' + groupCount + ' 个捕获组');
      }
      if (rule.terms && !fs.existsSync(path.join(dataDir, 'terms.json'))) {
        warn('模板 [' + rule.id + '] 需要 terms.json');
      }
      void re;
    });
  }
}

console.log('\n========================================');
console.log('校验完成：' + files.length + ' 个文件，' + errors + ' 个错误，' + warnings + ' 个警告');
process.exitCode = errors ? 1 : 0;
