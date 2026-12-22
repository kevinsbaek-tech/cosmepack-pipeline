/* 일반 조회(HTTPS) 자료 계층 — 실제 DB 상대 시험 (시험 환경 전용)
 *
 *  운영 DB 를 건드리지 않는다. 로컬 Firestore 에뮬레이터에 **운영과 같은 보안 규칙**을 올리고,
 *  index.html 에서 떼어낸 진짜 자료 계층 코드로 읽고 쓴다.
 *
 *  확인하는 것 (대표님 지시서 5항)
 *    · 일반 조회 정상 작동
 *    · 조회 실패 및 연결 끊김 → 기존 자료를 지우지 않는다
 *    · 여러 직원의 동시 수정과 저장 → 먼저 고친 자료를 덮어쓰지 않는다
 *    · 기존 데이터 보존 → 보낸 칸만 고친다
 *    · 관리자 및 일반 직원 권한
 *
 *  돌리는 법 (CI):
 *    npx firebase emulators:exec --only firestore --project cosmepack-rules-test \
 *      --config test-auth/firebase.json "node test-auth/tests/rest-e2e.mjs"
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..", "..");
const PROJECT = process.env.GCLOUD_PROJECT || "cosmepack-rules-test";
const EMU = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
const SRC = fs.readFileSync(path.join(ROOT, "src", "app.jsx"), "utf8");

/* ── index.html 에서 자료 계층을 그대로 떼어낸다 ── */
function cut(startMark, endMark) {
  const i = SRC.indexOf(startMark);
  if (i < 0) throw new Error("찾지 못함: " + startMark);
  const j = SRC.indexOf(endMark, i);
  return SRC.slice(i, j);
}
function cutNamed(name) {
  const m = new RegExp("(^|\\n)(async\\s+)?function\\s+" + name + "\\s*\\(").exec(SRC);
  if (!m) throw new Error("함수를 찾지 못함: " + name);
  const start = m.index + (m[1] ? 1 : 0);
  let i = SRC.indexOf("{", SRC.indexOf("(", start));
  let depth = 0;
  for (; i < SRC.length; i++) {
    if (SRC[i] === "{") depth++;
    else if (SRC[i] === "}") { depth--; if (depth === 0) break; }
  }
  return SRC.slice(start, i + 1);
}
const LAYER = cutNamed("pruneUndefined") + "\n" + cutNamed("parseCreatedAt") + "\n" +
  cut("const FS_HOST = ()", "/* ===================== 구글 드라이브 썸네일 변환");

/* ── 에뮬레이터가 받아 주는 직원 토큰 (서명 없는 시험용) ── */
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function staffToken(uid, role) {
  const now = Math.floor(Date.now() / 1000);
  return [
    b64({ alg: "none", typ: "JWT" }),
    b64({
      iss: "https://securetoken.google.com/" + PROJECT, aud: PROJECT,
      sub: uid, user_id: uid, auth_time: now, iat: now, exp: now + 3600,
      staff: true, provider: "cosmepack-staff", role: role,
      firebase: { sign_in_provider: "custom", identities: {} },
    }),
    "",
  ].join(".");
}

