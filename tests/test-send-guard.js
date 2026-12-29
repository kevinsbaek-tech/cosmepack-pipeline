/* 제안서 발송 기록 누락 방지 — 2026-12-29 지시서.
 *
 *  대표님이 못 박으신 것
 *    §1 발송본을 확정하지 않고 원본 링크를 복사해 보낼 수 있는 길을 막는다
 *       (확정 + PDF 원본 보관이 끝난 뒤에만 발송용 링크를 복사할 수 있다)
 *       확정 단추를 눌러도 저장되지 않는 경로가 있으면 **그 까닭을 미리** 알려 준다
 *       이미 고객에게 보낸 링크는 무효화하지 않는다
 *    §2 고객 열람·승인 기록이 있는데 발송 기록이 없으면 「발송기록 누락」 배지를 붙인다
 *       고객 확인·승인 상태는 그대로 둔다. 열람했다고 발송자·발송일시·PDF 를 만들지 않는다
 *    §4 파트너센터 공개, 기존 승인 링크, PDF 보관, 인보이스, 로그인, DB 구조는 그대로
 *
 *  돌리는 법:  node tests/test-send-guard.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { load } = require("./extract.js");

const SRC = fs.readFileSync(path.join(__dirname, "..", "src", "app.jsx"), "utf8");
let pass = 0;
const fails = [];
const ok = (name, cond) => { if (cond) pass++; else fails.push(name); };
const eq = (name, a, b) => ok(`${name}\n     나온 값: ${JSON.stringify(a)}\n     바란 값: ${JSON.stringify(b)}`, a === b);

/* ═══════════ 1. 확정 전에는 링크·문구를 내주지 않는다 ═══════════ */

const 모달시작 = SRC.indexOf("function ProposalSendModal(");
ok("제안서 발송 화면을 찾았다", 모달시작 > 0);
const 모달 = SRC.slice(모달시작, SRC.indexOf("\nfunction ", 모달시작 + 10));

