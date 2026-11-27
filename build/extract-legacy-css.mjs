import fs from 'node:fs';

const src = fs.readFileSync('src/脚本/玩卡助手js版.js', 'utf8');

function extract(startMarker) {
  const start = src.indexOf(startMarker);
  if (start < 0) return null;
  const bodyStart = start + startMarker.length;
  // 结束标记：一个反引号 + 分号
  let i = bodyStart;
  let out = '';
  while (i < src.length) {
    if (src[i] === '\\') {
      out += src[i] + src[i + 1];
      i += 2;
      continue;
    }
    if (src[i] === '`' && src[i + 1] === ';') break;
    out += src[i];
    i++;
  }
  return out;
}

const css = extract('const css = `');
const html = extract('root.innerHTML = `');

fs.writeFileSync('/tmp/orig-css.css', css ?? '');
fs.writeFileSync('/tmp/orig-html.html', html ?? '');

console.log('css 长度:', css ? css.length : 'MISSING');
console.log('html 长度:', html ? html.length : 'MISSING');
if (html) console.log('html 前 200:', JSON.stringify(html.slice(0, 200)));