/* ── 자료 계층을 한 벌 만든다 (직원 한 명에 해당) ── */
function makeClient(token) {
  const sandbox = {
    console, JSON, Object, Array, String, Number, Boolean, Math, Date, Map, Set, Error, Promise,
    isNaN, parseInt, parseFloat, encodeURIComponent, decodeURIComponent, Uint8Array, Buffer,
    setTimeout, clearTimeout, setInterval, clearInterval, fetch,
    db: {},
    USE_EMULATOR: true,
    FS_EMULATOR_HOST: "http://" + EMU,
    firebaseConfig: { projectId: PROJECT },
    auth: { currentUser: token ? { getIdToken: async () => token } : null },
    document: { hidden: false, addEventListener() {}, removeEventListener() {}, activeElement: null, querySelector: () => null },
    window: {
      addEventListener() {}, removeEventListener() {},
      alert() {},
      crypto: { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a; } },
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(LAYER, sandbox, { filename: "index.html(자료계층)" });
  return sandbox;
}

/* ── 규칙을 거치지 않고 밑자료를 깔기 위한 관리 통로 ── */
async function seed(collection, id, fields) {
  const res = await fetch(
    `http://${EMU}/v1/projects/${PROJECT}/databases/(default)/documents/${collection}/${id}`,
    { method: "PATCH", headers: { authorization: "Bearer owner", "content-type": "application/json" }, body: JSON.stringify({ fields }) },
  );
  if (!res.ok) throw new Error("밑자료 넣기 실패 " + res.status + " " + (await res.text()));
}
const S = (v) => ({ stringValue: v });

let pass = 0;
const fails = [];
async function ok(name, fn) {
  try { await fn(); pass++; console.log("  ✓ " + name); }
  catch (e) { fails.push(name + " — " + ((e && e.message) || e)); console.log("  ✗ " + name); }
}

/* ══════════════════════ 시험 ══════════════════════ */
console.log("\n일반 조회 자료 계층 — 실제 DB(에뮬레이터) 시험\n");

await seed("clients", "c1", { name: S("가나다화장품"), memo: S("원래 메모"), phone: S("010-0000-0000") });
await seed("clients", "c2", { name: S("라마바코스메틱"), memo: S("둘째") });
await seed("proposals", "p1", { title: S("제안서 하나"), clientId: S("c1") });

const 관리자 = makeClient(staffToken("baek", "admin"));
const 직원 = makeClient(staffToken("lee", "staff"));
const 비로그인 = makeClient(null);

await ok("1 직원 토큰으로 목록이 정상 조회된다", async () => {
  const list = await 관리자.fsRestList("clients");
  assert.equal(list.length, 2);
  assert.ok(list.find((x) => x.id === "c1" && x.name === "가나다화장품"));
});

await ok("2 일반 직원도 업무 자료를 조회한다", async () => {
  const list = await 직원.fsRestList("proposals");
  assert.equal(list.length, 1);
  assert.equal(list[0].title, "제안서 하나");
});

await ok("3 ★로그인하지 않으면 자료를 읽지 못한다", async () => {
  let blocked = false;
  try { await 비로그인.fsRestList("clients"); } catch (e) { blocked = true; }
  assert.ok(blocked, "로그인 없이 자료가 읽혔다");
});

await ok("4 ★자료가 없는 컬렉션은 0건으로 돌아온다 (실패가 아니다)", async () => {
  const list = await 관리자.fsRestList("samples");
  assert.ok(Array.isArray(list));
  assert.equal(list.length, 0);
});

await ok("5 저장한 내용이 실제로 반영된다", async () => {
  await 관리자.fsRestSet("clients", "c1", { memo: "고친 메모" }, { guard: false });
  const again = await 관리자.fsRestGet("clients", "c1");
  assert.equal(again.memo, "고친 메모");
});

await ok("6 ★보낸 칸만 고치고 나머지 칸은 그대로 남는다", async () => {
  const before = await 관리자.fsRestGet("clients", "c1");
  await 관리자.fsRestSet("clients", "c1", { memo: "또 고침" });
  const after = await 관리자.fsRestGet("clients", "c1");
  assert.equal(after.memo, "또 고침");
  assert.equal(after.name, before.name, "이름 칸이 사라졌다");
  assert.equal(after.phone, before.phone, "연락처 칸이 사라졌다");
});

await ok("7 ★두 직원이 같은 자료를 고치면 나중 저장이 덮어쓰지 않는다", async () => {
  await seed("clients", "c3", { name: S("동시수정시험"), memo: S("처음") });
  const a = await 관리자.fsRestList("clients");      // 관리자가 불러온다
  const b = await 직원.fsRestList("clients");        // 직원도 같은 시점에 불러온다
  assert.ok(a.find((x) => x.id === "c3") && b.find((x) => x.id === "c3"));

  await 관리자.fsRestSet("clients", "c3", { memo: "관리자가 먼저 고침" });   // 먼저 저장 → 성공

  let conflict = false;
  try { await 직원.fsRestSet("clients", "c3", { memo: "직원이 나중에 고침" }); }
  catch (e) { conflict = /먼저 수정/.test(e.message); }
  assert.ok(conflict, "나중 저장이 앞선 수정을 덮어썼다");

  const now = await 관리자.fsRestGet("clients", "c3");
  assert.equal(now.memo, "관리자가 먼저 고침", "앞선 수정 내용이 사라졌다");
});

await ok("8 다시 불러온 뒤에는 정상적으로 저장된다", async () => {
  await 직원.fsRestList("clients");                                    // 최신 상태를 다시 받는다
  await 직원.fsRestSet("clients", "c3", { memo: "직원이 다시 고침" });   // 이제는 성공해야 한다
  const now = await 관리자.fsRestGet("clients", "c3");
  assert.equal(now.memo, "직원이 다시 고침");
});

await ok("9 서버 시각이 필요한 칸이 실제로 채워진다", async () => {
  const r = await 관리자.fsAdd("clients", { name: "새 업체", createdAt: new Date().toISOString() });
  const made = await 관리자.fsRestGet("clients", r.id);
  assert.ok(made, "새로 만든 자료를 찾지 못했다");
  assert.ok(made._serverCreatedAt, "서버 시각 칸이 비어 있다");
  /* 뒷정리로 지우지 않는다 — 업체는 브라우저에서 지울 수 없다 (2026-12-22 삭제 보안 강화).
     에뮬레이터는 시험마다 새로 뜨므로 남겨 두어도 된다. */
});

await ok("10 ★연결이 끊기면 예외가 나고 기존 자료는 그대로다", async () => {
  const 끊김 = makeClient(staffToken("baek", "admin"));
  끊김.FS_EMULATOR_HOST = "http://127.0.0.1:65533";       // 아무도 없는 주소
  let dataCalls = 0, errCalls = 0;
  const stop = 끊김.fsSubscribe("clients", () => { dataCalls++; }, () => { errCalls++; });
  await new Promise((r) => setTimeout(r, 6000));
  stop();
  assert.equal(dataCalls, 0, "연결이 끊겼는데 목록을 덮어썼다");
  assert.equal(errCalls, 1, "연결 끊김을 알리지 않았다");
  const 살아있는 = await 관리자.fsRestList("clients");
  assert.ok(살아있는.length >= 3, "원래 자료가 줄었다");
});

await ok("11 ★조회가 실패한 자료는 저장이 막힌다", async () => {
  const 끊김 = makeClient(staffToken("baek", "admin"));
  끊김.FS_EMULATOR_HOST = "http://127.0.0.1:65533";
  const stop = 끊김.fsSubscribe("clients", () => {}, () => {});
  await new Promise((r) => setTimeout(r, 6000));
  stop();
  const before = await 관리자.fsRestGet("clients", "c1");
  let blocked = false;
  try { await 끊김.fsUpdate("clients", "c1", { memo: "빈 화면 덮어쓰기" }); }
  catch (e) { blocked = /불러오지 못했습니다/.test(e.message); }
  assert.ok(blocked, "실패 상태인데 저장이 막히지 않았다");
  const now = await 관리자.fsRestGet("clients", "c1");
  assert.equal(now.memo, before.memo, "기존 내용이 덮어써졌다");
});

await ok("12 ★직원 인증정보(staff_secrets)는 직원도 읽지 못한다", async () => {
  await seed("staff_secrets", "someone", { role: S("staff") });
  let blocked = false;
  try { await 관리자.fsRestList("staff_secrets"); } catch (e) { blocked = true; }
  assert.ok(blocked, "인증정보 저장소가 브라우저에서 읽혔다");
});

await ok("13 삭제가 정상 작동한다 (업무 자료)", async () => {
  /* 업체·공장·제품이 아닌 모음은 전과 같이 지울 수 있어야 한다 */
  await seed("proposals", "zz", { clientName: S("지울 제안서") });
  await 관리자.fsRestDelete("proposals", "zz");
  assert.equal(await 관리자.fsRestGet("proposals", "zz"), null);
});

await ok("★★14 업체·공장·제품은 브라우저에서 지울 수 없다 (서버 창구로만)", async () => {
  for (const 모음 of ["clients", "factories", "products"]) {
    await seed(모음, "zz", { name: S("지우면 안 되는 자료") });
    let 막힘 = false;
    try { await 관리자.fsRestDelete(모음, "zz"); } catch (e) { 막힘 = true; }
    assert.ok(막힘, 모음 + " 가 브라우저에서 지워졌다");
    assert.ok(await 관리자.fsRestGet(모음, "zz"), 모음 + " 가 실제로 사라졌다");
  }
});

await ok("★★15 업체·공장·제품의 등록과 수정은 그대로 된다 (직원 업무를 막지 않는다)", async () => {
  /* 공장·제품은 이름까지 전과 같이 고친다 */
  for (const 모음 of ["factories", "products"]) {
    const r = await 관리자.fsAdd(모음, { name: "새 자료" });
    await 관리자.fsRestSet(모음, r.id, { name: "고친 이름" }, { guard: false });
    const 읽음 = await 관리자.fsRestGet(모음, r.id);
    assert.equal(읽음 && 읽음.name, "고친 이름", 모음 + " 수정이 저장되지 않았다");
  }
  /* 업체는 등록과 그 밖의 칸 수정이 그대로 된다.
     ⚠️ 상호(name)만은 브라우저에서 못 바꾼다 — 연결된 자료가 줄줄이 따라 바뀌므로
        관리자 전용 서버 창구에서만 한다 (2026-12-23 지시서 2항 ①). */
  const c = await 관리자.fsAdd("clients", { name: "새 업체", memo: "처음" });
  await 관리자.fsRestSet("clients", c.id, { memo: "고친 메모", contact: "010-1234-5678" }, { guard: false });
  const 업체 = await 관리자.fsRestGet("clients", c.id);
  assert.equal(업체 && 업체.memo, "고친 메모", "업체 수정이 저장되지 않았다");
  assert.equal(업체 && 업체.name, "새 업체", "업체 상호가 바뀌었다");
});

/* ═══════════════════════════════════════════════════════════════════
   저장 안정성 — 구버전 화면 차단과 고객사 연결 보호
   (2026-12-22 「운영 데이터 저장 안정성 최종 개선」 지시서 1항·2항·3항)

   ⚠️ 여기서는 **실제 저장 단계**(보안 규칙)를 본다. 화면 안내가 아니라,
      옛 화면이 보내는 것과 **똑같은 모양의 요청**을 직접 만들어 쏴 본다.
   ═══════════════════════════════════════════════════════════════════ */

/** 구버전 화면이 보내던 저장 — _wv 칸이 없다 (그 코드 자체가 없었다) */
async function 구버전저장(token, collection, id, fields) {
  const name = `projects/${PROJECT}/databases/(default)/documents/${collection}/${id}`;
  const res = await fetch(`http://${EMU}/v1/projects/${PROJECT}/databases/(default)/documents:commit`, {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ writes: [{
      update: { name, fields },
      updateMask: { fieldPaths: Object.keys(fields) },
      updateTransforms: [{ fieldPath: "_syncAt", setToServerValue: "REQUEST_TIME" }],
    }] }),
  });
  return res.ok;
}
const 관리자토큰 = staffToken("baek", "admin");

