/* 서버 PDF 한글 글꼴 시험
 *
 *  운영에서 확인한 결함: 처음 만들어진 PDF 에 박힌 글꼴이
 *  OpenSans-Regular / OpenSans-Bold 둘뿐이었고 한글이 한 글자도 없었다.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const 글꼴 = require(path.join(__dirname, "..", "..", "api", "_lib", "korean-font.js"));

let 통과 = 0, 실패 = 0;
const 본다 = (이름, 실제, 기대) => {
  if (JSON.stringify(실제) === JSON.stringify(기대)) 통과++;
  else { 실패++; console.error("  ✗ " + 이름 + " — 받은 값: " + JSON.stringify(실제) + " / 기대: " + JSON.stringify(기대)); }
};
const 참이다 = (이름, 값) => 본다(이름, !!값, true);

/* ① 글꼴 파일이 저장소에 실제로 있다 */
참이다("글꼴 폴더가 있다", fs.existsSync(글꼴.글꼴폴더));
for (const 이름 of ["NotoSansKR-Regular.otf", "NotoSansKR-Bold.otf"]) {
  const p = path.join(글꼴.글꼴폴더, 이름);
  참이다(이름 + " 가 있다", fs.existsSync(p));
  참이다(이름 + " 가 빈 파일이 아니다", fs.existsSync(p) && fs.statSync(p).size > 500000);
}

/* ② 없으면 반드시 막는다 — 한글 빠진 PDF 가 고객에게 가지 않게 */
본다("하나라도 없으면 막는다", 글꼴.글꼴이_있는가(() => false), false);
본다("Regular 만 있으면 막는다",
  글꼴.글꼴이_있는가((f) => /Regular/.test(f)), false);
본다("둘 다 있으면 통과", 글꼴.글꼴이_있는가(() => true), true);
본다("실제 저장소 상태로도 통과", 글꼴.글꼴이_있는가((f) => fs.existsSync(f)), true);

/* ③ 등록하면 fontconfig 값이 우리 것으로 바뀐다 */
{
  const env = { FONTCONFIG_PATH: "/tmp/fonts" };   // 꾸러미가 먼저 세워 둔 값
  const 넣은것 = 글꼴.한글글꼴을_등록한다(env);
  본다("두 글꼴을 등록한다", 넣은것.sort(), ["NotoSansKR-Bold.otf", "NotoSansKR-Regular.otf"]);
  참이다("FONTCONFIG_FILE 을 세운다", env.FONTCONFIG_FILE && env.FONTCONFIG_FILE.endsWith("fonts.conf"));
  본다("꾸러미 값을 덮어쓴다", env.FONTCONFIG_PATH !== "/tmp/fonts", true);
  const conf = fs.readFileSync(env.FONTCONFIG_FILE, "utf8");
  참이다("우리 글꼴 폴더를 본다", conf.includes("/tmp/cosmepack-fonts"));
  참이다("꾸러미 글꼴 폴더도 함께 본다", conf.includes("<dir>/tmp/fonts</dir>"));
}

/* ④ 두 번 등록해도 같은 결과 (서버가 다시 쓰일 때) */
{
  const env = {};
  글꼴.한글글꼴을_등록한다(env);
  const 두번째 = 글꼴.한글글꼴을_등록한다(env);
  본다("두 번째도 두 글꼴", 두번째.sort(), ["NotoSansKR-Bold.otf", "NotoSansKR-Regular.otf"]);
}

/* ⑤ 양식이 한글 글꼴을 먼저 부르는지 — 이름이 어긋나면 글꼴이 있어도 안 쓰인다 */
{
  const { STYLE } = require(path.join(__dirname, "..", "..", "api", "_lib", "proposal-pdf-template.js"));
  참이다("양식이 Noto Sans CJK KR 을 부른다", /Noto Sans CJK KR/.test(STYLE));
}

console.log("\n서버 PDF 한글 글꼴 — 통과 " + 통과 + "건 / 실패 " + 실패 + "건");
if (실패 > 0) { console.error("이상 있음"); process.exit(1); }
console.log("이상 없음");
