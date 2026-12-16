/* ═══════════════════════════════════════════════════════════════════════
   고객용 서버 API — 기존 고객 링크를 그대로 살리기 위한 것 (시험 환경 전용)

   왜 필요한가
     지금 고객 링크(?type=sent&id=…)는 고객 브라우저가 **익명 인증으로
     Firestore 를 직접** 읽고 씁니다(열람 기록·확인 완료·요청사항).
     보안 규칙을 조이면 그 링크가 전부 죽습니다. 그래서 규칙을 조이기 전에
     고객 화면이 거치는 서버 API 를 먼저 만들어 둡니다 (13차 §233, 기준 10).

   지키는 것
     · **주소는 바꾸지 않습니다.** 고객에게 이미 나간 링크가 그대로 열립니다.
     · 서버의 Admin SDK 는 보안 규칙을 거치지 않으므로, 여기서 직접
       접근권한을 검사합니다 (13차 §342).
     · 브라우저가 보낸 문서 ID 만 믿고 아무 문서나 고치지 않습니다 (§340).
       고칠 수 있는 것은 **그 문서의 정해진 칸 몇 개뿐**입니다.
     · 고객에게 내부 사정(색인·토큰·오류 상세·다른 고객사 정보)을 내보내지
       않습니다 (10차 지시서).
     · 원가·공장 결제금액·마진·연락처는 어떤 경우에도 내보내지 않습니다.

   ⚠️ 이 파일도 Firebase 를 직접 건드리지 않습니다. deps 로만 움직입니다.
   ═══════════════════════════════════════════════════════════════════════ */

"use strict";

/** 고객에게 내보내도 되는 문서 종류 — 이 목록에 없으면 거절한다 */
const KINDS = Object.freeze(["sent", "proposal", "invoice", "sample", "ct", "contract"]);

/** 고객에게 절대 내보내지 않는 칸 — 어느 문서에서든 지운다 */
const NEVER_SEND = Object.freeze([
  "costKrw", "costCny", "factoryPrice", "factoryPayment", "factoryPaid", "margin", "marginRate",
  "profit", "sourcingPrice", "unitCost", "purchasePrice", "internalMemo", "memo", "memos",
  "staffMemo", "clientPhone", "clientEmail", "contactPhone", "contactEmail", "managerPhone",
  "receivedAmount", "receipts", "paymentHistory", "bankAccount", "accountNo",
]);

/** 고객이 바꿀 수 있는 칸 — 이것 말고는 쓰기를 거절한다 */
const CUSTOMER_WRITABLE = Object.freeze({
  viewCount: "number",
  lastViewedAt: "string",
  customerConfirmedAt: "string",
  customerConfirmedBy: "string",
  customerRequest: "string",
});

/** 내보내기 전에 숨길 칸을 지운다. 중첩된 것도 훑는다. */
function scrub(value, depth) {
  const d = depth == null ? 0 : depth;
  if (d > 8 || value == null) return value;
  if (Array.isArray(value)) return value.map((v) => scrub(v, d + 1));
  if (typeof value !== "object") return value;
  const out = {};
  for (const k of Object.keys(value)) {
    if (NEVER_SEND.indexOf(k) >= 0) continue;
    out[k] = scrub(value[k], d + 1);
  }
  return out;
}

/**
 * 고객 링크로 문서 하나를 읽는다.
 * @param {{kind:string, id:string}} q
 * @param {object} deps  getDoc(collection, id) · log(event)
 */