await seed("clients", "cL", { name: S("옛이름상사") });
await seed("clients", "cN", { name: S("새이름상사") });
await seed("clients", "cM", { name: S("병합된업체"), mergedInto: S("cL") });
await seed("proposals", "sp1", { clientName: S("옛이름상사"), clientId: S("cL"), totalAmount: { integerValue: "1000" } });
await seed("proposals", "sp2", { clientName: S("옛이름상사"), clientId: S("cL") });
await seed("proposals", "sp3", { clientName: S("옛이름상사"), clientId: S("cL") });
await seed("invoices", "si1", { clientName: S("옛이름상사") });

await ok("★★16 구버전 화면은 업체명을 바꾸지 못한다 (옛 병합 기능이 돌아가도 막힌다)", async () => {
  const 됨 = await 구버전저장(관리자토큰, "proposals", "sp1", { clientName: S("새이름상사") });
  assert.equal(됨, false, "구버전 모양의 저장이 업체명을 바꿨다");
  const now = await 관리자.fsRestGet("proposals", "sp1");
  assert.equal(now.clientName, "옛이름상사", "업체명이 바뀌었다");
});

await ok("★★16-2 구버전 화면은 인보이스 업체명도 바꾸지 못한다", async () => {
  const 됨 = await 구버전저장(관리자토큰, "invoices", "si1", { clientName: S("새이름상사") });
  assert.equal(됨, false);
  const now = await 관리자.fsRestGet("invoices", "si1");
  assert.equal(now.clientName, "옛이름상사");
});

