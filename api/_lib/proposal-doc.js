/* 제안서 문서의 기본 문구와 공급자 정보 — **화면(src/app.jsx)과 똑같은 값**이다.
 *
 *  ⚠️ 서버가 발송용 PDF 를 만들 때 화면과 한 글자라도 달라지면 안 되므로, 이 파일의 값은
 *     src/app.jsx 의 상수에서 그대로 옮겨 왔다. 두 곳이 어긋나면
 *     test-auth/tests/test-pdf-store.js 가 실패한다 (글자 단위로 대조한다).
 *     그러니 문구를 고칠 때는 **반드시 두 곳을 함께** 고쳐야 한다.
 */
"use strict";

const SUPPLIER = {
  brand: "코스메팩", company: "주식회사 비케이브로", ceo: "백상선", bizNo: "452-81-02979",
  address: "경기도 고양시 일산동구 문봉길 44-75", bizType: "도매업", bizItem: "기타무역",
  tel: "031.977.7322", fax: "031.977.6322", bank: "국민은행 024837-04-007281 (주)비케이브로",
};

const TERMS = [
  "원화 가격은 부가세 별도 금액입니다.",
  "본 견적은 상품대금 + 국제 운송료 + 관세 + 기타 수입부대비용이 모두 포함된 인천항 도착 기준 금액입니다. 단, 인천항 도착(통관 완료) 후 고객사 지정 창고까지의 국내 내륙 운송비는 별도이며, 요청 시 지정 장소까지의 운송을 실비로 대행해 드릴 수 있습니다.",
  "본 단가는 단순 제품 출고가가 아닌 상품대금·국제 운송료·관세가 포함되어 있어, 고객사에서는 별도의 수입 진행 부담 없이 안정적으로 완제품 입고 계획을 세우실 수 있습니다.",
  "예상 제작 기간은 발주 및 주문 확정 후 비고란에 표기되어 있는 기간을 기준으로 합니다.",
  "기본 결제 조건은 주문 확정 시 30%, 중국 현지 검품 승인 후 출고 전 60%, 국내 지정 장소 납품 및 검수 완료 후 10% 조건입니다.",
  "입고 후 샘플 기준과 상이한 불량이 확인될 경우, 사진/동영상 등 증빙 확인 후 양 사 협의를 통해 대금 차감 정산, 차기 생산 보충, 재제작 등으로 신속히 처리해 드립니다.",
  "본 견적에 따른 주문 확정 및 정식 발주(인보이스 발행) 시, 양 사의 권익 보호와 안전한 품질 관리를 위해 당사의 '표준 화장품 용기 공급계약서'(선적 전 현지 검품 절차, 수량 오차 허용, 품질 보증 기준 등)가 함께 제공 및 체결됩니다.",
  "본 제안서의 유효기간은 발행일로부터 30일입니다. 해외 제작 특성상 원자재 가격 및 환율 변동에 따라 유효기간 경과 후 주문 시 견적 금액이 재산정될 수 있는 점 양해 부탁드립니다.",
];

const GREETING = [
  "귀사의 무궁한 발전을 진심으로 기원합니다.",
  "귀사가 요청하신 제품에 대하여, 다음과 같이 제품 공급 제안서를 보내드립니다.",
  "당사는 엄격한 품질 관리를 위해 '모든 출고 제품의 100% 개별 전수 검품'을 원칙으로 진행하고 있습니다.",
  "견적 내용을 검토하신 후 진행을 요청해 주시면, 최상의 품질과 안정적인 납기로 공급될 수 있도록 최선을 다하겠습니다.",
  "기타 문의사항이 있으시면 당사로 언제든지 연락 주시기 바랍니다.",
];

/** 저장된 값이 있으면 그 값을, 없으면 기본 문구를 쓴다 (화면과 같은 규칙) */
function resolveGreeting(doc) {
  const d = doc || {};
  if (Array.isArray(d.greeting) && d.greeting.length) return d.greeting.slice();
  return GREETING.slice();
}
function resolveTerms(doc) {
  const d = doc || {};
  if (Array.isArray(d.terms) && d.terms.length) return d.terms.slice();
  return TERMS.slice();
}
function resolveSupplier(doc) {
  const d = doc || {};
  return Object.assign({}, SUPPLIER, (d.supplier && typeof d.supplier === "object") ? d.supplier : {});
}

module.exports = { SUPPLIER, TERMS, GREETING, resolveGreeting, resolveTerms, resolveSupplier };
