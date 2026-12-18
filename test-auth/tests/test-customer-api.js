/* 고객용 서버 API — 실제 동작 시험 (가짜 deps, 네트워크 없음)
   기존 고객 화면이 실제로 쓰는 칸을 기준으로 본다 (15차 §5). */
"use strict";

const path = require("path");
const api = require(path.join(__dirname, "..", "..", "api", "_lib", "customer-api.js"));
const { getCustomerDoc, patchCustomerDoc, signContract, scrub, NEVER_SEND, COLLECTION_OF, CUSTOMER_CHARGES } = api;

let pass = 0; const fails = [];
function ok(name, cond) { if (cond) pass += 1; else fails.push(name); }
function eq(name, a, b) { ok(name + ` (받은 값: ${JSON.stringify(a)})`, JSON.stringify(a) === JSON.stringify(b)); }

const SIGN = "data:image/png;base64,iVBORw0KGgo=";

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
      w.docs.set(c + "/" + id, Object.assign({}, w.docs.get(c + "/" + id) || {}, patch));
    },
    log: async (e) => { w.logs.push(e); },
  };
  return w;
}

const SENT = {
  id: "V1", docKind: "proposal", sentAt: "2026-11-01 10:00",
  snapshot: { clientId: "PCA", productName: "크림 100ml", unitPrice: 3200, qty: 5000 },
  viewCount: 3,
  costKrw: 1800, factoryPrice: 1500, margin: 0.44, marginRate: 44,
  clientPhone: "010-0000-0000", internalMemo: "공장 단가 흥정 중",
  receivedAmount: 12000000, rmbFactory: 11.5,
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
    for (const k of NEVER_SEND) ok(`★${k} 가 고객 응답에 없다`, body.indexOf('"' + k + '"') < 0);
    ok("★공장 원가 값 자체가 응답에 없다", body.indexOf("1800") < 0 && body.indexOf("1500") < 0);
    ok("★연락처가 응답에 없다", body.indexOf("010-0000-0000") < 0);
    ok("★내부 메모가 응답에 없다", body.indexOf("공장 단가 흥정 중") < 0);
    ok("★수금액이 응답에 없다", body.indexOf("12000000") < 0);
    ok("★위안화 원가가 응답에 없다", body.indexOf("11.5") < 0);
  }
  {
    /* 허용 목록으로 바뀐 뒤에도, 허용된 꾸러미 안쪽의 원가·마진은 이름으로 한 번 더 막힌다 */
    const nested = scrub({
      supplier: { costKrw: 1, company: "㈜비케이브로" },
      items: [{ margin: 3, productName: "핸드크림" }],
    });
    ok("★허용된 꾸러미 안쪽의 원가도 지운다", JSON.stringify(nested).indexOf("costKrw") < 0);
    ok("★품목 안의 마진도 지운다", JSON.stringify(nested).indexOf("margin") < 0);
    eq("남겨야 할 것은 남는다", nested.supplier.company, "㈜비케이브로");
    eq("품목 안에서도 남길 것은 남는다", nested.items[0].productName, "핸드크림");
  }

  /* ═══════ 2. 열어 주면 안 되는 것 ═══════ */
  {
    const w = makeWorld({
      "doc_versions/V1": SENT,
      "doc_versions/V2": Object.assign({}, SENT, { id: "V2", sentAt: "" }),
      "doc_versions/V3": Object.assign({}, SENT, { id: "V3", revoked: true }),
      "prices_sourcing/S1": { factoryPrice: 1500 },
      "accounts/admin": { username: "admin" },
    });
    eq("보내지 않은 발송본은 안 열린다", (await getCustomerDoc({ kind: "sent", id: "V2" }, w.deps)).status, 404);
    eq("회수한 발송본은 안 열린다", (await getCustomerDoc({ kind: "sent", id: "V3" }, w.deps)).status, 404);
    eq("없는 발송본은 안 열린다", (await getCustomerDoc({ kind: "sent", id: "V9" }, w.deps)).status, 404);
    eq("★원가 컬렉션은 고객 API 종류에 없다", (await getCustomerDoc({ kind: "prices_sourcing", id: "S1" }, w.deps)).status, 404);
    eq("★계정 컬렉션은 고객 API 종류에 없다", (await getCustomerDoc({ kind: "accounts", id: "admin" }, w.deps)).status, 404);
    ok("★고객 API 가 보는 컬렉션 목록에 원가·계정이 없다",
      Object.values(COLLECTION_OF).indexOf("prices_sourcing") < 0 && Object.values(COLLECTION_OF).indexOf("accounts") < 0);
    eq("★없는 것과 막힌 것의 안내문이 같다",
      (await getCustomerDoc({ kind: "sent", id: "V9" }, w.deps)).message,
      (await getCustomerDoc({ kind: "sent", id: "V3" }, w.deps)).message);
    const body = JSON.stringify(await getCustomerDoc({ kind: "sent", id: "V9" }, w.deps));
    ok("★고객 안내문에 색인·토큰·컬렉션 이름이 없다",
      body.indexOf("색인") < 0 && body.indexOf("index") < 0 && body.indexOf("token") < 0 && body.indexOf("doc_versions") < 0);
    eq("빈 id 는 막는다", (await getCustomerDoc({ kind: "sent", id: "" }, w.deps)).status, 404);
    eq("아주 긴 id 는 막는다", (await getCustomerDoc({ kind: "sent", id: "x".repeat(500) }, w.deps)).status, 404);
    eq("모르는 종류는 막는다", (await getCustomerDoc({ kind: "whatever", id: "V1" }, w.deps)).status, 404);
  }

  /* ═══════ 3. 발송 확정본은 고객이 바꿀 수 없다 ═══════ */
  {
    const w = makeWorld({ "doc_versions/V1": SENT });
    const r = await patchCustomerDoc({ kind: "sent", id: "V1" }, { viewCount: 1, snapshot: {} }, w.deps);
    eq("★얼린 발송본은 고객이 바꿀 수 없다", r.changed, []);
    eq("쓰기가 일어나지 않았다", w.writes.length, 0);
  }

  /* ═══════ 4. 제안서 열람·확인·요청사항 (기존 화면 그대로) ═══════ */
  {
    const w = makeWorld({ "proposals/P1": { id: "P1", clientName: "시험고객사", viewCount: 3, costKrw: 1800 } });
    const r = await patchCustomerDoc({ kind: "proposal", id: "P1" }, {
      viewedAt: "2026-12-16 09:00", firstViewedAt: "2026-12-16 09:00", viewCount: 999,
      reviewStatus: "고객확인", status: "고객확인", customerViewedAt: "2026-12-16 09:00",
      unitPrice: 1, costKrw: 0, items: [],
    }, w.deps);
    eq("열람 기록이 저장된다", r.ok, true);
    const wrote = w.writes[0].patch;
    eq("★열람 횟수는 서버가 센다 (고객이 보낸 999 를 쓰지 않는다)", wrote.viewCount, 4);
    eq("상태가 고객확인으로 바뀐다", wrote.reviewStatus, "고객확인");
    ok("★단가는 바뀌지 않는다", !("unitPrice" in wrote));
    ok("★원가는 바뀌지 않는다", !("costKrw" in wrote));
    ok("★품목은 바뀌지 않는다", !("items" in wrote));
    ok("버린 칸을 알려 준다", r.dropped.indexOf("unitPrice") >= 0);

    /* 확인 완료 + 요청사항 */
    const w2 = makeWorld({ "proposals/P1": { id: "P1" } });
    const r2 = await patchCustomerDoc({ kind: "proposal", id: "P1" }, {
      customerCheckedAt: "2026-12-16 10:00", reviewStatus: "고객승인완료", status: "고객승인완료",
      customerRequest: "포장을 바꿔주세요", customerRequestAt: "2026-12-16 10:00", clientFeedback: "포장을 바꿔주세요",
    }, w2.deps);
    eq("확인 완료가 저장된다", r2.ok, true);
    eq("요청사항이 저장된다", w2.docs.get("proposals/P1").customerRequest, "포장을 바꿔주세요");
    eq("상태가 고객승인완료가 된다", w2.docs.get("proposals/P1").reviewStatus, "고객승인완료");

    /* 정해지지 않은 상태값은 받지 않는다 */
    const w3 = makeWorld({ "proposals/P1": { id: "P1" } });
    const r3 = await patchCustomerDoc({ kind: "proposal", id: "P1" }, { reviewStatus: "발송완료" }, w3.deps);
    eq("★고객이 아무 상태나 적을 수 없다", r3.changed, []);
    const r4 = await patchCustomerDoc({ kind: "proposal", id: "P1" }, { reviewStatus: "승인완료" }, w3.deps);
    eq("★제안서에 없는 상태말도 받지 않는다", r4.changed, []);

    /* 확인 시각은 한 번만 */
    const w4 = makeWorld({ "proposals/P1": { id: "P1", customerCheckedAt: "2026-11-02 11:00" } });
    const r5 = await patchCustomerDoc({ kind: "proposal", id: "P1" }, { customerCheckedAt: "2026-12-16 10:00" }, w4.deps);
    eq("★이미 확인한 건의 시각을 덮어쓰지 않는다", r5.changed, []);

    /* 너무 긴 요청사항 */
    const w5 = makeWorld({ "proposals/P1": { id: "P1" } });
    eq("너무 긴 요청사항은 버린다",
      (await patchCustomerDoc({ kind: "proposal", id: "P1" }, { customerRequest: "가".repeat(9000) }, w5.deps)).changed, []);
    eq("열람 횟수에 글자를 보내면 버린다",
      (await patchCustomerDoc({ kind: "proposal", id: "P1" }, { viewCount: "많이" }, w5.deps)).changed, []);
    eq("열람 횟수에 음수를 보내면 버린다",
      (await patchCustomerDoc({ kind: "proposal", id: "P1" }, { viewCount: -5 }, w5.deps)).changed, []);
  }

  /* ═══════ 5. 본품 인보이스 동의 (차수별) ═══════ */
  {
    for (const tier of api.INVOICE_TIERS) {
      const w = makeWorld({ "invoices/I1": { id: "I1", total: 16000000, factoryPayment: 9000000 } });
      const patch = {
        consentStatus: "승인완료", consentAt: "2026-12-16 11:00",
        consentSignerName: "백상선", consentSignature: SIGN, reviewStatus: "고객승인완료",
      };
      patch[tier + "ApprovedAt"] = "2026-12-16 11:00";
      patch[tier + "ApprovedBy"] = "백상선";
      patch[tier + "ReviewStatus"] = "고객승인";
      const r = await patchCustomerDoc({ kind: "invoice", id: "I1" }, patch, w.deps);
      eq(`${tier} 차수 동의가 저장된다`, r.ok, true);
      eq(`${tier} 차수 승인 기록이 남는다`, w.docs.get("invoices/I1")[tier + "ApprovedAt"], "2026-12-16 11:00");
      eq("서명이 저장된다", w.docs.get("invoices/I1").consentSignature, SIGN);
      ok(`★${tier} 에서 금액은 바뀌지 않는다`, w.docs.get("invoices/I1").total === 16000000);
    }

    /* 서명이 이미지가 아니면 받지 않는다 */
    const w = makeWorld({ "invoices/I1": { id: "I1" } });
    eq("★서명 자리에 글자를 보내면 버린다",
      (await patchCustomerDoc({ kind: "invoice", id: "I1" }, { consentSignature: "서명함" }, w.deps)).changed, []);
    /* 금액·품목은 못 바꾼다 */
    eq("★인보이스 금액은 고객이 못 바꾼다",
      (await patchCustomerDoc({ kind: "invoice", id: "I1" }, { total: 1, items: [], grandTotal: 1 }, w.deps)).changed, []);
    /* 이미 동의한 건은 덮어쓰지 않는다 */
    const w2 = makeWorld({ "invoices/I1": { id: "I1", consentStatus: "승인완료", consentSignerName: "먼저서명" } });
    const r2 = await patchCustomerDoc({ kind: "invoice", id: "I1" },
      { consentStatus: "승인완료", consentSignerName: "나중사람" }, w2.deps);
    eq("★이미 동의한 건의 서명자를 바꿀 수 없다", r2.changed, []);
    eq("기존 서명자가 그대로다", w2.docs.get("invoices/I1").consentSignerName, "먼저서명");
  }

  /* ═══════ 6. 일반 샘플 / CT 샘플 승인 — 칸이 서로 다르다 ═══════ */
  {
    const w = makeWorld({ "samples/S1": { id: "S1", clientName: "시험고객사" } });
    const r = await patchCustomerDoc({ kind: "sample", id: "S1" }, {
      consentStatus: "승인완료", consentAt: "2026-12-16 12:00", consentSignerName: "백상선",
      consentSignature: SIGN, isApproved: true, approvedAt: "2026-12-16 12:00",
    }, w.deps);
    eq("일반 샘플 승인이 저장된다", r.ok, true);
    eq("승인 표시가 남는다", w.docs.get("samples/S1").isApproved, true);

    /* ★ 일반 승인으로 CT 칸이 채워지면 안 된다 */
    ok("★일반 샘플 승인이 CT 칸을 건드리지 않는다", w.docs.get("samples/S1").ctConsentStatus === undefined);
    eq("★일반 승인 경로로 CT 칸을 보내면 버린다",
      (await patchCustomerDoc({ kind: "sample", id: "S1" }, { ctConsentStatus: "승인완료" }, w.deps)).changed, []);

    const w2 = makeWorld({ "samples/S2": { id: "S2" } });
    const r2 = await patchCustomerDoc({ kind: "ct", id: "S2" }, {
      ctConsentStatus: "승인완료", ctConsentAt: "2026-12-16 12:00", ctConsentSignerName: "백상선",
      ctConsentSignature: SIGN, ctIsApproved: true, ctApprovedAt: "2026-12-16 12:00",
    }, w2.deps);
    eq("CT 샘플 승인이 저장된다", r2.ok, true);
    eq("CT 승인 표시가 남는다", w2.docs.get("samples/S2").ctIsApproved, true);
    ok("★CT 승인이 일반 칸을 건드리지 않는다", w2.docs.get("samples/S2").consentStatus === undefined);
    eq("★CT 경로로 일반 칸을 보내면 버린다",
      (await patchCustomerDoc({ kind: "ct", id: "S2" }, { consentStatus: "승인완료" }, w2.deps)).changed, []);

    /* 샘플 금액은 못 바꾼다 */
    eq("★샘플 청구금액은 고객이 못 바꾼다",
      (await patchCustomerDoc({ kind: "sample", id: "S1" }, { invoiceAmount: 1, ctProductionCost: 1 }, w.deps)).changed, []);
  }

  /* ═══════ 7. 계약서 서명 ═══════ */
  {
    const w = makeWorld({ "clients/C1": { id: "C1", name: "시험고객사" }, "clients/C2": { id: "C2", name: "시험고객사" } });
    const r = await signContract({ clientId: "C1", signature: SIGN, signerName: "백상선",
      signedAt: "2026-12-16 13:00", expireAt: "2027-12-16" }, w.deps);
    eq("계약서 서명이 저장된다", r.ok, true);
    eq("계약 체결 표시가 남는다", w.docs.get("clients/C1").hasValidContract, true);
    eq("구버전 칸에도 함께 기록한다", w.docs.get("clients/C1").contractSignData, SIGN);
    /* ★ 같은 이름의 다른 업체는 건드리지 않는다 (기존 이름 매칭 방식의 문제) */
    ok("★이름이 같은 다른 업체는 건드리지 않는다", w.docs.get("clients/C2").hasValidContract === undefined);

    eq("서명이 없으면 거절한다", (await signContract({ clientId: "C2", signerName: "백상선" }, w.deps)).status, 400);
    eq("서명자 이름이 없으면 거절한다", (await signContract({ clientId: "C2", signature: SIGN }, w.deps)).status, 400);
    eq("없는 업체는 404", (await signContract({ clientId: "C9", signature: SIGN, signerName: "x" }, w.deps)).status, 404);
    /* 이미 서명된 계약은 덮어쓰지 않는다 */
    const again = await signContract({ clientId: "C1", signature: SIGN, signerName: "다른사람" }, w.deps);
    eq("★이미 서명된 계약은 덮어쓰지 않는다", again.already, true);
    eq("기존 서명자가 그대로다", w.docs.get("clients/C1").contractSignerName, "백상선");
  }

  /* ═══════ 7-2. 내부 원가·이익이 고객에게 나가지 않는다 (2026-12-18 운영에서 발견) ═══════ */
  {
    /* 운영에서 실제로 새어 나가던 모양 그대로 */
    const 실제모양 = {
      id: "INV1",
      clientName: "가나다화장품",
      grandTotal: 5000000,
      totalAmount: 5000000,
      ctProductionCost: 120000,        // 고객에게 청구하는 금액 — 보내야 한다 (문서 윗단에 저장된다)
      ctExpressCost: 35000,            // 고객에게 청구하는 금액 — 보내야 한다
      items: [{
        name: "핸드크림 50ml",
        quantity: 5000,
        unitPrice: 964,
        calcSnapshot: {
          unitCostKrw: 656.42, totalCostPerUnit: 712.93, profitPerUnit: 307.06,
          profitRate: 30.1, totalProfit: 1535313, autoMarginRate: 0.3, marginOverride: null,
          rmbBase: 3.2, rmbShip: 120,
        },
        historyList: [{ previousMarginRate: 0.3, changedAt: "2026-10-01" }],
      }],
    };
    const 보낸것 = scrub(실제모양);
    const 글 = JSON.stringify(보낸것);

    ok("★품목 안 calcSnapshot 이 통째로 빠진다", 보낸것.items[0].calcSnapshot === undefined);
    ok("★품목 수정 이력(historyList)이 빠진다", 보낸것.items[0].historyList === undefined);
    for (const 샌것 of ["unitCostKrw", "totalCostPerUnit", "profitPerUnit", "profitRate",
                        "totalProfit", "autoMarginRate", "marginOverride", "previousMarginRate"]) {
      ok(`★${샌것} 가 고객 응답에 없다`, 글.indexOf(샌것) < 0);
    }
    ok("★원가 금액(656.42)이 글자로도 남지 않는다", 글.indexOf("656.42") < 0);
    ok("★이익 금액(1535313)이 글자로도 남지 않는다", 글.indexOf("1535313") < 0);

    /* 반대로, 고객에게 보여야 하는 것은 그대로 남아야 한다 */
    eq("고객 청구금액(CT 제작 실비)은 그대로 간다", 보낸것.ctProductionCost, 120000);
    eq("고객 청구금액(특송비)은 그대로 간다", 보낸것.ctExpressCost, 35000);
    eq("품목명은 그대로 간다", 보낸것.items[0].name, "핸드크림 50ml");
    eq("단가는 그대로 간다", 보낸것.items[0].unitPrice, 964);
    eq("합계금액은 그대로 간다", 보낸것.grandTotal, 5000000);
    eq("업체명은 그대로 간다", 보낸것.clientName, "가나다화장품");
    for (const c of CUSTOMER_CHARGES) ok(`청구금액 ${c} 는 막지 않는다`, api.hiddenFromCustomer(c) === false);

    /* 새로 생기는 칸도 이름만으로 막힌다 */
    ok("★새 원가 칸이 생겨도 자동으로 막힌다", scrub({ 새원가칸costKrw2: 1 }).새원가칸costKrw2 === undefined);
    ok("★새 이익 칸이 생겨도 자동으로 막힌다", scrub({ someProfitThing: 1 }).someProfitThing === undefined);
    ok("★한글 '원가' 칸도 막힌다", scrub({ 원가합계: 1 }).원가합계 === undefined);
    ok("★깊이 들어 있어도 막힌다", JSON.stringify(scrub({ snapshot: { items: [{ unitCost: 9, productName: "가" }] } })).indexOf("unitCost") < 0);
    ok("★윗단에 적히지 않은 칸은 통째로 막힌다", scrub({ 내부메모: "직원끼리 보는 메모" }).내부메모 === undefined);
    ok("★CT 정산 기록은 고객에게 나가지 않는다",
      JSON.stringify(scrub({ id: "S1", ctSettledAt: "2026-12-01", ctSettledPaid: 500000, ctSettleMemo: "내부 정산 메모" })).indexOf("ctSettle") < 0);
  }

  /* ═══════ 7-3. 품목은 **보낼 칸만** 나간다 (허용 목록) ═══════ */
  {
    /* 운영 응답에 실제로 들어 있던 칸들을 그대로 넣는다 */
    const 품목 = {
      id: "i1", productName: "핸드크림 50ml", name: "핸드크림",
      image: "data:image/png;base64,AAA", specSize: "50ml", spec: "사이즈: 50ml",
      material: "PE", category: "튜브용기", quantity: 5000, moqQuantity: 3000,
      unitPrice: 964, totalPrice: 4820000, amount: 4820000, leadTime: "45일",
      notes: "고객 요청 사항", label: "A안", labelEdited: true,
      altGroupId: "g1", altSelected: true, originProductId: "p9",
      /* ↓ 여기부터는 내부 정보 — 고객에게 나가면 안 된다 */
      factory: "万美包装", factoryContact: "13800000000", wechatGroup: "万美-BKBRO",
      link: "https://detail.1688.com/offer/123.html", factoryLink: "https://1688.com/shop",
      rmbCost: 3.2, totalShippingRmb: 120, unitShippingRmb: 0.024,
      cbm: 1.8, isCustomPrice: true, specRaw: "원본 재원 전체",
      calcSnapshot: { unitCostKrw: 656.42, totalProfit: 1535313 },
      historyList: [{ previousMarginRate: 0.3 }],
      새로생긴칸: "앞으로 누가 칸을 하나 더 넣어도",
      someNewInternalField: "자동으로 막혀야 한다",
    };
    const 보낸것 = scrub({ id: "INV1", items: [품목] });
    const 간품목 = 보낸것.items[0];
    const 글 = JSON.stringify(보낸것);

    /* 고객에게 보여야 하는 것 — 하나도 빠지면 안 된다 */
    for (const [k, v] of [["productName","핸드크림 50ml"],["name","핸드크림"],["specSize","50ml"],
                          ["spec","사이즈: 50ml"],["material","PE"],["category","튜브용기"],
                          ["quantity",5000],["moqQuantity",3000],["unitPrice",964],
                          ["totalPrice",4820000],["amount",4820000],["leadTime","45일"],
                          ["notes","고객 요청 사항"],["label","A안"],["labelEdited",true],
                          ["altGroupId","g1"],["altSelected",true],["originProductId","p9"],["id","i1"]]) {
      eq(`품목의 ${k} 는 그대로 간다`, 간품목[k], v);
    }
    ok("발송 당시 사진은 그대로 간다", 간품목.image === "data:image/png;base64,AAA");

    /* 내부 정보 — 하나도 나가면 안 된다 */
    for (const 샐뻔한것 of ["factory", "factoryContact", "wechatGroup", "link", "factoryLink",
                            "rmbCost", "totalShippingRmb", "unitShippingRmb", "cbm",
                            "isCustomPrice", "specRaw", "calcSnapshot", "historyList"]) {
      ok(`★품목의 ${샐뻔한것} 가 고객 응답에 없다`, 간품목[샐뻔한것] === undefined);
    }
    ok("★공장명(万美包装)이 글자로도 남지 않는다", 글.indexOf("万美包装") < 0);
    ok("★위챗 단체방명이 글자로도 남지 않는다", 글.indexOf("万美-BKBRO") < 0);
    ok("★1688 제품 링크가 글자로도 남지 않는다", 글.indexOf("1688.com") < 0);
    ok("★공장 연락처가 글자로도 남지 않는다", 글.indexOf("13800000000") < 0);

    /* ★ 허용 목록의 핵심 — 새 칸은 적지 않는 한 자동으로 막힌다 */
    ok("★앞으로 새 칸이 생겨도 자동으로 막힌다 (한글 이름)", 간품목.새로생긴칸 === undefined);
    ok("★앞으로 새 칸이 생겨도 자동으로 막힌다 (영문 이름)", 간품목.someNewInternalField === undefined);
    ok("★막힌 칸의 값도 글자로 남지 않는다", 글.indexOf("자동으로 막혀야 한다") < 0);

    /* 발송 확정본은 snapshot.items 안에 들어 있다 — 거기도 걸러져야 한다 */
    const 확정본 = scrub({ id: "V1", snapshot: { clientName: "가나다", items: [품목] } });
    eq("발송 확정본 안의 품목도 품명은 그대로 간다", 확정본.snapshot.items[0].productName, "핸드크림 50ml");
    ok("★발송 확정본 안의 품목에서도 공장명이 빠진다", 확정본.snapshot.items[0].factory === undefined);
    ok("★발송 확정본 안의 품목에서도 1688 링크가 빠진다", JSON.stringify(확정본).indexOf("1688.com") < 0);

    /* CT 청구금액은 품목이 아니라 문서 윗단에 있다 — 그대로 가야 한다 */
    const ct = scrub({ id: "S1", ctProductionCost: 120000, ctExpressCost: 35000, items: [품목] });
    eq("CT 제작 실비는 그대로 간다", ct.ctProductionCost, 120000);
    eq("CT 특송비는 그대로 간다", ct.ctExpressCost, 35000);
  }

  /* ═══════ 7-4. 지금 운영에서 나가는 칸이 하나도 빠지지 않는다 ═══════ */
  {
    /* 2026-12-19 운영에서 고객용 응답 6종(제안서·인보이스·발송확정본·샘플·CT·계약서)을
       모두 훑어 모은 윗단 칸 109개를 그대로 넣고, 의도적으로 뺀 것 말고는
       하나도 사라지지 않는지 확인한다. 허용 목록을 고치다 실수로 칸을 빠뜨리면
       고객 문서가 조용히 비어 보이는데, 그걸 여기서 잡는다. */
    const 운영칸 = ["_serverCreatedAt","adjustmentAmount","adjustmentReason","approvedAt","approvedBy","assignee",
      "balanceAmount","balanceApprovedAt","balanceApprovedBy","balancePaid","balanceRequested","balanceRequestedAt",
      "balanceRequestedBy","balanceReviewStatus","balanceSentAt","balanceSentBy","balanceSentChannel","channel",
      "clientAddress","clientCeo","clientName","code","contact","contractDate","createdAt","createdBy",
      "depositAmount","depositBilledAmount","depositPaid","depositPaidAmount","depositPaidAt","depositPaidBy",
      "depositPaidDate","depositPaidRate","difficulty","discountAmount","discountReason","dispatchDate","docId",
      "docKind","employee","grandTotal","greeting","id","image","interimAmount","interimApprovedAt",
      "interimApprovedBy","interimBilledAmount","interimPaid","interimPaidAmount","interimPaidAt","interimPaidBy",
      "interimPaidDate","interimPaidRate","interimRequested","interimRequestedAt","interimRequestedBy",
      "interimReviewStatus","interimSentAt","interimSentBy","interimSentChannel","invoiceAmount","invoiceDraft",
      "invoiceQty","itemSummary","items","linkedProposalId","message","name","notes","orderDate","paymentConfirmed",
      "paymentSchedule","paymentStage","productName","proposalCode","proposalId","proposalTitle","receiveAddress",
      "reissueReason","requestDate","reviewStatus","sampleType","sentAt","sentBy","sentChannel","shippingMethod",
      "snapshot","snapshotHash","status","stepStage","stockInDate","stockLocation","subtotal","supersededBy",
      "supersededVersion","supplier","terms","tier","tierLabel","totalAmount","totalCbm","totalQuantity",
      "updatedAt","updatedBy","validUntil","vat","version"];
    const 일부러뺀것 = ["totalCbm", "difficulty"];

    const 문서 = {};
    운영칸.forEach((k) => { 문서[k] = "값:" + k; });
    문서.items = [{ productName: "핸드크림", unitPrice: 964 }];
    문서.supplier = { company: "㈜비케이브로", ceo: "백상선", bizNo: "000-00-00000", tel: "02-000-0000",
                      address: "서울", bank: "국민 000", brand: "코스메팩", bizType: "도소매", bizItem: "화장품", fax: "02-000-0001" };
    문서.paymentSchedule = [{ key: "deposit", label: "계약금", rate: 30, amount: 1500000, note: "", resolved: true, labelEdited: false }];
    문서.invoiceDraft = { clientName: "가나다", qty: 10, unitPrice: 5000, shippingRmbFee: 30000, writeDate: "2026-12-01",
                          productName: "크림", spec: "50ml", greetingLines: ["안녕하세요"], footerExtraLines: [],
                          productImage: "data:image/png;base64,AA", domesticMethod: "택배", domesticRemark: "", shippingRemark: "",
                          receiveAddress: "서울", dispatchDate: "2026-12-05", receiveDate: "2026-12-07", shipSource: "china" };
    문서.snapshot = { docId: "V1", code: "P-1", clientName: "가나다", clientContact: "김철수", supplierName: "㈜비케이브로",
                      supplierLogo: "data:image/png;base64,AA", items: [{ productName: "크림", unitPrice: 900 }],
                      payRows: [{ key: "deposit", label: "계약금", rate: 30, amount: 100 }], paymentTerms: "30/40/30",
                      notes: "비고", remark: "참고", validUntil: "2027-01-01", createdAt: "2026-12-01",
                      totalAmount: 5000000, discountAmount: 0, adjustAmount: 0, adjustLabel: "",
                      depositAmount: 1500000, depositRate: 30, interimAmount: 2000000, interimRate: 40,
                      balanceAmount: 1500000, balanceRate: 30 };

    const 보낸것 = scrub(문서);
    const 사라진것 = 운영칸.filter((k) => 보낸것[k] === undefined);
    const 뜻밖에사라진것 = 사라진것.filter((k) => 일부러뺀것.indexOf(k) < 0);
    ok("★운영에서 나가던 칸이 하나도 뜻밖에 사라지지 않는다 (" + 뜻밖에사라진것.join(", ") + ")",
      뜻밖에사라진것.length === 0);
    for (const k of 일부러뺀것) ok(`★${k} 는 의도대로 빠진다`, 보낸것[k] === undefined);

    /* 하위 꾸러미도 내용이 유지되는지 */
    eq("공급자 정보가 유지된다", 보낸것.supplier.company, "㈜비케이브로");
    eq("공급자 사업자번호가 유지된다", 보낸것.supplier.bizNo, "000-00-00000");
    eq("분할청구 한 줄이 유지된다", 보낸것.paymentSchedule[0].amount, 1500000);
    eq("CT 인보이스 초안의 중국내 운송료(청구금액)가 유지된다", 보낸것.invoiceDraft.shippingRmbFee, 30000);
    eq("CT 인보이스 초안의 인사말이 유지된다", 보낸것.invoiceDraft.greetingLines[0], "안녕하세요");
    eq("발송 확정본의 업체명이 유지된다", 보낸것.snapshot.clientName, "가나다");
    eq("발송 확정본의 분할청구 줄이 유지된다", 보낸것.snapshot.payRows[0].label, "계약금");
    eq("발송 확정본의 품목이 유지된다", 보낸것.snapshot.items[0].productName, "크림");
    eq("발송 확정본의 공급자 로고가 유지된다", 보낸것.snapshot.supplierLogo, "data:image/png;base64,AA");
  }

  /* ═══════ 8. 없는 문서에는 쓰지 않는다 ═══════ */
  {
    const w = makeWorld({ "proposals/P1": { id: "P1" } });
    eq("없는 문서에는 쓰지 않는다", (await patchCustomerDoc({ kind: "proposal", id: "P9" }, { viewCount: 1 }, w.deps)).status, 404);
    eq("쓰기가 한 번도 일어나지 않았다", w.writes.length, 0);
  }

  console.log(`고객용 서버 API — 통과 ${pass}건 / 실패 ${fails.length}건`);
  for (const f of fails) console.log("  실패: " + f);
  process.exit(fails.length ? 1 : 0);
})();
