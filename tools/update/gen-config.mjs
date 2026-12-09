/**
 * gen-config.mjs — 按 schema 动态生成 pathofexile-dat 的 config.json
 *
 * - 表清单来自 sources.mjs（单一事实来源），不写死在本地与 CI 两处。
 * - 每张表的 string 列从 schema 动态推导 → 游戏新增字段自动纳入。
 * - 只用当前 patch bundle 实际存在的表，过滤 schema 幽灵表。
 * - 不使用 schema 的 localized 标记筛选（有假阴性），改用导出后的 EN/TW 逐列比对。
 *
 * 用法：
 *   PATCH=<版本> node gen-config.mjs
 *   PATCH=<版本> node gen-config.mjs --all --refresh-schema   # 稽核模式：导出全部表
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allTableNames, SPECIAL_TABLES } from './sources.mjs';
import { listDatTables } from './list-tables.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.join(here, 'schema.json');
const configPath = path.join(here, 'config.json');
const FALLBACK_PATCH = '0.5.5.10';
const ALL = process.argv.includes('--all');
const REFRESH = process.argv.includes('--refresh-schema') || ALL;

async function schemaUrl() {
  try {
    const mod = await import('pathofexile-dat-schema');
    return mod.SCHEMA_URL;
  } catch {
    return 'https://raw.githubusercontent.com/brather1ng/RePoE/master/dat-schema/schema.json';
  }
}

async function loadSchema() {
  if (!REFRESH && existsSync(schemaPath)) {
    return JSON.parse(readFileSync(schemaPath, 'utf8'));
  }
  const url = await schemaUrl();
  console.log(`下载 schema：${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`schema 下载失败 HTTP ${res.status}`);
  const json = await res.json();
  writeFileSync(schemaPath, JSON.stringify(json), 'utf8');
  return json;
}

const VERSION_API = 'https://poe-versions.obsoleet.org';

/**
 * 自动探测 PoE2 当前 CDN 版本。
 * 注意：该服务同时返回 poe(PoE1, 3.x) 与 poe2(0.x/4.x)，只能取 poe2；
 * 用 PoE1 版本会走错 CDN，导出另一个游戏的数据并让构建失败。
 */
async function resolvePatch() {
  if (process.env.PATCH) return process.env.PATCH;
  if (process.env.POE2_PATCH) return process.env.POE2_PATCH;
  try {
    const res = await fetch(VERSION_API, { signal: AbortSignal.timeout(12000), cache: 'no-store' });
    if (res.ok) {
      const json = await res.json();
      const patch = String(json.poe2 || '').trim();
      if (/^\d+(?:\.\d+){2,5}$/.test(patch) && Number(patch.split('.')[0]) !== 3) {
        console.log(`自动探测 PoE2 patch：${patch}（${VERSION_API}）`);
        return patch;
      }
    }
  } catch (err) {
    console.warn(`PoE2 patch 探测失败，改用本地配置：${err && err.message || err}`);
  }
  if (existsSync(configPath)) {
    try {
      const c = JSON.parse(readFileSync(configPath, 'utf8'));
      if (c.patch) return c.patch;
    } catch { /* ignore */ }
  }
  return FALLBACK_PATCH;
}

const patch = await resolvePatch();
const schema = await loadSchema();
const byName = new Map(schema.tables.map((t) => [t.name, t]));

const loaders = await import('./node_modules/pathofexile-dat/dist/cli/bundle-loaders.js');
const cdn = await loaders.CdnBundleLoader.create(path.join(here, '.cache'), patch);
const existing = await listDatTables(cdn);

function columnsOf(schemaTable) {
  const cols = [];
  for (const c of schemaTable.columns) {
    if (!c.name || c.array) continue;
    if (c.type === 'string') cols.push(c.name);
  }
  for (const forced of SPECIAL_TABLES[schemaTable.name] || []) {
    if (schemaTable.columns.some((c) => c.name === forced) && !cols.includes(forced)) cols.push(forced);
  }
  return cols;
}

const wanted = ALL
  ? schema.tables.filter((t) => t.validFor & 2).map((t) => t.name)
  : allTableNames();

const tables = [];
let colCount = 0;
let skippedGhost = 0;
const missing = [];
for (const name of [...new Set(wanted)].sort((a, b) => a.localeCompare(b))) {
  const st = byName.get(name);
  if (!st) { missing.push(name); continue; }
  if (!existing.has(name.toLowerCase())) { skippedGhost++; continue; }
  const cols = columnsOf(st);
  if (!cols.length) continue;
  tables.push({ name, columns: cols });
  colCount += cols.length;
}

const config = { patch, translations: ['English', 'Traditional Chinese'], tables };
writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
console.log(
  `gen-config[${ALL ? 'ALL' : 'relevance'}]：patch=${patch} → ${tables.length} 表 / ${colCount} 个 string 列` +
  `（跳过 ${skippedGhost} 个 bundle 不存在的表）→ config.json`
);
if (missing.length) console.warn(`⚠️ sources.mjs 列了但 schema 没有的表（可能改名）：${missing.join(', ')}`);
