/* 업체 병합 정상화 — 2026-12-22 「2차 개발 — 업체 병합 기능 정상화」 지시서
 *
 *  대표님이 못 박으신 것
 *    · 업체명만 바꾸고 고객사 ID 를 두고 가면 안 된다. 둘 다 옮긴다 (§60·§62)
 *    · 보조 업체를 **지우지 않는다.** 목록에서만 감추고 원본과 이력을 남긴다 (§70·§84)
 *    · 업체명만 같다는 이유로 자동 병합하지 않는다. 사업자등록번호를 보여 준다 (§37·§39)
 *    · 업체 병합은 **관리자 권한**으로만 (§41)
 *    · 중복 병합 · 순환 연결 · 같은 옛 ID 의 복수 대표를 막는다 (§86·§88)
 *    · 서버에서 권한을 확인한 뒤 처리한다. 브라우저가 대응표를 적을 수 없다 (§92·§94)
 *    · 일부만 옮겨 놓고 병합완료로 표시하지 않는다 (§100)
 *    · 완전히 검증되기 전에는 보조 업체의 정상 연결을 제거하지 않는다 (§102)
 *    · 발송본 · PDF 원본 · SHA-256 · 발송일 · 발송 당시 업체명과 고객사 ID 는 건드리지 않는다 (§108~§114)
 *    · 346건을 일괄 변경하거나 업체명으로 고객사 ID 를 자동 지정하지 않는다 (§158)
 */
"use strict";
const fs = require("fs");
const path = require("path");
const M = require("../api/_lib/client-merge.js");

let pass = 0;
const fails = [];
const ok = (name, cond) => { if (cond) pass++; else fails.push(name); };
const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

const 창구 = read("api/client-merge.js");
const 계산 = read("api/_lib/client-merge.js");
const 화면 = read("src/app.jsx");
const 주석뺀 = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/* ───────────────────────────────────────────────────────────
 * ① 옛 업체 ID → 최종 대표 업체 ID
 * ───────────────────────────────────────────────────────── */
{
  const m = new Map([
    ["A", { primaryId: "B", status: "완료" }],
    ["B", { primaryId: "C", status: "완료" }],
  ]);
  ok("여러 번 병합된 업체도 최종 대표까지 따라간다", M.resolveClientId("A", m) === "C");
  ok("병합되지 않은 업체는 그대로다", M.resolveClientId("Z", m) === "Z");

  const 진행중 = new Map([["A", { primaryId: "B", status: "진행중" }]]);
  ok("★진행 중인 병합은 소유 관계로 인정하지 않는다", M.resolveClientId("A", 진행중) === "A");

  const 중단 = new Map([["A", { primaryId: "B", status: "실패" }]]);
  ok("★중단된 병합도 인정하지 않는다", M.resolveClientId("A", 중단) === "A");

  const 순환 = new Map([
    ["A", { primaryId: "B", status: "완료" }],
    ["B", { primaryId: "A", status: "완료" }],
  ]);
  ok("★서로 맞물려 돌아가도 멈춘다 (영영 돌지 않는다)", M.resolveClientId("A", 순환) === "B");

  let 긴사슬 = new Map();
  for (let i = 0; i < 40; i += 1) 긴사슬.set("c" + i, { primaryId: "c" + (i + 1), status: "완료" });
  const 끝 = M.resolveClientId("c0", 긴사슬);
  ok("★끝없이 이어져도 정해진 깊이에서 멈춘다", typeof 끝 === "string" && 끝.startsWith("c"));

  ok("빈 ID 는 빈 채로 둔다", M.resolveClientId("", m) === "");
}

/* ───────────────────────────────────────────────────────────
 * ② 병합 전 비교표 — 사람이 보고 판단할 자료만 만든다
 * ───────────────────────────────────────────────────────── */
{
  const 대표 = { id: "P", name: "주식회사 루엠", bizNo: "123-45-67890", ceoName: "김대표" };
  const 보조 = { id: "S", name: "주식회사 루엠", bizNo: "1234567890" };
  const c = M.compareClients(대표, 보조);
  ok("★사업자등록번호를 비교해서 보여 준다", c.사업자번호.대표 === "1234567890" && c.사업자번호.같음 === true);
  ok("★업체명도 보여 주되 '같음' 판정은 하지 않는다", c.업체명.대표 === "주식회사 루엠" && !("같음" in c.업체명));

  const 다름 = M.compareClients(대표, { id: "S", name: "주식회사 루엠", bizNo: "999-99-99999" });
  ok("★사업자등록번호가 다르면 같음이 아니다 (이름이 같아도)", 다름.사업자번호.같음 === false);

  const 없음 = M.compareClients(대표, { id: "S", name: "주식회사 루엠" });
  ok("★번호가 없으면 같음이 아니다 (없는 것을 맞다고 하지 않는다)", 없음.사업자번호.같음 === false);
}

