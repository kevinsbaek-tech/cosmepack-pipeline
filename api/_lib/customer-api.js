/* ═══════════════════════════════════════════════════════════════════════
   고객용 서버 API — 기존 고객 링크를 그대로 살리기 위한 것 (시험 환경 전용)

   왜 필요한가
     지금 고객 링크(?type=sent&id=…)는 고객 브라우저가 **익명 인증으로
     Firestore 를 직접** 읽고 씁니다(열람 기록·확인 완료·서명·요청사항).
     보안 규칙을 조이면 그 링크가 전부 죽습니다. 그래서 규칙을 조이기 전에
     고객 화면이 거치는 서버 API 를 먼저 만들어 둡니다 (15차 §5).

   지키는 것
     · **주소는 바꾸지 않습니다.** 고객에게 이미 나간 링크가 그대로 열립니다.
     · **기존 확인·승인 방식 그대로**입니다. 고객이 새로 가입하거나
       로그인하지 않습니다 (15차 §76).
     · 서버의 Admin SDK 는 보안 규칙을 거치지 않으므로, 여기서 직접
       접근권한을 검사합니다 (13차 §342).
     · 브라우저가 보낸 문서 ID 만 믿고 아무 문서나 고치지 않습니다 (§340).
       고칠 수 있는 것은 **그 종류의 문서에서 정해진 칸**뿐이고, 상태값도
       정해진 말만 받습니다.
     · 고객에게 내부 사정(색인·토큰·오류 상세·다른 고객사 정보)을 내보내지
       않습니다.
     · 원가·공장 결제금액·마진·연락처는 어떤 경우에도 내보내지 않습니다.

   ⚠️ 이 파일은 Firebase 를 직접 건드리지 않습니다. deps 로만 움직입니다.
   ═══════════════════════════════════════════════════════════════════════ */

"use strict";

/** 고객에게 내보내도 되는 문서 종류 — 이 목록에 없으면 거절한다 */
const KINDS = Object.freeze(["sent", "proposal", "invoice", "sample", "ct", "contract"]);

const COLLECTION_OF = Object.freeze({
  sent: "doc_versions",
  proposal: "proposals",
  invoice: "invoices",
  sample: "samples",
  ct: "samples",
  contract: "clients",
});

/** 고객에게 절대 내보내지 않는 칸 — 어느 문서에서든 지운다 */
const NEVER_SEND = Object.freeze([
  "costKrw", "costCny", "factoryPrice", "factoryPayment", "factoryPaid", "margin", "marginRate",
  "profit", "sourcingPrice", "unitCost", "purchasePrice", "internalMemo", "memo", "memos",
  "staffMemo", "clientPhone", "clientEmail", "contactPhone", "contactEmail", "managerPhone",
  "receivedAmount", "receipts", "paymentHistory", "bankAccount", "accountNo",
  "rmbFactory", "rmbBox", "rmbInspect", "rmbShip", "totalChinaCostKrw", "totalExtraCost",
  "password", "passwordPlain",
]);

/* ───────── 고객이 바꿀 수 있는 칸 ─────────
   기존 화면이 실제로 쓰는 칸만 종류별로 적어 둔다 (15차 §78 — 기존 승인 방식 유지).
   값 종류: "count" 서버가 센다 · "when" 일시 · "text" 짧은 글 · "sign" 서명 이미지
            ["값1","값2"] 정해진 말만 받는다 · "flag" 참/거짓(참만)              */

const INVOICE_TIERS = Object.freeze(["deposit", "interim", "balance"]);