await ok("17 구버전 화면도 금액·상태 같은 일상 저장은 그대로 된다 (업무를 막지 않는다)", async () => {
  const 됨 = await 구버전저장(관리자토큰, "proposals", "sp1", { totalAmount: { integerValue: "2000" }, status: S("견적제출") });
  assert.equal(됨, true, "일상 저장까지 막혔다 — 직원 업무가 멈춘다");
  const now = await 관리자.fsRestGet("proposals", "sp1");
  assert.equal(Number(now.totalAmount), 2000);
});

await ok("18 지금 프로그램에서 등록된 업체를 골라 바꾸는 것은 된다", async () => {
  await 관리자.fsRestList("proposals");
  await 관리자.fsRestSet("proposals", "sp2", { clientName: "새이름상사", clientId: "cN" });
  const now = await 관리자.fsRestGet("proposals", "sp2");
  assert.equal(now.clientName, "새이름상사");
  assert.equal(now.clientId, "cN");
});

await ok("★★18-2 표시가 있어도 업체명만 바꿔 어긋나게 하지 못한다", async () => {
  await 관리자.fsRestList("proposals");
  let 막힘 = false;
  try { await 관리자.fsRestSet("proposals", "sp1", { clientName: "엉뚱한이름" }); } catch (e) { 막힘 = true; }
  assert.ok(막힘, "연결된 업체와 다른 이름이 저장됐다");
  const now = await 관리자.fsRestGet("proposals", "sp1");
  assert.equal(now.clientName, "옛이름상사");
});

