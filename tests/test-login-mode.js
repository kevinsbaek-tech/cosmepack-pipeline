/* 로그인 모드 판별 시험.
 *
 *  index.html 에서 "어느 주소에서 서버 로그인을 쓰는가" 와
 *  "어느 주소에서 에뮬레이터를 보는가" 를 정하는 두 덩어리를 그대로 떼어 내어,
 *  여러 주소를 넣어 보고 판단이 맞는지 확인한다.
 *
 *  왜 필요한가
 *    · 운영 주소에서 서버 로그인이 켜지지 않으면 전환이 안 된 것이다.
 *    · 운영 주소에서 에뮬레이터를 보면 **운영 자료가 보이지 않는다**(치명적).
 *    · 모르는 주소에서는 기존 방식으로 남아야 한다.
 *
 *  돌리는 법:  node tests/test-login-mode.js
 */
"use strict";

const fs = require("fs");
const path = require("path");

const html = fs.readFileSync(path.join(__dirname, "..", "src", "app.jsx"), "utf8");

let pass = 0;
const fails = [];
function eq(name, got, want) {
  if (got === want) pass++;
  else fails.push(name + " — 나온 값 " + JSON.stringify(got) + " / 바라던 값 " + JSON.stringify(want));
}

/* index.html 에서 덩어리를 떼어 낸다 */
function cut(startMark, endMark) {
  const i = html.indexOf(startMark);
  if (i < 0) throw new Error("찾지 못함: " + startMark);
  const j = html.indexOf(endMark, i);
  if (j < 0) throw new Error("끝을 찾지 못함: " + startMark);
  return html.slice(i, j + endMark.length);
}

const staffAuthSrc = cut("const STAFF_AUTH = (function () {", "})();");
const emulatorSrc = cut("const USE_EMULATOR = (function () {", "})();");

/* 가짜 window 를 끼워 넣고 두 덩어리를 돌린다 */
function judge(hostname) {
  const run = new Function(
    "window",
    staffAuthSrc + "\n" + emulatorSrc + "\nreturn { mode: STAFF_AUTH.mode, emulator: USE_EMULATOR };"
  );
  return run({ location: { hostname } });
}

/* ── 운영 주소 ── */
const prod = judge("cosmepack-pipeline.vercel.app");
eq("★운영 주소에서 서버 로그인을 쓴다", prod.mode, "server");
eq("★운영 주소에서는 에뮬레이터를 보지 않는다", prod.emulator, false);

/* ── 시험 주소 ── */
for (const h of ["localhost", "127.0.0.1", "app.localhost", "cosmepack.test"]) {
  const r = judge(h);
  eq("시험 주소(" + h + ") 서버 로그인", r.mode, "server");
  eq("시험 주소(" + h + ") 에뮬레이터", r.emulator, true);
}

/* ── 그 밖의 주소 — 기존 방식으로 남는다 ── */
for (const h of ["cosmepack-pipeline-git-abc.vercel.app", "example.com", ""]) {
  const r = judge(h);
  eq("모르는 주소(" + (h || "빈 값") + ") 는 기존 방식", r.mode, "legacy");
  eq("모르는 주소(" + (h || "빈 값") + ") 는 에뮬레이터 안 봄", r.emulator, false);
}

/* ── 주소를 못 읽어도 멈추지 않는다 ── */
const broken = new Function(
  "window",
  staffAuthSrc + "\n" + emulatorSrc + "\nreturn { mode: STAFF_AUTH.mode, emulator: USE_EMULATOR };"
)({});
eq("주소를 못 읽으면 기존 방식으로 남는다", broken.mode, "legacy");
eq("주소를 못 읽으면 에뮬레이터도 안 본다", broken.emulator, false);

/* ── 시험용 프로젝트 이름이 운영에서 쓰이지 않는다 ── */
const apptestLines = html.split("\n").filter((l) => l.indexOf("cosmepack-apptest") >= 0);
eq("시험용 프로젝트 이름은 한 줄에서만 쓰인다", apptestLines.length, 1);
eq("그 한 줄은 에뮬레이터 조건 안에 있다",
  apptestLines[0].indexOf("USE_EMULATOR") >= 0, true);

/* ── 전환: 예전 익명 인증 세션을 끊는다 ──
   흔적 지우기(localStorage)와 실제 인증 끊기(signOut)는 다른 일이다.
   둘 다 있어야 한다. */
const authBlockStart = html.indexOf("auth.onAuthStateChanged((u) => {");
eq("인증 상태 처리 부분이 있다", authBlockStart >= 0, true);
const authBlock = html.slice(authBlockStart, authBlockStart + 2000);

eq("★익명 세션을 가려낸다", /u && VIA_SERVER && u\.isAnonymous/.test(authBlock), true);
eq("★익명 세션을 실제로 끊는다(signOut)", authBlock.indexOf("auth.signOut()") >= 0, true);
eq("★로그인 흔적을 지운다", authBlock.indexOf("removeItem(ROLE_STORAGE_KEY)") >= 0, true);
eq("★브라우저에 캐시된 계정 목록도 지운다",
  authBlock.indexOf("removeItem(ACCOUNTS_STORAGE_KEY)") >= 0, true);
eq("★익명 세션을 끊은 뒤에는 로그인한 것으로 두지 않는다",
  /setRoleUser\(null\)[\s\S]{0,200}auth\.signOut/.test(authBlock), true);

/* ── 로그아웃이 실제 인증까지 끊는지 ── */
const logoutStart = html.indexOf("const handleFullLogout");
eq("로그아웃 처리 부분이 있다", logoutStart >= 0, true);
const logoutBlock = html.slice(logoutStart, logoutStart + 700);
eq("★로그아웃이 실제 인증을 끊는다", /VIA_SERVER && auth\) auth\.signOut/.test(logoutBlock), true);
eq("★로그아웃이 흔적도 지운다", logoutBlock.indexOf("removeItem(ROLE_STORAGE_KEY)") >= 0, true);

console.log("");
console.log("로그인 모드 판별 — 통과 " + pass + "건 / 실패 " + fails.length + "건");
if (fails.length) {
  for (const f of fails) console.log("  실패: " + f);
  process.exit(1);
}
console.log("이상 없음");
