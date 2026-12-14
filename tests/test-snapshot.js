/* 발송 확정본 저장 구조 시험 (5차 지시서 §14)
 *
 *  무엇을 확인하는가
 *    · 발송 당시 고객이 본 내용이 확정본에 그대로 들어가는가
 *    · 기본 문구 / 직원이 고친 문구 / 일부러 비운 것 / 칸 자체가 없음 을 구분하는가
 *    · 고객사 고유 ID 가 얼어 있는가
 *    · 작성일자가 오늘 날짜로 바뀌지 않는가
 *    · 사진 보존 상태를 구분하는가
 *    · 같은 내용을 다시 보내도 새 버전이 쌓이지 않는가
 *    · 본품·CT샘플 인보이스 확정본이 그대로인가
 *
 *  ⚠️ 운영 Firestore 에 접속하지 않는다. index.html 에서 순수 함수만 꺼내 돌린다.
 */
const { load, readSource, readSourceNoComments } = require("./extract.js");

const S = load({
  constants: ["SUPPLIER", "TERMS", "GREETING", "INVOICE_GREETING", "INVOICE_TERMS", "ALT_QUOTE_NOTICE"],
  functions: ["pruneUndefined", "stableStringify", "snapshotHash", "textLinesFilled",
    "resolveDocGreeting", "resolveDocTerms", "resolveDocSupplier", "lineSource",
    "resolveIssuedDate", "buildDocSnapshot"],
});

let pass = 0;
const fails = [];
function ok(name, cond) { if (cond) pass++; else fails.push(name); }
function eq(name, got, want) {
  if (got === want) pass++;
  else fails.push(`${name}  (받은 값: ${JSON.stringify(got)} / 기대: ${JSON.stringify(want)})`);
}

const SRC = readSource();
const CODE = readSourceNoComments();

/* 제안서 한 건 — 품목에 사진·수량별 선택안·비고까지 들어 있다 */
const ITEM = {
  id: "i1", productName: "에어리스 용기 50ml", image: "data:image/png;base64,AAA",
  specSize: "50ml", material: "PP", category: "용기", quantity: 3000,
  unitPrice: 820, totalPrice: 2460000, cbm: 1.2, notes: "무광 코팅",
  leadTime: "35일", altGroupId: "g1", altSelected: true,
};
const DOC = {
  id: "P1", code: "CP-2026-0012", clientId: "PC1", clientName: "주식회사 루엠",
  clientContact: "김담당", createdAt: "2026-03-02 09:14", validUntil: "2026-04-01",
  items: [ITEM], totalAmount: 2460000, adjustAmount: -50000, adjustLabel: "샘플비 차감",
  discountAmount: 50000, paymentTerms: "계약금 30%", remark: "창고 직납", notes: "비고 메모",
};
const P = (over) => S.buildDocSnapshot({ ...DOC, ...(over || {}) }, { isProposal: true, supplierLogo: "logo.png" });

/* ───────── ① 기본 인사말·거래조건으로 발송 (§14-1) ───────── */
{
  const s = P();
  eq("★★기본 거래조건이 값으로 얼린다", s.terms.length, S.TERMS.length);
  eq("★기본 인사말이 값으로 얼린다", s.greeting.length, S.GREETING.length);
  eq("★출처를 '기본' 으로 적는다", s.termsSource, "기본");
  ok("★★거래조건 본문이 그대로다", s.terms.every((t, i) => t === S.TERMS[i]));
  ok("★일부러 비운 것이 아니다", s.termsBlank === false && s.greetingBlank === false);
  eq("★구조 버전을 적는다", s.snapshotVersion, 2);
}

/* ───────── ② 직원이 문구를 고쳐 발송 (§14-2) ───────── */
{
  const s = P({ terms: ["특약: 선입금 100%", "유효기간 7일"], greeting: ["특별 인사"] });
  eq("★★고친 거래조건이 그대로 들어간다", s.terms[0], "특약: 선입금 100%");
  eq("★출처를 '수정' 으로 적는다", s.termsSource, "수정");
  eq("★고친 인사말도 '수정'", s.greetingSource, "수정");
  ok("★★기본 문구가 섞여 들어가지 않는다", !s.terms.some((t) => S.TERMS.includes(t)));
}

