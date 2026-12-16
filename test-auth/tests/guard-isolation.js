/* 시험 환경이 운영과 섞이지 않았는지 확인한다 — 다른 시험보다 먼저 돈다.
   13차 §370 — "실제 운영 Firestore 와 운영 인증정보는 시험 환경에 연결하지 마세요." */
"use strict";

const fs = require("fs");
const path = require("path");

/* 찾을 표시 — 조각으로 적어 둔다. 그래야 이 파일 자신이 걸리지 않는다. */
const KEY_MARK = "BEGIN " + "PRIVATE KEY";
const SA_MARK = "service" + "_account";

const problems = [];
const root = path.join(__dirname, "..", "..");

/* ① 운영 Firebase 프로젝트 ID 가 시험 설정에 들어 있으면 안 된다 */
const PROD_PROJECT = "cosmepack-quotatio";
for (const rel of ["test-auth/firebase.json", ".github/workflows/auth-emulator-verify.yml", "test-auth/tests/rules.spec.mjs"]) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) { problems.push(`${rel} 가 없다`); continue; }
  const s = fs.readFileSync(p, "utf8");
  if (s.indexOf(PROD_PROJECT) >= 0) problems.push(`${rel} 에 운영 프로젝트 ID 가 들어 있다`);
}

/* ② 서비스 계정 키 비슷한 것이 저장소에 들어오지 않았는지 */
function walk(dir, hit) {
  for (const name of fs.readdirSync(dir)) {
    if (name === ".git" || name === "node_modules") continue;
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, hit);
    else if (/\.(json|js|mjs|yml|yaml|pem|key|txt)$/i.test(name) && st.size < 2000000) {
      if (p === __filename) continue;   // 이 파일은 찾는 글자 자체를 담고 있다
      const s = fs.readFileSync(p, "utf8");
      if (s.indexOf(KEY_MARK) >= 0) hit.push(p + " 에 비밀키가 들어 있다");
      if (new RegExp('"type"\\s*:\\s*"' + SA_MARK + '"').test(s)) hit.push(p + " 에 서비스 계정 키가 들어 있다");
    }
  }
}
const keyHits = [];
walk(root, keyHits);
for (const h of keyHits) problems.push(h);

/* ③ 시험 코드가 운영 환경변수를 읽지 않는지 */
const SPEC = fs.readFileSync(path.join(root, "test-auth", "tests", "rules.spec.mjs"), "utf8");
if (/GOOGLE_APPLICATION_CREDENTIALS|FIREBASE_SERVICE_ACCOUNT|SERVICE_ACCOUNT_KEY/.test(SPEC)) {
  problems.push("규칙 시험이 운영 인증정보 환경변수를 읽는다");
}
/* 에뮬레이터 주소만 보는지 */
if (SPEC.indexOf("127.0.0.1") < 0) problems.push("규칙 시험이 에뮬레이터(127.0.0.1)를 가리키지 않는다");

/* ④ 시험용 규칙 초안이 운영에 게시되는 경로에 놓여 있지 않은지 */
if (fs.existsSync(path.join(root, "firebase.json"))) {
  problems.push("저장소 맨 위에 firebase.json 이 있다 — 운영 배포로 규칙이 함께 올라갈 수 있다");
}
if (fs.existsSync(path.join(root, "firestore.rules"))) {
  problems.push("저장소 맨 위에 firestore.rules 가 있다 — 운영에 게시될 수 있다");
}
if (fs.existsSync(path.join(root, "mfg-links.rules"))) {
  problems.push("저장소 맨 위에 mfg-links.rules 가 있다 — 운영에 게시될 수 있다");
}

/* ⑥ 두 데이터베이스의 규칙을 한 파일로 섞지 않았는지 (13차 §336) */
const DEF = fs.readFileSync(path.join(root, "test-auth", "rules", "firestore.rules"), "utf8");
if (/match\s+\/mfgLinks\//.test(DEF.replace(/\/\*[\s\S]*?\*\//g, ""))) {
  problems.push("(default) 규칙에 mfgLinks 가 들어 있다 — 그것은 mfg-links 데이터베이스에 있다");
}
if (!fs.existsSync(path.join(root, "test-auth", "rules", "mfg-links.rules"))) {
  problems.push("mfg-links 데이터베이스의 규칙 초안이 없다");
}

/* ⑤ 운영 index.html 이 이 작업으로 바뀌지 않았는지 — 기준 9·10 */
const INDEX = path.join(root, "index.html");
if (fs.existsSync(INDEX)) {
  const s = fs.readFileSync(INDEX, "utf8");
  if (s.indexOf("signInWithCustomToken") >= 0) {
    problems.push("운영 화면 코드(index.html)에 커스텀 토큰 로그인이 들어갔다 — 이번 단계에서는 바꾸지 않기로 했다");
  }
  if (s.indexOf("staff_secrets") >= 0) {
    problems.push("운영 화면 코드(index.html)가 비밀번호 컬렉션을 본다");
  }
}

if (problems.length) {
  console.log("시험 환경 격리 확인 — 문제 " + problems.length + "건");
  for (const p of problems) console.log("  · " + p);
  process.exit(1);
}
console.log("시험 환경 격리 확인 — 이상 없음 (운영 프로젝트·비밀키·운영 화면 코드 모두 건드리지 않았다)");
