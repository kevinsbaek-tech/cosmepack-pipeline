/* ✓ 인보이스 차수별 발송·승인 — 2026-12-23 「인보이스 핵심 오류 수정 지시서」
 *
 *  대표님이 못 박으신 것
 *    §2① 되돌려도 **실제 발송 이력과 고객 승인 이력이 삭제되지 않는다**
 *         같은 청구 내용으로 다시 들어오면 기존 발송 기록이 그대로 보인다
 *         청구 금액이 바뀌면 이력은 보존하되 **보낸 것으로 처리하지 않는다**
 *    §2② 고객 승인 차수를 **승인 시점의 진행 단계로 정하지 않는다** — 실제 보낸 청구서 기준
 *         차수가 불명확하면 **임의로 정하지 않는다**
 *    §2③ 목록·상세·전환현황이 **같은 발송 상태**를 보여준다
 *    §4   입금 확인·최종 정산·금액 계산은 건드리지 않는다
 *
 *  ⚠️ 운영 파일(src/app.jsx)에서 실제 함수를 꺼내 돌린다. 베낀 코드를 시험하지 않는다.
 */
"use strict";
const { load, readSourceNoComments } = require("./extract.js");

let pass = 0;
const fails = [];
const ok = (name, cond) => { if (cond) pass++; else fails.push(name); };

const A = load({
  constants: ["DEFAULT_PAYMENT_SCHEDULE", "PAYMENT_STAGES", "PAYMENT_STAGE_MAP", "STEP_STAGES", "STEP_STAGE_MAP",
    "STEP_STAGE_ORDER", "STEP_FLAG_STATE", "PAYMENT_TIERS", "TIER_STATUS_STYLE"],
  functions: ["getInvoiceGrandTotal", "readPaidAmount", "resolvePaymentRows", "getStageAmounts", "getStagePaidDate",
    "isStageRequested", "getStepStage", "getActiveTier", "tierSendOutdated", "getTierStatus",
    "getPaymentStage", "isZeroTierAmount", "getStepActionFor",
    "getTierSentAt", "getTierSentBy", "getTierApprovedAt", "getTierApprovedBy", "getActiveStatusBadge",
    "needsTierSend", "pickConsentTier", "buildTierSentPatch", "restorePaymentSchedule", "buildStepStagePatch"],
});

/* 이레코스메틱 2026112701 과 같은 모양 — 계약금·중도금 입금 끝, 잔금 청구 중 */
const 잔금청구중 = () => ({
  code: "2026112701", clientName: "(주)이레코스메틱",
  totalAmount: 650000, grandTotal: 715000,
  depositPaid: true, depositPaidDate: "2026-11-27", depositPaidAmount: 214500, depositPaidRate: 30,
  depositSentAt: "2026-11-27 10:12:00", depositSentBy: "이수림", depositReviewStatus: "고객승인",
  depositApprovedAt: "2026-11-27 11:14:31", depositApprovedBy: "임성현",
  interimPaid: true, interimPaidDate: "2026-12-07", interimPaidAmount: 429000, interimPaidRate: 60,
  interimRequested: true, interimRequestedAt: "2026-12-06 17:08:01",
  interimSentAt: "2026-12-07 19:00:34", interimSentBy: "백상선", interimReviewStatus: "발송완료",
  balanceRequested: true, balanceRequestedAt: "2026-12-09 18:40:00",
  balanceSentAt: "2026-12-09 18:51:16", balanceSentBy: "백상선", balanceSentChannel: "카카오톡",
  balanceSentAmount: 71500, balanceReviewStatus: "발송완료",
  paymentSchedule: [{ key: "deposit", rate: 30 }, { key: "interim", rate: 60 }, { key: "balance", rate: 10 }],
});

/* ── 1. 되돌리기가 발송·승인 기록을 지우지 않는다 (§2①) ───────────────── */

