/* ═══════════════════════════════════════════════════════════════════════
   바깥에서 api/ 주소를 직접 두드렸을 때 무엇이 되고 무엇이 안 되는지.

   왜 하는가 (17차 최종 §3)
     운영에 배포하면 기존 화면이 부르지 않더라도 api/ 주소는 인터넷에
     열린다. "화면이 안 부르니까 안전하다"는 말은 근거가 못 된다.
     그래서 토큰 없는 외부인 입장에서 직접 불러 본다.

   무엇을 확인하는가
     · 직원 계정관리·사용중지는 관리자 토큰 없이는 안 된다
     · 직원 토큰이 있어도 관리자가 아니면 안 된다
     · 비밀번호가 아직 안전한 형태로 옮겨지기 전에는 로그인 자체가 안 된다
       (= 전환 전에 배포해도 토큰이 새로 나가지 않는다)
     · 어떤 응답에도 비밀번호·해시가 들어가지 않는다
     · 고객용 주소로는 accounts·staff_secrets 를 건드릴 수 없다
     · 고객용 주소는 원가·연락처·수금액을 내보내지 않는다
     · 고객이 바꿀 수 있는 칸 밖의 값은 조용히 버려진다

   ⚠️ 운영 Firestore 에 붙지 않는다. 전부 가짜 저장소로 돈다.
   ═══════════════════════════════════════════════════════════════════════ */

"use strict";

const path = require("path");
const assert = require("assert");

const RT = path.join(__dirname, "..", "..", "api", "_lib", "runtime.js");
const API = path.join(__dirname, "..", "..", "api");

let pass = 0;
const fails = [];
function ok(name, fn) {
  try { fn(); pass++; }
  catch (e) { fails.push(name + " — " + (e && e.message ? e.message : e)); }
}
async function okAsync(name, fn) {
  try { await fn(); pass++; }
  catch (e) { fails.push(name + " — " + (e && e.message ? e.message : e)); }
}

/* ── 가짜 저장소 ───────────────────────────────────────────────────── */
const store = {
  accounts: {
    zzadmin: { username: "zzadmin", name: "관리자", role: "admin", active: true },
    /* 바깥에서 accounts 를 고쳐 스스로 관리자가 된 흉내 */
    zzstaff: { username: "zzstaff", name: "직원", role: "admin", active: true },
  },
  staff_secrets: {
    zzadmin: { hash: "", role: "admin" },           // 아직 안전한 해시로 옮기기 전
    zzstaff: { hash: "", role: "staff" },           // 잠긴 쪽의 진짜 권한은 staff
  },
  invoices: {
    ZI1: {
      id: "ZI1", clientId: "ZC1", clientName: "테스트상사", published: true,
      totalPrice: 1000000,
      /* 새면 안 되는 것들 */
      costKrw: 777777, factoryPrice: 666666, margin: 0.42,
      clientPhone: "010-0000-0000", internalMemo: "내부 메모",
      receivedAmount: 500000, bankAccount: "1234-56-7890",
      password: "비밀번호평문",
    },
  },
  clients: { ZC1: { id: "ZC1", name: "테스트상사", published: true, contractPublished: true } },
  doc_versions: {}, proposals: {}, samples: {},
};

const touched = [];
let minted = 0;

const fakeDeps = () => ({
  now: () => Date.now(),
  getAccount: async (u) => {
    touched.push("accounts:" + u);
    const a = store.accounts[u];
    if (!a) return null;
    const s = store.staff_secrets[u] || {};
    return {
      username: u, name: a.name, role: a.role, active: a.active !== false,
      secretHash: String(s.hash || ""), secretRole: String(s.role || ""),
    };
  },
  putAccount: async (u, v) => { touched.push("write accounts:" + u); store.accounts[u] = Object.assign({}, store.accounts[u], v); },
  putSecretHash: async (u, h) => { touched.push("write staff_secrets:" + u); store.staff_secrets[u] = Object.assign({}, store.staff_secrets[u], { hash: h }); },
  putSecretRole: async (u, r) => { touched.push("write staff_secrets:" + u); store.staff_secrets[u] = Object.assign({}, store.staff_secrets[u], { role: r }); },
  mintToken: async () => { minted++; return "토큰"; },
  revokeTokens: async () => {},
  log: async () => {},
  recordAttempt: async () => ({ fails: 0, lockedUntil: 0, first: Date.now() }),
  getDoc: async (c, id) => {
    touched.push("read " + c + ":" + id);
    const col = store[c];
    return col && col[id] ? Object.assign({}, col[id]) : null;
  },
  updateDoc: async (c, id, patch) => {
    touched.push("write " + c + ":" + id);
    store[c] = store[c] || {};
    store[c][id] = Object.assign({}, store[c][id], patch);
  },
});

