/**
 * apply-official-comparison.mjs — 把裁决通过的官方译法写入用户覆盖层
 *
 * 先用 compare-official.mjs 生成报告，再选择：
 *   node tools/apply-official-comparison.mjs --recommended   # 应用内置的保守推荐集
 *   node tools/apply-official-comparison.mjs --all           # 应用全部不一致项
 *   node tools/apply-official-comparison.mjs --en "Waystone,Vaal Orb"  # 指定词条
 *
 * 写入目标是 data/user-overrides.json（最高优先级），不改动人工主词条，随时可删回退。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
const reportPath = 'tools/update/reports/official-comparison.json';
if (!fs.existsSync(path.join(root, reportPath))) {
  console.error('请先运行：node tools/compare-official.mjs <参考项目 dict.json 路径>');
  process.exit(1);
}
const report = read(reportPath);
const args = process.argv.slice(2);

// 保守推荐：官方术语明确，或简转繁会误伤用词的条目（国际服繁体）。
const RECOMMENDED = new Set([
  // 简转繁误伤：大陆用词/「里→裡」等，繁体环境应采用官方写法
  'Loading...', 'Verisium', 'Path of Exile 2',
  'Vaal Orb', 'Regal Orb', 'Greater Regal Orb', 'Perfect Regal Orb',
  'Greater Exalted Orb', 'Greater Chaos Orb', 'Regal Shard',
  'Transmutation Shard', 'Chance Shard', 'Silver Charm', 'Golden Charm',
  'Stone Charm', 'Cold Damage', 'Cast Speed', 'Corrupted', 'Vaal',
  'Delirium', 'Trial of the Sekhemas', 'Hidden Items', 'Heavy Belt',
  'Utility Belt', 'Caster Weapons',
]);

let selected;
if (args.includes('--all')) selected = report.inconsistent;
else if (args.includes('--recommended')) selected = report.inconsistent.filter((x) => RECOMMENDED.has(x.en));
else {
  const i = args.indexOf('--en');
  const list = (i >= 0 ? args[i + 1] || '' : '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!list.length) {
    console.error('请指定 --recommended / --all / --en "英文词条1,英文词条2"');
    process.exit(1);
  }
  selected = report.inconsistent.filter((x) => list.includes(x.en));
}

if (!selected.length) {
  console.log('没有匹配的条目，未做修改。');
  process.exit(0);
}

const target = 'data/user-overrides.json';
const backup = `data/user-overrides.backup-${Date.now()}.json`;
fs.copyFileSync(path.join(root, target), path.join(root, backup));
const overrides = read(target);
overrides.labels = overrides.labels || {};
overrides.terms = overrides.terms || {};
overrides.phrases = overrides.phrases || {};

const bucket = (source) => source === 'ui.labels' || source === 'ui.descriptions'
  ? overrides.labels
  : source === 'terms.phrases' ? overrides.phrases : overrides.terms;

for (const item of selected) {
  bucket(item.source)[item.en] = item.official;
}

fs.writeFileSync(path.join(root, target), JSON.stringify(overrides, null, 2), 'utf8');
console.log(`已写入 ${selected.length} 条官方译法到 ${target}`);
console.log(`备份：${backup}`);
console.log('重载扩展或刷新页面即可生效；想回退就删掉对应条目或恢复备份。');
for (const item of selected) console.log(`  ${item.en}: ${item.ours} → ${item.official}`);