const iv1 = 잔금청구중();
const 되돌림 = A.buildStepStagePatch(iv1, "interim_paid");
ok("되돌리기 patch 를 만든다", !!되돌림 && !!되돌림.patch);
const p = (되돌림 && 되돌림.patch) || {};

ok("★★잔금 발송일시를 지우지 않는다", p.balanceSentAt === undefined);
ok("★★잔금 발송자를 지우지 않는다", p.balanceSentBy === undefined);
ok("★★잔금 발송경로를 지우지 않는다", p.balanceSentChannel === undefined);
ok("★★잔금 고객승인 기록을 지우지 않는다", p.balanceApprovedAt === undefined && p.balanceApprovedBy === undefined);
ok("★★발송 당시 청구금액도 지우지 않는다", p.balanceSentAmount === undefined);
ok("★차수 상태를 검토대기로 덮어쓰지 않는다", p.balanceReviewStatus === undefined);
ok("청구 플래그는 내린다 (되돌아간 단계가 맞다)", p.balanceRequested === false && p.balanceRequestedAt === "");
ok("★입금 기록은 예전처럼 지운다 (정산표가 붙잡지 않게)",
  p.balancePaidDate === "" && p.balancePaidAmount === null && p.interimPaidDate === undefined);
ok("되돌린 뒤 단계가 중도금입금이다", A.getStepStage({ ...iv1, ...p }) === "interim_paid");

/* 중도금으로 되돌릴 때 중도금 발송 기록도 살아 있어야 한다 */
const 두단계 = A.buildStepStagePatch(잔금청구중(), "deposit_paid").patch;
ok("★★두 단계를 되돌려도 중도금·잔금 발송 기록이 남는다",
  두단계.interimSentAt === undefined && 두단계.balanceSentAt === undefined);
ok("두 단계를 되돌리면 중도금 입금 기록은 지워진다",
  두단계.interimPaidDate === "" && 두단계.interimPaidAmount === null);

/* ── 2. 같은 금액으로 다시 들어오면 발송 기록이 그대로 보인다 (§2①) ──── */

const 재진입 = { ...잔금청구중(), ...p };                 // 되돌린 상태
const 다시청구 = { ...재진입, balanceRequested: true, balanceRequestedAt: "2026-12-23 19:20:00" };
ok("★★같은 금액으로 재진입하면 잔금이 [발송완료]로 보인다", A.getTierStatus(다시청구, "balance") === "발송완료");
ok("★★재진입해도 발송 버튼이 다시 뜨지 않는다", A.needsTierSend(다시청구, "balance") === false);
ok("★목록 배지도 발송완료다", A.getActiveStatusBadge(다시청구).label === "발송완료");
ok("배지가 발송일시·발송자를 그대로 보여준다",
  A.getActiveStatusBadge(다시청구).at === "2026-12-09 18:51:16" && A.getActiveStatusBadge(다시청구).by === "백상선");

/* ── 3. 청구 금액이 바뀌면 보낸 것으로 처리하지 않는다 (§2①) ─────────── */

const 금액변경 = { ...다시청구, grandTotal: 1000000, totalAmount: 909091 };  // 잔금 10% → 100,000원
ok("★★금액이 바뀌면 [검토대기]로 보인다", A.getTierStatus(금액변경, "balance") === "검토대기");
ok("★★금액이 바뀌면 발송 버튼이 다시 뜬다", A.needsTierSend(금액변경, "balance") === true);
ok("★★그래도 발송 기록 자체는 남아 있다 (이력 보존)",
  금액변경.balanceSentAt === "2026-12-09 18:51:16" && 금액변경.balanceSentBy === "백상선");
ok("★고객승인까지 받았더라도 금액이 바뀌면 승인으로 보지 않는다",
  A.getTierStatus({ ...금액변경, balanceApprovedAt: "2026-12-10 09:00:00" }, "balance") === "검토대기");

const 금액조금 = { ...다시청구, balanceSentAmount: 71501 };  // 1원 차이는 반올림 오차로 본다
ok("1원 차이는 바뀐 것으로 보지 않는다", A.getTierStatus(금액조금, "balance") === "발송완료");

