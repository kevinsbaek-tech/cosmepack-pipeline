/* ═══════════════════════════════════════════════════════════════════════
   새 Firestore 보안 규칙 — 에뮬레이터 시험

   ⚠️ 운영 Firestore 에 접속하지 않는다. 에뮬레이터(가짜 서버)만 본다.
   ⚠️ 운영 규칙을 게시하지 않는다. 여기서 읽는 것은 시험용 초안 파일이다.

   확인하는 것 (13차 §338~§344)
     · 기본이 "막힘" 인가 — 넓은 허용이 남아 있지 않은가
     · 익명 인증으로는 아무것도 못 하는가 (지금 운영의 구멍)
     · 직원 토큰으로 업무 자료가 되는가
     · 원가·소싱은 관리자만인가
     · 비밀번호(staff_secrets)는 누구도 못 읽는가
     · 계정 목록을 브라우저가 고칠 수 없는가
     · 토큰에 적힌 값을 흉내 내도 안 통하는가
   ═══════════════════════════════════════════════════════════════════════ */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, deleteDoc, collection, getDocs, serverTimestamp } from "firebase/firestore";

const here = dirname(fileURLToPath(import.meta.url));
const RULES = readFileSync(join(here, "..", "rules", "firestore.rules"), "utf8");
/* 규칙 글을 검사할 때는 주석을 뺀다 — 설명 안에 옛 규칙을 적어 두었기 때문이다 */
const RULES_CODE = RULES.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

let passed = 0;
const failed = [];
async function check(name, fn) {
  try { await fn(); passed += 1; console.log("  통과 · " + name); }
  catch (e) { failed.push(name + " — " + (e && e.message ? e.message.split("\n")[0] : e)); console.log("  실패 · " + name); }
}

const env = await initializeTestEnvironment({
  projectId: "cosmepack-rules-test",          // 운영 프로젝트 ID 가 아니다
  firestore: { rules: RULES, host: "127.0.0.1", port: 8080 },
});

/* 시험 자료를 넣어 둔다 — 규칙을 거치지 않는 통로로 */
await env.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  await setDoc(doc(db, "accounts", "kim"), { username: "kim", name: "김대리", role: "staff", active: true });
  await setDoc(doc(db, "staff_secrets", "kim"), { hash: "$argon2id$v=19$m=19456,t=2,p=1$aaaa$bbbb" });
  await setDoc(doc(db, "proposals", "P1"), { clientName: "시험고객사", unitPrice: 3200 });
  await setDoc(doc(db, "doc_versions", "V1"), { docKind: "proposal", sentAt: "2026-11-01" });
  await setDoc(doc(db, "prices_sourcing", "S1"), { factoryPrice: 1500 });
  await setDoc(doc(db, "clients", "C1"), { name: "시험고객사" });
  await setDoc(doc(db, "invoices", "I1"), { total: 16000000 });
  await setDoc(doc(db, "audit_log", "L1"), { event: "login_ok" });
  await setDoc(doc(db, "mfgLinks", "M1"), { clientId: "C1", pipelineClientId: "PCA" });
  await setDoc(doc(db, "새컬렉션", "X1"), { hello: "world" });
});

/* 누구로 들어가는가 */
const anon   = env.authenticatedContext("anon-uid", { provider_id: "anonymous" });   // 지금 운영의 모습
const nobody = env.unauthenticatedContext();
const staff  = env.authenticatedContext("staff:kim",   { staff: true, role: "staff", username: "kim",   provider: "cosmepack-staff" });
const admin  = env.authenticatedContext("staff:admin", { staff: true, role: "admin", username: "admin", provider: "cosmepack-staff" });
/* 토큰을 흉내 낸 사람들 */
const fakeRole     = env.authenticatedContext("x1", { staff: true, role: "admin", username: "x", provider: "someone-else" });
const noStaffFlag  = env.authenticatedContext("x2", { role: "admin", username: "x", provider: "cosmepack-staff" });
const staffNoProv  = env.authenticatedContext("x3", { staff: true, role: "admin", username: "x" });

/* ⚠️ 한 컨텍스트에서 firestore() 를 두 번 부르면
   "settings can no longer be changed" 오류가 난다. 한 번만 만들어 돌려 쓴다. */
const _dbs = new Map();
const dbOf = (c) => {
  if (!_dbs.has(c)) _dbs.set(c, c.firestore());
  return _dbs.get(c);
};