/* ── runtime 을 바꿔치기한 뒤에 api 파일을 읽는다 ──────────────────── */
let rt;
let usingReal = true;
try {
  rt = require(RT);                       // 꾸러미가 깔린 곳(검증 환경)에서는 진짜를 쓴다
} catch (e) {
  usingReal = false;
  rt = {
    send: (res, status, body) => { res.statusCode = status; res.body = body; res.ended = true; },
    bodyOf: (req) => req.body || {},
    guard: (h) => async (req, res) => {
      try { await h(req, res); }
      catch (err) { if (!res.ended) { res.statusCode = 500; res.body = { ok: false, message: "서버 오류" }; } }
    },
  };
  require.cache[RT] = { id: RT, filename: RT, loaded: true, exports: rt };
}

let caller = null;                         // 기본: 토큰 없는 외부인
rt.makeDeps = fakeDeps;
rt.callerOf = async () => caller;
/* 진짜 send 는 res 에 쓰므로, 시험에서 받아 볼 수 있게 가짜 res 를 쓴다 */

const handlers = {
  staffLogin: require(path.join(API, "staff-login.js")),
  staffAccount: require(path.join(API, "staff-account.js")),
  staffActive: require(path.join(API, "staff-account-active.js")),
  customerDoc: require(path.join(API, "customer-doc.js")),
  customerContract: require(path.join(API, "customer-contract.js")),
};

function fakeRes() {
  return {
    statusCode: 0, body: null, ended: false, headersSent: false,
    setHeader() {},
    end(s) { this.ended = true; this.headersSent = true; try { this.body = JSON.parse(s); } catch (e) { this.body = s; } },
  };
}
async function call(h, req) {
  const res = fakeRes();
  /* 가짜 runtime 일 때는 send 가 res.body 에 바로 넣는다 */
  await h(Object.assign({ method: "POST", headers: {}, url: "/api/x" }, req), res);
  return res;
}