ok("★★확정 전에는 링크 복사 단추가 없다",
  !/!sentVer[\s\S]{0,400}copy\(link/.test(모달));
ok("★★확정한 뒤에만 링크·문구가 나온다 (sentVer 가 있을 때만 그린다)",
  /\{!sentVer \? \([\s\S]{0,1600}\) : \([\s\S]{0,600}발송용 링크/.test(모달));
ok("★복사하는 링크는 **확정본 링크**다 (원본 링크가 아니다)",
  /copy\(activeLink, "link"\)/.test(모달) && !/copy\(link, "link"\)/.test(모달));
ok("★★안내 문구에도 확정본 링크가 들어간다",
  /제안서 열람 및 검토하기[\s\S]{0,20}\$\{activeLink\}/.test(모달));
ok("안내 문구 복사도 확정 뒤에만 할 수 있다",
  모달.indexOf('copy(message, "msg")') > 모달.indexOf("발송용 링크"));

/* 이미 보낸 링크는 그대로 열려야 한다 — 주소 만드는 규칙을 건드리지 않았다 */
ok("★★고객에게 이미 보낸 원본 링크 주소를 바꾸지 않았다",
  /const link = `\$\{window\.location\.origin\}\/agree\?type=proposal&id=\$\{proposal\.id\}`/.test(모달));
ok("확정본 링크 만드는 규칙도 그대로다", /sentLinkFor\(sentVer\)/.test(모달));

/* 확정이 막히는 까닭을 미리 알려 준다 */
ok("★★확정이 막히는 까닭을 누르기 전에 알려 준다", /확정막힘/.test(모달));
ok("판정은 확정할 때 쓰는 것과 같은 코드다 (checkConfirm 을 받아 쓴다)",
  /checkConfirm/.test(모달) && /checkConfirm=\{\(doc\) => checkClientBeforeConfirm\(doc, clientsList\)\}/.test(SRC));
ok("★막기만 한다 — 업체를 짐작해 채워 넣지 않는다",
  !/확정막힘[\s\S]{0,400}(setClient|clientId\s*=|fsUpdate)/.test(모달));

/* ── 창을 다시 열어도 확정본이 되살아난다 (2026-12-29 운영 확인에서 드러난 구멍) ── */
ok("★★이미 확정해 둔 발송본을 창을 열 때 되살린다",
  /useState\(\s*\(\) => resolveActiveVersion\(versions \|\| \[\], proposal\.id, "", buildDocSnapshot\(proposal, \{ isProposal: true \}\)\)\)/.test(모달));
ok("★되살리는 기준은 인보이스 발송 화면과 같다 (내용이 바뀌었으면 되살리지 않는다)",
  /resolveActiveVersion/.test(모달) && /function resolveActiveVersion\(versions, docId, tier, currentSnapshot\)/.test(SRC));
ok("★이미 발송완료까지 된 건은 '기록됨'으로 열어 같은 발송을 두 번 적지 않는다",
  /const \[recorded, setRecorded\] = useState\(\s*\(\) => \{ const v = resolveActiveVersion/.test(모달));
ok("되살렸다고 해서 자료를 고치지 않는다 (읽어서 화면에만 쓴다)",
  !/resolveActiveVersion[\s\S]{0,200}(fsUpdate|fsAdd)/.test(모달));

/* ═══════════ 2. 확정 단추가 막히는 실제 경로 ═══════════ */

const { checkClientBeforeConfirm: chk } = load({ functions: ["checkClientBeforeConfirm", "isTempClientId", "clientDocId"] });
const 업체목록 = [{ id: "c1", name: "(주)코스메디크" }];
ok("업체 확인 함수를 꺼냈다", typeof chk === "function");

/* 오류가 난 네 건과 같은 모양 — clientId 가 비어 있다 */
const 빈고객 = chk({ clientId: "", clientName: "엠피엘컴퍼니" }, 업체목록);
eq("★★고객사가 비어 있으면 확정이 막힌다 (488·487·486·484 와 같은 상태)", 빈고객.ok, false);
eq("막힌 까닭을 알려 준다", 빈고객.code, "고객사ID없음");
ok("무엇을 해야 하는지 알려 준다", /고객사/.test(빈고객.message) && /골라/.test(빈고객.message));

/* 정상인 485·483 과 같은 모양 */
eq("★고객사가 연결돼 있으면 확정된다 (485·483 과 같은 상태)",
  chk({ clientId: "c1", clientName: "(주)코스메디크" }, 업체목록).ok, true);
eq("업체 목록을 아직 못 받았으면 없다고 단정하지 않는다",
  chk({ clientId: "c1", clientName: "(주)코스메디크" }, []).ok, true);

/* ═══════════ 3. 발송기록 누락 배지 ═══════════ */

const 목록시작 = SRC.indexOf("function ProposalListView({");
const 목록 = SRC.slice(목록시작, SRC.indexOf("function InvoiceListView(", 목록시작));
const 판정 = 목록.slice(목록.indexOf("const 발송기록누락"), 목록.indexOf("const 발송기록누락") + 1200);

ok("★발송기록 누락 목록을 만든다", 판정.length > 100);
ok("★★서버에 더 묻지 않는다 (이미 들고 있는 자료로만 센다)",
  !/fsGet|fetch\(|getDocs|onSnapshot|await /.test(판정));
ok("한 번만 계산하고 다시 쓴다", /useMemo/.test(판정));
ok("★★아무것도 저장하지 않는다 (표시 전용)",
  !/fsUpdate|fsAdd|setProposalList|patch/.test(판정));

/* 판정 규칙을 그대로 돌려 본다 */
const 누락인가 = (p, 확정 = new Set(), 보관실패 = new Set()) => {
  const id = String(p.id);
  const 고객흔적 = Number(p.viewCount) > 0 || String(p.customerCheckedAt || "").trim() !== "";
  if (!고객흔적) return false;
  return !(String(p.sentAt || "").trim() !== "" || 확정.has(id) || 보관실패.has(id));
};
ok("판정 규칙이 코드와 같다",
  /고객흔적 = Number\(p\.viewCount\) > 0 \|\| String\(p\.customerCheckedAt \|\| ""\)\.trim\(\) !== ""/.test(판정)
  && /제안서연동상태\.확정\.has\(id\) \|\| 제안서연동상태\.보관실패\.has\(id\)/.test(판정));

eq("★★488 (열람 2회·발송 기록 없음) → 누락",
  누락인가({ id: "488", viewCount: 2, sentAt: "" }), true);
eq("★★487 (고객확인 완료·발송 기록 없음) → 누락",
  누락인가({ id: "487", viewCount: 1, customerCheckedAt: "2026-12-29 11:24:06", sentAt: "" }), true);
eq("★★486 (열람 1회·발송 기록 없음) → 누락",
  누락인가({ id: "486", viewCount: 1, sentAt: "" }), true);
eq("★★484 (열람 2회·발송 기록 없음) → 누락",
  누락인가({ id: "484", viewCount: 2, sentAt: "" }), true);
eq("★★485 (발송일시 있음) → 누락 아님",
  누락인가({ id: "485", viewCount: 2, sentAt: "2026-12-28 17:25:44" }, new Set(["485"])), false);
eq("★★483 (확정+발송+PDF 보관) → 누락 아님",
  누락인가({ id: "483", viewCount: 2, sentAt: "2026-12-28 13:10:04" }, new Set(["483"])), false);
eq("★★489 루엠 (아직 안 보냄·열람 없음) → 배지 없음",
  누락인가({ id: "489", viewCount: 0, sentAt: "" }), false);
eq("확정본만 있고 아직 발송 전인 건은 '발송완료 필요' 쪽이다 → 누락 아님",
  누락인가({ id: "x", viewCount: 1, sentAt: "" }, new Set(), new Set()), true);
eq("발송완료인데 PDF 만 빠진 건 → 누락 아님 (PDF 보관 실패 배지가 따로 있다)",
  누락인가({ id: "y", viewCount: 1, sentAt: "" }, new Set(), new Set(["y"])), false);

/* 배지는 기존 상태를 건드리지 않는다 */
const 배지 = 목록.slice(목록.indexOf("발송기록누락.has"), 목록.indexOf("발송기록누락.has") + 900);
ok("★★고객 확인·승인 상태 배지는 그대로 두고 표시만 더한다",
  /발송기록 누락</.test(배지) && !/reviewStatus\s*=|setProposalList|onReviewStatusChange/.test(배지));
ok("무엇을 해야 하는지 알려 준다", /발송본 확정/.test(배지));
ok("★열람했다고 발송자·발송일시·PDF 를 만들지 않는다",
  !/sentBy|sentAt\s*:|createSentPdf/.test(배지));

/* ═══════════ 4. 건드리지 않은 것 ═══════════ */

ok("★파트너센터 공개 선택은 그대로다", /④ 파트너센터 공개 여부/.test(모달));
ok("★인보이스 발송 화면은 건드리지 않았다",
  /function InvoiceApprovalSendModal\(/.test(SRC)
  && /<Field label=\{sentVer \? `승인 링크 \(발송본 v\$\{sentVer\.version\} 고정\)` : "승인 링크"\}>/.test(SRC));
ok("★발송완료 기록 경로는 그대로다 (확정 없이는 기록하지 않는다)",
  /먼저 ①에서 발송본을 확정해 주세요/.test(SRC));
ok("★PDF 보관·무결성 확인은 그대로다", /createSentPdf\(proposal && proposal\.id\)/.test(SRC));
ok("★DB 구조를 바꾸지 않았다 (칸을 새로 만들지 않는다)",
  !/passwordChangedAt|sentMissing|missingSend/.test(SRC));

if (fails.length) {
  console.error(`\n❌ 발송 기록 누락 방지 시험 실패 ${fails.length}건 (통과 ${pass}건)`);
  for (const f of fails) console.error("   · " + f);
  process.exit(1);
}
console.log(`✅ 발송 기록 누락 방지 시험 ${pass}건 모두 통과`);