console.log("\n① 로그인하지 않은 사람 — 아무것도 못 한다");
await check("문서를 읽지 못한다", () => assertFails(getDoc(doc(dbOf(nobody), "proposals", "P1"))));
await check("문서를 쓰지 못한다", () => assertFails(setDoc(doc(dbOf(nobody), "proposals", "P1"), { x: 1 })));

console.log("\n② 익명 인증 — 지금 운영에서는 전부 열려 있던 통로. 새 규칙에서는 막힌다");
await check("★제안서를 읽지 못한다",        () => assertFails(getDoc(doc(dbOf(anon), "proposals", "P1"))));
await check("★제안서를 고치지 못한다",      () => assertFails(setDoc(doc(dbOf(anon), "proposals", "P1"), { unitPrice: 1 })));
await check("★계정 목록을 읽지 못한다",     () => assertFails(getDoc(doc(dbOf(anon), "accounts", "kim"))));
await check("★계정 목록 전체를 훑지 못한다",() => assertFails(getDocs(collection(dbOf(anon), "accounts"))));
await check("★비밀번호를 읽지 못한다",      () => assertFails(getDoc(doc(dbOf(anon), "staff_secrets", "kim"))));
await check("★원가를 읽지 못한다",          () => assertFails(getDoc(doc(dbOf(anon), "prices_sourcing", "S1"))));
await check("★발송본을 읽지 못한다",        () => assertFails(getDoc(doc(dbOf(anon), "doc_versions", "V1"))));
await check("★인보이스를 읽지 못한다",      () => assertFails(getDoc(doc(dbOf(anon), "invoices", "I1"))));
await check("★업체를 지우지 못한다",        () => assertFails(deleteDoc(doc(dbOf(anon), "clients", "C1"))));
await check("★새 컬렉션도 읽지 못한다",     () => assertFails(getDoc(doc(dbOf(anon), "새컬렉션", "X1"))));

console.log("\n③ 직원 토큰 — 매일 쓰는 업무 자료는 그대로 된다");
await check("제안서를 읽는다",   () => assertSucceeds(getDoc(doc(dbOf(staff), "proposals", "P1"))));
await check("제안서를 고친다",   () => assertSucceeds(setDoc(doc(dbOf(staff), "proposals", "P1"), { unitPrice: 3300 }, { merge: true })));
await check("발송본을 읽는다",   () => assertSucceeds(getDoc(doc(dbOf(staff), "doc_versions", "V1"))));
await check("발송본을 만든다",   () => assertSucceeds(setDoc(doc(dbOf(staff), "doc_versions", "V2"), { docKind: "proposal" })));
await check("업체를 읽는다",     () => assertSucceeds(getDoc(doc(dbOf(staff), "clients", "C1"))));
await check("인보이스를 읽는다", () => assertSucceeds(getDoc(doc(dbOf(staff), "invoices", "I1"))));
await check("계정 목록을 읽는다 (이름 표시용)", () => assertSucceeds(getDoc(doc(dbOf(staff), "accounts", "kim"))));
await check("기록을 남긴다",     () => assertSucceeds(setDoc(doc(dbOf(staff), "audit_log", "L2"), { event: "x" })));

console.log("\n④ 직원 토큰으로 넘보면 안 되는 것");
await check("★비밀번호는 직원도 못 읽는다",   () => assertFails(getDoc(doc(dbOf(staff), "staff_secrets", "kim"))));
await check("★비밀번호를 직원이 못 쓴다",     () => assertFails(setDoc(doc(dbOf(staff), "staff_secrets", "kim"), { hash: "x" })));
await check("★원가는 직원이 못 읽는다",       () => assertFails(getDoc(doc(dbOf(staff), "prices_sourcing", "S1"))));
await check("★원가를 직원이 못 쓴다",         () => assertFails(setDoc(doc(dbOf(staff), "prices_sourcing", "S1"), { factoryPrice: 1 })));
await check("★계정을 직원이 못 고친다",       () => assertFails(setDoc(doc(dbOf(staff), "accounts", "kim"), { role: "admin" }, { merge: true })));
await check("★계정을 직원이 못 만든다",       () => assertFails(setDoc(doc(dbOf(staff), "accounts", "hack"), { role: "admin" })));
await check("★기록을 직원이 못 고친다",       () => assertFails(setDoc(doc(dbOf(staff), "audit_log", "L1"), { event: "바꿈" }, { merge: true })));
await check("★기록을 직원이 못 지운다",       () => assertFails(deleteDoc(doc(dbOf(staff), "audit_log", "L1"))));
await check("★기록을 직원이 못 읽는다",       () => assertFails(getDoc(doc(dbOf(staff), "audit_log", "L1"))));
await check("★새 컬렉션은 직원도 못 쓴다",    () => assertFails(setDoc(doc(dbOf(staff), "새컬렉션", "X2"), { x: 1 })));
/* mfgLinks 는 (default) 가 아니라 mfg-links 데이터베이스에 있다 (13차 §336).
   그래서 (default) 규칙에서는 "그 밖의 모든 것" 에 걸려 막혀야 한다. */
