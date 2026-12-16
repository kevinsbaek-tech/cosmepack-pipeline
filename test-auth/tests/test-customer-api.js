/* 고객용 서버 API — 실제 동작 시험 (가짜 deps, 네트워크 없음) */
"use strict";

const path = require("path");
const { getCustomerDoc, patchCustomerDoc, scrub, NEVER_SEND, COLLECTION_OF } =
  require(path.join(__dirname, "..", "server", "customer-api.js"));

let pass = 0; const fails = [];
function ok(name, cond) { if (cond) pass += 1; else fails.push(name); }
function eq(name, a, b) { ok(name + ` (받은 값: ${JSON.stringify(a)})`, JSON.stringify(a) === JSON.stringify(b)); }

function makeWorld(docs) {
  const w = { docs: new Map(Object.entries(docs || {})), logs: [], writes: [], t: 1700000000000 };
  w.deps = {
    now: () => w.t,
    getDoc: async (c, id) => {
      const d = w.docs.get(c + "/" + id);
      return d ? JSON.parse(JSON.stringify(d)) : null;
    },
    updateDoc: async (c, id, patch) => {
      w.writes.push({ c, id, patch });
      const cur = w.docs.get(c + "/" + id) || {};
      w.docs.set(c + "/" + id, Object.assign({}, cur, patch));
    },
    log: async (e) => { w.logs.push(e); },
  };
  return w;
}

const SENT = {
  id: "V1", docKind: "proposal", sentAt: "2026-11-01 10:00",
  snapshot: { clientId: "PCA", productName: "크림 100ml", unitPrice: 3200, qty: 5000 },
  viewCount: 3,
  /* 고객에게 나가면 안 되는 것들 */
  costKrw: 1800, factoryPrice: 1500, margin: 0.44, marginRate: 44,
  clientPhone: "010-0000-0000", internalMemo: "공장 단가 흥정 중",
  receivedAmount: 12000000,
};

