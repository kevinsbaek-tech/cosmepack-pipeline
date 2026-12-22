/* 업체·공장·제품 삭제 창구 (관리자 전용)
 *
 *  POST /api/record-delete
 *    { kind: "client" | "factory" | "product", id, reason, preview?: true }
 *    → { ok, preview?, check: { ok, reasons, 이름, 참조 }, deleted? }
 *
 *  2026-12-22 「삭제 보안 강화」 지시서 6항.
 *
 *  왜 서버에서 하나
 *    브라우저 화면에서만 막으면, 보안 규칙상 직원 권한이면 문서를 직접 지울 수 있다.
 *    삭제는 이 창구에서만 하고, 보안 규칙에서 브라우저 삭제를 막는다.
 *
 *  ⚠️ 참조가 하나라도 있으면 지우지 않는다.
 *  ⚠️ 참조를 **확인하지 못하면** 지우지 않는다 (모르면 멈춘다).
 *  ⚠️ 병합 이력·과거 번호 대응 관계가 있는 업체는 지우지 않는다 (복구 근거).
 *  ⚠️ 발송본·PDF·공개 기록은 이 창구가 건드리지 않는다.
 *  ⚠️ 직원의 등록·수정 기능은 그대로 둔다 — 막는 것은 삭제뿐이다.
 */
"use strict";

const { makeDeps, callerOf, send, bodyOf, guard } = require("./_lib/runtime.js");
const { makeFirestoreRest } = require("./_lib/firestore-rest.js");
const { MERGES_COLLECTION } = require("./_lib/client-merge.js");

const CLIENTS = "clients";
const FACTORIES = "factories";
const PRODUCTS = "products";
const PROPOSALS = "proposals";
const INVOICES = "invoices";
const SAMPLES = "samples";
const LINKS_DATABASE = "mfg-links";
const LINKS_COLLECTION = "client_links";
const SCAN_LIMIT = 50;

async function safe(fn, fallback) {
  try { return await fn(); } catch (e) { return fallback; }
}

/** 한 칸으로 참조를 센다. **못 읽으면 undefined** — 0 이 아니다. */
async function count(fsdb, 모음, 칸, 값) {
  if (값 === undefined || 값 === null || String(값) === "") return 0;
  const rows = await safe(() => fsdb.findAllBy(모음, 칸, 값, SCAN_LIMIT), undefined);
  if (rows === undefined) return undefined;
  return rows.length;
}

/** 글자·숫자 두 모양을 모두 센다 (옛 자료가 숫자로 저장돼 있다) */
async function countBoth(fsdb, 모음, 칸, 값) {
  const a = await count(fsdb, 모음, 칸, 값);
  if (a === undefined) return undefined;
  if (!/^[0-9]+(\.[0-9]+)?$/.test(String(값))) return a;
  const b = await count(fsdb, 모음, 칸, Number(값));
  if (b === undefined) return undefined;
  return a + b;
}

