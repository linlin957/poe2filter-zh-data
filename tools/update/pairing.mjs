/**
 * pairing.mjs — EN / TW 导出表的配对策略（防静默错位）
 *
 * 问题背景：
 *   旧版所有脚本都用 Math.min(en.length, tw.length) 逐列对齐。GGG 曾送过
 *   「列数 / 顺序不同步」的译档：交错点之前的配对正确，之后整段静默错位，
 *   会把无关英文句配到完全不相干的中文（例如占位行配到风味文字）。
 *   因为产物仍是合法 JSON、数量也正常，这类错误不会在任何校验里暴露。
 *
 * 策略（与 poe-ninja-pob-zh 的 pairRows 一致，已在其生产环境验证）：
 *   1. 两边 Id 都「可用」（每行非空字符串且互不重复）→ 用 Id join。
 *      对插入 / 删除 / 重排免疫；EN 有而 TW 无 = 新内容尚未翻译，跳过。
 *   2. Id 不可用（schema 有 Id 但数据全空 / 重复，ActiveSkills 就踩过
 *      「全对到 undefined」），则只有列数完全相同才安全逐列对齐。
 *   3. 列数不符 → pairs = null，调用方必须整表跳过并告警。
 *      绝不用 Math.min 硬拼——这是本模块存在的唯一理由。
 *
 * 用法：
 *   import { pairRows } from './pairing.mjs';
 *   const { pairs, mode } = pairRows(en, tw);
 *   if (!pairs) { console.warn(`${table}: ${mode}`); continue; }
 *   for (const [enRow, twRow] of pairs) { ... }
 *
 * 本文件被 import 时无副作用；直接 `node pairing.mjs` 运行内置自测。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Id 列是否可信：每行都是非空字符串且互不重复。 */
export function idUsable(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return false;
  const seen = new Set();
  for (const row of rows) {
    const id = row && row.Id;
    if (typeof id !== 'string' || !id) return false; // 任一行缺 Id → 整表不可用
    if (seen.has(id)) return false;                  // Id 重复 → 不可用
    seen.add(id);
  }
  return true;
}

/**
 * 决定 EN / TW 两表如何配对。
 * @returns {{pairs: Array<[object, object]>|null, mode: string}}
 *          pairs 为 null 表示不安全，调用方必须跳过整张表。
 */
export function pairRows(en, tw) {
  if (!Array.isArray(en) || !Array.isArray(tw)) {
    return { pairs: null, mode: '⚠️ 非法输入（非数组）→ 跳过' };
  }
  if (en.length === 0 || tw.length === 0) {
    return { pairs: null, mode: `⚠️ 空表 EN=${en.length} TW=${tw.length} → 跳过（导出异常）` };
  }
  if (idUsable(en) && idUsable(tw)) {
    const twById = new Map(tw.map((row) => [row.Id, row]));
    const pairs = [];
    for (const enRow of en) {
      const twRow = twById.get(enRow.Id);
      if (twRow) pairs.push([enRow, twRow]);
    }
    return { pairs, mode: `Id join ${pairs.length}/${en.length}` };
  }
  if (en.length !== tw.length) {
    return {
      pairs: null,
      mode: `⚠️ 列数不符 EN=${en.length} TW=${tw.length} 且 Id 不可用 → 跳过（逐列 join 不安全）`,
    };
  }
  return { pairs: en.map((row, i) => [row, tw[i]]), mode: `列序对齐 ${en.length}（Id 不可用，列数一致）` };
}

/** 直接执行时跑内置自测；被 import 时不产生任何输出。 */
const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

function selfTest() {
  let pass = 0;
  let fail = 0;
  const check = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`  PASS ${name}`); }
    else { fail++; console.error(`  FAIL ${name} ${detail}`); }
  };

  // 1. Id join：TW 插入行 + 重排后仍能正确配对。
  {
    const en = [{ Id: 'a', v: 'A' }, { Id: 'b', v: 'B' }, { Id: 'c', v: 'C' }];
    const tw = [{ Id: 'c', v: '丙' }, { Id: 'x', v: '多' }, { Id: 'a', v: '甲' }, { Id: 'b', v: '乙' }];
    const { pairs, mode } = pairRows(en, tw);
    const got = pairs.map(([e, z]) => `${e.v}=${z.v}`).join(',');
    check('Id join 抗插入与重排', got === 'A=甲,B=乙,C=丙', `got ${got} / ${mode}`);
  }

  // 2. Id 不可用（全空）且列数一致 → 列序对齐。
  {
    const en = [{ Id: '', v: 'A' }, { Id: '', v: 'B' }];
    const tw = [{ Id: '', v: '甲' }, { Id: '', v: '乙' }];
    const { pairs, mode } = pairRows(en, tw);
    check('Id 全空时退化为列序对齐', pairs && pairs.length === 2 && mode.includes('列序对齐'), mode);
  }

  // 3. 核心场景：Id 不可用且列数不符 → 必须拒绝，绝不 Math.min 硬拼。
  {
    const en = [{ Id: '', v: 'A' }, { Id: '', v: 'B' }, { Id: '', v: 'C' }];
    const tw = [{ Id: '', v: '甲' }];
    const { pairs, mode } = pairRows(en, tw);
    check('列数不符时整表拒绝', pairs === null && mode.includes('列数不符'), mode);
  }

  // 4. 一侧 Id 可用、另一侧不可用 → 同样按列数判断。
  {
    const en = [{ Id: 'a' }, { Id: 'b' }];
    const tw = [{ Id: '' }, { Id: '' }, { Id: '' }];
    const { pairs } = pairRows(en, tw);
    check('单侧 Id 可用仍拒绝列数不符', pairs === null);
  }

  // 5. Id 重复 → 不可用。
  {
    const rows = [{ Id: 'a' }, { Id: 'a' }];
    check('Id 重复判定为不可用', idUsable(rows) === false);
  }

  // 6. 空表 / 非法输入 → 安全拒绝。
  {
    check('空表拒绝', pairRows([], []).pairs === null);
    check('null 输入拒绝', pairRows(null, null).pairs === null);
  }

  // 7. 回归真实场景：EN 有 3 行、TW 少 1 行但 Id 可用 → 只配 2 对，不硬凑。
  {
    const en = [{ Id: 'a' }, { Id: 'b' }, { Id: 'c' }];
    const tw = [{ Id: 'a' }, { Id: 'b' }];
    const { pairs, mode } = pairRows(en, tw);
    check('Id join 缺失译文不硬凑', pairs.length === 2 && mode.includes('2/3'), mode);
  }

  console.log(`\npairing 自测：${pass} PASS / ${fail} FAIL`);
  if (fail) process.exitCode = 1;
}

if (isMain) selfTest();