/* ═════════ 시험 ═════════ */
(async () => {
  /* ── 직원 계정관리 ── */
  await okAsync("1 토큰 없이 계정 저장 → 거절", async () => {
    caller = null;
    const before = JSON.stringify(store.accounts);
    const r = await call(handlers.staffAccount, { body: { username: "zznew", role: "admin", password: "aaaaaaaa1!" } });
    assert.equal(r.statusCode, 403, "상태 " + r.statusCode);
    assert.equal(JSON.stringify(store.accounts), before, "계정이 바뀌었다");
    assert.ok(!store.staff_secrets.zznew, "비밀 저장소에 새 줄이 생겼다");
  });

  await okAsync("2 토큰 없이 사용중지 → 거절", async () => {
    caller = null;
    const r = await call(handlers.staffActive, { body: { username: "zzadmin", active: false } });
    assert.equal(r.statusCode, 403, "상태 " + r.statusCode);
    assert.equal(store.accounts.zzadmin.active, true, "계정이 중지되었다");
  });

  await okAsync("3 직원 토큰(관리자 아님)으로 계정 저장 → 거절", async () => {
    caller = { staff: true, role: "staff", username: "zzstaff" };
    const r = await call(handlers.staffAccount, { body: { username: "zznew", role: "admin", password: "aaaaaaaa1!" } });
    assert.equal(r.statusCode, 403, "상태 " + r.statusCode);
  });

  await okAsync("4 가짜 권한을 몸체에 끼워 넣어도 거절", async () => {
    caller = null;
    const r = await call(handlers.staffAccount, {
      body: { username: "zznew", role: "admin", password: "aaaaaaaa1!", caller: { staff: true, role: "admin" }, staff: true },
    });
    assert.equal(r.statusCode, 403, "몸체에 적은 권한이 먹혔다");
  });

  /* ── 로그인 ── */
  await okAsync("5 전환 전 계정으로는 로그인 불가 → 토큰 안 나감", async () => {
    caller = null; minted = 0;
    const r = await call(handlers.staffLogin, { body: { username: "zzadmin", password: "무엇이든" } });
    /* 잠긴 저장소에 자리가 없으면 401(아이디 존재 여부를 숨긴다),
       자리는 있고 비밀번호만 옮겨지지 않았으면 409(다시 설정 안내).
       어느 쪽이든 토큰은 나가지 않아야 한다. */
    assert.ok(r.statusCode === 401 || r.statusCode === 409, "상태 " + r.statusCode);
    assert.equal(minted, 0, "토큰이 발급되었다");
    assert.ok(!r.body.token, "응답에 토큰이 들어 있다");
  });

  await okAsync("6 없는 아이디 → 401, 토큰 없음", async () => {
    caller = null; minted = 0;
    const r = await call(handlers.staffLogin, { body: { username: "없는사람", password: "aaa" } });
    assert.equal(r.statusCode, 401, "상태 " + r.statusCode);
    assert.equal(minted, 0, "토큰이 발급되었다");
  });

  await okAsync("7 로그인 응답에 비밀번호·해시가 없다", async () => {
    caller = null;
    const r = await call(handlers.staffLogin, { body: { username: "zzadmin", password: "무엇이든" } });
    const s = JSON.stringify(r.body);
    for (const w of ["hash", "secretHash", "password", "argon2", "$2"]) {
      assert.ok(s.indexOf(w) < 0, w + " 가 응답에 있다");
    }
  });

  await okAsync("8 GET 으로 로그인 시도 → 405", async () => {
    caller = null;
    const r = await call(handlers.staffLogin, { method: "GET" });
    assert.equal(r.statusCode, 405, "상태 " + r.statusCode);
  });

  /* ── 고객용 주소로 직원 자료 넘보기 ── */
  await okAsync("9 고객용 주소로 accounts 를 못 읽는다", async () => {
    for (const kind of ["accounts", "staff_secrets", "audit_log", "prices_sourcing"]) {
      const r = await call(handlers.customerDoc, { method: "GET", url: "/api/customer-doc?kind=" + kind + "&id=zzadmin" });
      assert.equal(r.statusCode, 404, kind + " 상태 " + r.statusCode);
      assert.ok(!r.body.doc, kind + " 내용이 나왔다");
    }
  });

  await okAsync("10 고객용 주소로 accounts 를 못 고친다", async () => {
    const before = JSON.stringify(store.accounts);
    const r = await call(handlers.customerDoc, {
      body: { kind: "accounts", id: "zzadmin", patch: { role: "admin" } },
    });
    assert.equal(r.statusCode, 404, "상태 " + r.statusCode);
    assert.equal(JSON.stringify(store.accounts), before, "계정이 바뀌었다");
  });

  /* ── 고객용 주소가 내보내는 내용 ── */
  await okAsync("11 원가·연락처·수금액·비밀번호가 나가지 않는다", async () => {
    const r = await call(handlers.customerDoc, { method: "GET", url: "/api/customer-doc?kind=invoice&id=ZI1" });
    assert.equal(r.statusCode, 200, "상태 " + r.statusCode);
    const s = JSON.stringify(r.body);
    for (const v of ["777777", "666666", "010-0000-0000", "내부 메모", "500000", "1234-56-7890", "비밀번호평문", "0.42"]) {
      assert.ok(s.indexOf(v) < 0, v + " 가 고객 응답에 있다");
    }
    assert.ok(s.indexOf("1000000") >= 0, "정작 보여 줄 금액이 빠졌다");
  });

  await okAsync("12 고객이 못 바꾸는 칸은 버려진다", async () => {
    const before = store.invoices.ZI1.totalPrice;
    await call(handlers.customerDoc, {
      body: { kind: "invoice", id: "ZI1", patch: { totalPrice: 1, costKrw: 1, published: false, clientId: "ZC9" } },
    });
    assert.equal(store.invoices.ZI1.totalPrice, before, "금액이 고객 손에 바뀌었다");
    assert.equal(store.invoices.ZI1.costKrw, 777777, "원가가 바뀌었다");
    assert.equal(store.invoices.ZI1.published, true, "공개 여부가 바뀌었다");
    assert.equal(store.invoices.ZI1.clientId, "ZC1", "업체 연결이 바뀌었다");
  });

  await okAsync("13 서명 없이 계약서 서명 → 거절, 쓰지 않는다", async () => {
    const before = JSON.stringify(store.clients.ZC1);
    const r = await call(handlers.customerContract, { body: { clientId: "ZC1" } });
    assert.equal(r.statusCode, 400, "상태 " + r.statusCode);
    assert.equal(JSON.stringify(store.clients.ZC1), before, "업체 문서가 바뀌었다");
  });

  await okAsync("14 없는 업체로 서명 → 404", async () => {
    const r = await call(handlers.customerContract, { body: { clientId: "없는업체", signature: "data:image/png;base64,AAAA", signerName: "홍길동" } });
    assert.equal(r.statusCode, 404, "상태 " + r.statusCode);
  });

  /* ── 건드린 곳 전체 점검 ── */
  await okAsync("15 거부된 요청들은 허용된 컬렉션 밖을 전혀 건드리지 않았다", async () => {
    const allowed = ["doc_versions", "proposals", "invoices", "samples", "clients"];
    const bad = touched
      .filter((t) => t.indexOf("read ") === 0 || t.indexOf("write ") === 0)
      .map((t) => t.split(" ")[1].split(":")[0])
      .filter((c) => allowed.indexOf(c) < 0);
    assert.deepEqual(bad, [], "허용되지 않은 곳: " + bad.join(", "));
  });

  /* ── 결과 ── */
  console.log("");
  console.log("바깥에서 직접 부르기 — 통과 " + pass + "건 / 실패 " + fails.length + "건"
    + (usingReal ? " (진짜 runtime)" : " (가짜 runtime — 꾸러미 없음)"));
  if (fails.length) {
    for (const f of fails) console.log("  실패: " + f);
    process.exit(1);
  }
  if (!usingReal) {
    console.log("  ※ 꾸러미가 설치된 곳에서 다시 돌려 진짜 runtime 으로 확인해야 한다");
  }
})();
