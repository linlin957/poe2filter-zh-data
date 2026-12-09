/**
 * run.mjs — 串联完整数据更新流程
 *
 *   node run.mjs                        全流程
 *   node run.mjs --skip-export          已有 tables/ 时只重建词条
 *   node run.mjs --skip-stats           跳过体积最大的 .csd 步骤
 *   node run.mjs --audit-only           只跑稽核
 *
 * 环境变量：POE2_PATCH / PATCH = 当前游戏版本
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const args = new Set(process.argv.slice(2));

function run(file, extraArgs = []) {
  const target = path.isAbsolute(file) ? file : path.join(here, file);
  console.log(`\n=== ${path.basename(file)} ${extraArgs.join(' ')} ===`);
  const r = spawnSync(process.execPath, [target, ...extraArgs], {
    cwd: here,
    stdio: 'inherit',
    env: process.env,
  });
  if (r.status !== 0) throw new Error(`${file} 失败（退出码 ${r.status}）`);
}

if (args.has('--audit-only')) {
  run('audit.mjs');
  run(path.join(root, 'tools', 'validate-update.mjs'));
} else {
  if (!args.has('--skip-export')) {
    run('gen-config.mjs', args.has('--all') ? ['--all', '--refresh-schema'] : []);
    console.log('\n=== pathofexile-dat export ===');
    const r = spawnSync(process.execPath, [
      path.join(here, 'node_modules', 'pathofexile-dat', 'dist', 'cli', 'run.js'),
    ], { cwd: here, stdio: 'inherit', env: process.env });
    if (r.status !== 0) throw new Error(`官方数据导出失败（退出码 ${r.status}）`);
  }
  run('build-official.mjs');
  if (!args.has('--skip-stats')) run('build-stats.mjs');
  run('build-manifest.mjs');
  run('audit.mjs');
  run(path.join(root, 'tools', 'validate-update.mjs'));
  console.log('\n全流程完成。检查 tools/update/reports/latest.json 后发布 data/version.json 与 data/generated/。');
}
