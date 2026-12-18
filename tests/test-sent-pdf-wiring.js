/* 발송 PDF 가 화면에서 올바른 순서로 묶여 있는지 — 코드 자체를 검사한다.
 *
 *  대표님이 못 박으신 순서
 *    ② 발송용 PDF 생성 → ③ 보관된 그 파일을 내려받기 → ⑤ 발송완료로 버전 연결
 *  그리고
 *    · 발송완료 시점에 PDF 를 새로 만들지 않는다
 *    · 보관에 실패하면 발송완료로 넘어가지 않는다
 *    · 같은 발송본을 두 번 발송완료로 기록하지 않는다
 */
"use strict";
const fs = require("fs");
const path = require("path");
const SRC = fs.readFileSync(path.join(__dirname, "..", "src", "app.jsx"), "utf8");

let pass = 0;
const fails = [];
const ok = (name, cond) => { if (cond) pass++; else fails.push(name); };

const 확정 = SRC.slice(SRC.indexOf("const confirmVersion = async () => {"),
  SRC.indexOf("const confirmVersion = async () => {") + 1800);

ok("★확정 단계에서 서버에 PDF 를 만들어 보관한다", /createSentPdf\(/.test(확정));
ok("★보관된 그 파일을 내려받는다 (다시 만들지 않는다)", /downloadSentPdf\(pdf\)/.test(확정));
ok("★보관에 실패하면 발송 단계로 넘어가지 않는다",
  /if \(!pdf\.ok\)[\s\S]{0,200}return;/.test(확정) && 확정.indexOf("setSentVer(v)") > 확정.indexOf("if (!pdf.ok)"));
ok("★제안서일 때만 발송용 PDF 를 만든다", /=== "proposal"/.test(확정));

ok("★발송완료는 보관해 둔 PDF 를 그대로 넘긴다", /onMarkSent\(sentVer, "카카오톡", sentPdf\)/.test(SRC));

const 기록 = SRC.slice(SRC.indexOf("const markVersionSent = async"),
  SRC.indexOf("const markVersionSent = async") + 1600);
ok("★발송완료 기록에 PDF 경로·지문을 남긴다",
  /patch\.sentPdfPath/.test(기록) && /patch\.sentPdfSha256/.test(기록));
ok("★발송완료 기록 때 PDF 를 새로 만들지 않는다", !/createSentPdf/.test(기록));
ok("★이미 발송완료된 발송본은 다시 기록하지 않는다 (중복 클릭 보호)",
  /지금것[\s\S]{0,160}sentAt[\s\S]{0,80}return true;/.test(기록));
ok("★PDF 가 없으면 공개 대상 칸을 남기지 않는다", /if \(pdf && pdf\.path && pdf\.sha256\)/.test(기록));

const 만들기 = SRC.slice(SRC.indexOf("async function createSentPdf"),
  SRC.indexOf("async function createSentPdf") + 900);
ok("★직원 토큰을 붙여 부른다", /authorization: "Bearer "/.test(만들기));
ok("★제안서 번호만 보낸다 (금액·고객사를 보내지 않는다)",
  /JSON\.stringify\(\{ proposalId: proposalId \}\)/.test(만들기));

console.log("");
console.log("발송 PDF 화면 연결 — 통과 " + pass + "건 / 실패 " + fails.length + "건");
for (const f of fails) console.log("  실패: " + f);
process.exit(fails.length ? 1 : 0);