const WRITABLE = Object.freeze({
  /* 발송 확정본 — 얼린 사본이다. 고객이 바꿀 수 있는 것이 없다. */
  sent: Object.freeze({}),

  /* 제안서 열람 페이지 */
  proposal: Object.freeze({
    viewedAt: "when",
    firstViewedAt: "when",
    viewCount: "count",
    customerViewedAt: "when",
    customerCheckedAt: "when",
    customerRequest: "text",
    customerRequestAt: "when",
    clientFeedback: "text",
    reviewStatus: ["고객확인", "고객승인완료"],
    status: ["고객확인", "고객승인완료"],
  }),

  /* 본품 인보이스 동의 — 차수별 칸은 아래에서 더해 준다 */
  invoice: Object.freeze(Object.assign(
    {
      consentStatus: ["승인완료"],
      consentAt: "when",
      consentSignerName: "text",
      consentSignature: "sign",
      reviewStatus: ["고객승인완료"],
      /* 어느 차수의 청구서에 서명한 것인지 가려낼 수 없었다는 표시 (2026-12-23 인보이스 지시서 §2②).
         ⚠️ true 만 받는다. 고객 화면이 차수를 짐작해 적는 일을 막고, 담당자가 보고 처리하게 한다. */
      consentTierUnknown: "flag",
    },
    ...INVOICE_TIERS.map((t) => ({
      [t + "ApprovedAt"]: "when",
      [t + "ApprovedBy"]: "text",
      [t + "ReviewStatus"]: ["고객승인"],
    })),
  )),

  /* 일반 샘플비 인보이스 승인 */
  sample: Object.freeze({
    consentStatus: ["승인완료"],
    consentAt: "when",
    consentSignerName: "text",
    consentSignature: "sign",
    isApproved: "flag",
    approvedAt: "when",
  }),

  /* 2차 CT 샘플비 인보이스 승인 — 칸 이름이 다르다 */
  ct: Object.freeze({
    ctConsentStatus: ["승인완료"],
    ctConsentAt: "when",
    ctConsentSignerName: "text",
    ctConsentSignature: "sign",
    ctIsApproved: "flag",
    ctApprovedAt: "when",
  }),

  /* 공급계약서 서명 */
  contract: Object.freeze({
    hasValidContract: "flag",
    contractSignedAt: "when",
    contractSignerName: "text",
    contractSignImage: "sign",
    contractSignData: "sign",
    contractExpireAt: "when",
  }),
});

/** 한 번 찍히면 고객이 덮어쓸 수 없는 칸 — 기존 기록을 보존한다 */
const WRITE_ONCE = Object.freeze([
  "consentStatus", "consentAt", "consentSignerName", "consentSignature",
  "ctConsentStatus", "ctConsentAt", "ctConsentSignerName", "ctConsentSignature",
  "firstViewedAt", "customerCheckedAt",
  "depositApprovedAt", "interimApprovedAt", "balanceApprovedAt",
]);

/* ───────── 내부 원가·이익을 고객에게 내보내지 않는다 ─────────
   ⚠️ 2026-12-18 운영에서 발견
      /api/customer-doc?kind=invoice 가 품목마다 calcSnapshot 을 그대로 내보내고 있었다.
      그 안에는 unitCostKrw(원가) · totalCostPerUnit · profitPerUnit · profitRate ·
      totalProfit · autoMarginRate 가 들어 있다. 고객 링크는 로그인이 없으므로
      링크를 받은 고객이 우리 원가와 이익을 볼 수 있었다.

      위 NEVER_SEND 는 **칸 이름을 하나하나 적어 둔 목록**이라, 새로 생긴 칸이나
      중첩된 덩어리는 걸러지지 않았다. 그래서 두 가지를 더한다.
        ① 내부 계산·이력 덩어리는 통째로 뺀다
        ② 이름에 원가·이익·마진이 들어가면 뺀다 (새 칸이 생겨도 자동으로 막힌다)
      단, 이름에 cost 가 들어가도 **고객에게 청구하는 금액**은 보내야 한다. */

const INTERNAL_BLOCKS = Object.freeze([
  "calcSnapshot",      // 2단계 제안가 계산값 — 원가·이익·마진이 전부 들어 있다
  "historyList",       // 품목 수정 이력 — previousMarginRate 가 들어 있다
  "priceHistory", "priceTiers", "marginTable", "difficultyMargins",
]);