await check("★mfgLinks 는 (default) 규칙에서 열리지 않는다", () => assertFails(getDoc(doc(dbOf(staff), "mfgLinks", "M1"))));

console.log("\n⑤ 관리자 토큰");
await check("원가를 읽는다", () => assertSucceeds(getDoc(doc(dbOf(admin), "prices_sourcing", "S1"))));
await check("원가를 고친다", () => assertSucceeds(setDoc(doc(dbOf(admin), "prices_sourcing", "S1"), { factoryPrice: 1600 }, { merge: true })));
await check("기록을 읽는다", () => assertSucceeds(getDoc(doc(dbOf(admin), "audit_log", "L1"))));
await check("★관리자도 비밀번호는 못 읽는다", () => assertFails(getDoc(doc(dbOf(admin), "staff_secrets", "kim"))));
await check("★관리자도 계정을 브라우저에서 못 고친다 (서버를 거쳐야 한다)",
  () => assertFails(setDoc(doc(dbOf(admin), "accounts", "kim"), { role: "staff" }, { merge: true })));
await check("★관리자도 기록을 못 지운다", () => assertFails(deleteDoc(doc(dbOf(admin), "audit_log", "L1"))));

console.log("\n⑥ 토큰을 흉내 낸 경우 — 13차 §340");
await check("★발급처가 다르면 직원으로 보지 않는다", () => assertFails(getDoc(doc(dbOf(fakeRole), "proposals", "P1"))));
await check("★직원 표시가 없으면 관리자여도 막힌다", () => assertFails(getDoc(doc(dbOf(noStaffFlag), "prices_sourcing", "S1"))));
await check("★발급처 표시가 아예 없으면 막힌다",     () => assertFails(getDoc(doc(dbOf(staffNoProv), "proposals", "P1"))));
await check("★흉내 낸 토큰으로 계정을 못 본다",       () => assertFails(getDoc(doc(dbOf(fakeRole), "accounts", "kim"))));

console.log("\n⑦ 규칙 글 자체 — 넓은 허용이 남아 있지 않은가 (13차 §338)");
await check("★'if request.auth != null' 한 줄짜리 허용이 없다", () => {
  const broad = /allow\s+read\s*,\s*write\s*:\s*if\s+request\.auth\s*!=\s*null\s*;/.test(RULES_CODE);
  assert.equal(broad, false, "넓은 허용 규칙이 아직 남아 있다");
});
await check("★맨 끝이 전부 막기로 끝난다", () => {
  const tail = RULES_CODE.slice(RULES_CODE.lastIndexOf("match /{document=**}"));
  assert.match(tail, /allow\s+read\s*,\s*write\s*:\s*if\s+false\s*;/);
});
await check("★권한을 브라우저가 보낸 값에서 읽지 않는다", () => {
  assert.equal(/request\.resource\.data\.(role|staff|isAdmin)/.test(RULES_CODE), false);
});
await check("★비밀번호 컬렉션은 아예 닫혀 있다", () => {
  const seg = RULES_CODE.slice(RULES_CODE.indexOf("match /staff_secrets"));
  assert.match(seg.slice(0, 200), /allow\s+read\s*,\s*write\s*:\s*if\s+false\s*;/);
});

/* ═══════════ ⑧ mfg-links 데이터베이스 — 규칙이 따로다 ═══════════ */
const MFG_RULES = readFileSync(join(here, "..", "rules", "mfg-links.rules"), "utf8");
const MFG_CODE = MFG_RULES.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

