// The Open Wearables React Native SDK is installed straight from GitHub (it is not on npm yet), and the
// GitHub copy has no compiled build/ folder. This compiles its TypeScript after every npm install,
// locally and on the Expo build servers, so Metro and the config plugin can load it.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'node_modules', 'open-wearables');
const src = path.join(root, 'src');
const out = path.join(root, 'build');
if (!fs.existsSync(src)) { console.log('open-wearables: not installed, skipping'); process.exit(0); }
if (fs.existsSync(path.join(out, 'index.js')) && fs.existsSync(path.join(out, 'plugin', 'withOpenWearables.js'))) { console.log('open-wearables: already built'); process.exit(0); }

const ts = require('typescript');
let n = 0;
(function walk(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { walk(p); continue; }
    if (!/\.tsx?$/.test(f.name) || /\.d\.ts$/.test(f.name) || /\.test\./.test(f.name)) continue;
    const code = fs.readFileSync(p, 'utf8');
    const r = ts.transpileModule(code, { fileName: p, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.React } });
    const dest = path.join(out, path.relative(src, p)).replace(/\.tsx?$/, '.js');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, r.outputText);
    n++;
  }
})(src);
console.log(`open-wearables: compiled ${n} files to build/`);
