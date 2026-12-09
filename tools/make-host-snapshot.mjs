/**
 * make-host-snapshot.mjs — 生成可直接托管的 host/ 文件夹
 *
 * 用途：在还没有跑过官方数据导出管线时，用当前内置词条做一版“基线”托管，
 * 让扩展的自动更新功能先能跑通。以后跑完 tools/update/run.mjs，
 * 把 data/generated/ 和 data/version.json 复制到 host/ 下覆盖即可。
 *
 * 用法：node tools/make-host-snapshot.mjs
 * 输出：host/data/version.json
 *       host/data/generated/official.json
 *       host/data/generated/stats.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
const write = (rel, obj) => {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8');
};

const ui = read('data/ui.json');
const terms = read('data/terms.json');
const keep = read('data/keep-english.json');

const official = {
  _meta: {
    patch: process.env.PATCH || process.env.POE2_PATCH || 'baseline',
    generatedAt: new Date().toISOString(),
    source: 'local bundled dictionaries (baseline snapshot)',
    counts: {
      labels: Object.keys({ ...(ui.labels || {}), ...(ui.descriptions || {}) }).length,
      exact: Object.keys(terms.exact || {}).length,
      phrases: Object.keys(terms.phrases || {}).length,
    },
  },
  labels: { ...(ui.labels || {}), ...(ui.descriptions || {}) },
  descriptions: {},
  exact: { ...(terms.exact || {}) },
  phrases: { ...(terms.phrases || {}) },
};

const stats = {
  _meta: {
    patch: official._meta.patch,
    generatedAt: official._meta.generatedAt,
    source: 'baseline (no .csd templates yet)',
  },
  count: 0,
  buckets: 0,
  templates: {},
  textTemplates: [],
};

const relOfficial = 'host/data/generated/official.json';
const relStats = 'host/data/generated/stats.json';
write(relOfficial, official);
write(relStats, stats);

const files = {};
for (const rel of [relOfficial, relStats]) {
  const buf = fs.readFileSync(path.join(root, rel));
  files[rel.replace(/^host\//, '')] = {
    sha256: createHash('sha256').update(buf).digest('hex'),
    size: buf.length,
  };
}

const manifestPath = path.join(root, 'host/data/version.json');
const previous = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;
const build = previous ? Math.max(Date.now(), Number(previous.build || 0) + 1) : Date.now();
write('host/data/version.json', {
  build,
  patch: official._meta.patch,
  generatedAt: official._meta.generatedAt,
  files,
});

console.log('已生成可托管的 host/ 文件夹：');
console.log('  host/data/version.json');
console.log('  host/data/generated/official.json');
console.log('  host/data/generated/stats.json');
console.log('当前基线 build = ' + build);
console.log('\n下一步：把 host 文件夹上传到静态托管，然后把访问地址填进 data/update-config.json 的 baseUrl。');
console.log('详细步骤见 docs/HOSTING-STEP-BY-STEP.md');
