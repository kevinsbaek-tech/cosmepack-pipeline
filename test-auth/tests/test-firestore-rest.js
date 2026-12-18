/* Firestore REST 층 시험.
 *
 *  네트워크를 쓰지 않는다 — fetch 를 가짜로 바꿔 끼워 **어떤 주소로, 어떤 몸체로**
 *  요청하는지와, 돌아온 값을 어떻게 읽는지를 확인한다.
 *
 *  돌리는 법:  node test-auth/tests/test-firestore-rest.js
 */
"use strict";

const assert = require("assert");
const path = require("path");
const { makeFirestoreRest, encode, decode, encodeFields, decodeFields, DELETE_FIELD } =
  require(path.join(__dirname, "..", "..", "api", "_lib", "firestore-rest.js"));

let pass = 0;
const fails = [];
async function ok(name, fn) {
  try { await fn(); pass++; }
  catch (e) { fails.push(name + " — " + ((e && e.message) || e)); }
}

/* 가짜 fetch — 주고받은 것을 적어 둔다 */
function fakeFetch(reply) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url: String(url), opts: opts || {} });
    const r = typeof reply === "function" ? reply(String(url), opts || {}) : reply;
    return {
      status: r.status,
      ok: r.status >= 200 && r.status < 300,
      text: async () => (typeof r.body === "string" ? r.body : JSON.stringify(r.body || {})),
    };
  };
  fn.calls = calls;
  return fn;
}

const token = async () => "ZZ-가짜토큰";