/* 이름에 cost 가 들어가지만 고객 인보이스에 **표시되는 청구 금액** */
const CUSTOMER_CHARGES = Object.freeze(["ctProductionCost", "ctExpressCost"]);

const INTERNAL_NAME = /cost|profit|margin|원가|이익|마진/i;

/* ───────── 품목 한 줄 — **허용 목록** ─────────
   ⚠️ 2026-12-18 운영에서 또 발견
      차단 목록 방식으로는 계속 샌다. 실제로 고객 인보이스·제안서 응답에
      다음이 그대로 나가고 있었다.
        items[].factory      공장명 ("万美包装" 등 실제 값 확인)
        items[].wechatGroup  공장 위챗 단체방명
        items[].link         1688 제품 링크 (고객이 공장에 직접 주문할 수 있다)
        items[].factoryLink · factoryContact · rmbCost · 운송료(RMB)
      이 칸들은 **관리자 입력 화면에서만** 쓰이고 고객 문서(A4)에는 그려지지 않는다.
      그래서 품목은 "보낼 칸만 적는" 방식으로 바꾼다. 새 칸이 생기면 자동으로 막힌다.

   여기 적은 근거: 고객 문서를 그리는 코드가 실제로 읽는 칸만 넣었다. */

const ITEM_ALLOW = Object.freeze([
  "id", "key",                               // 화면에서 줄을 구분하는 데 쓴다
  "productName", "name",                     // 품명
  "image",                                   // 발송 당시 사진
  "specSize", "spec", "material", "category", // 규격·재질·분류
  "quantity", "moqQuantity",                 // 수량 · 최소수량
  "unitPrice", "totalPrice", "amount",       // 고객에게 보낸 **판매가**
  "leadTime",                                // 납기
  "notes", "note",                           // 고객에게 쓴 비고
  "label", "labelEdited",                    // 품목 이름표(대안 제시용)
  "altGroupId", "altSelected", "altQuoteNotice", // 대안 제안 묶음 표시
  "originProductId",                         // 제품관리와 잇는 번호 (값 자체는 내부 정보가 아니다)
  "discountReason", "adjustmentReason",       // 고객에게 알리는 차감·조정 사유
]);

/* ───────── 문서 윗단 — **허용 목록** ─────────
   운영에서 지금 실제로 나가고 있는 칸(6종 전부를 훑어 모은 109칸)에서
   내부 관리용으로 확인된 것을 뺀 목록이다. 여기에 적히지 않은 칸은
   **새로 생겨도 고객에게 나가지 않는다.**

   뺀 것과 그 근거 (운영 코드로 확인)
     totalCbm   → 관리자 제안가 계산 화면에서만 쓴다 (고객 A4 에 없다)
     difficulty → 업체별 제작 난이도. 마진 계산에 쓰이는 내부 값이다
     ctSettle*  → CT 정산·수금 내부 기록 (ctSettledAt·ctSettledPaid·ctSettleMemo 등)
   고객이 직접 쓰는 칸(동의·서명·열람)과 CT 문서 칸은 빠지지 않도록 함께 적었다. */