/* ───────────────────────────────────────────────────────────
 * ③ 병합해도 되는가
 * ───────────────────────────────────────────────────────── */
{
  const 연결 = new Map([["P", null], ["S", null]]);
  const 기본 = { primary: { id: "P", name: "가" }, sub: { id: "S", name: "나" }, merges: new Map(), links: 연결 };
  ok("문제가 없으면 통과한다", M.checkMerge(기본).ok === true);

  ok("★대표 업체와 같은 업체는 막는다",
    M.checkMerge({ ...기본, sub: { id: "P", name: "가" } }).ok === false);
  ok("★이미 병합된 업체는 다시 병합하지 않는다",
    M.checkMerge({ ...기본, sub: { id: "S", name: "나", mergedInto: "X" } }).ok === false);
  ok("★이미 다른 업체로 병합된 업체를 대표로 삼지 않는다",
    M.checkMerge({ ...기본, primary: { id: "P", name: "가", mergedInto: "X" } }).ok === false);
  ok("★같은 옛 ID 를 다른 대표에 또 붙이지 않는다",
    M.checkMerge({ ...기본, merges: new Map([["S", { primaryId: "X", status: "완료" }]]) }).ok === false);
  ok("같은 대표로 다시 부르는 것은 막지 않는다 (다시 시도해도 안전)",
    M.checkMerge({ ...기본, merges: new Map([["S", { primaryId: "P", status: "완료" }]]) }).ok === true);
  ok("★서로 맞물려 돌아가는 병합은 막는다",
    M.checkMerge({ ...기본, merges: new Map([["P", { primaryId: "S", status: "완료" }]]) }).ok === false);

  /* 파트너센터 연결 — 못 읽었으면 넘어가지 않는다 */
  ok("★연결 상태를 못 읽으면 병합하지 않는다 (모르면 멈춘다)",
    M.checkMerge({ ...기본, links: new Map([["P", null]]) }).ok === false);
  ok("★서로 다른 고객사에 연결된 두 업체는 자동 병합하지 않는다",
    M.checkMerge({ ...기본, links: new Map([
      ["P", { active: true, mfgClientId: "C1" }],
      ["S", { active: true, mfgClientId: "C2" }],
    ]) }).ok === false);
  ok("같은 고객사에 연결돼 있으면 막지 않는다",
    M.checkMerge({ ...기본, links: new Map([
      ["P", { active: true, mfgClientId: "C1" }],
      ["S", { active: true, mfgClientId: "C1" }],
    ]) }).ok === true);
  ok("★막을 사유를 하나만 알려 주지 않고 모두 모아 준다",
    M.checkMerge({ primary: null, sub: null, links: new Map() }).reasons.length >= 2);
}

/* ───────────────────────────────────────────────────────────
 * ④ 대표 업체에 합칠 내용 — 덮어쓰지 않는다
 * ───────────────────────────────────────────────────────── */
{
  const 대표 = { id: "P", name: "가", contact: "02-111-1111", tags: ["주거래"], note: "원래 메모",
    attachments: [{ id: "a1" }] };
  const 보조 = { id: "S", name: "나", contact: "02-999-9999", address: "서울", tags: ["고객사"],
    note: "보조 메모", attachments: [{ id: "a2" }, { id: "a1" }] };
  const p = M.buildPrimaryPatch(대표, [보조]);

  ok("★대표에 값이 있으면 보조 값으로 덮어쓰지 않는다", p.contact === undefined);
  ok("★대표가 비어 있는 칸만 채운다", p.address === "서울");
  ok("★태그는 어느 쪽도 버리지 않는다 (합집합)",
    p.tags.includes("주거래") && p.tags.includes("고객사") && p.tags.length === 2);
  ok("★메모는 어디서 온 것인지 남기고 합친다",
    p.note.includes("원래 메모") && p.note.includes("[병합: 나] 보조 메모"));
  ok("★첨부문서는 전부 모으고 같은 것만 걸러낸다",
    p.attachments.length === 2 && p.attachments.some((a) => a.id === "a2"));
  ok("★금액·진행 상태 같은 칸은 손대지 않는다",
    !("status" in p) && !("amount" in p) && !("createdAt" in p));
  ok("★업체명은 바꾸지 않는다 (대표 이름 그대로)", !("name" in p));
}