const mfgEnv = await initializeTestEnvironment({
  projectId: "cosmepack-mfg-rules-test",
  firestore: { rules: MFG_RULES, host: "127.0.0.1", port: 8080 },
});
await mfgEnv.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  await setDoc(doc(db, "mfgLinks", "M1"), { clientId: "C1", pipelineClientId: "PCA" });
  await setDoc(doc(db, "비밀", "S1"), { x: 1 });
});
const mfgAnon = mfgEnv.authenticatedContext("anon-uid", { provider_id: "anonymous" });
const mfgStaff = mfgEnv.authenticatedContext("staff:kim", { staff: true, role: "staff", username: "kim", provider: "cosmepack-staff" });
const mfgAdmin = mfgEnv.authenticatedContext("staff:admin", { staff: true, role: "admin", username: "admin", provider: "cosmepack-staff" });
const _mfgDbs = new Map();
const mfgDb = (c) => { if (!_mfgDbs.has(c)) _mfgDbs.set(c, c.firestore()); return _mfgDbs.get(c); };

console.log("\n⑧ mfg-links — (default) 와 같다고 가정하지 않는다");
await check("직원은 연결 기록을 읽는다", () => assertSucceeds(getDoc(doc(mfgDb(mfgStaff), "mfgLinks", "M1"))));
await check("★익명은 연결 기록을 읽지 못한다", () => assertFails(getDoc(doc(mfgDb(mfgAnon), "mfgLinks", "M1"))));
await check("★직원도 연결 기록을 쓰지 못한다 (서버만 쓴다)",
  () => assertFails(setDoc(doc(mfgDb(mfgStaff), "mfgLinks", "M1"), { clientId: "X" }, { merge: true })));
await check("★관리자도 연결 기록을 쓰지 못한다",
  () => assertFails(setDoc(doc(mfgDb(mfgAdmin), "mfgLinks", "M2"), { clientId: "X" })));
await check("★직원도 연결 기록을 지우지 못한다", () => assertFails(deleteDoc(doc(mfgDb(mfgStaff), "mfgLinks", "M1"))));
await check("★그 밖의 컬렉션은 직원도 못 읽는다", () => assertFails(getDoc(doc(mfgDb(mfgStaff), "비밀", "S1"))));
await check("★mfg-links 규칙도 넓은 허용이 없다", () => {
  assert.equal(/allow\s+read\s*,\s*write\s*:\s*if\s+request\.auth\s*!=\s*null\s*;/.test(MFG_CODE), false);
});
await check("★mfg-links 규칙도 끝이 전부 막기로 끝난다", () => {
  const tail2 = MFG_CODE.slice(MFG_CODE.lastIndexOf("match /{document=**}"));
  assert.match(tail2, /allow\s+read\s*,\s*write\s*:\s*if\s+false\s*;/);
});
await check("★mfg-links 규칙은 쓰기를 열지 않는다 (기존 운영 규칙 유지)", () => {
  const seg = MFG_CODE.slice(MFG_CODE.indexOf("match /mfgLinks"));
  assert.match(seg.slice(0, 220), /allow\s+write\s*:\s*if\s+false\s*;/);
});
await mfgEnv.cleanup();

/* ═══════════ ⑨ 전환 기간 규칙 — 비밀번호만 먼저 잠근다 (16차 §7) ═══════════
   지금 운영 규칙(익명이 전부 읽고 쓸 수 있음) 위에 staff_secrets 만 막는 규칙이다.
   비밀번호 해시를 옮기기 **전에** 이것부터 게시해야 노출되는 창이 없다. */
const TRANS_RULES = readFileSync(join(here, "..", "rules", "transition.rules"), "utf8");
const transEnv = await initializeTestEnvironment({
  projectId: "cosmepack-trans-test",
  firestore: { rules: TRANS_RULES, host: "127.0.0.1", port: 8080 },
});
await transEnv.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  await setDoc(doc(db, "staff_secrets", "kim"), { hash: "$argon2id$v=19$m=19456,t=2,p=1$aaaa$bbbb", role: "staff" });
  await setDoc(doc(db, "accounts", "kim"), { username: "kim", role: "staff", active: true });
  await setDoc(doc(db, "proposals", "P1"), { clientName: "시험고객사" });
  await setDoc(doc(db, "audit_log", "L1"), { event: "login_ok" });
});
const transAnon = transEnv.authenticatedContext("anon-uid", { provider_id: "anonymous" });
const _tDbs = new Map();
const tDb = (c) => { if (!_tDbs.has(c)) _tDbs.set(c, c.firestore()); return _tDbs.get(c); };