/* ── 4. 흔들리면 안 되는 것들 ───────────────────────────────────── */

ok("★★이미 입금된 차수는 금액 비교로 흔들리지 않는다",
  A.tierSendOutdated({ ...잔금청구중(), interimSentAmount: 1, interimPaid: true }, "interim") === false);
ok("★★발송 당시 금액이 없는 옛 기록은 그대로 인정한다",
  A.getTierStatus({ ...잔금청구중(), balanceSentAmount: undefined }, "balance") === "발송완료");
ok("계약금 차수의 옛 공용 필드 폴백은 그대로 둔다",
  A.getTierStatus({ sentAt: "2026-01-01 10:00:00", sentBy: "이수림" }, "deposit") === "발송완료");
ok("공용 고객동의 폴백도 그대로 둔다",
  A.getTierStatus({ consentStatus: "승인완료" }, "deposit") === "고객승인");

/* ── 5. 고객 승인 차수를 보낸 기록에서 고른다 (§2②) ──────────────── */

const 중도금보냄 = {
  depositPaid: true, depositPaidDate: "2026-12-01", depositPaidAmount: 300000,
  interimRequested: true, interimSentAt: "2026-12-05 10:00:00", interimSentBy: "백상선",
  grandTotal: 1000000,
};
ok("★★보낸 차수가 하나면 그 차수에 승인을 적는다", A.pickConsentTier(중도금보냄) === "interim");

/* 고객이 링크를 열어 둔 사이 직원이 중도금 입금확인을 해 단계가 잔금청구로 올라간 상황 */
const 사이에입금확인 = {
  ...중도금보냄, interimPaid: true, interimPaidDate: "2026-12-06", interimPaidAmount: 600000,
  balanceRequested: true, balanceRequestedAt: "2026-12-06 11:00:00",
};
ok("★★단계가 올라가도 잔금에 승인을 찍지 않는다 (이번 수정의 핵심)",
  A.getActiveTier(사이에입금확인) === "balance" && A.pickConsentTier(사이에입금확인) !== "balance");
ok("★★그 서명은 실제로 보낸 중도금 승인으로 기록된다", A.pickConsentTier(사이에입금확인) === "interim");

const 둘다보냄 = { ...중도금보냄, balanceRequested: true, balanceSentAt: "2026-12-07 10:00:00", interimPaid: true,
  interimPaidDate: "2026-12-06", interimPaidAmount: 600000 };
ok("★★보낸 차수가 둘이면 어느 쪽도 승인으로 정하지 않는다 (진행 단계로 짐작 금지)",
  A.pickConsentTier(둘다보냄) === "" && A.getActiveTier(둘다보냄) === "balance");

ok("★★보낸 기록이 없으면 차수를 짐작하지 않는다 (빈 값)",
  A.pickConsentTier({ depositPaid: false, grandTotal: 100000 }) === "");
ok("이미 승인한 차수에 다시 서명하면 그 차수로 본다",
  A.pickConsentTier({ grandTotal: 100000, depositSentAt: "2026-12-01 10:00:00", depositApprovedAt: "2026-12-02 10:00:00" }) === "deposit");
ok("★★보낸 기록이 없는 차수는 다시 서명해도 승인 차수로 정하지 않는다",
  A.pickConsentTier({ grandTotal: 100000, depositReviewStatus: "고객승인" }) === "");

/* ── 6. 발송 기록을 만드는 자리 (§2①) ───────────────────────────── */

const sent = A.buildTierSentPatch("balance", "백상선", "2026-12-23 19:30:00", "카카오톡", 71500);
ok("★발송 patch 가 발송일시·발송자·경로를 남긴다",
  sent.balanceSentAt === "2026-12-23 19:30:00" && sent.balanceSentBy === "백상선" && sent.balanceSentChannel === "카카오톡");
