/* 파트너센터 공개 구조 — 2026-12-21 「파이프라인 중심 공개 구조 개편」 최종 승인 지시서
 *
 *  대표님이 못 박으신 것
 *    · 공개 여부의 **단일 기준**은 발송본마다 서버가 적는 기록 하나뿐이다 (§33·§96)
 *    · 브라우저가 공개 상태를 직접 고칠 수 없다 — 서버만 적는다 (§37·§39·§53)
 *    · 서버가 직접 확인한다: 직원 권한 · 발송완료 · PDF 원본 · 발송 당시 고객사 ID ·
 *      파트너센터 업체 연결 · 공개 취소 (§41~§49)
 *    · 아무 선택 없이 자동 공개하지 않는다 (§29)
 *    · 발송 기록 · 발송일 · PDF 원본 · SHA-256 은 건드리지 않는다 (§134)
 *    · 못 읽었으면 정상이라고 단정하지 않는다 (§122)
 *    · 제안서마다 서버를 따로 부르지 않는다 (§124)
 *    · 고객사 ID 가 비었거나 임시 번호면 발송본을 확정하지 않는다 (§63~§71)
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { load, readSource } = require("./extract.js");
const { decidePublish, publishRecord, checkRecord, STATE } = require("../api/_lib/portal-publish.js");

let pass = 0;
const fails = [];
const ok = (name, cond) => { if (cond) pass++; else fails.push(name); };

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const SRC = readSource();

const 직원 = { staff: true, role: "staff", username: "kim" };
const 관리자 = { staff: true, role: "admin", username: "baek" };
const 성한발송본 = {
  id: "v1", docId: "p1", docKind: "proposal",
  sentAt: "2026-12-21 10:00:00", sentPdfPath: "sent-pdf/c1/p1/v1.pdf", sentPdfSha256: "abc",
  snapshotHash: "hash1", snapshot: { clientId: "c1" },
};
const 성한연결 = { active: true, linkId: "L1", updatedAt: Date.now() };
const 성한PDF = { exists: true, size: 123456 };
const 기본 = (over) => Object.assign({
  caller: 직원, version: 성한발송본, publish: true, existing: null,
  clientExists: true, link: 성한연결, pdfObject: 성한PDF, now: Date.now(),
}, over || {});

/* ── 1. 서버 판정 — 공개 ──────────────────────────────────── */

ok("★조건이 모두 갖춰지면 공개된다", decidePublish(기본()).allow === true);
ok("★그때 상태는 「공개」", decidePublish(기본()).state === "공개");

ok("★★직원 토큰이 없으면 아무것도 못 한다", decidePublish(기본({ caller: null })).allow === false);
ok("★★제안서 발송본이 아니면 거절한다",
  decidePublish(기본({ version: Object.assign({}, 성한발송본, { docKind: "invoice" }) })).allow === false);

/* ── 2. 발송완료 전에는 절대 공개하지 않는다 (§58) ──────────── */

const 미발송 = decidePublish(기본({ version: Object.assign({}, 성한발송본, { sentAt: "" }) }));
ok("★★발송완료 기록이 없으면 공개하지 않는다", 미발송.allow === false);
ok("★그 사유를 알려 준다", 미발송.reason === "발송완료전");

/* ── 3. PDF 원본 ─────────────────────────────────────────── */

ok("★★보관 경로가 없으면 공개하지 않는다",
  decidePublish(기본({ version: Object.assign({}, 성한발송본, { sentPdfPath: "" }) })).allow === false);
ok("★★보관 지문이 없으면 공개하지 않는다",
  decidePublish(기본({ version: Object.assign({}, 성한발송본, { sentPdfSha256: "" }) })).allow === false);
ok("★★저장소에 파일이 없으면 공개하지 않는다",
  decidePublish(기본({ pdfObject: { exists: false, size: 0 } })).allow === false);
const PDF모름 = decidePublish(기본({ pdfObject: null }));
ok("★★저장소를 **읽지 못했으면** 있다고 보지 않는다", PDF모름.allow === false);
ok("★그때는 「확인 불가」다 (미공개라고 단정하지 않는다)", PDF모름.state === "확인 불가");
ok("★★빈 파일은 공개하지 않는다", decidePublish(기본({ pdfObject: { exists: true, size: 0 } })).allow === false);

/* ── 4. 발송 당시 고객사 ID (§47) ─────────────────────────── */