console.log("\n⑨ 전환 기간 규칙 — 비밀번호 해시만 먼저 잠근다");
await check("★익명이 비밀번호 해시를 읽지 못한다", () => assertFails(getDoc(doc(tDb(transAnon), "staff_secrets", "kim"))));
await check("★익명이 비밀번호 해시를 쓰지 못한다",
  () => assertFails(setDoc(doc(tDb(transAnon), "staff_secrets", "kim"), { hash: "x" })));
await check("★익명이 잠긴 권한을 고치지 못한다",
  () => assertFails(setDoc(doc(tDb(transAnon), "staff_secrets", "kim"), { role: "admin" }, { merge: true })));
await check("★익명이 비밀번호 해시를 지우지 못한다", () => assertFails(deleteDoc(doc(tDb(transAnon), "staff_secrets", "kim"))));
await check("★익명이 기록을 고치지 못한다",
  () => assertFails(setDoc(doc(tDb(transAnon), "audit_log", "L1"), { event: "지움" }, { merge: true })));
await check("★익명이 기록을 지우지 못한다", () => assertFails(deleteDoc(doc(tDb(transAnon), "audit_log", "L1"))));
/* 기존 기능은 끊기지 않는다 — 이게 전환 기간 규칙의 요점이다 */
await check("기존 고객 링크는 그대로 읽힌다", () => assertSucceeds(getDoc(doc(tDb(transAnon), "proposals", "P1"))));
await check("기존 화면의 쓰기도 그대로 된다",
  () => assertSucceeds(setDoc(doc(tDb(transAnon), "proposals", "P1"), { viewCount: 1 }, { merge: true })));
/* ⚠️ 남는 구멍을 숨기지 않는다 — 규칙만으로는 못 막는다. 서버가 막는다. */
await check("⚠️ 익명이 accounts 의 권한을 고칠 수는 **있다** (규칙으로는 못 막는다)",
  () => assertSucceeds(setDoc(doc(tDb(transAnon), "accounts", "kim"), { role: "admin" }, { merge: true })));
await check("★그래서 전환 규칙 글에 그 구멍과 대책이 적혀 있다", () => {
  assert.match(TRANS_RULES, /accounts 의 role 을 믿지 않습니다|role 을 믿지 않습니다/);
});
/* ★ 넓은 허용 규칙이 금지 규칙을 이기지 않는지 — 규칙 글 자체로도 확인한다.
   (여러 규칙이 걸리면 하나라도 허용하면 허용되므로, 넓은 규칙의 조건 안에
    예외가 들어 있어야 한다. 13차 §338) */
await check("★넓은 허용 규칙의 조건 자체에 staff_secrets 예외가 들어 있다", () => {
  const code = TRANS_RULES.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  assert.match(code, /col\s*!=\s*'staff_secrets'/);
  /* 조건 없는 전면 허용이 남아 있으면 안 된다 */
  assert.equal(/allow\s+read\s*,\s*write\s*:\s*if\s+request\.auth\s*!=\s*null\s*;/.test(code), false);
});
await check("★전환 규칙에 staff_secrets 를 여는 match 가 아예 없다", () => {
  const code = TRANS_RULES.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  assert.equal(/match\s+\/staff_secrets\//.test(code), false);
});
await check("★전환 규칙이 최종 규칙이 아님을 글로 밝힌다", () => {
  assert.match(TRANS_RULES, /최종 규칙이 아닙니다/);
});
await transEnv.cleanup();

/* ═══════════ ⑩ 최종 규칙 — 익명을 닫는다 ═══════════ */
const FINAL_RULES = readFileSync(join(here, "..", "rules", "final.rules"), "utf8");
const finEnv = await initializeTestEnvironment({
  projectId: "cosmepack-final-test",
  firestore: { rules: FINAL_RULES, host: "127.0.0.1", port: 8080 },
});
await finEnv.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  await setDoc(doc(db, "staff_secrets", "kim"), { hash: "$argon2id$x", role: "staff" });
  await setDoc(doc(db, "accounts", "kim"), { username: "kim", role: "staff", active: true });
  await setDoc(doc(db, "proposals", "P1"), { clientName: "시험고객사" });
  await setDoc(doc(db, "audit_log", "L1"), { event: "login_ok" });
});
const finAnon = finEnv.authenticatedContext("anon-uid", { provider_id: "anonymous" });
const finStaff = finEnv.authenticatedContext("staff-uid", { staff: true, provider: "cosmepack-staff", role: "staff" });
const finNobody = finEnv.unauthenticatedContext();
const finOwner = finEnv.authenticatedContext("owner-uid", { staff: true, provider: "cosmepack-staff", role: "admin" });
const _fDbs = new Map();
const fDb = (c) => { if (!_fDbs.has(c)) _fDbs.set(c, c.firestore()); return _fDbs.get(c); };

