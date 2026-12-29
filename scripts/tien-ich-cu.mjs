// Sinh bản tiện ích cho GNOME 42 từ mã trong ubuntu/tien-ich. GNOME dưới 45 chưa hiểu import/export, chỉ có cách nạp cũ.
// Chạy: node scripts/tien-ich-cu.mjs <thư mục tiện ích> <thư mục ra>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RULES = [
  [/^import (\w+) from 'gi:\/\/(\w+)';$/gm, 'const $1 = imports.gi.$2;'],
  [/^import \{ Extension \} from .*\n/gm, ''],
  [/^import \* as (\w+) from 'resource:\/\/\/org\/gnome\/shell\/(.+)\.js';$/gm, (_, name, path) => `const ${name} = imports.${path.replaceAll('/', '.')};`],
  [/^import (\{.+\}) from 'resource:\/\/\/org\/gnome\/shell\/(.+)\.js';$/gm, (_, names, path) => `const ${names} = imports.${path.replaceAll('/', '.')};`],
  [/^export default class (\w+) extends Extension \{$/gm, 'function init(meta) { return new $1(meta); }\n\nclass $1 {\n  constructor(meta) { this.uuid = meta.uuid; }\n'],
  [/^export (?=const |function |class )/gm, ''],
];

export function oldStyle(source) {
  const out = RULES.reduce((s, [from, to]) => s.replace(from, to), source);
  const left = /^\s*(import|export)\b(?!s).*$/m.exec(out);
  if (left) throw new Error(`Chưa biết đổi dòng này sang kiểu cũ: ${left[0]}`);
  if (!/^function init\(/m.test(out)) throw new Error('Không thấy lớp chính của tiện ích.');
  return out;
}

if (process.argv[1] === import.meta.filename) {
  const [from, to] = process.argv.slice(2);
  mkdirSync(to, { recursive: true });
  writeFileSync(join(to, 'extension.js'), oldStyle(readFileSync(join(from, 'extension.js'), 'utf8')));
  const meta = JSON.parse(readFileSync(join(from, 'metadata.json'), 'utf8'));
  writeFileSync(join(to, 'metadata.json'), `${JSON.stringify({ ...meta, 'shell-version': ['42'] }, null, 2)}\n`);
}