(async () => {
  /* ── 값 변환 ── */
  await ok("1 글자·숫자·참거짓을 제대로 바꾼다", () => {
    assert.deepEqual(encode("가"), { stringValue: "가" });
    assert.deepEqual(encode(3), { integerValue: "3" });
    assert.deepEqual(encode(1.5), { doubleValue: 1.5 });
    assert.deepEqual(encode(true), { booleanValue: true });
    assert.deepEqual(encode(null), { nullValue: null });
  });

  await ok("2 날짜는 시각으로 간다", () => {
    const d = new Date("2026-03-01T00:00:00.000Z");
    assert.deepEqual(encode(d), { timestampValue: "2026-03-01T00:00:00.000Z" });
  });

  await ok("3 묶음과 목록도 그대로 오간다", () => {
    const v = { 이름: "가", 수량: 2, 항목: [{ a: 1 }, "b"], 없음: null };
    assert.deepEqual(decodeFields(encodeFields(v)), v);
  });

  await ok("4 돌아온 값을 제대로 읽는다", () => {
    assert.equal(decode({ integerValue: "7" }), 7);
    assert.equal(decode({ stringValue: "ㄱ" }), "ㄱ");
    assert.equal(decode({ booleanValue: false }), false);
    assert.equal(decode({ nullValue: null }), null);
    assert.deepEqual(decode({ arrayValue: { values: [{ integerValue: "1" }] } }), [1]);
    assert.deepEqual(decode({ arrayValue: {} }), []);
    assert.equal(decode({ timestampValue: "2026-03-01T00:00:00Z" }).getTime(),
      Date.parse("2026-03-01T00:00:00Z"));
  });

  /* ── 조회 ── */
  await ok("5 없는 문서는 null (오류가 아니다)", async () => {
    const f = fakeFetch({ status: 404, body: { error: { message: "not found" } } });
    const db = makeFirestoreRest("zz-proj", token, f);
    assert.equal(await db.get("invoices", "ZI1"), null);
  });

  await ok("6 조회 주소와 토큰이 맞다", async () => {
    const f = fakeFetch({ status: 200, body: { fields: { clientName: { stringValue: "테스트상사" } } } });
    const db = makeFirestoreRest("zz-proj", token, f);
    const doc = await db.get("invoices", "ZI1");
    assert.equal(doc.clientName, "테스트상사");
    assert.equal(doc.id, "ZI1", "문서 번호가 함께 와야 한다");
    const c = f.calls[0];
    assert.ok(c.url.indexOf("/projects/zz-proj/databases/(default)/documents/invoices/ZI1") >= 0, c.url);
    assert.equal(c.opts.headers.authorization, "Bearer ZZ-가짜토큰");
  });

  await ok("7 조회가 거부되면 사유를 담아 터진다", async () => {
    const f = fakeFetch({ status: 403, body: { error: { message: "권한이 없다는 설명" } } });
    const db = makeFirestoreRest("zz-proj", token, f);
    let msg = "";
    try { await db.get("invoices", "ZI1"); } catch (e) { msg = e.message; }
    assert.ok(msg.indexOf("403") >= 0 && msg.indexOf("권한이 없다는 설명") >= 0, msg);
  });

  /* ── 저장 ── */
  await ok("8 보낸 칸만 덮어쓴다 (나머지는 건드리지 않는다)", async () => {
    const f = fakeFetch({ status: 200, body: {} });
    const db = makeFirestoreRest("zz-proj", token, f);
    await db.patch("invoices", "ZI1", { customerConfirmed: true, confirmedAt: "2026-03-01" });
    const c = f.calls[0];
    assert.equal(c.opts.method, "POST");
    assert.ok(String(c.url).indexOf(":commit") >= 0, "commit 으로 보내지 않았다");
    const w = JSON.parse(c.opts.body).writes[0];
    assert.ok(w.updateMask.fieldPaths.indexOf("customerConfirmed") >= 0);
    assert.ok(w.updateMask.fieldPaths.indexOf("confirmedAt") >= 0);
    assert.ok(w.updateMask.fieldPaths.indexOf("totalPrice") < 0, "보내지 않은 칸이 가면 안 된다");
    assert.deepEqual(w.update.fields.customerConfirmed, { booleanValue: true });
  });

  await ok("9 빈 저장은 아예 보내지 않는다", async () => {
    const f = fakeFetch({ status: 200, body: {} });
    const db = makeFirestoreRest("zz-proj", token, f);
    await db.patch("invoices", "ZI1", {});
    assert.equal(f.calls.length, 0, "빈 요청이 나갔다");
  });

  await ok("10 저장이 거부되면 사유를 담아 터진다", async () => {
    const f = fakeFetch({ status: 403, body: { error: { message: "쓰기 거부 설명" } } });
    const db = makeFirestoreRest("zz-proj", token, f);
    let msg = "";
    try { await db.patch("invoices", "ZI1", { a: 1 }); } catch (e) { msg = e.message; }
    assert.ok(msg.indexOf("쓰기 거부 설명") >= 0, msg);
  });

  /* ── 추가 ── */
  await ok("11 기록 추가는 모음 주소로 POST 한다", async () => {
    const f = fakeFetch({ status: 200, body: {} });
    const db = makeFirestoreRest("zz-proj", token, f);
    await db.create("audit_log", { event: "login", at: "2026-03-01" });
    const c = f.calls[0];
    assert.equal(c.opts.method, "POST");
    assert.ok(/\/documents\/audit_log$/.test(c.url), c.url);
    assert.deepEqual(JSON.parse(c.opts.body).fields.event, { stringValue: "login" });
  });

  /* ── 토큰 ── */
  await ok("12 요청마다 토큰을 새로 받는다", async () => {
    let n = 0;
    const f = fakeFetch({ status: 200, body: { fields: {} } });
    const db = makeFirestoreRest("zz-proj", async () => { n++; return "t" + n; }, f);
    await db.get("a", "1");
    await db.get("a", "2");
    assert.equal(n, 2, "토큰을 한 번만 받았다");
    assert.equal(f.calls[1].opts.headers.authorization, "Bearer t2");
  });

  /* ── 결과 ── */
  /* ── 칸 값으로 문서 찾기 — 운영 accounts 는 문서번호가 아이디가 아니다 ── */
  await ok("13 아이디로 찾을 때 runQuery 로 보내고 문서번호까지 돌려준다", async () => {
    const f = fakeFetch({
      status: 200,
      body: [{ document: {
        name: "projects/p/databases/(default)/documents/accounts/acc-1785819837125",
        fields: { username: { stringValue: "백상선" }, role: { stringValue: "admin" } },
      } }],
    });
    const fsdb = makeFirestoreRest("p", token, f);
    const got = await fsdb.findOneBy("accounts", "username", "백상선");
    assert.ok(f.calls[0].url.indexOf(":runQuery") >= 0, "runQuery 주소가 아니다");
    const body = JSON.parse(f.calls[0].opts.body);
    assert.equal(body.structuredQuery.where.fieldFilter.field.fieldPath, "username");
    assert.deepEqual(body.structuredQuery.where.fieldFilter.value, { stringValue: "백상선" });
    assert.equal(body.structuredQuery.limit, 1);
    assert.equal(got.id, "acc-1785819837125");
    assert.equal(got.role, "admin");
  });

  await ok("14 찾는 문서가 없으면 null 이다", async () => {
    const fsdb = makeFirestoreRest("p", token, fakeFetch({ status: 200, body: [{ readTime: "x" }] }));
    assert.equal(await fsdb.findOneBy("accounts", "username", "없는사람"), null);
  });

  await ko_auth_header_check();
  async function ko_auth_header_check() {
    await ok("15 찾을 때도 토큰을 붙인다", async () => {
      const f = fakeFetch({ status: 200, body: [] });
      await makeFirestoreRest("p", token, f).findOneBy("accounts", "username", "아무개");
      assert.equal(f.calls[0].opts.headers.authorization, "Bearer ZZ-가짜토큰");
    });
  }

  /* ── 칸 지우기 — 평문 비밀번호를 없앨 때 쓴다 ── */
  await ok("16 지울 칸은 mask 에만 넣고 값에서는 뺀다", async () => {
    const f = fakeFetch({ status: 200, body: {} });
    await makeFirestoreRest("p", token, f).patch("accounts", "acc-1", { password: DELETE_FIELD });
    const w = JSON.parse(f.calls[0].opts.body).writes[0];
    assert.deepEqual(w.updateMask.fieldPaths, ["password"], "고칠 칸 지정에 password 가 없다");
    assert.deepEqual(w.update.fields, {}, "값에 password 가 남아 있다");
  });

  await ok("17 지우기와 바꾸기를 한 번에 보낼 수 있다", async () => {
    const f = fakeFetch({ status: 200, body: {} });
    await makeFirestoreRest("p", token, f).patch("accounts", "acc-1", { password: DELETE_FIELD, name: "홍길동" });
    const w = JSON.parse(f.calls[0].opts.body).writes[0];
    assert.deepEqual(w.update.fields, { name: { stringValue: "홍길동" } });
    assert.deepEqual(w.updateMask.fieldPaths.sort(), ["name", "password"]);
    assert.ok((w.updateTransforms || []).some((t) => t.fieldPath === "_syncAt" && t.setToServerValue === "REQUEST_TIME"),
      "서버 저장에도 맞춤 표시를 남기지 않는다");
  });

  console.log("");
  console.log("Firestore REST 층 — 통과 " + pass + "건 / 실패 " + fails.length + "건");
  if (fails.length) {
    for (const x of fails) console.log("  실패: " + x);
    process.exit(1);
  }
  console.log("이상 없음");

})();