await ok("★★18-3 표시가 있어도 없는 업체·병합된 옛 업체로는 연결하지 못한다", async () => {
  await 관리자.fsRestList("proposals");
  let 없는업체 = false, 병합업체 = false;
  try { await 관리자.fsRestSet("proposals", "sp1", { clientId: "cZZ", clientName: "아무개" }); } catch (e) { 없는업체 = true; }
  await 관리자.fsRestList("proposals");
  try { await 관리자.fsRestSet("proposals", "sp1", { clientId: "cM", clientName: "병합된업체" }); } catch (e) { 병합업체 = true; }
  assert.ok(없는업체, "없는 업체 번호가 저장됐다");
  assert.ok(병합업체, "병합된 옛 업체 번호가 저장됐다");
});

await ok("★★19 고객사 ID 를 빈 값으로 덮어쓰지 못한다 (끊겠다는 표시가 없으면)", async () => {
  await 관리자.fsRestList("proposals");
  let 막힘 = false;
  try { await 관리자.fsRestSet("proposals", "sp3", { clientId: "" }); } catch (e) { 막힘 = true; }
  assert.ok(막힘, "빈 고객사 ID 가 저장됐다");
  const now = await 관리자.fsRestGet("proposals", "sp3");
  assert.equal(now.clientId, "cL", "고객사 연결이 끊겼다");
});

await ok("20 끊겠다고 분명히 적으면 연결을 끊을 수 있다 (직원이 확인한 경우)", async () => {
  await 관리자.fsRestList("proposals");
  await 관리자.fsRestSet("proposals", "sp3", { clientId: "", clientUnlinkedAt: new Date().toISOString() });
  const now = await 관리자.fsRestGet("proposals", "sp3");
  assert.equal(now.clientId, "");
});

await ok("★★21 옛 임시 번호(숫자)는 고객사 ID 로 저장되지 않는다", async () => {
  await 관리자.fsRestList("proposals");
  let 막힘 = false;
  try { await 관리자.fsRestSet("proposals", "sp2", { clientId: "1785754837963.8948" }); } catch (e) { 막힘 = true; }
  assert.ok(막힘, "옛 임시 번호가 저장됐다");
});

