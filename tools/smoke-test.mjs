/**
 * 无浏览器冒烟测试：node tools/smoke-test.mjs
 * 用最小 stub 载入 content/translator.js，检查词条索引与翻译结果。
 * 输出语言：繁体中文（国际服 zh-TW）。
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = {};
const fileMap = {
  ui: 'ui.json',
  terms: 'terms.json',
  patterns: 'patterns.json',
  keep: 'keep-english.json',
  user: 'user-overrides.json',
};
for (const [key, file] of Object.entries(fileMap)) {
  data[key] = JSON.parse(fs.readFileSync(path.join(root, 'data', file), 'utf8'));
}

const noop = () => {};
const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  navigator: {},
  fetch: async () => ({ ok: true, json: async () => ({}) }),
  MutationObserver: class { observe() {} disconnect() {} },
  document: { readyState: 'loading', addEventListener: noop, body: null },
  chrome: {
    runtime: {
      getURL: (p) => p,
      onMessage: { addListener: noop },
    },
    storage: {
      onChanged: { addListener: noop },
      local: { get: (_k, cb) => cb({}), set: noop },
    },
  },
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'content', 'translator.js'), 'utf8'), sandbox, {
  filename: 'translator.js',
});

const debug = sandbox.__p2fDebug;
if (!debug) throw new Error('调试入口未注入');
debug.buildIndexes(data);
const t = debug.translate;

const cases = [
  ['Campaign', '劇情模式'],
  ['Select where you are at in the game', '選擇你當前的遊戲進度'],
  ['Level 80', '等級 80'],
  ['14 active rules', '14 條啟用規則'],
  ['Area Level 20', '區域等級 20'],
  ['Lvl 15: Lesser, Medium', '等級 15：低級, 中級'],
  ['From Area Level 21: hide < 5 & highlight > 100', '從區域等級 21 起：hide < 5 & highlight > 100'],
  // 官方术语裁决后采用官方繁体：Heavy Belt → 重革腰帶，Utility Belt → 實用腰帶。
  ['Favourite: Heavy Belt, Utility Belt, Irradiated Tablet', '偏好：重革腰帶, 實用腰帶, 輻照碑牌'],
  ['< Previous', '‹ 上一步'],
  ['Dismiss All(1/12)', '全部關閉（1/12）'],
  ['poe2filter.com', null],
];

let failed = 0;
for (const [input, expected] of cases) {
  const actual = t(input);
  const ok = actual === expected;
  if (!ok) failed++;
  console.log((ok ? '✓' : '✗') + ' ' + input + ' → ' + JSON.stringify(actual) + (ok ? '' : ' （期望 ' + JSON.stringify(expected) + '）'));
}
console.log('\n' + (cases.length - failed) + '/' + cases.length + ' 通過');
process.exitCode = failed ? 1 : 0;
