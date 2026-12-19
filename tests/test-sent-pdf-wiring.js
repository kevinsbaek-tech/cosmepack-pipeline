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


/* ───────────────────────────────────────────────────────────────
   제안서 발송 **경로 전수 점검**
   ───────────────────────────────────────────────────────────────
   2026-12-19 사고: 제안서 화면에는 발송 모달이 두 개인데 PDF 연결을
   한쪽(InvoiceApprovalSendModal)에만 넣었다. 직원들이 실제로 쓰는
   ProposalSendModal 에는 확정 단추조차 JSX 에 없어서, 제안서를 아무리
   발송해도 발송본도 PDF 도 만들어지지 않았다 (제안서 발송본 0건).

   그래서 "어느 한 화면이 통과했으니 됐다" 로 끝내지 않는다.
   **제안서를 보낼 수 있는 모든 화면**을 하나씩 확인한다.             */

/** 함수 본문을 이름으로 잘라 온다 */
function 본문(이름) {
  const i = SRC.indexOf("function " + 이름 + "(");
  if (i < 0) return "";
  /* 매개변수 괄호를 먼저 닫고 나서 몸통의 { 를 찾는다 —
     function X({ a, b }) 처럼 분해 대입이 오면 그 { 를 몸통으로 착각한다 */
  let 괄호 = 0, 시작 = -1;
  for (let k = SRC.indexOf("(", i); k < SRC.length; k++) {
    if (SRC[k] === "(") 괄호++;
    else if (SRC[k] === ")") { 괄호--; if (괄호 === 0) { 시작 = SRC.indexOf("{", k); break; } }
  }
  if (시작 < 0) return "";
  let 깊이 = 0;
  for (let k = 시작; k < SRC.length; k++) {
    if (SRC[k] === "{") 깊이++;
    else if (SRC[k] === "}") { 깊이--; if (깊이 === 0) return SRC.slice(i, k + 1); }
  }
  return SRC.slice(i);
}

/* 제안서를 보낼 수 있는 화면 전부 — 새 화면이 생기면 여기 더해야 한다 */
const 제안서발송화면 = ["ProposalSendModal", "InvoiceApprovalSendModal"];

for (const 이름 of 제안서발송화면) {
  const 몸 = 본문(이름);
  ok("[" + 이름 + "] 화면이 있다", 몸.length > 500);

  /* ① 확정 단추가 **화면에 실제로 붙어 있는가** — 함수만 있고 안 부르면 죽은 코드다 */
  const 정의수 = (몸.match(/const confirmVersion = async/g) || []).length;
  const 호출수 = (몸.match(/onClick=\{confirmVersion\}/g) || []).length;
  ok("[" + 이름 + "] ★확정 단추가 화면에 붙어 있다 (죽은 코드 아님)", 정의수 === 1 && 호출수 >= 1);

  /* ② 확정할 때 PDF 를 만들어 보관하는가 */
  ok("[" + 이름 + "] ★확정할 때 PDF 를 만든다", /createSentPdf\(/.test(몸));

  /* ③ 보관 실패면 발송 단계로 넘어가지 않는가 */
  ok("[" + 이름 + "] ★보관 실패면 멈춘다",
    /if \(!pdf\.ok\)[\s\S]{0,220}return;/.test(몸));

  /* ④ 보관한 그 파일을 내려받는가 */
  ok("[" + 이름 + "] ★보관한 파일을 그대로 내려받는다", /downloadSentPdf\(pdf\)/.test(몸));

  /* ⑤ 발송완료 기록에 PDF 를 묶는가 — 인자를 빠뜨리면 영원히 공개되지 않는다 */
  ok("[" + 이름 + "] ★발송완료에 PDF 를 묶는다",
    /onMarkSent\(sentVer, "[^"]+", sentPdf\)/.test(몸));

  /* ⑥ 확정 전에는 발송완료로 기록하지 않는가 */
  ok("[" + 이름 + "] ★확정 전에는 발송완료로 기록하지 않는다",
    /if \(!sentVer\)[\s\S]{0,160}return;/.test(몸));

  /* ⑦ 발송완료 시점에 PDF 를 새로 만들지 않는가 (금지된 방식) */
  const 기록단추 = 몸.slice(몸.indexOf("실제 발송했습니다") - 2600);
  ok("[" + 이름 + "] ★발송완료 때 PDF 를 새로 만들지 않는다",
    !/createSentPdf/.test(기록단추.slice(기록단추.indexOf("onMarkSent") - 900, 기록단추.indexOf("onMarkSent") + 400)));
}

/* 기존 업무 기능은 건드리지 않았는가 — 샘플·CT 는 PDF 보관 대상이 아니다 */
{
  const 샘플 = 본문("SampleApprovalSendModal");
  ok("[샘플·CT] 화면이 그대로 있다", 샘플.length > 500);
  ok("[샘플·CT] ★PDF 생성을 붙이지 않았다 (기존 업무 그대로)", !/createSentPdf/.test(샘플));
  ok("[샘플·CT] ★발송완료 기록도 예전 그대로다", /onMarkSent\(sentVer, "카카오톡"\)/.test(샘플));
}

/* 제안서 발송본이 파트너센터까지 가려면 반드시 있어야 하는 칸 */
{
  const 만들기 = SRC.slice(SRC.indexOf("const createSentVersion = async"),
    SRC.indexOf("const createSentVersion = async") + 2200);
  ok("★발송본에 docKind 를 적는다 (중계 API 가 제안서만 고른다)", /docKind: docKind \|\| "invoice"/.test(만들기));
  ok("★제안서일 때 발송 당시 고객사 ID 를 얼린다 (고객사별 접근권한의 기준)",
    /isProposal: \(docKind \|\| "invoice"\) === "proposal"/.test(만들기));
  const 얼리기 = SRC.slice(SRC.indexOf("function buildDocSnapshot"),
    SRC.indexOf("function buildDocSnapshot") + 6000);
  ok("★얼린 내용에 clientId 가 들어간다", /snap\.clientId = String\(d\.clientId/.test(얼리기));
}

console.log("");
console.log("발송 PDF 화면 연결 — 통과 " + pass + "건 / 실패 " + fails.length + "건");
for (const f of fails) console.log("  실패: " + f);
process.exit(fails.length ? 1 : 0);