ok("★★발송 당시 청구금액을 함께 남긴다", sent.balanceSentAmount === 71500);
ok("★금액·입금·승인 칸은 건드리지 않는다",
  sent.balancePaid === undefined && sent.balancePaidAmount === undefined &&
  sent.balanceApprovedAt === undefined && sent.grandTotal === undefined && sent.totalAmount === undefined);
ok("금액을 모르면 아예 적지 않는다 (0 으로 적지 않는다)",
  A.buildTierSentPatch("balance", "백상선", "t", "카카오톡", undefined).balanceSentAmount === undefined);
ok("계약금만 공용 필드를 함께 쓴다",
  A.buildTierSentPatch("deposit", "a", "t", "c", 1).sentAt === "t" &&
  A.buildTierSentPatch("balance", "a", "t", "c", 1).sentAt === undefined);

/* ── 7. 금액 계산·정산은 그대로다 (§4) ──────────────────────────── */

const 금액 = A.getStageAmounts(잔금청구중());
ok("분할 금액 합계가 총액과 같다", 금액.deposit + 금액.interim + 금액.balance === 금액.grand);
ok("실입금액을 그대로 쓴다", 금액.deposit === 214500 && 금액.interim === 429000);
ok("남은 잔금이 그대로다", 금액.balance === 71500);
ok("수납 합계·미수금이 그대로다", 금액.paidTotal === 643500 && 금액.outstanding === 71500);
ok("정산완료 단계 판정은 settledAt 이 있어야 한다",
  A.getStepStage({ ...잔금청구중(), balancePaid: true, balancePaidDate: "2026-12-24", balancePaidAmount: 71500 }) === "balance_paid");

/* ── 8. 코드 자체 검사 — 화면마다 다른 기준을 쓰지 않는다 (§2③) ────── */

