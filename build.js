/* 화면 코드를 **미리 변환해** app.js 로 만든다.
 *
 *  왜 필요한가
 *    지금까지는 index.html 안에 JSX 를 그대로 넣어 두고, 접속할 때마다 브라우저가
 *    @babel/standalone 으로 22,000줄을 변환했다. 운영에서 재어 보니 파일이 도착한
 *    뒤 **첫 화면이 그려지기까지 28초**가 더 걸렸고, 그 사이에 하는 일은 변환뿐이었다.
 *    (자료 조회는 첫 화면이 그려진 뒤에 시작된다 — 둘은 별개 문제다)
 *
 *  무엇을 하는가
 *    src/app.jsx 를 esbuild 로 변환해 app.js 를 만든다. 브라우저는 변환된 코드를
 *    그냥 실행하기만 하면 되고, 변환 라이브러리(약 3MB)를 내려받을 필요도 없어진다.
 *
 *  ⚠️ app.js 는 **자동으로 만들어지는 파일**이다. 직접 고치지 말고 src/app.jsx 를 고친다.
 *     CI 가 "app.js 가 src/app.jsx 와 맞는지" 검사하므로 둘이 어긋난 채로는 병합되지 않는다.
 *
 *  돌리는 법:  node build.js          (확인만: node build.js --check)
 */
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = __dirname;
const SRC = path.join(ROOT, "src", "app.jsx");
const OUT = path.join(ROOT, "app.js");
const SHELL = path.join(ROOT, "index.html");

let esbuild;
try {
  esbuild = require("esbuild");
} catch (e) {
  try {
    esbuild = require("/opt/npm-tools/node_modules/esbuild");
  } catch (e2) {
    console.error("esbuild 를 찾지 못했습니다. npm install 후 다시 돌려 주세요.");
    process.exit(1);
  }
}

const source = fs.readFileSync(SRC, "utf8");

const result = esbuild.transformSync(source, {
  loader: "jsx",
  jsx: "transform",                 // React.createElement 로 바꾼다 (지금과 같은 방식)
  jsxFactory: "React.createElement",
  jsxFragment: "React.Fragment",
  target: ["es2019"],               // 중국에서 쓰는 조금 오래된 브라우저까지 고려
  format: "iife",                   // 전역을 더럽히지 않도록 한 덩어리로 감싼다
  minify: false,                    // 오류가 났을 때 줄 번호를 읽을 수 있게 그대로 둔다
  charset: "utf8",
  sourcemap: false,
});

const banner =
  "/* 이 파일은 build.js 가 src/app.jsx 로부터 자동으로 만든 것입니다.\n" +
  "   직접 고치지 마세요 — src/app.jsx 를 고치고 `node build.js` 를 돌리면 됩니다. */\n";
const code = banner + result.code;

/* 껍데기(index.html)의 주소 뒤에 내용 지문을 붙인다.
   같은 주소로 예전 app.js 가 브라우저에 남아 있어도, 지문이 바뀌면 새로 받아온다.
   (직원이 새로고침을 눌러야 최신 코드가 되는 일을 막는다) */
const stamp = crypto.createHash("sha256").update(code).digest("hex").slice(0, 12);
const shellNow = fs.readFileSync(SHELL, "utf8");
const shellNext = shellNow.replace(/<script src="\/app\.js(\?v=[0-9a-f]+)?"><\/script>/,
  '<script src="/app.js?v=' + stamp + '"></script>');
if (shellNext.indexOf("app.js?v=" + stamp) < 0) {
  console.error("index.html 에서 app.js 를 부르는 줄을 찾지 못했습니다.");
  process.exit(1);
}

if (process.argv.indexOf("--check") >= 0) {
  const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
  if (now !== code) {
    console.error("app.js 가 src/app.jsx 와 맞지 않습니다. `node build.js` 를 돌리고 함께 올려 주세요.");
    process.exit(1);
  }
  if (shellNow !== shellNext) {
    console.error("index.html 의 app.js 지문이 맞지 않습니다. `node build.js` 를 돌리고 함께 올려 주세요.");
    process.exit(1);
  }
  console.log("app.js · index.html 이 src/app.jsx 와 일치합니다 (" + Math.round(code.length / 1024) + "KB, 지문 " + stamp + ")");
  process.exit(0);
}

fs.writeFileSync(OUT, code);
if (shellNow !== shellNext) fs.writeFileSync(SHELL, shellNext);
console.log("app.js 를 만들었습니다 — " + Math.round(code.length / 1024) + "KB (원본 " + Math.round(source.length / 1024) + "KB), 지문 " + stamp);