/* ───────────────────────────────────────────────────────────
 * ⑤ 대응표에 남는 내용 (§74~§82)
 * ───────────────────────────────────────────────────────── */
{
  const r = M.mergeRecord({
    sub: { id: "S", name: "나", bizNo: "999" },
    primary: { id: "P", name: "가" },
    reason: "사업자등록번호 같음",
    caller: { username: "baek", role: "admin" },
    atText: "2026-12-22 10:00",
    status: "완료",
    moved: { 제안서: 3, 인보이스: 1 },
    linkBefore: { active: true, mfgClientId: "C1" },
  });
  const 있어야 = ["subId", "subName", "subBizNo", "primaryId", "primaryName", "reason", "by", "at", "status", "moved", "linkBefore"];
  ok("★병합 전후 정보를 모두 남긴다", 있어야.every((k) => k in r));
  ok("★처리자와 처리일시를 남긴다", r.by === "baek" && r.at === "2026-12-22 10:00");
  ok("★이전한 자료 종류와 건수를 남긴다", r.moved.제안서 === 3 && r.moved.인보이스 === 1);
  ok("★바꾸기 전 파트너센터 연결을 남긴다", r.linkBefore.mfgClientId === "C1");
  ok("상태를 적지 않으면 '진행중' 이다 (완료로 앞서가지 않는다)",
    M.mergeRecord({ sub: {}, primary: {} }).status === "진행중");
}