const SRC = readSourceNoComments();
ok("★★인보이스 상태 배지는 getActiveStatusBadge 하나만 쓴다",
  !/getInvoiceBadge\(/.test(SRC) && (SRC.match(/getActiveStatusBadge\(/g) || []).length >= 3);
ok("★★전환현황 화면도 차수 기준 발송자를 읽는다",
  /getTierSentBy\(invoice, getActiveTier\(invoice\)\)/.test(SRC));
ok("★★고객 승인 화면이 진행 단계로 차수를 정하지 않는다",
  /const tier = pickConsentTier\(invoice\)/.test(SRC) && !/const tier = getActiveTier\(invoice\)/.test(SRC));
ok("★★차수를 못 가리면 차수 칸 대신 표시만 남긴다", /consentTierUnknown: true/.test(SRC));
ok("★되돌리기 안내가 발송·승인 이력 보존을 알린다", /발송·고객승인 이력은 그대로 보존됩니다/.test(SRC));
ok("★발송 기록은 여전히 buildTierSentPatch 한 곳에서만 만든다",
  (SRC.match(/buildTierSentPatch\(/g) || []).length === 3);   // 정의 1 + 목록 1 + 상세 1
ok("★저장 실패하면 화면을 되돌린다 (성공으로 보이지 않게)",
  (SRC.match(/실패하면 화면도 되돌린다|setInvoiceList\(\(prev\) => prev\.map\(\(x\) => \(x\.id === iv\.id \? iv : x\)\)\)/g) || []).length >= 2);
ok("★중복 발송 기록을 막는 장치가 그대로다",
  /이미 발송완료로 기록된 발송본은 다시 기록하지 않는다|String\(지금것\.sentAt \|\| ""\)\.trim\(\) !== ""/.test(require("./extract.js").readSource()));

/* 서버 — 고객이 보낼 수 있는 칸 */
const CUST = require("fs").readFileSync(require("path").join(__dirname, "..", "api", "_lib", "customer-api.js"), "utf8");
ok("★★고객 화면이 보낼 수 있는 칸에 consentTierUnknown 을 더했다", /consentTierUnknown: "flag"/.test(CUST));
ok("★★고객이 차수 칸을 직접 적을 수는 없다 (승인 칸은 서버가 정한 것만)",
  /\[t \+ "ApprovedAt"\]: "when"/.test(CUST));

/* ── 9. 입금 확인은 발송·승인과 별개다 (2026-12-23 입금처리 지시서 3·4항) ── */

/* 이레코스메틱처럼 "잔금은 아직 미발송인데 돈은 들어온" 상황 */
const 미발송잔금 = { ...잔금청구중(), balanceSentAt: "", balanceSentBy: "", balanceSentAmount: undefined,
  balanceReviewStatus: "검토대기" };
ok("미발송이면 주 버튼은 여전히 [청구발송]이다 (발송 먼저 안내는 유지)",
  A.getStepActionFor(미발송잔금, "balance_request").action === "send");
ok("★★그래도 입금 단계 판정은 잔금이다 — 입금확인 모달이 열릴 수 있다",
  A.getPaymentStage(미발송잔금) === "balance");
ok("★★원래 액션(입금확인)은 그대로 살아 있다 (보조 버튼이 쓰는 길)",
  A.STEP_STAGE_MAP["balance_request"].action === "confirm" && A.STEP_STAGE_MAP["balance_request"].tier === "balance");
ok("계약금·중도금도 같은 구조다 (공통 로직)",
  A.STEP_STAGE_MAP["deposit_request"].action === "confirm" && A.STEP_STAGE_MAP["deposit_request"].tier === "deposit" &&
  A.STEP_STAGE_MAP["interim_request"].action === "confirm" && A.STEP_STAGE_MAP["interim_request"].tier === "interim");
ok("★미발송이면 계약금·중도금도 주 버튼은 [청구발송]이다",
  A.getStepActionFor({ grandTotal: 1000000 }, "deposit_request").action === "send" &&
  A.getStepActionFor({ depositPaid: true, depositPaidDate: "2026-12-01", depositPaidAmount: 300000, interimRequested: true, grandTotal: 1000000 }, "interim_request").action === "send");
ok("★보낸 뒤에는 주 버튼이 바로 [입금확인]이다 (보조 버튼이 겹치지 않는다)",
  A.getStepActionFor(잔금청구중(), "balance_request").action === "confirm");
ok("고객 미승인은 입금 단계 판정을 막지 않는다",
  A.getPaymentStage({ ...미발송잔금, balanceApprovedAt: "" }) === "balance");

const SRC2 = readSourceNoComments();
ok("★★목록에 입금확인 보조 버튼이 있다", /💰 \{입금확인도\.label \|\| ""\} 입금확인/.test(SRC2));
ok("★★보조 버튼은 발송 여부를 따지지 않고 입금확인으로 간다",
  /onStageAction\(iv, stepKey, true\)/.test(SRC2) &&
  /const info = 입금확인먼저 \? \(STEP_STAGE_MAP\[current\] \|\| null\) : getStepActionFor\(iv, current\);/.test(SRC2));
ok("★보조 버튼은 아직 안 보낸 청구 단계에서만 뜬다",
  /const 입금확인도 = info\.action === "send" \? \(PAYMENT_STAGE_MAP\[info\.sendTier\] \|\| \{\}\) : null;/.test(SRC2));
ok("★입금확인 모달을 여는 조건에 승인·발송 검사가 없다",
  /const openPaymentConfirm = \(iv, stageKey\) => \{[\s\S]{0,260}?setPaymentConfirm\(\{ iv, stageKey \}\);/.test(SRC2) &&
  !/openPaymentConfirm[\s\S]{0,260}?(ApprovedAt|SentAt)/.test(SRC2));
ok("★입금 저장은 직원이 모달에서 누를 때만 일어난다 (자동 기록 없음)",
  (SRC2.match(/confirmInvoicePayment\(/g) || []).length <= 3);

console.log(`\n인보이스 차수 시험 — 통과 ${pass}건 / 실패 ${fails.length}건`);
if (fails.length) { fails.forEach((f) => console.log("  ✗ " + f)); process.exit(1); }