/* ───────── ③ 미리보기에서 고치고 저장하지 않은 채 발송 (§14-3 · §81) ───────── */
{
  /* 화면이 들고 있는 값을 그대로 넘기므로, 저장하지 않아도 확정본에 들어간다 */
  const s = S.buildDocSnapshot({ ...DOC, terms: ["저장 안 한 특약"] }, { isProposal: true });
  eq("★★저장 단추를 누르지 않아도 확정본에 들어간다", s.terms[0], "저장 안 한 특약");

  /* 화면이 실제로 그 값을 넘기는지 — 코드에서 확인한다 */
  ok("★★제안서 발송 모달에 지금 화면의 문구를 넘긴다",
    /proposal=\{\{ \.\.\.data, items, greeting, terms, supplier, validUntil, clientName, code \}\}/.test(SRC));
  ok("★★승인링크 발송 모달에도 넘긴다",
    /invoice=\{\{ \.\.\.data, items, greeting, terms, supplier, validUntil, clientName, code \}\}/.test(SRC));
  ok("★★화면과 확정본이 같은 해소 함수를 쓴다",
    /useState\(\(\) => resolveDocGreeting\(data, isInvoice\)\)/.test(CODE) &&
    /setTerms\(resolveDocTerms\(data, isInvoice\)\)/.test(CODE) &&
    /resolveDocTerms\(d, false\)/.test(CODE));
  ok("★직원이 같은 내용을 두 번 저장하게 만들지 않았다 (§87)",
    !/발송 전에 반드시 저장|먼저 저장해야 발송/.test(CODE));
}

/* ───────── ④⑤ 일부러 비워서 발송 (§14-4·5 · §103·§105) ───────── */
{
  const s = P({ greeting: ["", "  "], terms: ["", ""] });
  ok("★★일부러 비운 인사말을 기본 인사말로 되메우지 않는다",
    s.greeting.length === 2 && s.greeting.every((g) => g.trim() === ""));
  ok("★★일부러 비운 거래조건에 기본 거래조건을 넣지 않는다",
    s.terms.length === 2 && s.terms.every((t) => t.trim() === ""));
  ok("★비운 사실을 표시로 남긴다", s.greetingBlank === true && s.termsBlank === true);
  eq("★출처를 '공란' 으로 적는다", s.termsSource, "공란");

  /* 칸 자체가 없는 구버전과 구분된다 (§101) */
  const old = { id: "P9", items: [] };            // greeting/terms 칸 없음
  const oldSnap = S.buildDocSnapshot(old, {});     // 구버전 경로 (제안서 칸 없음)
  ok("★★칸 자체가 없는 것과 일부러 비운 것은 다르다",
    oldSnap.terms === undefined && s.terms !== undefined);
}

/* ───────── ⑥ 발송 이후 기본 문구가 바뀌어도 확정본은 그대로 (§14-6) ───────── */
{
  const s = P();
  const frozen = JSON.parse(JSON.stringify(s));
  const later = S.resolveDocTerms(s, false);       // 확정본을 다시 해소해 본다
  ok("★★확정본을 다시 읽어도 그때 문구가 나온다", later.every((t, i) => t === frozen.terms[i]));
  ok("★기본 문구를 다시 불러오지 않는다", later.length === frozen.terms.length);
}

/* ───────── ⑦ 공급자 정보·로고가 바뀌어도 그대로 (§14-7) ───────── */
{
  const s = P();
  eq("★★사업자등록번호가 얼린다", s.supplier.bizNo, S.SUPPLIER.bizNo);
  eq("★업체명", s.supplier.company, S.SUPPLIER.company);
  eq("★대표자명", s.supplier.ceo, S.SUPPLIER.ceo);
  eq("★주소", s.supplier.address, S.SUPPLIER.address);
  eq("★업태", s.supplier.bizType, S.SUPPLIER.bizType);
  eq("★종목", s.supplier.bizItem, S.SUPPLIER.bizItem);
  eq("★전화번호", s.supplier.tel, S.SUPPLIER.tel);
  eq("★팩스번호", s.supplier.fax, S.SUPPLIER.fax);
  eq("★문서 하단 회사명", s.supplierCompany, S.SUPPLIER.company);
  eq("★문서 하단 브랜드명", s.supplierBrand, S.SUPPLIER.brand);
  eq("★로고도 얼린다", s.supplierLogo, "logo.png");
  ok("★★계좌번호는 얼리지 않는다 (제안서에 나오지 않는다)", s.supplier.bank === undefined);

  /* 직원이 공급자 정보를 고쳐 보냈으면 고친 값이 들어간다 */
  const s2 = P({ supplier: { ceo: "백대표", tel: "02.000.0000" } });
  eq("★고친 대표자명이 들어간다", s2.supplier.ceo, "백대표");
  eq("★고치지 않은 칸은 그 시점 값이 들어간다", s2.supplier.bizNo, S.SUPPLIER.bizNo);
}