console.log("\n⑩ 최종 규칙 — 익명을 닫는다");
await check("★익명은 업무 자료를 읽지 못한다", () => assertFails(getDoc(doc(fDb(finAnon), "proposals", "P1"))));
await check("★익명은 업무 자료를 쓰지 못한다",
  () => assertFails(setDoc(doc(fDb(finAnon), "proposals", "P1"), { viewCount: 1 }, { merge: true })));
await check("★익명은 직원 명단을 읽지 못한다", () => assertFails(getDoc(doc(fDb(finAnon), "accounts", "kim"))));
await check("★★익명이 accounts 의 권한을 고치던 구멍이 닫혔다",
  () => assertFails(setDoc(doc(fDb(finAnon), "accounts", "kim"), { role: "admin" }, { merge: true })));
await check("★로그인하지 않은 사람도 아무것도 못 읽는다", () => assertFails(getDoc(doc(fDb(finNobody), "proposals", "P1"))));

await check("직원은 업무 자료를 읽는다", () => assertSucceeds(getDoc(doc(fDb(finStaff), "proposals", "P1"))));
await check("직원은 업무 자료를 쓴다",
  () => assertSucceeds(setDoc(doc(fDb(finStaff), "proposals", "P1"), { viewCount: 1 }, { merge: true })));
await check("직원은 명단을 읽는다", () => assertSucceeds(getDoc(doc(fDb(finStaff), "accounts", "kim"))));
await check("★직원도 명단을 직접 고치지는 못한다 (계정관리는 서버를 거친다)",
  () => assertFails(setDoc(doc(fDb(finStaff), "accounts", "kim"), { role: "admin" }, { merge: true })));
await check("★직원도 비밀번호 보관소를 읽지 못한다", () => assertFails(getDoc(doc(fDb(finStaff), "staff_secrets", "kim"))));
await check("★직원도 기록을 읽지 못한다", () => assertFails(getDoc(doc(fDb(finStaff), "audit_log", "L1"))));
await check("★직원도 기록을 지우지 못한다", () => assertFails(deleteDoc(doc(fDb(finStaff), "audit_log", "L1"))));

await check("★넓은 허용 규칙 조건 안에 세 가지 예외가 모두 들어 있다", () => {
  const code = FINAL_RULES.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  assert.match(code, /col\s*!=\s*'accounts'/);
  assert.match(code, /col\s*!=\s*'staff_secrets'/);
  assert.match(code, /col\s*!=\s*'audit_log'/);
});
await check("★익명을 그냥 통과시키는 조건이 남아 있지 않다", () => {
  const code = FINAL_RULES.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  assert.equal(/if\s+request\.auth\s*!=\s*null\s*(&&\s*col|;|$)/m.test(code.replace(/function isStaff[\s\S]*?\}/, "")), false);
});
/* ═══════════ ⑪ 최종 규칙 — 업체 연결 보호 (2026-12-22 저장 안정성 지시서 1항·2항) ═══════════
   구버전 화면은 _wv(서버 시각) 칸을 만들지 못한다. 그 상태로 업체 연결을 바꾸면 막혀야 한다.
   ⚠️ 금액·상태 같은 일상 저장은 **그대로 되어야 한다** — 직원 업무를 일괄 차단하지 않는다. */