const DOC_ALLOW = Object.freeze([
  /* 문서 공통 */
  "id", "code", "docId", "docKind", "version", "tier", "tierLabel", "snapshot", "snapshotHash",
  "supersededBy", "supersededVersion", "reissueReason", "frozen",
  "createdAt", "createdBy", "updatedAt", "updatedBy", "_serverCreatedAt",
  "status", "stepStage", "reviewStatus", "message", "name", "image", "notes", "greeting", "terms",
  /* 업체·공급자 */
  "clientName", "clientCeo", "clientAddress", "contact", "employee", "assignee", "supplier",
  /* 제안서 */
  "proposalId", "proposalCode", "proposalTitle", "itemSummary", "items", "validUntil",
  "totalAmount", "totalQuantity", "subtotal", "vat", "grandTotal",
  "adjustmentAmount", "adjustmentReason", "discountAmount", "discountReason",
  /* 발송 */
  "sentAt", "sentBy", "sentChannel", "channel", "contractDate",
  /* 인보이스 — 분할청구(계약금·중도금·잔금) */
  "paymentSchedule", "paymentStage", "paymentConfirmed", "invoiceAmount", "invoiceQty",
  "depositAmount", "depositBilledAmount", "depositPaid", "depositPaidAmount", "depositPaidAt",
  "depositPaidBy", "depositPaidDate", "depositPaidRate", "depositApprovedAt", "depositApprovedBy", "depositReviewStatus",
  "interimAmount", "interimBilledAmount", "interimPaid", "interimPaidAmount", "interimPaidAt",
  "interimPaidBy", "interimPaidDate", "interimPaidRate", "interimRequested", "interimRequestedAt",
  "interimRequestedBy", "interimReviewStatus", "interimSentAt", "interimSentBy", "interimSentChannel",
  "interimApprovedAt", "interimApprovedBy",
  "balanceAmount", "balancePaid", "balanceRequested", "balanceRequestedAt", "balanceRequestedBy",
  "balanceReviewStatus", "balanceSentAt", "balanceSentBy", "balanceSentChannel",
  "balanceApprovedAt", "balanceApprovedBy",
  "approvedAt", "approvedBy", "isApproved",
  /* 샘플 · CT 샘플 */
  "sampleType", "requestDate", "orderDate", "stockInDate", "dispatchDate", "stockLocation",
  "shippingMethod", "receiveAddress", "linkedProposalId", "productName", "invoiceDraft",
  "ctBodyPantone", "ctCapPantone", "ctPrintSpec", "ctSizeSpec", "ctNotes",
  "ctProductionCost", "ctExpressCost",          // 고객에게 청구하는 금액
  "ctInvoiceNo", "ctRemark", "ctInvoiceDraft", "ctSnapshot", "ctLeadTimeDays", "ctSampleRefNo",
  /* 고객이 직접 남기는 것 — 동의·서명·열람 (빠지면 고객 화면이 동작하지 않는다) */
  "consentStatus", "consentAt", "consentSignerName", "consentSignature",
  "contractSignedAt", "contractSignerName", "contractSignImage", "contractSignData",
  "contractExpireAt", "hasValidContract",
  "ctConsentStatus", "ctConsentAt", "ctConsentSignerName", "ctConsentSignature",
  "ctApprovedAt", "ctIsApproved", "ctSignedAt", "ctSignerName", "ctSignImage", "ctSignData", "ctExpireAt",
  "viewedAt", "firstViewedAt", "viewCount", "customerViewedAt", "customerCheckedAt",
  "customerRequest", "customerRequestAt", "clientFeedback",
]);

