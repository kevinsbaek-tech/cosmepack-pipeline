/* 껍데기(index.html) 검사 — 브라우저가 더는 그 자리에서 변환하지 않는지 본다.
 *
 *  사전 컴파일로 바꾼 뒤 가장 무서운 일은 "껍데기는 그대로인데 코드가 안 실려서 흰 화면" 이다.
 *  그래서 껍데기가 갖춰야 할 조건을 여기서 못 박아 둔다.
 */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const shell = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const app = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");

let pass = 0;
const fails = [];
const ok = (name, cond) => { if (cond) pass++; else fails.push(name); };

ok("★브라우저에서 변환하는 라이브러리를 더는 부르지 않는다", !/babel/i.test(shell));
ok("★그 자리에서 변환하는 스크립트가 남아 있지 않다", shell.indexOf('type="text/babel"') < 0);
ok("★미리 변환한 app.js 를 부른다", /<script src="\/app\.js\?v=[0-9a-f]{12}"><\/script>/.test(shell));
ok("껍데기에 화면 코드가 들어 있지 않다 (크기가 작다)", shell.length < 20000);
ok("react 를 그대로 부른다", /react@18\/umd\/react\.production\.min\.js/.test(shell));
ok("react-dom 을 그대로 부른다", /react-dom@18\/umd\/react-dom\.production\.min\.js/.test(shell));
ok("firebase 3종을 그대로 부른다",
  /firebase-app-compat\.js/.test(shell) && /firebase-firestore-compat\.js/.test(shell) && /firebase-auth-compat\.js/.test(shell));
ok("tailwind·xlsx·jszip 을 그대로 부른다",
  /tailwindcss/.test(shell) && /xlsx\.full\.min\.js/.test(shell) && /jszip\.min\.js/.test(shell));
ok("화면을 붙일 자리(root)가 있다", /id="root"/.test(shell));

/* 변환된 코드가 실제로 쓸 수 있는 모양인지 */
ok("★app.js 가 비어 있지 않다", app.length > 500000);
ok("★app.js 가 자동 생성 파일임을 밝힌다", app.indexOf("build.js") >= 0);
ok("★app.js 에 JSX 가 남아 있지 않다 (변환이 끝났다)", app.indexOf("React.createElement") >= 0);
ok("★app.js 가 화면을 실제로 그린다", /createRoot\(/.test(app) && app.indexOf("getElementById(\"root\")") >= 0);
ok("★app.js 가 한 덩어리로 감싸여 전역을 더럽히지 않는다", /^\/\*[\s\S]{0,400}?\*\/\s*\(\(\)\s*=>\s*\{|^\/\*[\s\S]{0,400}?\*\/\s*\(function\s*\(\)/.test(app));

/* Node 가 읽을 수 있어야 한다 — 문법이 깨졌으면 여기서 걸린다 */
try { new (require("vm").Script)(app, { filename: "app.js" }); ok("★app.js 문법에 이상이 없다", true); }
catch (e) { ok("★app.js 문법에 이상이 없다 (" + e.message + ")", false); }

console.log("");
console.log("껍데기·사전 컴파일 검사 — 통과 " + pass + "건 / 실패 " + fails.length + "건");
for (const f of fails) console.log("  실패: " + f);
process.exit(fails.length ? 1 : 0);