/* ───────────────────────────────────────────────────────────
 * ⑤-2 업체 문서 안의 옛 내부 번호 — 문서 번호로 바로잡고, 근거로 남긴다
 *      (2026-12-22 운영 확인: 업체 271개 전부가 문서 번호와 다른 id 칸을 갖고 있었다)
 * ───────────────────────────────────────────────────────── */
{
  const 벗은창구 = 주석뺀(창구);
  ok("★★읽어 온 업체의 번호를 문서 번호로 바로잡는다", /번호고정\(/.test(벗은창구));
  ok("★★문서 번호로 **무조건** 바꾼다 (문서 안의 옛 번호를 그대로 두지 않는다)",
    /doc\.id = String\(id\);/.test(벗은창구) && !/doc\.id = doc\.id/.test(벗은창구));
  ok("★★대표와 보조 **둘 다** 바로잡는다", (벗은창구.match(/번호고정\(/g) || []).length >= 3);
  const r = M.mergeRecord({ sub: { id: "DOC1", name: "나", legacyId: "1785754837963.8948" }, primary: { id: "P" } });
  ok("★대응표에 문서 번호를 적는다", r.subId === "DOC1");
  ok("★옛 내부 번호도 근거로 남긴다", r.subLegacyId === "1785754837963.8948");
  ok("옛 번호가 없으면 빈 채로 둔다 (없는 값을 지어내지 않는다)",
    M.mergeRecord({ sub: { id: "DOC1" }, primary: { id: "P" } }).subLegacyId === "");
}

/* ───────────────────────────────────────────────────────────
 * ⑥ 창구 — 서버에서 권한을 확인하고, 순서를 지킨다
 * ───────────────────────────────────────────────────────── */
{
  const 벗은창구 = 주석뺀(창구);
  ok("★관리자만 병합할 수 있다 (서버에서 확인)",
    /caller\.role\s*!==\s*"admin"/.test(벗은창구) && /403/.test(벗은창구));
  ok("★직원 토큰을 서버에서 확인한다", /callerOf\(/.test(벗은창구));
  ok("★확인하기(preview)에서는 아무것도 적지 않는다",
    /preview/.test(벗은창구) && /return[\s\S]{0,400}preview/.test(벗은창구));
  ok("★보조 업체를 지우지 않는다 (목록에서만 감춘다)",
    !/fsDelete|\.delete\(\)|remove\(CLIENTS/.test(벗은창구)
    && /fsdb\.patch\(CLIENTS, subId, \{ mergedInto: primaryId/.test(벗은창구));
  ok("★대응표를 먼저 '진행중' 으로 적고 시작한다", /진행중/.test(벗은창구));
  ok("★다 옮긴 뒤에 '완료' 로 바꾼다", /완료/.test(벗은창구));
  ok("★옮긴 건수를 세어서 남긴다", /moved/.test(벗은창구));
  ok("★업체명과 고객사 ID 를 둘 다 옮긴다",
    /clientName/.test(벗은창구) && /clientId/.test(벗은창구));
  ok("★감사 기록을 남긴다", /deps\.log\(\{\s*kind:\s*"client-merge"/.test(벗은창구));
}

/* ───────────────────────────────────────────────────────────
 * ⑥-2 되돌리기 — 대응표만으로는 되돌아가지 않는다. 바꾼 문서를 제자리로.
 * ───────────────────────────────────────────────────────── */
{
  const 벗은창구 = 주석뺀(창구);

  ok("★★바꾸기 전 값을 한 건씩 적어 둔다 (건수만으로는 못 되돌린다)",
    /\n\s*before\.push\(\{/.test(벗은창구) && !/if \([^)]*\)\s*before\.push\(/.test(벗은창구)
    && /전이름:/.test(벗은창구) && /전번호:/.test(벗은창구));
  ok("★고객사 번호가 **없던** 문서와 보조 업체였던 문서를 구분해 적는다",
    /row\.clientId === undefined \? null/.test(벗은창구));
  ok("★대응표 기록에 되돌리기 목록이 함께 들어간다",
    (벗은창구.match(/before/g) || []).length >= 6);
  const r = M.mergeRecord({ sub: { id: "S" }, primary: { id: "P" },
    before: [{ 모음: "proposals", 문서: "d1", 전이름: "나", 전번호: "S" }] });
  ok("★기록 모양에 되돌리기 목록이 있다", Array.isArray(r.before) && r.before.length === 1);
  ok("★목록이 없으면 빈 배열 (없는 값을 지어내지 않는다)",
    Array.isArray(M.mergeRecord({ sub: {}, primary: {} }).before));

  ok("★★되돌리기도 관리자만 — 같은 창구의 권한 검사를 지난다",
    벗은창구.indexOf('caller.role !== "admin"') < 벗은창구.indexOf("body.undo === true"));
  ok("★★병합 뒤에 바뀐 문서는 건드리지 않는다 (나중 작업을 지우지 않는다)",
    /지금번호 !== 대표 \|\| 지금이름 !== 대표이름/.test(벗은창구) && /건너뜀/.test(벗은창구));
  ok("★★못 읽은 문서는 되돌렸다고 세지 않는다", /못읽음/.test(벗은창구));
  ok("★확인하기(preview)로 먼저 몇 건이 되돌아가는지 본다",
    /if \(preview\) \{[\s\S]{0,400}되돌릴건수/.test(벗은창구));
  ok("★보조 업체를 목록에 다시 올린다", /mergedInto: ""/.test(벗은창구));
  ok("★대응표는 지우지 않고 '되돌림' 으로 남긴다",
    /status: "되돌림"/.test(벗은창구) && !/remove\(MERGES_COLLECTION|delete\(MERGES_COLLECTION/.test(벗은창구));
  ok("★되돌린 사람과 시각을 남긴다", /undoneBy/.test(벗은창구) && /undoneAt/.test(벗은창구));
  ok("★과거 번호 연결은 되돌리기 대상이 아니다", /과거번호연결/.test(벗은창구));
  ok("★감사 기록을 남긴다", /kind: "client-merge-undo"/.test(벗은창구));
  ok("★★충돌이 남으면 되돌리기 완료로 처리하지 않는다",
    /const 남은충돌 = plan\.건너뜀 \+ plan\.못읽음;/.test(벗은창구)
    && /if \(남은충돌 > 0\)/.test(벗은창구) && /status: "되돌리는중"/.test(벗은창구));
  ok("★★충돌이 남으면 보조 업체의 병합 표시도 풀지 않는다 (상태가 어긋나지 않게)",
    벗은창구.indexOf("남은충돌 > 0") < 벗은창구.indexOf('mergedInto: ""'));
  ok("★★업체 표시를 풀지 못하면 완료로 보고하지 않는다",
    /업체 표시를 풀지 못했습니다/.test(벗은창구));

  ok("★★되돌릴 때도 발송본·공개 기록에 손대지 않는다",
    !/doc_versions|portal_publishes/.test(벗은창구));
}

/* ───────────────────────────────────────────────────────────
 * ⑦ 발송본은 건드리지 않는다 (§108~§114)
 * ───────────────────────────────────────────────────────── */
{
  const 벗은창구 = 주석뺀(창구);
  ok("★★발송본(doc_versions)을 고치지 않는다", !/doc_versions/.test(벗은창구));
  ok("★★PDF 원본·지문을 건드리지 않는다",
    !/sha256|sentPdf|pdfPath/i.test(벗은창구));
  ok("★★발송일·발송 이력을 건드리지 않는다", !/sentAt/.test(벗은창구));
  ok("★★공개 기록(portal_publishes)을 건드리지 않는다", !/portal_publishes/.test(벗은창구));
  ok("★★제안서 전체를 일괄 변경하지 않는다 (업체별로만 옮긴다)",
    !/\.get\(\)[\s\S]{0,120}forEach[\s\S]{0,200}update/.test(벗은창구));
  ok("★★업체명으로 고객사 ID 를 자동 지정하지 않는다",
    !/clientId\s*[:=]\s*[^;]{0,40}clientName/.test(벗은창구));
}

/* ───────────────────────────────────────────────────────────
 * ⑧ 화면 — 기존 절차 그대로, 관리자만
 * ───────────────────────────────────────────────────────── */
{
  ok("★옛 병합 함수(업체를 지우던 코드)를 없앴다",
    !/function\s+mergeClients\b/.test(화면) && !/onMergeClients/.test(화면));
  ok("★새 병합 창을 쓴다", /ClientMergeModal/.test(화면));
  ok("★관리자에게만 병합을 보여 준다", /isAdmin[\s\S]{0,600}ClientMergeModal|ClientMergeModal[\s\S]{0,600}isAdmin/.test(화면));
  ok("★서버 창구로만 병합한다", /callClientMerge\(/.test(화면));
  ok("★확인하기 단계를 거친다 (건수·충돌을 보고 실행)", /preview/.test(화면));
  ok("★병합된 보조 업체는 목록에서 빠진다", /mergedInto/.test(화면));
  ok("★신규 업체 선택 목록에서도 빠진다",
    /ClientNameInput[\s\S]{0,200}mergedInto/.test(화면));
}

/* ───────────────────────────────────────────────────────────
 * ⑧-2 과거 고객사 번호 연결 창구 (2026-12-22 복구 준비 3항)
 *      업체 문서가 없는 과거 임시 번호를 **대응표 한 줄**로 잇는다.
 *      자료는 옮기지 않고, 발송본도 공개도 건드리지 않는다.
 * ───────────────────────────────────────────────────────── */
{
  const 연결 = 주석뺀(read("api/client-alias.js"));

  ok("★★관리자만 할 수 있다 (서버에서 확인)",
    /caller\.role\s*!==\s*"admin"/.test(연결) && /403/.test(연결));
  ok("★직원 토큰을 서버에서 확인한다", /callerOf\(/.test(연결) && /401/.test(연결));
  ok("★근거 없이는 적지 않는다", /reason\.length < 2/.test(연결));

  ok("★★★서버가 직접 근거를 본다 — 업체 기록의 옛 내부 번호와 같아야 한다",
    /문서속번호 === legacyId/.test(연결) && /근거일치/.test(연결));
  ok("★★★관리자가 적어 넣은 번호를 그대로 믿지 않는다",
    /그 업체의 기록에서 이 과거 번호를 찾지 못했습니다/.test(연결));
  ok("★★업체명으로는 잇지 않는다", !/clientName ===|name ===/.test(연결));
  ok("★근거 확인 결과를 확인하기 화면에 보여 준다", /근거: 근거일치/.test(연결));

  ok("★★지금 쓰이는 업체 번호는 잇지 못한다 (멀쩡한 제안서의 주인이 바뀌면 안 된다)",
    /지금 쓰이는 업체 번호/.test(연결));
  ok("★★이미 이어진 번호를 다시 잇지 않는다 (중복)", /이미 같은 업체로 이어져 있습니다/.test(연결));
  ok("★★한 번호를 두 업체로 잇지 않는다 (충돌)",
    /reasons\.push\("그 번호는 이미 다른 업체로 이어져 있습니다\."\)/.test(연결));
  ok("★★서로 맞물려 도는 연결을 막는다", /맞물려 돌아가는 연결/.test(연결));
  ok("★이을 업체가 없거나 병합된 업체면 막는다",
    /이을 업체를 찾지 못했습니다/.test(연결) && /mergedInto/.test(연결));
  ok("★못 읽으면 적지 않는다 (모르면 멈춘다)", (연결.match(/503/g) || []).length >= 3);
  ok("★하나라도 걸리면 적지 않는다", /if \(!check\.ok\) return send\(res, 409/.test(연결));

  ok("★확인하기(preview)는 아무것도 적지 않는다",
    /if \(preview\) return send\(res, 200[\s\S]{0,80}\}\);/.test(연결));
  ok("★적기 전에 영향 범위를 보여 준다 (발송본·제안서 건수, 지금 공개 중인 수)",
    /발송본:/.test(연결) && /제안서:/.test(연결) && /지금공개중/.test(연결));

  ok("★★발송본을 고치지 않는다", !/patch\(VERSIONS|update\(VERSIONS/.test(연결));
  ok("★★공개 기록을 고치지 않는다", !/patch\(PUBLISHES|update\(PUBLISHES/.test(연결));
  ok("★★제안서를 고치지 않는다", !/patch\(PROPOSALS|update\(PROPOSALS/.test(연결));
  ok("★★업체 문서를 고치지 않는다", !/patch\(CLIENTS|update\(CLIENTS/.test(연결));
  ok("★★PDF·지문·발송일에 손대지 않는다", !/sha256|sentPdf|sentAt/i.test(연결));
  ok("★★적는 곳은 대응표 한 곳뿐이다",
    (연결.match(/fsdb\.(patch|create|set)\(/g) || []).length === 1
    && /fsdb\.patch\(MERGES_COLLECTION/.test(연결));
  ok("★이어도 자동 공개되지 않는다", /공개변화없음: true/.test(연결));
  ok("★업체 병합과 구분해서 남긴다", /과거번호연결/.test(연결));
  ok("★감사 기록을 남긴다", /kind: "client-alias"/.test(연결));
  ok("★★숫자로 저장된 번호도 함께 찾는다 (표현 차이로 영향 자료를 빠뜨리지 않는다)",
    /Number\(legacyId\)/.test(연결) && /async function 둘다\(/.test(연결)
    && /if \(숫자번호 === null\) return a;/.test(연결)
    && /findAllBy\(모음, 칸, 숫자번호, 200\)/.test(연결));
  ok("★★한쪽이라도 못 읽으면 세지 못한 것으로 본다",
    /if \(b === undefined\) return undefined;/.test(연결));

  /* 대응표에 적히는 모양 — 중계 API 가 그대로 읽어 쓸 수 있어야 한다 */
  const r = M.mergeRecord({ sub: { id: "1785754837963.8948", name: "(과거 번호)" },
    primary: { id: "DOC1", name: "주식회사 루엠" }, reason: "내부 번호 일치",
    caller: { username: "baek" }, atText: "2026-12-22 10:00", status: "완료" });
  ok("★대응표 줄이 '완료' 라야 소유 해석에 쓰인다", r.status === "완료");
  ok("★과거 번호가 줄의 번호(subId)로 들어간다", r.subId === "1785754837963.8948");
  ok("★이을 업체가 대표(primaryId)로 들어간다", r.primaryId === "DOC1");
  ok("★근거·처리자·일시가 남는다", r.reason === "내부 번호 일치" && r.by === "baek" && r.at === "2026-12-22 10:00");
}

/* ───────────────────────────────────────────────────────────
 * ⑧-3 브라우저 — 저장되는 고객사 번호는 **언제나 문서 번호**
 *      (운영 확인: 업체 271개 전부가 문서 안에 숫자 id 칸을 갖고 있고,
 *       읽어 올 때 그 칸이 .id 를 덮어쓴다)
 * ───────────────────────────────────────────────────────── */
{
  ok("★★문서 번호를 덮어쓸 수 없는 칸(_docId)으로 함께 싣는다",
    /_docId: id/.test(화면) && (화면.match(/fsShape\(collectionName, id,/g) || []).length >= 4);
  ok("★★업체·공장·제품은 문서 번호가 곧 번호다 (옛 숫자 id 가 덮어쓰지 못한다)",
    /const FS_DOCID_WINS = \["clients", "factories", "products"\]/.test(화면)
    && /Object\.assign\(\{\}, data, \{ id: id, _docId: id, legacyId: 옛번호 \}\)/.test(화면));
  ok("★★옛 숫자 번호는 지우지 않고 legacyId 로 남긴다", /legacyId: 옛번호/.test(화면));
  ok("★★진짜 번호를 고르는 공통 함수가 있다", /function clientDocId\(c\)/.test(화면));
  ok("★★_docId 가 먼저다 (문서 안의 옛 숫자 id 보다)",
    /const d = c\._docId;[\s\S]{0,160}return typeof c\.id === "string"/.test(화면));
  ok("★★숫자 id 는 번호로 쓰지 않는다 (글자가 아니면 빈 값)",
    /return typeof c\.id === "string" \? c\.id\.trim\(\) : "";/.test(화면));

  ok("★★제안서에 넣는 고객사 번호는 문서 번호다",
    /clientId: clientDocId\(c\), \/\/ 고객 관리 이력 연동/.test(화면)
    && !/clientId: c\.id,/.test(화면));
  ok("★★발송본 확정 검사도 같은 기준으로 업체를 찾는다",
    /const found = list\.find\(\(c\) => clientDocId\(c\) === id\);/.test(화면));
  ok("★★병합 창이 서버에 보내는 번호도 문서 번호다",
    /map\(\(c\) => clientDocId\(c\)\)/.test(화면) && /setPrimaryId\(clientDocId\(c\)\)/.test(화면));
  ok("★임시 번호 차단은 그대로 둔다 (이중 안전장치)", /function isTempClientId\(/.test(화면));

  /* 저장 경로 — 2026-12-22 지시서 3·4·5항 */
  ok("★★저장 전에 진짜 문서인지 확인한다 (숫자 차단을 없애는 대신)",
    /async function fsAssertDoc\(/.test(화면)
    && /await fsAssertDoc\(collectionName, id\);/.test(화면)
    && /if \(FS_DOCID_WINS\.indexOf\(collectionName\) < 0\) return;/.test(화면)
    && /있음 = !!\(await fsRestGet\(collectionName, 번호\)\)/.test(화면));
  ok("★★수정과 삭제 모두 확인을 지난다",
    (화면.match(/await fsAssertDoc\(collectionName, id\);/g) || []).length === 2);
  ok("★★못 읽으면 없다고 단정하지 않는다 (저장 실패로 알린다)",
    /저장 전 확인에 실패했습니다/.test(화면));
  ok("★★옛 임시 번호로는 저장하지 않는다", /옛 임시 번호로는 저장하지 않습니다/.test(화면));
  ok("★★업체 수정은 저장이 끝난 뒤에 화면을 바꾼다 (저장 안 된 값을 저장된 것처럼 보이지 않게)",
    /await fsUpdate\(COLLECTIONS\.clients, id, 나머지\);[\s\S]{0,600}setClientsList\(\(prev\) => prev\.map/.test(화면));
  ok("★★저장 실패는 이유를 알리고 멈춘다",
    /setToast\("⚠️ 저장하지 못했습니다: " \+ \(\(e && e\.message\)[^\n]*\n\s*return;/.test(화면));
  ok("★★연결된 자료가 있으면 업체를 지우지 않는다",
    /const 걸림 = clientDeleteBlockers\(c\);/.test(화면)
    && /if \(걸림\.length > 0\) \{/.test(화면)
    && /센다\(proposalList, "제안서"\)/.test(화면));
  ok("★★병합·과거 번호 근거가 있는 업체도 막는다",
    /다른 업체로 병합된 업체/.test(화면) && /과거 번호 대응 근거가 있는 업체/.test(화면));
  ok("★★파트너센터에 연결된 업체도 막는다", /파트너센터에 연결된 업체/.test(화면));
  ok("★★확인하지 못하면 지우지 않는다", /를 확인하지 못했습니다/.test(화면));
  ok("★중복 업체는 삭제가 아니라 병합으로 안내한다", /\[선택 업체 병합\]/.test(화면));
  ok("★★실제로 지워진 것만 화면에서 뺀다", /지움\.length\) setClientsList/.test(화면));
  ok("★★공장도 쓰고 있는 제품이 있으면 지우지 않는다",
    /const 걸림 = factoryDeleteBlockers\(f\);/.test(화면) && /이 공장을 쓰는 제품/.test(화면));
  ok("★★제품도 들어간 제안서가 있으면 지우지 않는다",
    /const 걸림 = productDeleteBlockers\(p\);/.test(화면) && /이 제품이 들어간 제안서/.test(화면));
  ok("★★공장·제품도 목록을 확인하지 못하면 지우지 않는다",
    /제품 목록을 확인하지 못했습니다/.test(화면) && /제안서 목록을 확인하지 못했습니다/.test(화면));
  ok("★★공장·제품도 지워진 뒤에 화면에서 뺀다",
    /callRecordDelete\("factory", f\.id[\s\S]{0,400}setFactoriesList\(\(prev\) => prev\.filter/.test(화면)
    && /callRecordDelete\("product", p\.id[\s\S]{0,400}setProductsList\(\(prev\) => prev\.filter/.test(화면));

  /* 삭제 보안 강화 — 2026-12-22 지시서 6항 */
  ok("★★★브라우저가 업체·공장·제품을 직접 지우지 않는다 (서버 창구로만)",
    !/fsDelete\(COLLECTIONS\.clients/.test(화면)
    && !/fsDelete\(COLLECTIONS\.factories, f\.id\)/.test(화면)
    && !/fsDelete\(COLLECTIONS\.products, p\.id\)/.test(화면)
    && /async function callRecordDelete\(/.test(화면));
  ok("★서버가 막으면 그 사유를 그대로 보여 준다", /r\.check\.reasons/.test(화면));
  ok("★서버가 막으면 화면에서 빼지 않는다", /if \(!r \|\| r\.ok !== true\)/.test(화면));
  ok("★★업체 삭제도 서버 창구를 부른다",
    /const r = await callRecordDelete\("client", id, "업체관리에서 삭제"\);/.test(화면));

  const 삭제창구 = 주석뺀(read("api/record-delete.js"));
  ok("★★삭제 창구는 관리자만", /caller\.role !== "admin"/.test(삭제창구) && /403/.test(삭제창구));
  ok("★★참조를 확인하지 못하면 지우지 않는다",
    /확인하지 못했습니다\. 확인 전에는 지우지 않습니다/.test(삭제창구)
    && /if \(rows === undefined\) return undefined;/.test(삭제창구));
  ok("★★업체는 이름과 번호 둘 다로 참조를 본다",
    /PROPOSALS, "clientName", 이름/.test(삭제창구) && /PROPOSALS, "clientId", id/.test(삭제창구));
  ok("★★숫자로 저장된 번호도 본다", /countBoth/.test(삭제창구) && /Number\(값\)/.test(삭제창구));
  ok("★★인보이스·샘플도 본다",
    /INVOICES, "clientName"/.test(삭제창구) && /SAMPLES, "clientName"/.test(삭제창구));
  ok("★★병합 이력·과거 번호 근거가 있으면 지우지 않는다",
    /더하기\("이 업체로 병합된 이력", 병합된것/.test(삭제창구)
    && /이 업체의 병합·과거 번호 기록이 있습니다/.test(삭제창구)
    && /legacyId/.test(삭제창구) && /mergedInto/.test(삭제창구));
  ok("★★파트너센터에 연결된 업체는 지우지 않는다",
    /LINKS_COLLECTION/.test(삭제창구) && /파트너센터에 연결된 업체입니다/.test(삭제창구));
  ok("★★공장은 쓰는 제품, 제품은 연결된 제안서를 본다",
    /PRODUCTS, "factory", 이름/.test(삭제창구) && /proposalIds/.test(삭제창구));
  ok("★★하나라도 걸리면 지우지 않는다", /if \(!check\.ok\) return send\(res, 409/.test(삭제창구));
  ok("★확인하기(preview)는 지우지 않는다", /if \(preview\) return send\(res, 200/.test(삭제창구));
  ok("★옛 임시 번호로는 지우지 않는다", /옛 임시 번호로는 지우지 않습니다/.test(삭제창구));
  ok("★없는 문서를 지웠다고 하지 않는다", /이미 지워졌거나 찾을 수 없는 자료입니다/.test(삭제창구));
  ok("★★발송본·PDF·공개 기록은 건드리지 않는다",
    !/doc_versions|portal_publishes|sha256|sentPdf/i.test(삭제창구));
  ok("★감사 기록을 남긴다", /kind: "record-delete"/.test(삭제창구));

  const 규칙 = read("test-auth/rules/final.rules");
  ok("★★규칙에서 업체·공장·제품 삭제를 막는다",
    (규칙.match(/allow delete: if false;/g) || []).length >= 3);
  /* 업체는 상호(name)를 바꿀 때만 새 프로그램을 요구한다 (2026-12-22 저장 안정성 지시서 1항).
     그 밖의 칸과 공장·제품의 등록·수정은 전과 같이 직원이 그대로 한다. */
  ok("★★등록·수정은 직원이 그대로 할 수 있다",
    (규칙.match(/allow read, create, update: if isStaff\(\);/g) || []).length >= 2
    && /match \/clients\/\{doc=\*\*\} \{[\s\S]{0,400}allow create: if isStaff\(\) && clientCreateOk\(\);/.test(규칙)
    && /match \/clients\/\{doc=\*\*\} \{[\s\S]{0,600}allow update: if isStaff\(\)/.test(규칙));
  ok("★★포괄 규칙이 그 셋을 다시 열지 않는다",
    /col != 'clients'/.test(규칙) && /col != 'factories'/.test(규칙) && /col != 'products'/.test(규칙));
}

/* ───────────────────────────────────────────────────────────
 * ⑨ 보안 규칙 — 브라우저가 대응표를 적을 수 없다 (§94)
 * ───────────────────────────────────────────────────────── */
{
  const rules = read("test-auth/rules/final.rules");
  const 블록 = (rules.match(/match \/client_merges\/\{[\s\S]*?\n    \}/) || [""])[0];
  ok("★대응표 규칙이 있다", 블록.length > 0);
  ok("★★브라우저는 대응표에 쓸 수 없다", /allow write: if false/.test(블록));
  ok("직원은 읽을 수 있다 (화면에 병합 이력을 보여 주려고)", /allow read: if isStaff\(\)/.test(블록));
}

/* ─────────────────────────────────────────────────────────── */
if (fails.length) {
  console.log("\n업체 병합 정상화 — 통과 " + pass + "건 / 실패 " + fails.length + "건");
  for (const f of fails) console.log("  실패: " + f);
  process.exitCode = 1;
} else {
  console.log("업체 병합 정상화 — 통과 " + pass + "건 / 실패 0건");
}
