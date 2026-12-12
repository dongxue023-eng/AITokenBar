#!/usr/bin/env node
// 导出已安装来源的监听根目录，供 App 侧 FSEvents 建流。
// 隐私边界：只输出目录路径，不读任何日志内容，不发起网络请求。

import { pathToFileURL } from 'node:url';
import { isDir } from './lib.mjs';
import { createParsers } from './parsers/index.mjs';

export function watchRoots() {
  const roots = [];
  for (const p of createParsers()) {
    if (typeof p.watchPaths !== 'function') continue;

    let detected = false;
    try {
      detected = p.detect();
    } catch {
      detected = false;
    }
    if (!detected) continue;

    let paths = [];
    try {
      paths = p.watchPaths();
    } catch {
      paths = [];
    }
    const dirs = [...new Set((Array.isArray(paths) ? paths : []).filter(isDir))];
    if (dirs.length > 0) roots.push({ id: p.id, label: p.label, paths: dirs });
  }
  return roots;
}

function main() {
  const roots = watchRoots();
  const paths = [...new Set(roots.flatMap((r) => r.paths))].sort();
  process.stdout.write(JSON.stringify({ ok: true, roots, paths }) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