await ok("21-2 고객사 ID 가 없는 제안서의 금액·수량·상태 수정은 그대로 된다", async () => {
  await seed("proposals", "sp6", { clientName: S("ID없는업체"), totalAmount: { integerValue: "10" } });
  await 관리자.fsRestList("proposals");
  await 관리자.fsRestSet("proposals", "sp6", { totalAmount: 500, status: "견적제출", totalCbm: 1.2 });
  const now = await 관리자.fsRestGet("proposals", "sp6");
  assert.equal(Number(now.totalAmount), 500);
  assert.equal(now.status, "견적제출");
});

await ok("21-3 고객사 ID 가 없는 신규 제안서의 임시저장은 그대로 된다", async () => {
  const r = await 관리자.fsAdd("proposals", { clientName: "직접입력한이름", clientId: "", createdAt: new Date().toISOString() });
  const made = await 관리자.fsRestGet("proposals", r.id);
  assert.ok(made, "신규 제안서가 저장되지 않았다");
  assert.equal(made.clientId, "");
});

await ok("★★22 구버전 화면은 업체 상호도 바꾸지 못한다", async () => {
  const 됨 = await 구버전저장(관리자토큰, "clients", "c2", { name: S("몰래바꾼이름") });
  assert.equal(됨, false, "구버전 모양의 저장이 업체 상호를 바꿨다");
  const now = await 관리자.fsRestGet("clients", "c2");
  assert.equal(now.name, "라마바코스메틱");
});

await ok("★★22-2 지금 프로그램에서도 브라우저로는 업체 상호를 바꾸지 못한다 (서버 창구에서만)", async () => {
  await 관리자.fsRestList("clients");
  let 막힘 = false;
  try { await 관리자.fsRestSet("clients", "c2", { name: "브라우저가바꾼이름" }); } catch (e) { 막힘 = true; }
  assert.ok(막힘, "브라우저에서 업체 상호가 바뀌었다");
  const now = await 관리자.fsRestGet("clients", "c2");
  assert.equal(now.name, "라마바코스메틱");
});

await ok("22-3 업체의 연락처·메모는 전과 같이 고친다", async () => {
  await 관리자.fsRestList("clients");
  await 관리자.fsRestSet("clients", "c2", { contact: "010-5555-6666", note: "거래 메모" });
  const now = await 관리자.fsRestGet("clients", "c2");
  assert.equal(now.contact, "010-5555-6666");
  assert.equal(now.name, "라마바코스메틱");
});

await ok("★★22-4 병합 표시와 옛 내부 번호는 브라우저에서 바꾸지 못한다", async () => {
  await 관리자.fsRestList("clients");
  let 병합표시 = false, 옛번호 = false;
  try { await 관리자.fsRestSet("clients", "c2", { mergedInto: "cL" }); } catch (e) { 병합표시 = true; }
  await 관리자.fsRestList("clients");
  try { await 관리자.fsRestSet("clients", "cM", { mergedInto: "" }); } catch (e) { 옛번호 = true; }
  assert.ok(병합표시, "병합 표시를 브라우저에서 붙였다");
  assert.ok(옛번호, "병합 표시를 브라우저에서 풀었다");
});

await ok("★★22-4-2 새 업체를 만들면서 병합·과거 번호 정보를 위조하지 못한다", async () => {
  let 병합표시 = false, 과거번호 = false;
  try { await 관리자.fsAdd("clients", { name: "가짜업체", mergedInto: "cL" }); } catch (e) { 병합표시 = true; }
  try { await 관리자.fsAdd("clients", { name: "가짜업체", legacyId: "1797231199248" }); } catch (e) { 과거번호 = true; }
  assert.ok(병합표시, "병합 표시를 단 새 업체가 만들어졌다");
  assert.ok(과거번호, "과거 번호를 단 새 업체가 만들어졌다");

  /* 옛 내부 번호(id)는 **저장 계층이 아예 떼어 낸다** — 보내도 문서에 들어가지 않는다.
     (보안 규칙도 같은 칸을 거부한다. 손으로 만든 요청까지 막는 쪽은 규칙 시험에서 본다) */
  const r = await 관리자.fsAdd("clients", { name: "번호 끼워넣기 시험", id: 1785754837963.8948 });
  const made = await 관리자.fsRestGet("clients", r.id);
  assert.equal(made.id, r.id, "보낸 옛 내부 번호가 문서에 들어갔다");
  assert.equal(made.legacyId, null, "옛 내부 번호가 남았다");
});