const ID없음 = decidePublish(기본({ version: Object.assign({}, 성한발송본, { snapshot: {} }) }));
ok("★★발송 당시 고객사 ID 가 없으면 공개하지 않는다", ID없음.allow === false);
ok("★그때는 「연결 확인 필요」", ID없음.state === "연결 확인 필요");
ok("★★그 업체가 지금 없으면 공개하지 않는다", decidePublish(기본({ clientExists: false })).allow === false);
const 업체모름 = decidePublish(기본({ clientExists: null }));
ok("★★업체 목록을 못 읽었으면 공개하지 않는다", 업체모름.allow === false);
ok("★그때는 「확인 불가」다 — 업체가 없다고 단정하지 않는다",
  업체모름.state === "확인 불가" && 업체모름.reason === "고객사확인불가");
ok("★★지금 업체명이 아니라 **발송 당시 ID** 로 가린다",
  /sentClientIdOf\(v\)/.test(read("api/_lib/portal-publish.js"))
  && !/clientName/.test(read("api/_lib/portal-publish.js").split("function decidePublish")[1].split("function deny")[0]));

/* ── 5. 파트너센터 업체 연결 (§48·§122) ───────────────────── */

ok("★★연결이 없으면 공개하지 않는다", decidePublish(기본({ link: null })).allow === false);
ok("★★연결이 해제돼 있으면 공개하지 않는다",
  decidePublish(기본({ link: { active: false, linkId: "L1", updatedAt: Date.now() } })).allow === false);
const 연결모름 = decidePublish(기본({ link: undefined }));
ok("★★연결 정보를 **읽지 못했으면** 정상이라고 보지 않는다", 연결모름.allow === false);
ok("★그때는 「확인 불가」", 연결모름.state === "확인 불가");
const 낡음 = decidePublish(기본({ link: { active: true, linkId: "L1", updatedAt: Date.now() - 1000 * 60 * 60 * 72 } }));
ok("★★연결 정보가 오래되었으면 공개하지 않는다 (72시간 전)", 낡음.allow === false);
ok("★그 사유는 「연결정보낡음」", 낡음.reason === "연결정보낡음");
ok("★★연결 시각이 아예 없으면 공개하지 않는다",
  decidePublish(기본({ link: { active: true, linkId: "L1", updatedAt: 0 } })).allow === false);

/* ── 6. 공개 취소 보호 (§136) ─────────────────────────────── */

const 취소된기록 = { publish: false, revoked: true };
ok("★★한 번 거둔 발송본을 **일반 직원이** 다시 공개할 수 없다",
  decidePublish(기본({ existing: 취소된기록 })).allow === false);
ok("★★관리자는 명시적으로 다시 공개할 수 있다",
  decidePublish(기본({ caller: 관리자, existing: 취소된기록 })).allow === true);

/* ── 7. 미공개는 언제나 안전한 방향 ───────────────────────── */

ok("★미공개로 바꾸는 것은 통과한다", decidePublish(기본({ publish: false })).allow === true);
ok("★★미공개는 PDF·연결을 못 읽어도 막히지 않는다 (거두는 방향이라 안전하다)",
  decidePublish(기본({ publish: false, pdfObject: null, link: undefined, clientExists: null })).allow === true);
ok("★이미 미공개면 다시 적지 않는다",
  decidePublish(기본({ publish: false, existing: { publish: false } })).reason === "이미미공개");

/* ── 8. 적는 내용 — 처리자·처리일시·이력은 서버가 적는다 (§35) ── */

const 기록 = publishRecord({ caller: 직원, version: 성한발송본, versionId: "v1", publish: true, existing: null, link: 성한연결, atText: "2026-12-21T12:00:00Z" });
ok("★★처리자를 서버가 적는다 (브라우저가 보낸 이름이 아니다)", 기록.by === "kim");
ok("★★처리일시를 서버가 적는다", 기록.at === "2026-12-21T12:00:00Z");
ok("★공개 여부를 적는다", 기록.publish === true);
ok("★★발송 당시 고객사 ID 를 함께 얼려 둔다", 기록.clientId === "c1");
ok("★★그때 확인한 지문을 남긴다 (나중에 발송본이 바뀌면 걸러낼 수 있다)", 기록.checkedSha256 === "abc");
ok("★이력을 남긴다", Array.isArray(기록.log) && 기록.log.length === 1 && 기록.log[0].action === "공개");
const 이력누적 = publishRecord({ caller: 관리자, version: 성한발송본, versionId: "v1", publish: false, existing: { log: [{ at: "x", by: "y", action: "공개" }], publish: true }, atText: "t2" });
ok("★★지난 이력을 지우지 않고 덧붙인다", 이력누적.log.length === 2);
ok("★★공개했다가 거두면 '공개 취소'로 표시된다 (다시 살아나지 않게)", 이력누적.revoked === true);
ok("★★발송 기록·발송일·PDF 를 적지 않는다",
  !("sentAt" in 기록) && !("sentPdfPath" in 기록) && !("sentPdfSha256" in 기록) && !("code" in 기록));