await finEnv.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  await setDoc(doc(db, "clients", "CA"), { name: "옛이름상사" });
  await setDoc(doc(db, "clients", "CB"), { name: "새이름상사" });
  await setDoc(doc(db, "clients", "CM"), { name: "병합된업체", mergedInto: "CA" });
  await setDoc(doc(db, "proposals", "L1"), { clientName: "옛이름상사", clientId: "CA", totalAmount: 100 });
  await setDoc(doc(db, "proposals", "L2"), { clientName: "옛이름상사", clientId: "CA" });
  await setDoc(doc(db, "proposals", "L3"), { clientName: "옛이름상사", clientId: "CA" });
  await setDoc(doc(db, "invoices", "L4"), { clientName: "옛이름상사" });
  await setDoc(doc(db, "clients", "CX"), { name: "옛이름상사" });
});
console.log("\n⑪ 최종 규칙 — 업체 연결 보호");
await check("★★구버전처럼 표시 없이 업체명을 바꾸면 막힌다",
  () => assertFails(setDoc(doc(fDb(finStaff), "proposals", "L1"), { clientName: "새이름상사" }, { merge: true })));
await check("★★구버전처럼 표시 없이 인보이스 업체명도 바꾸지 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "invoices", "L4"), { clientName: "새이름상사" }, { merge: true })));
await check("★★구버전처럼 표시 없이 업체 상호도 바꾸지 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "clients", "CX"), { name: "새이름상사" }, { merge: true })));
await check("금액·상태 같은 일상 저장은 표시가 없어도 된다 (업무를 막지 않는다)",
  () => assertSucceeds(setDoc(doc(fDb(finStaff), "proposals", "L1"), { totalAmount: 200, status: "견적제출" }, { merge: true })));
await check("새 프로그램에서 **등록된 업체를 골라** 바꾸는 것은 된다",
  () => assertSucceeds(setDoc(doc(fDb(finStaff), "proposals", "L2"),
    { clientName: "새이름상사", clientId: "CB", _wv: serverTimestamp() }, { merge: true })));

/* ★★ _wv 표시가 있다는 이유만으로 받아 주지 않는다 (지시서 2항) */
await check("★★표시가 있어도 업체명만 바꿔 어긋나게 하지 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "proposals", "L1"),
    { clientName: "엉뚱한이름", _wv: serverTimestamp() }, { merge: true })));
await check("★★표시가 있어도 없는 업체 번호로는 연결하지 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "proposals", "L1"),
    { clientId: "NOPE", clientName: "아무개", _wv: serverTimestamp() }, { merge: true })));
await check("★★표시가 있어도 병합된 옛 업체로는 연결하지 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "proposals", "L1"),
    { clientId: "CM", clientName: "병합된업체", _wv: serverTimestamp() }, { merge: true })));
await check("★★표시가 있어도 이름과 번호가 어긋나면 막힌다",
  () => assertFails(setDoc(doc(fDb(finStaff), "proposals", "L1"),
    { clientId: "CB", clientName: "엉뚱한이름", _wv: serverTimestamp() }, { merge: true })));
await check("고객사 ID 가 없는 제안서의 금액·상태 수정은 그대로 된다",
  () => assertSucceeds(setDoc(doc(fDb(finStaff), "proposals", "P1"),
    { totalAmount: 5000, status: "견적제출" }, { merge: true })));
await check("★★고객사 ID 를 빈 값으로 덮어쓰지 못한다 (끊겠다는 표시가 없으면)",
  () => assertFails(setDoc(doc(fDb(finStaff), "proposals", "L3"), { clientId: "", _wv: serverTimestamp() }, { merge: true })));
await check("끊겠다고 적으면 연결을 끊을 수 있다",
  () => assertSucceeds(setDoc(doc(fDb(finStaff), "proposals", "L3"),
    { clientId: "", clientUnlinkedAt: "2026-12-22 19:00", _wv: serverTimestamp() }, { merge: true })));
await check("★★옛 임시 번호(숫자)는 고객사 ID 로 저장되지 않는다",
  () => assertFails(setDoc(doc(fDb(finStaff), "proposals", "L2"),
    { clientId: "1785754837963.8948", _wv: serverTimestamp() }, { merge: true })));
await check("제안서를 새로 만드는 것은 그대로 된다",
  () => assertSucceeds(setDoc(doc(fDb(finStaff), "proposals", "L9"), { clientName: "새 제안서", clientId: "" })));
