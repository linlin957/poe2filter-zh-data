/**
 * build-manifest.mjs — 生成扩展端检查更新用的版本清单
 *
 * 输出 data/version.json：
 *   { build, patch, generatedAt, files: { "data/generated/official.json": { sha256, size } } }
 *
 * build 必须是单调递增的整数（用 epoch 毫秒），扩展端据此做单调保护。
 * 只有内容真的变化时才应发布新清单，避免无意义下载。
 */
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..');
const OUT = path.join(ROOT, 'data', 'version.json');
const FILES = [
  'data/generated/official.json',
  'data/generated/stats.json',
];

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

const previous = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null;
const files = {};
for (const rel of FILES) {
  const abs = path.join(ROOT, rel);
  if (!existsSync(abs)) {
    console.warn(`跳过 ${rel}：文件不存在`);
    continue;
  }
  files[rel] = { sha256: sha256(abs), size: statSync(abs).size };
}

// 内容没变则沿用旧 build，方便 CI 判断是否需要发布。
const unchanged = previous && JSON.stringify(previous.files) === JSON.stringify(files);
const build = unchanged && previous.build
  ? previous.build
  : Math.max(Date.now(), Number(previous?.build || 0) + 1);

const manifest = {
  build,
  patch: process.env.PATCH || process.env.POE2_PATCH || previous?.patch || '',
  generatedAt: new Date().toISOString(),
  files,
};

writeFileSync(OUT, JSON.stringify(manifest, null, 2), 'utf8');
console.log(`版本清单：build=${build}${unchanged ? '（内容未变）' : '（内容已变）'} → ${path.relative(ROOT, OUT)}`);