module.exports = guard(async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { ok: false, message: "POST 로 불러 주세요." });

  const caller = await callerOf(req);
  if (!caller) return send(res, 401, { ok: false, message: "직원 로그인이 필요합니다." });
  if (caller.role !== "admin") {
    return send(res, 403, { ok: false, message: "삭제는 관리자만 할 수 있습니다." });
  }

  const body = bodyOf(req);
  const preview = body.preview === true;
  const kind = String(body.kind || "").trim();
  const id = String(body.id || "").trim();
  const reason = String(body.reason || "").trim();

  const 모음 = kind === "client" ? CLIENTS : kind === "factory" ? FACTORIES : kind === "product" ? PRODUCTS : "";
  if (!모음) return send(res, 400, { ok: false, message: "무엇을 지울지 알려 주세요 (업체·공장·제품)." });
  if (!id) return send(res, 400, { ok: false, message: "문서 번호가 없습니다." });
  if (/^[0-9]+(\.[0-9]+)?$/.test(id)) {
    return send(res, 400, { ok: false, message: "옛 임시 번호로는 지우지 않습니다. 새로고침한 뒤 다시 시도해 주세요." });
  }
  if (!preview && reason.length < 2) {
    return send(res, 400, { ok: false, message: "지우는 까닭을 적어 주세요." });
  }

  const deps = makeDeps();
  const fsdb = deps.fsdb;

  const doc = await safe(() => fsdb.get(모음, id), undefined);
  if (doc === undefined) return send(res, 503, { ok: false, message: "자료를 읽지 못했습니다." });
  if (!doc) return send(res, 404, { ok: false, message: "이미 지워졌거나 찾을 수 없는 자료입니다." });

  const 이름 = String(doc.name || "").trim();
  const reasons = [];
  const 참조 = {};
  const 더하기 = (라벨, n, 말) => {
    참조[라벨] = n === undefined ? "확인못함" : n;
    if (n === undefined) reasons.push(라벨 + " 를 확인하지 못했습니다. 확인 전에는 지우지 않습니다.");
    else if (n > 0) reasons.push(말 + " " + n + "건");
  };

  if (kind === "client") {
    /* 업체 — 이름과 번호 **둘 다**로 본다 */
    const 제안이름 = await count(fsdb, PROPOSALS, "clientName", 이름);
    const 제안번호 = await countBoth(fsdb, PROPOSALS, "clientId", id);
    더하기("제안서(이름)", 제안이름, "이 업체 이름으로 된 제안서");
    더하기("제안서(번호)", 제안번호, "이 업체 번호를 쓰는 제안서");
    더하기("인보이스", await count(fsdb, INVOICES, "clientName", 이름), "이 업체의 인보이스");
    더하기("샘플인보이스", await count(fsdb, SAMPLES, "clientName", 이름), "이 업체의 샘플인보이스");

    /* 병합 이력·과거 번호 대응 — 복구 근거다 */
    const 병합된것 = await count(fsdb, MERGES_COLLECTION, "primaryId", id);
    더하기("이 업체로 병합된 이력", 병합된것, "이 업체를 대표로 하는 병합 이력");
    const 자기이력 = await safe(() => fsdb.get(MERGES_COLLECTION, id), undefined);
    if (자기이력 === undefined) reasons.push("병합 이력을 확인하지 못했습니다. 확인 전에는 지우지 않습니다.");
    else if (자기이력) reasons.push("이 업체의 병합·과거 번호 기록이 있습니다");
    참조["자기 병합 기록"] = 자기이력 === undefined ? "확인못함" : !!자기이력;

    if (String(doc.mergedInto || "").trim()) reasons.push("다른 업체로 병합된 업체입니다");
    if (doc.legacyId) reasons.push("과거 번호 대응 근거가 남아 있는 업체입니다");

    /* 파트너센터 연결 (mfg-links) */
    const links = makeFirestoreRest(process.env.GCP_PROJECT_ID, deps.getAccessToken, undefined, LINKS_DATABASE);
    const link = await safe(() => links.get(LINKS_COLLECTION, id), undefined);
    if (link === undefined) reasons.push("파트너센터 연결을 확인하지 못했습니다. 확인 전에는 지우지 않습니다.");
    else if (link && link.active === true) reasons.push("파트너센터에 연결된 업체입니다");
    참조["파트너센터 연결"] = link === undefined ? "확인못함" : !!(link && link.active === true);
  } else if (kind === "factory") {
    더하기("이 공장을 쓰는 제품", await count(fsdb, PRODUCTS, "factory", 이름), "이 공장을 쓰는 제품");
    if (doc.isKeyFactory === true) reasons.push("주거래공장으로 지정된 공장입니다");
  } else {
    /* 제품 — 기록된 연결(proposalIds)과 같은 이름의 제품 연결을 본다.
       ⚠️ 제안서 품목 안의 제품명까지는 서버에서 찾을 수 없다. 화면 쪽 검사가 그 몫을 맡는다. */
    const ids = Array.isArray(doc.proposalIds) ? doc.proposalIds.filter(Boolean) : [];
    참조["기록된 제안서 연결"] = ids.length;
    if (ids.length > 0) reasons.push("이 제품에 연결된 제안서 " + ids.length + "건");
    const 파생 = await count(fsdb, PRODUCTS, "originProductId", id);
    더하기("이 제품에서 나온 제품", 파생, "이 제품에서 나온 제품");
  }

  const check = { ok: reasons.length === 0, reasons, 이름, 참조 };
  if (preview) return send(res, 200, { ok: true, preview: true, kind, id, check });
  if (!check.ok) return send(res, 409, { ok: false, message: "지울 수 없습니다.", check });

  try {
    await fsdb.remove(모음, id);
  } catch (e) {
    return send(res, 503, { ok: false, message: "지우지 못했습니다. 아무것도 바뀌지 않았습니다." });
  }
  await safe(() => deps.log({ kind: "record-delete", 모음, id, 이름, by: caller.username, reason }), null);

  return send(res, 200, { ok: true, kind, id, 이름, check });
});
