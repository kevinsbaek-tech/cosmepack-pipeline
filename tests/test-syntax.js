/* 문법 검사 — index.html 의 화면 코드가 깨지지 않았는지 본다.
 *
 *  이 프로그램은 브라우저에서 Babel 이 그 자리에서 번역해 돌린다. 문법이 깨지면 화면이
 *  통째로 하얗게 뜬다. 그래서 올리기 전에 한 번 읽혀 본다.
 *
 *  ⚠️ esbuild 가 없는 환경에서는 건너뛴다 (없다고 통과로 보고하지 않고 '건너뜀' 이라고 적는다).
 */
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "index.html");
const html = fs.readFileSync(SRC, "utf8");

const blocks = [];
const re = /<script\b[^>]*type=["']text\/babel["'][^>]*>([\s\S]*?)<\/script>/g;
let m;
while ((m = re.exec(html))) blocks.push(m[1]);

if (!blocks.length) {
  console.log("문법 검사 — text/babel 스크립트를 찾지 못했다");
  process.exit(1);
}

let esbuild;
try {
  esbuild = require("esbuild");
} catch (e) {
  try { esbuild = require("/opt/npm-tools/node_modules/esbuild"); } catch (e2) { esbuild = null; }
}

if (!esbuild) {
  console.log(`문법 검사 — 건너뜀 (esbuild 없음). 스크립트 ${blocks.length}개, ${html.length}바이트`);
  process.exit(0);
}

let bad = 0;
blocks.forEach((code, i) => {
  try {
    esbuild.transformSync(code, { loader: "jsx", format: "esm" });
  } catch (err) {
    bad++;
    console.log(`\n스크립트 #${i + 1} 문법 오류:`);
    for (const e of (err.errors || []).slice(0, 5)) {
      const loc = e.location || {};
      console.log(`  · ${loc.line}:${loc.column}  ${e.text}`);
      if (loc.lineText) console.log(`    ${loc.lineText.trim()}`);
    }
  }
});

console.log(`\n문법 검사 — 스크립트 ${blocks.length}개 / 오류 ${bad}개`);
console.log(bad ? "문제 있음" : "이상 없음");
process.exit(bad ? 1 : 0);
