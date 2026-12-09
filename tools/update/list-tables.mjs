/**
 * list-tables.mjs — 列出当前 patch 的 bundle 里实际存在的 .datc64 表。
 * schema 会列出某些版本不存在的「幽灵表」，pathofexile-dat 遇到缺档会整个中止，
 * 因此生成 config 前必须先按 bundle 实际内容过滤。
 */
import path from 'node:path';

async function dat() {
  return {
    loaders: await import('./node_modules/pathofexile-dat/dist/cli/bundle-loaders.js'),
    index: await import('./node_modules/pathofexile-dat/dist/bundles/index-bundle.js'),
    paths: await import('./node_modules/pathofexile-dat/dist/bundles/index-paths.js'),
    bundle: await import('./node_modules/pathofexile-dat/dist/bundles/bundle.js'),
  };
}

export async function listDatTables(cdn) {
  const { index, paths, bundle } = await dat();
  const indexBin = await cdn.fetchFile('_.index.bin');
  const ib = new Uint8Array(bundle.decompressedBundleSize(indexBin));
  bundle.decompressSliceInBundle(indexBin, 0, ib);
  const idx = index.readIndexBundle(ib);
  const pr = new Uint8Array(bundle.decompressedBundleSize(idx.pathRepsBundle));
  bundle.decompressSliceInBundle(idx.pathRepsBundle, 0, pr);

  const names = new Set();
  const visit = (dir) => {
    let content;
    try { content = paths.getDirContent(dir, pr, idx.dirsInfo); } catch { return; }
    for (const f of content.files || []) {
      const m = String(f).match(/([^/]+)\.datc64$/i);
      if (m) names.add(m[1]);
    }
    for (const d of content.dirs || []) visit(d);
  };
  visit('data');
  return names;
}

if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1]).replace(/\\/g, '/')}`) {
  const patch = process.env.POE2_PATCH || process.env.PATCH || '';
  if (!patch) throw new Error('请先设置 POE2_PATCH=<版本>');
  const { loaders } = await dat();
  const cdn = await loaders.CdnBundleLoader.create(path.join(process.cwd(), '.cache'), patch);
  const names = await listDatTables(cdn);
  console.log(`当前 patch 实际存在的 .datc64 表：${names.size}`);
  console.log([...names].sort().join('\n'));
}