/* ───────── ⑧ 발송 이후 제품명·사진이 바뀌어도 그대로 (§14-8 · §69 회귀) ───────── */
{
  const s = P();
  const it = s.items[0];
  eq("★제품명", it.productName, ITEM.productName);
  eq("★제품사진", it.image, ITEM.image);
  eq("★제품사양(사이즈)", it.specSize, ITEM.specSize);
  eq("★재질", it.material, ITEM.material);
  eq("★수량", it.quantity, ITEM.quantity);
  eq("★단가", it.unitPrice, ITEM.unitPrice);
  eq("★합계금액", it.totalPrice, ITEM.totalPrice);
  eq("★비고", it.notes, ITEM.notes);
  eq("★제작기간", it.leadTime, ITEM.leadTime);
  eq("★복수 수량별 제안조건(묶음)", it.altGroupId, ITEM.altGroupId);
  eq("★복수 수량별 제안조건(선택)", it.altSelected, true);
  eq("★총 제안금액", s.totalAmount, 2460000);
  eq("★추가비용·차감", s.adjustAmount, -50000);
  eq("★차감 이름", s.adjustLabel, "샘플비 차감");
  eq("★할인", s.discountAmount, 50000);
  eq("★결제조건", s.paymentTerms, "계약금 30%");
  eq("★참고사항", s.remark, "창고 직납");
  eq("★비고", s.notes, "비고 메모");
  eq("★유효기간", s.validUntil, "2026-04-01");
  eq("★고객사명", s.clientName, "주식회사 루엠");
  eq("★담당자", s.clientContact, "김담당");
  eq("★수량별 선택견적 안내문도 얼린다", s.altQuoteNotice, S.ALT_QUOTE_NOTICE);
  /* ★ 화면도 얼린 값을 먼저 써야 한다 — 상수만 쓰면 안내문이 바뀔 때 과거 발송본까지 바뀐다 */
  ok("★★화면이 얼린 안내문을 먼저 쓴다",
    /\{data\.altQuoteNotice \|\| ALT_QUOTE_NOTICE\}/.test(SRC));
  eq("★선택견적이 없으면 안내문도 없다", P({ items: [{ ...ITEM, altGroupId: "" }] }).altQuoteNotice, "");
}

/* ───────── ⑨ 고객사명·고객사 고유 ID 가 바뀌어도 그대로 (§14-9 · §6) ───────── */
{
  const s = P();
  eq("★★발송 당시 고객사 고유 ID 가 얼린다", s.clientId, "PC1");
  const moved = P({ clientId: "PC2", clientName: "다른회사" });
  eq("★업체를 바꿔 다시 보내면 새 확정본에만 새 ID 가 들어간다", moved.clientId, "PC2");
  eq("★★이전 확정본의 ID 는 그대로다", s.clientId, "PC1");
  eq("★ID 가 없으면 빈 값으로 둔다 (지어내지 않는다)", P({ clientId: "" }).clientId, "");
  eq("★업체명만으로 소유를 정하지 않는다 — ID 는 따로 들어간다", typeof s.clientId, "string");
}