async function getCustomerDoc(q, deps) {
  const kind = String((q && q.kind) || "").toLowerCase();
  const id = String((q && q.id) || "").trim();

  if (KINDS.indexOf(kind) < 0) {
    return { ok: false, status: 404, message: "문서를 찾을 수 없습니다." };
  }
  if (!id || id.length > 200) {
    return { ok: false, status: 404, message: "문서를 찾을 수 없습니다." };
  }

  const collection = COLLECTION_OF[kind];
  const doc = await deps.getDoc(collection, id);
  if (!doc) {
    /* 왜 없는지는 알려 주지 않는다 — 없는 것과 권한이 없는 것을 구분해 주면
       링크를 찍어 맞히는 데 쓰인다 (§233) */
    return { ok: false, status: 404, message: "문서를 찾을 수 없습니다." };
  }

  /* 발송본은 "보냈다" 고 표시된 것만 열어 준다. 작성 중인 것은 열리지 않는다. */
  if (kind === "sent" && !doc.sentAt) {
    return { ok: false, status: 404, message: "문서를 찾을 수 없습니다." };
  }
  if (doc.revoked === true || doc.deleted === true) {
    return { ok: false, status: 404, message: "문서를 찾을 수 없습니다." };
  }

  await deps.log({ event: "customer_read", kind, id, at: deps.now ? deps.now() : Date.now() });
  return { ok: true, status: 200, kind, doc: scrub(doc) };
}

const COLLECTION_OF = Object.freeze({
  sent: "doc_versions",
  proposal: "proposals",
  invoice: "invoices",
  sample: "samples",
  ct: "samples",
  contract: "clients",
});

/**
 * 고객이 보낸 변경(열람 기록·확인 완료·요청사항)을 반영한다.
 * ⚠️ 칸 이름과 종류를 하나하나 검사한다. 브라우저가 보낸 다른 칸은 버린다.
 */
async function patchCustomerDoc(q, patch, deps) {
  const kind = String((q && q.kind) || "").toLowerCase();
  const id = String((q && q.id) || "").trim();
  if (KINDS.indexOf(kind) < 0 || !id) {
    return { ok: false, status: 404, message: "문서를 찾을 수 없습니다." };
  }

  const collection = COLLECTION_OF[kind];
  const doc = await deps.getDoc(collection, id);
  if (!doc || doc.revoked === true || doc.deleted === true) {
    return { ok: false, status: 404, message: "문서를 찾을 수 없습니다." };
  }
  if (kind === "sent" && !doc.sentAt) {
    return { ok: false, status: 404, message: "문서를 찾을 수 없습니다." };
  }

  const clean = {};
  for (const k of Object.keys(patch || {})) {
    const want = CUSTOMER_WRITABLE[k];
    if (!want) continue;                       // 허용 목록에 없는 칸 — 버린다
    const v = patch[k];
    if (want === "number") {
      if (typeof v !== "number" || !isFinite(v) || v < 0 || v > 1e7) continue;
      clean[k] = Math.floor(v);
    } else {
      if (typeof v !== "string" || v.length > 2000) continue;
      clean[k] = v;
    }
  }
  if (Object.keys(clean).length === 0) {
    return { ok: false, status: 400, message: "변경할 내용이 없습니다." };
  }

  /* 열람 횟수는 고객이 보낸 숫자를 그대로 쓰지 않는다 — 서버가 센다 (§340) */
  if (Object.prototype.hasOwnProperty.call(clean, "viewCount")) {
    clean.viewCount = Number(doc.viewCount || 0) + 1;
  }
  /* 확인 완료는 한 번 찍히면 덮어쓰지 않는다 — 기존 기록을 보존한다 */
  if (clean.customerConfirmedAt && doc.customerConfirmedAt) {
    delete clean.customerConfirmedAt;
    delete clean.customerConfirmedBy;
  }
  if (Object.keys(clean).length === 0) {
    return { ok: true, status: 200, changed: [] };
  }

  await deps.updateDoc(collection, id, clean);
  await deps.log({ event: "customer_patch", kind, id, fields: Object.keys(clean), at: deps.now ? deps.now() : Date.now() });
  return { ok: true, status: 200, changed: Object.keys(clean) };
}

module.exports = { KINDS, NEVER_SEND, CUSTOMER_WRITABLE, COLLECTION_OF, scrub, getCustomerDoc, patchCustomerDoc };