await check("★옛 임시 번호로는 새로 만들지도 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "proposals", "L8"), { clientName: "x", clientId: "1785754837963.8948" })));
await check("★병합된 옛 업체로는 새로 만들지도 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "proposals", "L7"), { clientName: "병합된업체", clientId: "CM" })));
await check("등록된 업체를 골라 새로 만드는 것은 된다",
  () => assertSucceeds(setDoc(doc(fDb(finStaff), "proposals", "L6"), { clientName: "새이름상사", clientId: "CB" })));
await check("★★신규 제안서는 이름과 번호가 어긋나면 만들지 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "proposals", "L5"), { clientName: "엉뚱한이름", clientId: "CB" })));
await check("★인보이스는 그때의 업체명을 그대로 들고 와 발행할 수 있다 (옛 상호 유지)",
  () => assertSucceeds(setDoc(doc(fDb(finStaff), "invoices", "L10"), { clientName: "발행 당시 옛 상호", clientId: "CB" })));
await check("★그래도 인보이스를 병합된 옛 업체로는 발행하지 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "invoices", "L11"), { clientName: "병합된업체", clientId: "CM" })));

/* ★★ 업체 문서 — 상호와 병합·과거 번호는 브라우저에서 못 바꾼다 (지시서 2항 ①·④) */
await check("★★일반 직원은 브라우저에서 업체 상호를 바꾸지 못한다 (표시가 있어도)",
  () => assertFails(setDoc(doc(fDb(finStaff), "clients", "CA"), { name: "직원이바꾼이름", _wv: serverTimestamp() }, { merge: true })));
await check("★★관리자도 브라우저에서는 업체 상호를 바꾸지 못한다 (서버 창구에서만)",
  () => assertFails(setDoc(doc(fDb(finOwner), "clients", "CA"), { name: "관리자가바꾼이름", _wv: serverTimestamp() }, { merge: true })));
await check("업체의 연락처·메모·태그는 전과 같이 고친다",
  () => assertSucceeds(setDoc(doc(fDb(finStaff), "clients", "CA"), { contact: "010-0000-0000", note: "메모" }, { merge: true })));
await check("★★병합 표시(mergedInto)를 브라우저에서 바꾸지 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "clients", "CM"), { mergedInto: "" }, { merge: true })));
await check("★★병합 표시를 새로 붙이지도 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "clients", "CA"), { mergedInto: "CB" }, { merge: true })));
await check("★★옛 내부 번호(id·legacyId)를 브라우저에서 바꾸지 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "clients", "CA"), { id: 1785754837963.8948 }, { merge: true })));
await check("★업체 등록은 전과 같이 된다",
  () => assertSucceeds(setDoc(doc(fDb(finStaff), "clients", "CNEW"), { name: "새로등록한업체", contact: "010-1111-2222" })));
/* ★★ 새 업체를 만들면서 보호 칸을 넣어 위조하지 못한다 (2026-12-23 지시서 1항) */
await check("★★새 업체에 병합 표시를 넣어 만들지 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "clients", "CF1"), { name: "가짜업체", mergedInto: "CA" })));
await check("★★새 업체에 다른 회사의 옛 내부 번호를 넣어 만들지 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "clients", "CF2"), { name: "가짜업체", id: 1785754837963.8948 })));
await check("★★새 업체에 과거 번호(legacyId)를 넣어 만들지 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "clients", "CF3"), { name: "가짜업체", legacyId: "1797231199248" })));
await check("★★새 업체에 상호 변경 기록을 꾸며 넣지 못한다",
  () => assertFails(setDoc(doc(fDb(finStaff), "clients", "CF4"), { name: "가짜업체", nameBefore: "옛이름상사" })));
await check("★업체 등록 화면이 보내는 칸만 있으면 그대로 등록된다",
  () => assertSucceeds(setDoc(doc(fDb(finStaff), "clients", "CNEW2"),
    { name: "정상등록업체", ceoName: "홍길동", address: "서울", contact: "010-2222-3333", channel: "카카오채널", difficulty: "표준", note: "메모", attachments: [] })));
await check("업체 삭제는 여전히 막혀 있다",
  () => assertFails(deleteDoc(doc(fDb(finOwner), "clients", "CA"))));

await finEnv.cleanup();

await env.cleanup();

console.log(`\n새 보안 규칙 — 통과 ${passed}건 / 실패 ${failed.length}건`);
for (const f of failed) console.log("  실패: " + f);
process.exit(failed.length ? 1 : 0);
