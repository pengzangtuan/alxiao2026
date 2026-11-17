/**
 * 构建后处理：用 esbuild 压缩 dist 下所有 .wxss
 * 背景：微信上传报 main package source size 2051KB 超过 2048KB 上限（errCode 80200）
 * 本脚本在 taro build 之后执行，对全部 wxss 做二次极限压缩，为主包/整包体积留出余量
 */
const fs = require('fs');
const path = require('path');

// 解析项目内 pnpm 隔离目录中的 esbuild（与 vite 构建同版本）
function loadEsbuild() {
  const pnpmDir = path.resolve(__dirname, '..', 'node_modules', '.pnpm');
  const dir = fs.readdirSync(pnpmDir).find((d) => d.startsWith('esbuild@'));
  if (dir) {
    return require(path.join(pnpmDir, dir, 'node_modules', 'esbuild', 'lib', 'main.js'));
  }
  return require('esbuild');
}

const esbuild = loadEsbuild();
const distRoot = path.resolve(__dirname, '..', process.env.OUTPUT_ROOT || 'dist');

function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const stat = fs.statSync(p);
    if (stat.isDirectory()) walk(p, out);
    else if (name.endsWith('.wxss')) out.push(p);
  }
  return out;
}

const files = walk(distRoot, []);
let before = 0;
let after = 0;
let changed = 0;
for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  before += Buffer.byteLength(src);
  try {
    const result = esbuild.transformSync(src, { loader: 'css', minify: true });
    // 保护：纯注释文件压缩后会变成 0 字节，微信开发者工具/上传编译读取空 wxss 会报 unexpected EOF，
    // 此时必须保留原内容（宁可多几字节也不能产生空文件）
    const minified = result.code;
    const next = minified.trim().length > 0 && minified.length < Buffer.byteLength(src) ? minified : src;
    after += Buffer.byteLength(next);
    if (next !== src) {
      fs.writeFileSync(file, next);
      changed += 1;
    }
  } catch (err) {
    // 压缩失败时保留原样，不阻断构建
    console.warn(`[minify-wxss] skip ${path.relative(distRoot, file)}: ${err.message}`);
    after += Buffer.byteLength(src);
  }
}
console.log(
  `[minify-wxss] ${files.length} files, ${changed} changed, ` +
    `${(before / 1024).toFixed(1)}KB -> ${(after / 1024).toFixed(1)}KB (saved ${((before - after) / 1024).toFixed(1)}KB)`
);