await ok("22-4-3 정상적인 업체 등록은 그대로 된다", async () => {
  const r = await 관리자.fsAdd("clients", { name: "정상 등록 업체", ceoName: "홍길동", contact: "010-2222-3333", note: "메모" });
  const made = await 관리자.fsRestGet("clients", r.id);
  assert.equal(made.name, "정상 등록 업체");
});

await ok("★★22-5 신규 제안서는 이름과 번호가 어긋나면 만들지 못한다", async () => {
  let 막힘 = false;
  try { await 관리자.fsAdd("proposals", { clientName: "엉뚱한이름", clientId: "cN", createdAt: new Date().toISOString() }); }
  catch (e) { 막힘 = true; }
  assert.ok(막힘, "이름이 어긋난 신규 제안서가 만들어졌다");
});

await ok("22-6 인보이스는 그때의 업체명을 그대로 들고 와 발행된다 (옛 상호 유지)", async () => {
  const r = await 관리자.fsAdd("invoices", { clientName: "발행 당시 옛 상호", clientId: "cN", createdAt: new Date().toISOString() });
  const made = await 관리자.fsRestGet("invoices", r.id);
  assert.equal(made.clientName, "발행 당시 옛 상호");
  assert.equal(made.clientId, "cN");
});

await ok("★22-7 그래도 인보이스를 병합된 옛 업체로는 발행하지 못한다", async () => {
  let 막힘 = false;
  try { await 관리자.fsAdd("invoices", { clientName: "병합된업체", clientId: "cM", createdAt: new Date().toISOString() }); }
  catch (e) { 막힘 = true; }
  assert.ok(막힘, "병합된 옛 업체로 인보이스가 발행됐다");
});

await ok("★★23 품목 배열은 다른 직원이 먼저 고쳤으면 통째로 덮어쓰지 않는다", async () => {
  await seed("proposals", "sp4", { clientName: S("품목시험"), items: { arrayValue: { values: [] } } });
  const 직원창 = makeClient(staffToken("lee", "staff"));
  await 직원창.fsRestList("proposals");                       // 직원이 목록을 받아 간다
  await 관리자.fsRestList("proposals");
  await 관리자.fsRestSet("proposals", "sp4", { items: [{ id: 1, name: "관리자가 먼저 고친 줄" }] });

  let 막힘 = false;
  try { await 직원창.fsRestSet("proposals", "sp4", { items: [{ id: 2, name: "직원 화면의 옛 품목" }] }); }
  catch (e) { 막힘 = /먼저 수정|최신 상태를 확인하지 못해/.test(e.message); }
  assert.ok(막힘, "옛 화면의 품목 배열이 앞선 수정을 덮어썼다");
  const now = await 관리자.fsRestGet("proposals", "sp4");
  assert.equal((now.items || [])[0].name, "관리자가 먼저 고친 줄", "먼저 고친 품목이 사라졌다");
});

await ok("★★24 기준 시각을 모르는 화면은 품목을 통째로 저장하지 않는다", async () => {
  await seed("proposals", "sp5", { clientName: S("품목시험2"), items: { arrayValue: { values: [] } } });
  const 새창 = makeClient(staffToken("lee", "staff"));        // 이 문서를 한 번도 읽지 않았다
  /* 읽을 수 없게 만들어 둔다 — "모르면 멈춘다" 가 지켜지는지 본다 */
  새창.FS_EMULATOR_HOST = "http://127.0.0.1:65533";
  let 막힘 = false;
  try { await 새창.fsRestSet("proposals", "sp5", { items: [{ id: 9, name: "확인 없이 덮어쓰기" }] }); }
  catch (e) { 막힘 = true; }
  assert.ok(막힘, "최신 상태를 모르는데 품목이 저장됐다");
});

console.log("");
console.log("실제 DB 시험 — 통과 " + pass + "건 / 실패 " + fails.length + "건");
if (fails.length) {
  for (const x of fails) console.log("  실패: " + x);
  process.exit(1);
}
console.log("이상 없음");