/* 하위 꾸러미도 보낼 칸만 적는다 */
const NESTED_ALLOW = Object.freeze({
  supplier: Object.freeze(["company", "brand", "ceo", "bizNo", "bizType", "bizItem", "address", "tel", "fax", "bank"]),
  paymentSchedule: Object.freeze(["key", "label", "labelEdited", "rate", "amount", "note", "resolved"]),
  payRows: Object.freeze(["key", "label", "labelEdited", "rate", "amount", "note", "resolved"]),
  invoiceDraft: Object.freeze(["clientName", "writeDate", "productImage", "productName", "spec", "qty",
    "unitPrice", "shippingRmbFee", "domesticMethod", "domesticRemark", "productRemark", "shippingRemark",
    "receiveAddress", "dispatchDate", "receiveDate", "greetingLines", "footerExtraLines", "shipSource"]),
  /* 발송 확정본 안쪽(snapshot)은 **문서를 통째로 얼린 사본**이다. 그래서 문서에서
     허용한 칸과 품목에서 허용한 칸을 모두 쓸 수 있고, 얼릴 때만 생기는 칸을 더한다.
     (품목이 하나뿐인 확정본은 품명·단가가 snapshot 바로 밑에 들어 있기도 하다) */
  snapshot: Object.freeze([
    "clientContact", "supplierName", "supplierLogo", "payRows", "paymentTerms", "remark",
    "adjustAmount", "adjustLabel", "depositRate", "interimRate", "balanceRate",
    "qty", "spec", "specSize", "unitPrice", "totalPrice", "amount", "leadTime",
  ]),
});
/* 같은 모양을 쓰는 칸들 */
const NESTED_SAME_AS = Object.freeze({ ctInvoiceDraft: "invoiceDraft", ctSnapshot: "snapshot" });
/* 품목 한 줄에 보여도 되는 칸이라면 문서 윗단에 있어도 보여도 된다.
   (품목이 하나뿐인 옛 문서는 품명·단가·금액이 윗단에 바로 들어 있기도 하다) */
const DOC_ALLOW_ALL = Object.freeze(
  [].concat(DOC_ALLOW, ITEM_ALLOW).filter((v, i, a) => a.indexOf(v) === i)
);

/* snapshot 은 문서 + 품목 + 얼릴 때 생기는 칸을 모두 쓸 수 있다 */
const SNAPSHOT_ALLOW = Object.freeze(
  [].concat(DOC_ALLOW_ALL, NESTED_ALLOW.snapshot)
    .filter((v, i, a) => a.indexOf(v) === i)
);
function nestedListFor(key) {
  const name = NESTED_SAME_AS[key] || key;
  if (name === "snapshot") return SNAPSHOT_ALLOW;
  return NESTED_ALLOW[name] || null;
}

/* 품목 배열이 들어 있는 칸 이름 — 여기 담긴 줄들은 허용 목록으로 걸러진다 */
const ITEM_HOLDERS = Object.freeze(["items"]);

/** 품목 한 줄에서 고객에게 보낼 칸만 골라 낸다 */
function pickItem(it) {
  if (!it || typeof it !== "object") return it;
  const out = {};
  for (const k of ITEM_ALLOW) if (it[k] !== undefined) out[k] = it[k];
  return out;
}

/** 이 칸을 고객에게 보내도 되는가 */
function hiddenFromCustomer(key) {
  if (NEVER_SEND.indexOf(key) >= 0) return true;
  if (INTERNAL_BLOCKS.indexOf(key) >= 0) return true;
  if (CUSTOMER_CHARGES.indexOf(key) >= 0) return false;
  return INTERNAL_NAME.test(key);
}

const MAX_TEXT = 4000;
const MAX_SIGN = 400000;   // 서명 이미지(data URL) — 넉넉하되 무한정은 아니다