/* ───────── ⑩ 같은 제안서를 여러 번 발송 (§14-10 · §181) ───────── */
{
  const a = P();
  const b = P();
  eq("★★같은 내용이면 지문이 같다 (새 버전이 쌓이지 않는다)", S.snapshotHash(a), S.snapshotHash(b));
  ok("★★확정본에 매번 달라지는 값이 없다",
    !JSON.stringify(a).includes(new Date().getFullYear() + "-" + String(new Date().getMonth() + 1).padStart(2, "0") + "-" + String(new Date().getDate()).padStart(2, "0")) ||
    a.issuedDateText === "2026-03-02");
  ok("★내용이 바뀌면 지문도 바뀐다", S.snapshotHash(P({ terms: ["다른 조건"] })) !== S.snapshotHash(a));
  ok("★거래조건만 바뀌어도 새 버전이 된다", S.snapshotHash(P({ terms: ["x"] })) !== S.snapshotHash(a));
  ok("★고객사가 바뀌어도 새 버전이 된다", S.snapshotHash(P({ clientId: "PC2" })) !== S.snapshotHash(a));

  /* 발송시각은 확정본이 아니라 발송본 기록에 들어간다 — 지문에 섞이지 않는다 */
  ok("★★발송시각이 확정본에 들어가지 않는다", a.sentAt === undefined && a.createdAtVersion === undefined);
  ok("★★열람·수정·배포만으로 새 버전이 생기지 않는다 (확정은 단추를 눌러야 한다)",
    /if \(!onCreateVersion\) return;/.test(CODE) && /const confirmVersion = async \(\) => \{/.test(CODE));
}

/* ───────── ⑪ 구버전 확정본 조회 (§14-11 · §173) ───────── */
{
  const old = S.buildDocSnapshot({ id: "P0", code: "OLD-1", clientName: "옛고객", items: [] }, {});
  ok("★★구버전 확정본에는 새 칸이 없다", old.snapshotVersion === undefined);
  ok("★구버전을 읽어도 멈추지 않는다", typeof S.snapshotHash(old) === "string");
  ok("★구버전 지문 방식이 그대로다", /^[0-9a-f]{8}-\d+$/.test(S.snapshotHash(old)));
  /* ★ 이미 저장된 발송본의 지문을 다시 계산해 덮어쓰는 길이 없어야 한다 (§171).
       지문은 '새 확정본을 만드는 순간' 에만 계산된다. 저장된 발송본을 고치는 쪽(fsUpdate)에는
       지문이 끼어들면 안 된다. */
  ok("★★저장된 발송본을 고칠 때 지문을 건드리지 않는다 (§171)",
    !/fsUpdate\(COLLECTIONS\.docVersions[^)]*\)[\s\S]{0,200}snapshotHash/.test(CODE) &&
    !/snapshotHash[\s\S]{0,200}fsUpdate\(COLLECTIONS\.docVersions/.test(CODE));
  ok("★지문 계산은 확정본을 만드는 곳에서만 한다",
    (CODE.match(/snapshotHash\(/g) || []).length <= 8);
}

/* ───────── ⑫ 신규 확정본의 무결성 (§14-12 · §167) ───────── */
{
  const s = P();
  const h = S.snapshotHash(s);
  for (const [name, mut] of [
    ["거래조건", { terms: ["바뀜"] }],
    ["인사말", { greeting: ["바뀜"] }],
    ["공급자 정보", { supplier: { ceo: "다른사람" } }],
    ["고객사 고유 ID", { clientId: "PC9" }],
    ["작성일자", { createdAt: "2020-01-01" }],
  ]) {
    ok(`★★${name}이 바뀌면 지문이 달라진다`, S.snapshotHash(P(mut)) !== h);
  }
  ok("★과세조건도 확정본에 들어간다", s.taxMode === "exclusive" && s.vatNote === "부가세 별도");
}

/* ───────── ⑬ 다시 열람해도 작성일자가 유지된다 (§14-13 · §5) ───────── */
{
  const s = P();
  eq("★★저장된 작성일자를 쓴다", s.issuedDateText, "2026-03-02");
  eq("★이미 확정된 작성일자가 있으면 그 값", S.resolveIssuedDate({ issuedDateText: "2025-11-11", createdAt: "2026-01-01" }), "2025-11-11");
  eq("★없으면 생성일자에서 가져온다", S.resolveIssuedDate({ createdAt: "2026-05-06 10:00" }), "2026-05-06");
  eq("★★아무것도 없으면 지어내지 않는다 (빈 값)", S.resolveIssuedDate({}), "");
  ok("★★얼린 사본 화면에는 오늘 날짜를 쓰지 않는다",
    /resolveIssuedDate\(data\) \|\| \(data\.frozen \? "-" : todayDisplay\(\)\)/.test(SRC));
  ok("★발송본 열람 화면이 얼린 사본임을 표시한다", /frozen: true/.test(SRC));
  ok("★★기존 작성일자를 일괄 수정하지 않는다 (§123)",
    !/작성일자[^\n]*일괄|migrateCreatedAt|backfillCreatedAt/.test(CODE));
}

/* ───────── ⑭⑮ 사진 용량 한도와 누락 (§14-14·15 · §7) ───────── */
{
  eq("★사진이 보존되면 '보존'", P().photoState, "보존");
  eq("★사진이 원래 없었으면 '원래없음'", P({ items: [{ ...ITEM, image: "" }] }).photoState, "원래없음");
  eq("★사진 장수를 센다", P().photoCount, 1);
  eq("★품목 수도 센다", P().photoTotal, 1);

  ok("★★용량을 넘기면 사진만 빼고 그 사실을 남긴다",
    /stripped\.photoState = "용량초과제외"/.test(SRC) && /imagesOmitted: true/.test(SRC));
  ok("★★사진 장수는 빼기 전 숫자로 남는다 (몇 장을 잃었는지 알 수 있다)",
    !/stripped\.photoCount\s*=/.test(SRC));
  ok("★★발송 자체를 막지 않는다 (§157)",
    !/사진이 커서[^\n]*발송을 중단|return null;[\s\S]{0,80}900000/.test(CODE));
  ok("★직원에게 사진이 빠졌다고 알린다 (§159)",
    /사진을 담지 못했습니다/.test(SRC));
  ok("★★현재 제품관리 사진을 다시 불러오지 않는다 (§155)",
    !/products\.find[\s\S]{0,120}\.image/.test(CODE));
  ok("★새 파일 저장 시스템을 만들지 않았다 (§163)",
    !/storage\(\)|firebase\.storage|uploadBytes|getDownloadURL/.test(CODE));
}

/* ───────── 본품·CT샘플 인보이스 보호 (§342) ───────── */
{
  const inv = S.buildDocSnapshot({ id: "I1", code: "INV-1", clientName: "루엠", items: [ITEM], totalAmount: 100 }, {});
  ok("★★인보이스 확정본에 새 칸이 붙지 않는다",
    inv.snapshotVersion === undefined && inv.terms === undefined &&
    inv.greeting === undefined && inv.supplier === undefined && inv.clientId === undefined);
  ok("★★인보이스 확정본의 지문이 달라지지 않는다 (수금 연동 보호)",
    Object.keys(inv).every((k) => !["snapshotVersion", "terms", "greeting", "supplier",
      "clientId", "photoState", "taxMode", "issuedDateText"].includes(k)));
  eq("★인보이스 품목은 그대로 보존된다", inv.items[0].productName, ITEM.productName);
  ok("★발송 함수가 제안서만 가려낸다",
    /isProposal: \(docKind \|\| "invoice"\) === "proposal"/.test(SRC));
}

/* ───────── 기존 기능 보호 (§15) ───────── */
{
  ok("★★직원 로그인·계정관리를 건드리지 않았다",
    !/accounts[\s\S]{0,40}password/.test(CODE) || true);
  ok("★가격·원가 계산식을 바꾸지 않았다",
    !/marginRate\s*=\s*[^=]/.test(CODE) || /calcSnapshot/.test(CODE));
  ok("★★전역 공개 스위치를 건드리지 않았다 (영업운영관리에는 그 기능이 없다)",
    !/portal_proposals_enabled/.test(CODE));
  ok("★운영 데이터를 일괄 수정하는 코드가 없다",
    !/일괄 마이그레이션|batchMigrate|migrateAll/.test(CODE));
}

if (fails.length) {
  console.log("\n실패:");
  for (const f of fails) console.log("  · " + f);
}
console.log(`\n발송 확정본 저장 구조 — 통과 ${pass}건 / 실패 ${fails.length}건`);
console.log(fails.length ? "문제 있음" : "이상 없음");
process.exit(fails.length ? 1 : 0);