(async () => {
  /* ═══════ 1. 숨길 칸이 실제로 빠지는가 ═══════ */
  {
    const w = makeWorld({ "doc_versions/V1": SENT });
    const r = await getCustomerDoc({ kind: "sent", id: "V1" }, w.deps);
    eq("고객 링크로 발송본이 열린다", r.ok, true);
    eq("고객이 봐야 할 내용은 그대로다", r.doc.snapshot.productName, "크림 100ml");
    eq("단가도 그대로 보인다", r.doc.snapshot.unitPrice, 3200);
    const body = JSON.stringify(r);
    for (const k of NEVER_SEND) {
      ok(`★${k} 가 고객 응답에 없다`, body.indexOf('"' + k + '"') < 0);
    }
    ok("★공장 원가 값 자체가 응답에 없다", body.indexOf("1800") < 0 && body.indexOf("1500") < 0);
    ok("★연락처가 응답에 없다", body.indexOf("010-0000-0000") < 0);
    ok("★내부 메모가 응답에 없다", body.indexOf("공장 단가 흥정 중") < 0);
    ok("★수금액이 응답에 없다", body.indexOf("12000000") < 0);
  }

  /* 중첩된 곳에 숨어 있어도 지운다 */
  {
    const nested = scrub({ a: { b: { c: { costKrw: 1, keep: 2 } } }, list: [{ margin: 3, keep: 4 }] });
    ok("★깊이 들어 있는 원가도 지운다", JSON.stringify(nested).indexOf("costKrw") < 0);
    ok("★목록 안의 마진도 지운다", JSON.stringify(nested).indexOf("margin") < 0);
    eq("남겨야 할 것은 남는다", nested.a.b.c.keep, 2);
    eq("목록 안에서도 남길 것은 남는다", nested.list[0].keep, 4);
  }

  /* ═══════ 2. 열어 주면 안 되는 것 ═══════ */
  {
    const w = makeWorld({
      "doc_versions/V1": SENT,
      "doc_versions/V2": Object.assign({}, SENT, { id: "V2", sentAt: "" }),         // 아직 안 보냄
      "doc_versions/V3": Object.assign({}, SENT, { id: "V3", revoked: true }),      // 회수됨
      "prices_sourcing/S1": { factoryPrice: 1500 },
      "accounts/admin": { username: "admin", password: "1234" },
    });
    eq("보내지 않은 발송본은 안 열린다", (await getCustomerDoc({ kind: "sent", id: "V2" }, w.deps)).status, 404);
    eq("회수한 발송본은 안 열린다", (await getCustomerDoc({ kind: "sent", id: "V3" }, w.deps)).status, 404);
    eq("없는 발송본은 안 열린다", (await getCustomerDoc({ kind: "sent", id: "V9" }, w.deps)).status, 404);
    /* ★ 원가·계정은 고객 API 가 아예 손댈 수 없는 종류다 */
    eq("★원가 컬렉션은 고객 API 종류에 없다", (await getCustomerDoc({ kind: "prices_sourcing", id: "S1" }, w.deps)).status, 404);
    eq("★계정 컬렉션은 고객 API 종류에 없다", (await getCustomerDoc({ kind: "accounts", id: "admin" }, w.deps)).status, 404);
    ok("★고객 API 가 보는 컬렉션 목록에 원가·계정이 없다",
      Object.values(COLLECTION_OF).indexOf("prices_sourcing") < 0 && Object.values(COLLECTION_OF).indexOf("accounts") < 0);
    /* 안내문이 같아야 한다 — 있는지 없는지 알려 주지 않는다 (§233) */
    eq("★없는 것과 막힌 것의 안내문이 같다",
      (await getCustomerDoc({ kind: "sent", id: "V9" }, w.deps)).message,
      (await getCustomerDoc({ kind: "sent", id: "V3" }, w.deps)).message);
    /* 내부 사정을 내보내지 않는다 */
    const r = await getCustomerDoc({ kind: "sent", id: "V9" }, w.deps);
    const body = JSON.stringify(r);
    ok("★고객 안내문에 색인·토큰·컬렉션 이름이 없다",
      body.indexOf("색인") < 0 && body.indexOf("index") < 0 && body.indexOf("token") < 0 && body.indexOf("doc_versions") < 0);
  }

  /* 터무니없이 긴 id 나 빈 id */
  {
    const w = makeWorld({ "doc_versions/V1": SENT });
    eq("빈 id 는 막는다", (await getCustomerDoc({ kind: "sent", id: "" }, w.deps)).status, 404);
    eq("아주 긴 id 는 막는다", (await getCustomerDoc({ kind: "sent", id: "x".repeat(500) }, w.deps)).status, 404);
    eq("모르는 종류는 막는다", (await getCustomerDoc({ kind: "whatever", id: "V1" }, w.deps)).status, 404);
  }

  /* ═══════ 3. 고객이 바꿀 수 있는 것만 바뀐다 ═══════ */
  {
    const w = makeWorld({ "doc_versions/V1": SENT });
    const r = await patchCustomerDoc({ kind: "sent", id: "V1" }, {
      viewCount: 999,                      // 서버가 다시 센다
      lastViewedAt: "2026-12-16 09:00",
      unitPrice: 1,                        // ★ 허용 목록에 없다 — 버린다
      snapshot: { unitPrice: 1 },          // ★ 버린다
      costKrw: 0,                          // ★ 버린다
      docKind: "invoice",                  // ★ 버린다
      sentAt: "",                          // ★ 버린다
    }, w.deps);
    eq("고객 변경이 받아들여진다", r.ok, true);
    const wrote = w.writes[0].patch;
    eq("★열람 횟수는 서버가 센다 (고객이 보낸 999 를 쓰지 않는다)", wrote.viewCount, 4);
    eq("열람 시각은 기록된다", wrote.lastViewedAt, "2026-12-16 09:00");
    ok("★단가는 바뀌지 않는다", !("unitPrice" in wrote));
    ok("★발송본 내용(snapshot)은 바뀌지 않는다", !("snapshot" in wrote));
    ok("★원가는 바뀌지 않는다", !("costKrw" in wrote));
    ok("★문서 종류는 바뀌지 않는다", !("docKind" in wrote));
    ok("★발송 시각은 바뀌지 않는다", !("sentAt" in wrote));
    eq("바뀐 칸만 알려 준다", r.changed.sort(), ["lastViewedAt", "viewCount"]);
  }

  /* 확인 완료는 한 번만 찍힌다 — 기존 기록을 덮어쓰지 않는다 */
  {
    const w = makeWorld({ "doc_versions/V1": Object.assign({}, SENT, { customerConfirmedAt: "2026-11-02 11:00", customerConfirmedBy: "고객담당" }) });
    const r = await patchCustomerDoc({ kind: "sent", id: "V1" },
      { customerConfirmedAt: "2026-12-16 09:00", customerConfirmedBy: "다른사람" }, w.deps);
    eq("이미 확인된 건은 바뀌지 않는다", r.changed, []);
    eq("기존 확인 기록이 그대로다", w.docs.get("doc_versions/V1").customerConfirmedAt, "2026-11-02 11:00");
  }
  {
    const w = makeWorld({ "doc_versions/V1": SENT });
    const r = await patchCustomerDoc({ kind: "sent", id: "V1" },
      { customerConfirmedAt: "2026-12-16 09:00", customerConfirmedBy: "고객담당" }, w.deps);
    eq("아직 확인 전이면 찍힌다", r.ok, true);
    eq("확인 시각이 저장된다", w.docs.get("doc_versions/V1").customerConfirmedAt, "2026-12-16 09:00");
  }

  /* 요청사항 — 길이 제한 */
  {
    const w = makeWorld({ "doc_versions/V1": SENT });
    const long = await patchCustomerDoc({ kind: "sent", id: "V1" }, { customerRequest: "가".repeat(5000) }, w.deps);
    eq("너무 긴 요청사항은 버린다", long.ok, false);
    const fine = await patchCustomerDoc({ kind: "sent", id: "V1" }, { customerRequest: "포장을 바꿔주세요" }, w.deps);
    eq("보통 길이의 요청사항은 저장된다", fine.ok, true);
    eq("요청사항이 저장된다", w.docs.get("doc_versions/V1").customerRequest, "포장을 바꿔주세요");
  }

  /* 숫자가 아닌 열람 횟수, 음수 */
  {
    const w = makeWorld({ "doc_versions/V1": SENT });
    eq("열람 횟수에 글자를 보내면 버린다",
      (await patchCustomerDoc({ kind: "sent", id: "V1" }, { viewCount: "많이" }, w.deps)).ok, false);
    eq("열람 횟수에 음수를 보내면 버린다",
      (await patchCustomerDoc({ kind: "sent", id: "V1" }, { viewCount: -5 }, w.deps)).ok, false);
  }

  /* 없는 문서에는 쓰지 않는다 */
  {
    const w = makeWorld({ "doc_versions/V1": SENT });
    eq("없는 문서에는 쓰지 않는다", (await patchCustomerDoc({ kind: "sent", id: "V9" }, { viewCount: 1 }, w.deps)).status, 404);
    eq("쓰기가 한 번도 일어나지 않았다", w.writes.length, 0);
  }

  console.log(`고객용 서버 API — 통과 ${pass}건 / 실패 ${fails.length}건`);
  for (const f of fails) console.log("  실패: " + f);
  process.exit(fails.length ? 1 : 0);
})();