const 진단 = checkRecord({ caller: 직원, version: 성한발송본, versionId: "v1", reason: "연결없음", state: STATE.연결확인필요, atText: "t" });
ok("★★막혔을 때는 사유만 남기고 publish 를 건드리지 않는다",
  !("publish" in 진단) && 진단.lastCheck.reason === "연결없음");

/* ── 9. 창구 — 브라우저가 보낼 수 있는 것은 두 가지뿐 ──────── */

const 창구 = read("api/portal-publish.js");
ok("★★직원 토큰으로만 들어온다", /callerOf\(req\)/.test(창구) && /401/.test(창구));
ok("★★POST 만 받는다", /req\.method !== "POST"/.test(창구));
ok("★★발송본을 **서버가 직접 읽는다** (브라우저가 보낸 내용을 쓰지 않는다)",
  /fsdb\.get\(VERSIONS_COLLECTION, versionId\)/.test(창구));
ok("★★브라우저에서 받는 것은 발송본 번호와 공개 여부뿐이다",
  /body\.versionIds/.test(창구) && /body\.publish/.test(창구)
  && !/body\.(sentAt|by|at|sha|clientId|pdf)/.test(창구));
ok("★★한 번에 처리할 수 있는 건수를 제한한다", /MAX_IDS/.test(창구) && /slice\(0, MAX_IDS\)/.test(창구));
ok("★★미리 보기는 아무것도 적지 않는다", /if \(preview\) continue;/.test(창구));
ok("★★가능·불가 건수를 돌려준다", /counts: \{ 가능/.test(창구));
ok("★★공개 기록은 전용 모음에만 적는다",
  /PUBLISH_COLLECTION = "portal_publishes"/.test(창구)
  && !/patch\(VERSIONS_COLLECTION/.test(창구) && !/patch\(CLIENTS_COLLECTION/.test(창구));
ok("★★발송본·업체 문서를 고치지 않는다 (읽기만)",
  (창구.match(/fsdb\.patch\(/g) || []).length === (창구.match(/fsdb\.patch\(PUBLISH_COLLECTION/g) || []).length);
ok("★★업체 연결은 **다른 데이터베이스**에서 읽는다 (브라우저가 못 건드리는 곳)",
  /LINKS_DATABASE = "mfg-links"/.test(창구));
ok("★★처리 기록을 감사 기록으로 남긴다", /deps\.log\(/.test(창구) && /portal-publish/.test(창구));
ok("★같은 업체를 거듭 조회하지 않는다", /clientCache/.test(창구) && /linkCache/.test(창구));

/* ── 10. 보안 규칙 — 브라우저 쓰기를 막는다 (§53) ──────────── */

const 규칙 = read("test-auth/rules/final.rules");
ok("★★공개 기록은 직원이 **읽기만** 한다",
  /match \/portal_publishes\/\{doc=\*\*\} \{[\s\S]{0,120}allow read: if isStaff\(\);[\s\S]{0,60}allow write: if false;/.test(규칙));
ok("★★포괄 규칙에서도 공개 기록을 뺀다 (하나라도 허용하면 뚫린다)",
  /col != 'portal_publishes'/.test(규칙));
ok("★발송본은 그대로 직원이 쓴다 (발송 업무는 바뀌지 않는다)",
  !/match \/doc_versions/.test(규칙));

/* ── 11. 화면 — 네 가지 상태와 추가 요청 없음 ─────────────── */

const { buildPortalStates, latestSentVersionOf, isTempClientId, checkClientBeforeConfirm, clientDocId, PORTAL_STATE } = load({
  functions: ["latestSentVersionOf", "buildPortalStates", "isTempClientId", "clientDocId", "checkClientBeforeConfirm"],
  constants: ["PORTAL_STATE"],
});

const vs = [
  { id: "v1", docId: "p1", docKind: "proposal", sentAt: "2026-12-20 10:00:00", version: 1, sentPdfSha256: "abc" },
  { id: "v2", docId: "p1", docKind: "proposal", sentAt: "2026-12-21 10:00:00", version: 2, sentPdfSha256: "def" },
  { id: "v9", docId: "p2", docKind: "proposal", sentAt: "", version: 1 },
];
ok("★한 제안서의 **가장 최근 발송본**을 고른다", latestSentVersionOf(vs, "p1").id === "v2");
ok("★★발송하지 않은 확정본은 고르지 않는다", latestSentVersionOf(vs, "p2") === null);

const 상태 = (pubs, loaded) => buildPortalStates(vs, pubs, loaded !== false);
ok("★★공개 기록을 못 받았으면 「확인 불가」 (미공개라고 단정하지 않는다)",
  상태([], false).get("p1").state === "확인 불가");
ok("★★아무 기록이 없으면 「미공개」 — 저절로 공개되지 않는다",
  상태([]).get("p1").state === "미공개");
ok("★공개로 적혀 있으면 「공개」",
  상태([{ versionId: "v2", publish: true, checkedSha256: "def" }]).get("p1").state === "공개");
ok("★★공개한 뒤 발송본이 바뀌었으면 「공개」로 표시하지 않는다 (§118)",
  상태([{ versionId: "v2", publish: true, checkedSha256: "옛지문" }]).get("p1").state === "확인 불가");
ok("★★막힌 사유가 있으면 그대로 보여 준다",
  상태([{ versionId: "v2", publish: false, lastCheck: { state: "연결 확인 필요", reason: "연결없음" } }]).get("p1").state === "연결 확인 필요");
ok("★★발송하지 않은 제안서는 아예 표시하지 않는다", 상태([]).get("p2") === undefined);
ok("★상태는 네 가지뿐이다", Object.keys(PORTAL_STATE).length === 4);

const 목록 = SRC.slice(SRC.indexOf("function ProposalListView({"), SRC.indexOf("function InvoiceListView("));
ok("★★목록은 이미 받아 둔 자료로만 상태를 만든다 (제안서마다 묻지 않는다 §124)",
  /buildPortalStates\(docVersions, portalPublishes, portalPublishLoaded/.test(목록)
  && /useMemo\(/.test(목록.slice(목록.indexOf("const 파트너센터상태"), 목록.indexOf("const 파트너센터상태") + 300)));
ok("★★기존 발송·승인 상태와 발송본확정 배지를 그대로 둔다 (§107)",
  /발송본확정된제안서\.has/.test(목록) && /REVIEW_STATUS_LABELS/.test(목록));
ok("★일괄 공개·미공개를 할 수 있다 (§130)", /선택 공개/.test(목록) && /선택 미공개/.test(목록));
ok("★★일괄 처리 전에 가능·불가 건수를 먼저 보여 준다 (§132)",
  /callPortalPublish\(ids, publish, true\)/.test(목록) && /처리 가능/.test(목록) && /처리 불가/.test(목록));
ok("★★실제 처리도 서버가 한 건씩 다시 검사한다",
  /callPortalPublish\(ids, publish, false\)/.test(목록));
ok("★처리 결과를 나누어 보여 준다", /처리됨/.test(목록) && /처리 안 됨/.test(목록));

/* ── 12. 발송 팝업 — 공개 여부를 직원이 고른다 (§29·§47) ──── */

const 팝업 = SRC.slice(SRC.indexOf("function ProposalSendModal({"), SRC.indexOf("function ProposalSendModal({") + 14000);
ok("★④ 파트너센터 공개 여부를 묻는다", /④ 파트너센터 공개 여부/.test(팝업));
ok("★★고르지 않으면 발송완료를 기록하지 않는다 (자동 공개 금지)",
  /portalChoice === ""\) \{ setSendErr/.test(팝업));
ok("★★발송완료를 기록한 **뒤에** 공개를 처리한다 (발송 전 공개 금지 §58)",
  팝업.indexOf("onMarkSent(sentVer") < 팝업.indexOf("callPortalPublish([String(sentVer.id)]"));
ok("★★공개 처리에 실패해도 발송 기록은 그대로다 (§60)",
  /setRecorded\(true\);[\s\S]{0,900}callPortalPublish/.test(팝업));
ok("★★발송완료 시점에 PDF 를 새로 만들지 않는다",
  !/createSentPdf/.test(팝업.slice(팝업.indexOf("⑤ 실제 발송했습니다") - 3000, 팝업.indexOf("⑤ 실제 발송했습니다"))));
ok("★결과를 사람 말로 알려 준다", /setPortalResult/.test(팝업));

/* ── 13. 고객사 ID 안전장치 (§63~§71) ─────────────────────── */

ok("★★임시 번호를 알아본다", isTempClientId("1797231199248") === true && isTempClientId("1785754837963.8948") === true);
ok("★★정식 번호는 임시로 보지 않는다", isTempClientId("ZNjXXJIFoKGXcnnD4hf5") === false);
ok("★빈 값은 임시가 아니다 (없는 것이다)", isTempClientId("") === false);

const 업체들 = [{ id: "c1", name: "주식회사 루엠" }];
ok("★★고객사 ID 가 없으면 확정하지 않는다",
  checkClientBeforeConfirm({ clientId: "", clientName: "루엠" }, 업체들).ok === false);

/* ★ 2026-12-22 — 업체 문서 안의 옛 숫자 id 가 문서 번호를 덮어써도, 확정 검사는 문서 번호로 본다 */
ok("★★_docId 가 있으면 그것이 진짜 번호다", clientDocId({ _docId: "DOC1", id: 1785754837963.8948 }) === "DOC1");
ok("★★숫자 id 만 있으면 번호로 쓰지 않는다", clientDocId({ id: 1797231199248 }) === "");
ok("글자 id 만 있으면 그대로 쓴다 (옛 자료 호환)", clientDocId({ id: "DOC2" }) === "DOC2");
ok("빈 업체는 빈 번호", clientDocId(null) === "");
ok("★★문서 번호로 업체를 찾는다 (옛 숫자 id 에 속지 않는다)",
  checkClientBeforeConfirm({ clientId: "DOC1", clientName: "루엠" },
    [{ _docId: "DOC1", id: 1785754837963.8948, name: "루엠" }]).ok === true);
ok("★★옛 숫자 번호를 물고 있으면 확정하지 않는다 (다시 고르게 한다)",
  checkClientBeforeConfirm({ clientId: "1785754837963.8948", clientName: "루엠" },
    [{ _docId: "DOC1", id: 1785754837963.8948, name: "루엠" }]).ok === false);
const 임시 = checkClientBeforeConfirm({ clientId: "1797231199248", clientName: "루엠" }, 업체들);
ok("★★임시 번호면 확정하지 않는다", 임시.ok === false && 임시.code === "임시ID");
const 없는업체 = checkClientBeforeConfirm({ clientId: "없는id", clientName: "루엠" }, 업체들);
ok("★★없는 업체를 가리키면 확정하지 않는다", 없는업체.ok === false && 없는업체.code === "고객사없음");
const 어긋남 = checkClientBeforeConfirm({ clientId: "c1", clientName: "다른이름" }, 업체들);
ok("★★이름과 번호가 어긋나면 확정하지 않는다 (§71)", 어긋남.ok === false && 어긋남.code === "이름불일치");
ok("★제대로 고른 업체면 통과한다",
  checkClientBeforeConfirm({ clientId: "c1", clientName: "주식회사 루엠" }, 업체들).ok === true);
ok("★★업체 목록을 아직 못 받았으면 **없다고 단정하지 않는다**",
  checkClientBeforeConfirm({ clientId: "c1", clientName: "주식회사 루엠" }, []).ok === true);
ok("★★업체를 짐작해 채워 넣지 않는다 (이름으로 찾지 않는다)",
  !/find\(\(c\) => String\(c && c\.name\)/.test(SRC.slice(SRC.indexOf("function checkClientBeforeConfirm"), SRC.indexOf("function checkClientBeforeConfirm") + 2500)));

ok("★★제안서 발송본을 확정할 때만 막는다 (인보이스·샘플은 그대로)",
  /\(docKind \|\| "invoice"\) === "proposal"\) \{[\s\S]{0,260}checkClientBeforeConfirm/.test(SRC));
ok("★★업체를 새로 만들면 정식 번호로 바꿔 끼운다 (§63)",
  /const saved = await fsAdd\(COLLECTIONS\.clients, payload\);/.test(SRC)
  && /setClientsList\(\(prev\) => prev\.map\(\(x\) => \(String\(x\.id\) === String\(임시번호\)/.test(SRC));
ok("★★임시 번호를 저장하지 않는다", /delete payload\.id;/.test(SRC));
ok("★기존 제안서를 일괄 수정하지 않는다 (§79)",
  !/clientId: *primary\.id/.test(SRC) && !/일괄.*clientId.*수정/.test(SRC));

/* ── 결과 ─────────────────────────────────────────────────── */
console.log("");
console.log(`파트너센터 공개 구조 — 통과 ${pass}건 / 실패 ${fails.length}건`);
for (const f of fails) console.log("  실패: " + f);
if (fails.length) process.exit(1);
console.log("이상 없음");