/** 내보내기 전에 숨길 칸을 지운다. 중첩된 것도 훑는다. */
/** 허용 목록 하나로 꾸러미 한 겹을 거른다 */
function pickBy(obj, allow) {
  const out = {};
  for (const k of allow) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

/* 고객에게 보낼 것만 남긴다.
     · 문서 윗단 → DOC_ALLOW
     · 품목 줄   → ITEM_ALLOW
     · 하위 꾸러미(supplier·snapshot·invoiceDraft·분할청구 등) → NESTED_ALLOW
     · 그 밖의 깊은 꾸러미 → 이름으로 거르는 보호막(hiddenFromCustomer)을 그대로 적용
   적히지 않은 칸은 새로 생겨도 나가지 않는다. */
function scrubLevel(value, depth, allow) {
  const d = depth == null ? 0 : depth;
  if (d > 10 || value == null) return value;
  if (Array.isArray(value)) return value.map((v) => scrubLevel(v, d + 1, null));
  if (typeof value !== "object") return value;

  const base = allow ? pickBy(value, allow) : value;
  const out = {};
  for (const k of Object.keys(base)) {
    if (hiddenFromCustomer(k)) continue;                 // 두 겹째 보호막
    const v = base[k];
    if (ITEM_HOLDERS.indexOf(k) >= 0 && Array.isArray(v)) {
      out[k] = v.map((it) => scrubLevel(pickItem(it), d + 1, null));
      continue;
    }
    const sub = nestedListFor(k);
    if (sub && Array.isArray(v)) { out[k] = v.map((x) => scrubLevel(x, d + 1, sub)); continue; }
    if (sub && v && typeof v === "object") { out[k] = scrubLevel(v, d + 1, sub); continue; }
    out[k] = scrubLevel(v, d + 1, null);
  }
  return out;
}

function scrub(value, depth) {
  /* 문서 한 건을 통째로 거를 때만 윗단 허용 목록을 쓴다 */
  if ((depth == null || depth === 0) && value && typeof value === "object" && !Array.isArray(value)) {
    return scrubLevel(value, 0, DOC_ALLOW_ALL);
  }
  return scrubLevel(value, depth, null);
}

function notFound() {
  /* 왜 없는지는 알려 주지 않는다 — 없는 것과 막힌 것을 구분해 주면
     링크를 찍어 맞히는 데 쓰인다 (13차 §233) */
  return { ok: false, status: 404, message: "요청하신 문서를 찾을 수 없습니다. 링크를 다시 확인해 주세요." };
}

function openable(kind, doc) {
  if (!doc) return false;
  if (doc.revoked === true || doc.deleted === true) return false;
  /* 발송 확정본은 "보냈다" 고 표시된 것만 열어 준다 */
  if (kind === "sent" && !doc.sentAt) return false;
  return true;
}

/**
 * 고객 링크로 문서 하나를 읽는다.
 * @param {{kind:string, id:string}} q
 * @param {object} deps  getDoc(collection, id) · log(event) · now()
 */
async function getCustomerDoc(q, deps) {
  const kind = String((q && q.kind) || "").toLowerCase();
  const id = String((q && q.id) || "").trim();

  if (KINDS.indexOf(kind) < 0) return notFound();
  if (!id || id.length > 200) return notFound();

  const doc = await deps.getDoc(COLLECTION_OF[kind], id);
  if (!openable(kind, doc)) return notFound();

  await deps.log({ event: "customer_read", kind, id, at: deps.now ? deps.now() : Date.now() });
  return { ok: true, status: 200, kind, doc: scrub(doc) };
}

/** 값 하나가 그 칸에 들어가도 되는지 */
function cleanValue(rule, v) {
  if (Array.isArray(rule)) {
    return typeof v === "string" && rule.indexOf(v) >= 0 ? v : undefined;
  }
  if (rule === "flag") return v === true ? true : undefined;
  if (rule === "count") return typeof v === "number" && isFinite(v) && v >= 0 ? Math.floor(v) : undefined;
  if (rule === "when") {
    if (typeof v !== "string" || v.length === 0 || v.length > 40) return undefined;
    return v;
  }
  if (rule === "sign") {
    if (typeof v !== "string" || v.length === 0 || v.length > MAX_SIGN) return undefined;
    /* 서명은 이미지이거나 빈 값이다. 다른 것이 들어오면 받지 않는다. */
    return /^data:image\//.test(v) ? v : undefined;
  }
  /* "text" */
  if (typeof v !== "string" || v.length > MAX_TEXT) return undefined;
  return v;
}

/**
 * 고객이 보낸 변경을 반영한다.
 * ⚠️ 칸 이름·값·종류를 하나하나 검사한다. 브라우저가 보낸 다른 칸은 버린다.
 */
async function patchCustomerDoc(q, patch, deps) {
  const kind = String((q && q.kind) || "").toLowerCase();
  const id = String((q && q.id) || "").trim();
  if (KINDS.indexOf(kind) < 0 || !id || id.length > 200) return notFound();

  const collection = COLLECTION_OF[kind];
  const doc = await deps.getDoc(collection, id);
  if (!openable(kind, doc)) return notFound();

  const rules = WRITABLE[kind] || {};
  const clean = {};
  const dropped = [];
  for (const k of Object.keys(patch || {})) {
    const rule = rules[k];
    if (!rule) { dropped.push(k); continue; }           // 이 종류에서 허용하지 않는 칸
    const v = cleanValue(rule, patch[k]);
    if (v === undefined) { dropped.push(k); continue; } // 값이 규격에 안 맞는다
    /* 이미 찍혀 있는 기록은 덮어쓰지 않는다 */
    if (WRITE_ONCE.indexOf(k) >= 0 && doc[k] != null && String(doc[k]) !== "") { dropped.push(k); continue; }
    clean[k] = v;
  }

  /* 열람 횟수는 고객이 보낸 숫자를 그대로 쓰지 않고 서버가 센다 (§340) */
  if (Object.prototype.hasOwnProperty.call(clean, "viewCount")) {
    clean.viewCount = Number(doc.viewCount || 0) + 1;
  }

  if (Object.keys(clean).length === 0) {
    return { ok: true, status: 200, changed: [], dropped };
  }

  await deps.updateDoc(collection, id, clean);
  await deps.log({ event: "customer_patch", kind, id, fields: Object.keys(clean), at: deps.now ? deps.now() : Date.now() });
  return { ok: true, status: 200, changed: Object.keys(clean), dropped };
}

/**
 * 계약서 서명 뒤 업체 레코드를 갱신한다 (기존 syncClientContractByName 과 같은 일).
 * ⚠️ 업체명으로 찾던 기존 방식 대신 **서명한 계약서의 업체 ID 로만** 찾는다.
 *    이름으로 찾으면 같은 이름의 다른 업체까지 바뀐다.
 */
async function signContract(input, deps) {
  const clientId = String((input && input.clientId) || "").trim();
  if (!clientId || clientId.length > 200) return notFound();

  const client = await deps.getDoc("clients", clientId);
  if (!openable("contract", client)) return notFound();

  const signature = cleanValue("sign", input && input.signature);
  const signerName = cleanValue("text", input && input.signerName);
  if (!signature || !signerName || !signerName.trim()) {
    return { ok: false, status: 400, message: "서명과 서명자 이름이 필요합니다." };
  }

  /* 이미 서명된 계약은 덮어쓰지 않는다 (기존 기록 보존) */
  if (client.hasValidContract === true && client.contractSignedAt) {
    return { ok: true, status: 200, already: true, changed: [] };
  }

  const signedAt = String((input && input.signedAt) || "").slice(0, 40);
  const expireAt = String((input && input.expireAt) || "").slice(0, 40);
  const patch = {
    hasValidContract: true,
    contractSignedAt: signedAt,
    contractSignerName: signerName.trim(),
    contractSignImage: signature,
    contractSignData: signature,
    contractExpireAt: expireAt,
  };
  await deps.updateDoc("clients", clientId, patch);
  await deps.log({ event: "contract_signed", clientId, at: deps.now ? deps.now() : Date.now() });
  return { ok: true, status: 200, changed: Object.keys(patch) };
}

module.exports = {
  KINDS, NEVER_SEND, INTERNAL_BLOCKS, CUSTOMER_CHARGES, hiddenFromCustomer,
  ITEM_ALLOW, ITEM_HOLDERS, pickItem, DOC_ALLOW, DOC_ALLOW_ALL, NESTED_ALLOW, nestedListFor,
  WRITABLE, WRITE_ONCE, COLLECTION_OF, INVOICE_TIERS,
  scrub, cleanValue, getCustomerDoc, patchCustomerDoc, signContract,
};
