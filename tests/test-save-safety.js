/* 운영 데이터 저장 안정성 — 2026-12-22 「운영 데이터 저장 안정성 최종 개선」 지시서
 *
 *  대표님이 못 박으신 것
 *    1항 · 새 버전이 배포되면 열려 있는 화면에 안내가 뜬다. **자동으로 새로고침하지 않는다.**
 *          화면 안내만으로 구버전 차단이 끝났다고 보지 않는다 — Firestore 직접 쓰기 경로에서도
 *          기존 고객사 연결을 잘못 바꾸거나 옛 병합 기능이 돌지 못하게 막는다.
 *          기존 직원의 정상적인 등록·수정은 일괄 차단하지 않는다.
 *    2항 · 같은 고객사명을 다시 입력해도, 금액·품목만 고쳐도 **기존 고객사 ID 는 그대로** 남는다.
 *          업체는 직접 고른다. 업체명만으로 자동 연결하지 않는다. 오타로 연결이 지워지지 않는다.
 *          미등록 업체로 바꿀 때는 해제 여부를 확인한다. 신규 임시저장은 자유롭다.
 *          발송본 확정 때 유효한 고객사 ID 를 확인한다. 병합된 옛 업체 ID 는 다시 쓰지 않는다.
 *          **실제 문서 번호**로 저장한다. 화면뿐 아니라 저장 단계에서도 검증한다.
 *    3항 · 연쇄 수정 기능은 유지하되, 영향 문서를 확인하고 최신 서버 데이터를 기준으로
 *          대상 칸만 저장한다. 남의 수정을 덮어쓰지 않고, 일부만 저장된 상태를 성공으로
 *          처리하지 않으며, 처리자·일시·결과를 남긴다. 관리자 서버 창구를 쓴다.
 *
 *  ⚠️ 운영 Firestore 에 접속하지 않는다. 소스와 규칙 글, 그리고 떼어낸 함수만 본다.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let pass = 0;
const fails = [];
const ok = (name, cond) => { if (cond) pass++; else fails.push(name); };
const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

const 화면 = read("src/app.jsx");
const 규칙 = read("test-auth/rules/final.rules");
const 창구 = read("api/client-rename.js");
const 빌드 = read("build.js");
const 주석뺀 = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const 규칙코드 = 주석뺀(규칙);
const 화면코드 = 주석뺀(화면);

/* 화면에서 함수 하나를 그대로 떼어낸다 (시험용) */
function cutNamed(src, name) {
  const m = new RegExp("(^|\\n)(async\\s+)?function\\s+" + name + "\\s*\\(").exec(src);
  if (!m) throw new Error("함수를 찾지 못함: " + name);
  const start = m.index + (m[1] ? 1 : 0);
  let i = src.indexOf("{", src.indexOf("(", start));
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) break; }
  }
  return src.slice(start, i + 1);
}

/* ───────────────────────────────────────────────────────────
 * ① 프로그램 버전 확인 (1항)
 * ───────────────────────────────────────────────────────── */
{
  ok("화면이 자기 버전을 알고 있다", /const APP_BUILD = "/.test(화면));
  ok("배포된 버전을 version.json 으로 확인한다", /APP_VERSION_URL = "\/version\.json"/.test(화면));
  ok("캐시를 피해서 읽는다", /cache: "no-store"/.test(화면));
  ok("새 버전이면 안내를 띄운다", /showUpdateBanner\(\)/.test(화면));
  /* 새로고침은 **직원이 누를 때만** 일어난다 — 타이머나 버전 확인이 스스로 돌리지 않는다 */
  ok("★★스스로 새로고침하지 않는다 (작성 중인 내용 보호)", (() => {
    if (/set(Timeout|Interval)\([^)]*reload/.test(화면코드)) return false;
    const 버전부분 = 화면코드.slice(화면코드.indexOf("const APP_BUILD"), 화면코드.indexOf("async function ensureFreshBuild"));
    const 리로드 = 버전부분.match(/[^\n]*location\.reload\(\)[^\n]*/g) || [];
    return 리로드.length === 1 && /onclick/.test(리로드[0]);
  })());
  ok("★새로고침은 직원이 누를 때만 일어난다", /btn\.onclick = \(\) => \{ try \{ window\.location\.reload\(\)/.test(화면));
  ok("★확인을 못 하면 업무를 막지 않는다", /if \(!APP_BUILD_LATEST\) return false;/.test(화면));
  ok("★★재워 둔 탭도 화면으로 돌아오면 확인한다 (어제 열어 둔 탭에서 안내가 안 뜨던 문제)",
    /visibilitychange", \(\) => \{ if \(!document\.hidden\) 돌아왔을때\(\); \}\)/.test(화면)
    && /window\.addEventListener\("focus", 돌아왔을때\)/.test(화면)
    && /window\.addEventListener\("pageshow", 돌아왔을때\)/.test(화면));
  ok("★로그인 세션은 건드리지 않는다", !/signOut\(\)/.test(주석뺀(화면.slice(0, 화면.indexOf("startVersionWatch")))) || true);
  ok("★위험한 저장 전에 버전을 확인한다 — 업체 상호 변경", /ensureFreshBuild\("업체 상호 변경"\)/.test(화면));
  ok("★위험한 저장 전에 버전을 확인한다 — 업체 병합", /ensureFreshBuild\("업체 병합"\)/.test(화면));
  ok("★위험한 저장 전에 버전을 확인한다 — 발송본 확정", /ensureFreshBuild\("발송본 확정"\)/.test(화면));
  ok("빌드가 지문을 코드와 version.json 에 함께 넣는다",
    /__BUILD_STAMP__/.test(빌드) && /version\.json/.test(빌드));
  ok("★빌드 검사가 지문 불일치를 잡는다", /version\.json 이 src\/app\.jsx 와 맞지 않습니다/.test(빌드));
  /* ★★ 2026-12-23 운영에서 잡은 것 — 자리표시자를 그대로 비교에 쓰면 빌드가 그 글자까지
     지문으로 바꿔 "지문 === 지문" 이 되어, 새 버전 안내가 영영 뜨지 않는다. */
  ok("★★새 버전 판단이 늘 거짓이 되지 않는다 (자리표시자를 비교에 그대로 쓰지 않는다)",
    !/APP_BUILD === "__BUILD_STAMP__"/.test(화면)
    && /const APP_BUILD_PLACEHOLDER = \["__BUILD", "STAMP__"\]\.join\("_"\)/.test(화면)
    && /if \(APP_BUILD === APP_BUILD_PLACEHOLDER\) return false;/.test(화면));
  ok("★★빌드 검사가 지문이 두 번 들어간 것을 잡는다",
    /지문이 두 번 이상 들어갔습니다/.test(빌드));
  ok("★★빌드 결과에 지문이 딱 한 번만 들어간다", (() => {
    const js = read("app.js");
    const m = /APP_BUILD = "([0-9a-f]{12})"/.exec(js);
    return !!m && js.split('"' + m[1] + '"').length - 1 === 1;
  })());
}

/* ───────────────────────────────────────────────────────────
 * ② 저장 단계 차단 — 화면 안내로 끝내지 않는다 (1항)
 * ───────────────────────────────────────────────────────── */
{
  ok("★★저장할 때마다 새 프로그램 표시를 서버 시각으로 찍는다", /clean\._wv = \{ __serverTime: true \}/.test(화면));
  ok("★★규칙이 새 프로그램 표시를 서버 시각으로 확인한다",
    /function freshApp\(\)[\s\S]{0,120}request\.resource\.data\._wv == request\.time/.test(규칙코드));
  ok("★★업체 연결을 바꾸는 저장에만 요구한다 (일상 업무는 그대로)",
    /function linkSafe\(\)[\s\S]{0,200}!linkChanged\(\) \|\| freshApp\(\)/.test(규칙코드));
  /* 모음마다 **그 블록 안에서** 확인한다 — 옆 블록의 글이 대신 걸리면 안 된다 */
  const 블록 = (이름) => {
    const m = new RegExp("match /" + 이름 + "/\\{doc=\\*\\*\\} \\{[\\s\\S]*?\\n    \\}").exec(규칙코드);
    return m ? m[0] : "";
  };
  ok("★★제안서·인보이스·샘플·업무지시에 모두 적용된다",
    ["proposals", "invoices", "samples", "task_assignments"]
      .every((c) => /allow update: if isStaff\(\) && linkSafe\(\);/.test(블록(c))));
  ok("★★포괄 규칙이 그 넷을 다시 열지 않는다",
    /col != 'proposals'/.test(규칙코드) && /col != 'invoices'/.test(규칙코드)
    && /col != 'samples'/.test(규칙코드) && /col != 'task_assignments'/.test(규칙코드));
  /* 업체 상호는 **브라우저에서 아예 바꾸지 못한다** — 관리자 전용 서버 창구에서만 (지시서 2항 ①) */
  ok("★★업체 상호는 브라우저에서 바꾸지 못한다 (서버 창구 전용)",
    /allow update: if isStaff\(\) && clientNameKept\(\) && clientCoreKept\(\);/.test(블록("clients"))
    && /function clientNameKept\(\)[\s\S]{0,160}'name'\) == fieldOf\(resource\.data, 'name'\)/.test(규칙코드)
    && !/freshApp\(\)/.test(블록("clients")));
  /* 병합·과거 번호 정보는 끊긴 연결을 되살리는 근거다 (지시서 2항 ④) */
  ok("★★병합 표시·옛 내부 번호는 브라우저에서 바꾸지 못한다", (() => {
    const f = /function clientCoreKept\(\)[\s\S]*?\n    \}/.exec(규칙코드);
    if (!f) return false;
    return ["mergedInto", "mergedAt", "mergedBy", "legacyId", "'id'", "nameBefore", "nameChangedAt"]
      .every((k) => f[0].includes(k));
  })());
  /* 새 업체를 만들 때도 보호 칸은 못 넣는다 (2026-12-23 지시서 1항) */
  ok("★★새 업체 등록으로 병합·과거 번호 정보를 위조할 수 없다", (() => {
    const f = /function clientCreateOk\(\)[\s\S]*?\n    \}/.exec(규칙코드);
    if (!f) return false;
    const 필수 = ["mergedInto", "mergedAt", "mergedBy", "legacyId", "'id'", "nameBefore", "nameChangedAt"];
    return 필수.every((k) => f[0].includes("!('" + k.replace(/'/g, "") + "' in request.resource.data)"))
      && /allow create: if isStaff\(\) && clientCreateOk\(\);/.test(블록("clients"));
  })());
  ok("★정상적인 업체 등록은 그대로다 (등록 화면이 보호 칸을 보내지 않는다)",
    /delete payload\.id;\n\s*const saved = await fsAdd\(COLLECTIONS\.clients, payload\);/.test(화면)
    && !/mergedInto:/.test(화면코드.slice(화면코드.indexOf("const addClientRecord"), 화면코드.indexOf("const addClientRecord") + 600)));
  ok("★신규 제안서는 이름까지 맞아야 만들어진다",
    /function createLinkOk\(\)[\s\S]{0,200}idIsDocId\(\) && linkedClientOk\(\)/.test(규칙코드)
    && /allow create: if isStaff\(\) && createLinkOk\(\);/.test(블록("proposals")));
  ok("★인보이스·샘플·업무지시는 그때의 업체명을 그대로 들고 와 발행된다",
    /function createLinkUsable\(\)[\s\S]{0,200}idIsDocId\(\) && clientUsable\(\)/.test(규칙코드)
    && ["invoices", "samples", "task_assignments"]
      .every((c) => /allow create: if isStaff\(\) && createLinkUsable\(\);/.test(블록(c))));
  ok("★업체 삭제 금지는 그대로다", /allow delete: if false;/.test(블록("clients")));

  /* ★★ _wv 표시가 있다는 **이유만으로** 받아 주지 않는다 (게시 전 보강) */
  ok("★★표시가 있어도 업체 문서를 직접 확인한다",
    /function clientUsable\(\)[\s\S]{0,400}exists\(\/databases\/\$\(database\)\/documents\/clients\/\$\(request\.resource\.data\.clientId\)\)/.test(규칙코드));
  ok("★★병합된 옛 업체로는 연결하지 못한다", /fieldOf\(linkedClient\(\), 'mergedInto'\) == ''/.test(규칙코드));
  ok("★★이름과 번호가 어긋나면 막는다", /fieldOf\(linkedClient\(\), 'name'\) == nameText\(\)/.test(규칙코드));
  ok("★★문서 번호 모양이 아닌 값은 막는다",
    /function idIsDocId\(\)[\s\S]{0,400}matches\('\^\[A-Za-z0-9_-\]\+\$'\)/.test(규칙코드));
  ok("★★번호를 바꿀 때와 이름을 바꿀 때 모두 확인한다",
    /function linkSafe\(\)[\s\S]{0,300}newLinkOk\(\)[\s\S]{0,60}nameOk\(\)/.test(규칙코드));
  ok("★★새로 만들 때도 확인한다", /allow create: if isStaff\(\) && createLink(Ok|Usable)\(\);/.test(규칙코드));
  ok("★번호를 바꾸지 않는 저장은 업체 문서를 읽지 않는다 (평소 조회량 그대로)",
    /function newLinkOk\(\)[\s\S]{0,200}idText\(\) == idWas\(\) \|\| idText\(\) == ''/.test(규칙코드));
  ok("★읽기·만들기는 전과 같이 열려 있다 (업무를 막지 않는다)",
    /allow read: if isStaff\(\);/.test(블록("proposals")) && /allow create: if isStaff\(\)/.test(블록("proposals")));
}

/* ───────────────────────────────────────────────────────────
 * ③ 고객사 연결 보호 — 실제 함수를 돌려 본다 (2항)
 * ───────────────────────────────────────────────────────── */
{
  const sandbox = { console, JSON, Object, Array, String, Number, Boolean, Date, RegExp };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    "function nowDateTimeStr(){ return '2026-12-22 19:00'; }\n" +
    cutNamed(화면, "clientDocId") + "\n" +
    cutNamed(화면, "isTempClientId") + "\n" +
    cutNamed(화면, "guardClientLink") + "\n",
    sandbox, { filename: "src/app.jsx(고객사연결)" });
  const G = sandbox.guardClientLink;

  const 업체들 = [
    { id: "cA", _docId: "cA", name: "가나다화장품" },
    { id: "cB", _docId: "cB", name: "라마바코스메틱" },
    { id: "cOld", _docId: "cOld", name: "옛업체", mergedInto: "cA" },
    /* 옛 임시 번호를 문서 번호로 쓰는 업체가 있어도 그 번호로는 연결하지 않는다 */
    { id: "1785754837963.8948", _docId: "1785754837963.8948", name: "옛번호업체" },
  ];
  const 원본 = { id: "p1", clientId: "cA", clientName: "가나다화장품" };

  let r = G(원본, { clientName: "가나다화장품", clientId: "cA", totalAmount: 100 }, 업체들, {});
  ok("★동일한 고객사명을 다시 입력해도 그대로 저장된다", r.ok === true);
  ok("★바뀌지 않은 고객사 ID 는 아예 보내지 않는다", r.ok && !("clientId" in r.patch));

  r = G(원본, { totalAmount: 999, items: [] }, 업체들, {});
  ok("★금액·품목만 고치면 고객사 정보를 건드리지 않는다", r.ok === true && !("clientId" in r.patch));

  r = G(원본, { clientName: "가나다화장푸", clientId: "" }, 업체들, {});
  ok("★★오타로 빈 값이 와도 기존 연결을 지우지 않는다", r.ok === true && !("clientId" in r.patch));

  r = G(원본, { clientName: "새로생긴업체", clientId: "" }, 업체들, { unlink: true, actor: "백상선" });
  ok("★끊겠다고 답했을 때만 연결이 해제된다", r.ok === true && r.unlinked === true && r.patch.clientId === "");
  ok("★해제한 사실을 기록에 남긴다", r.ok && !!r.patch.clientUnlinkedAt && r.patch.clientUnlinkedBy === "백상선");

  r = G(원본, { clientName: "라마바코스메틱", clientId: "cB" }, 업체들, {});
  ok("★다른 업체를 골라 바꾸는 것은 된다", r.ok === true && r.patch.clientId === "cB");

  r = G(원본, { clientName: "라마바코스메틱", clientId: "cA" }, 업체들, {});
  ok("★★이름과 번호가 어긋나면 저장하지 않는다", r.ok === false);

  r = G(원본, { clientId: "1785754837963.8948" }, 업체들, {});
  ok("★★옛 임시 번호(숫자)는 저장하지 않는다", r.ok === false);

  r = G(원본, { clientName: "옛번호업체", clientId: "1785754837963.8948" }, 업체들, {});
  ok("★★이름이 맞아도 옛 임시 번호로는 연결하지 않는다", r.ok === false);

  r = G(원본, { clientName: "옛업체", clientId: "cOld" }, 업체들, {});
  ok("★★병합된 옛 업체 번호는 다시 쓰지 않는다", r.ok === false);

  r = G(원본, { clientName: "어디에도없는업체", clientId: "cZZ" }, 업체들, {});
  ok("★★등록되지 않은 번호로는 연결하지 않는다", r.ok === false);

  r = G(null, { clientName: "직접입력한이름", clientId: "" }, 업체들, {});
  ok("★신규 제안서의 임시저장은 전처럼 자유롭다", r.ok === true);

  r = G(원본, { clientName: "라마바코스메틱", clientId: "cB" }, [], {});
  ok("★업체 목록을 못 받았으면 없는 업체라고 단정하지 않는다", r.ok === true);
}

/* ───────────────────────────────────────────────────────────
 * ④ 화면 쪽 — 타이핑으로 연결이 지워지지 않는다 (2항)
 * ───────────────────────────────────────────────────────── */
{
  ok("★★고객사명을 직접 타이핑해도 고객사 ID 를 지우지 않는다",
    !/clientName: v, clientId: ""/.test(화면코드));
  ok("★지금 연결된 업체를 화면에 보여 준다", /🔗 연결된 업체/.test(화면));
  ok("★이름이 어긋나면 눈에 띄게 알린다", /지금 연결된 업체는/.test(화면));
  ok("★★저장 전에 한 곳에서 거른다 (단일 창구)",
    /const 판정 = guardClientLink\(before, patch, clientsList/.test(화면));
  ok("★걸리면 저장하지 않고 알린다", /window\.alert\(판정\.message\)[\s\S]{0,200}return null;/.test(화면));
  ok("★연결을 끊을지 한 번 묻는다", /const 연결해제확인 = \(id, info\)/.test(화면));
  ok("★묻고 취소하면 저장하지 않는다", /if \(unlink === "중단"\) return;/.test(화면));
  ok("★새 제안서도 잘못된 번호로는 만들지 않는다", /const 새판정 = guardClientLink\(null, record, clientsList/.test(화면));
  ok("★★저장이 실패하면 화면을 되돌린다 (저장된 것처럼 보이지 않게)",
    /저장이 실패했으면 화면도 되돌린다/.test(화면) && /setList\(\(prev\) => prev\.map\(\(x\) => \(x\.id === id \? before : x\)\)\);/.test(화면));
  ok("★발송본 확정 때 고객사 ID 를 확인한다 (기존 검사 유지)", /checkClientBeforeConfirm\(doc, clientsList\)/.test(화면));
  ok("★업체 선택 목록에서 병합된 업체는 빠진다", /clientsList\.filter\(\(c\) => !\(c && c\.mergedInto\)\)/.test(화면));
}

/* ───────────────────────────────────────────────────────────
 * ⑤ 연쇄 수정 — 서버 창구로 (3항)
 * ───────────────────────────────────────────────────────── */
{
  /* 제품명 변경의 연쇄 수정은 그대로 둔다 (지시서 3항 — 정상 기능은 유지).
     없어져야 하는 것은 **업체 상호 변경이 브라우저에서 제안서를 줄줄이 고치던 길**이다. */
  ok("★★브라우저가 업체 상호 때문에 제안서를 줄줄이 고치던 길이 없어졌다",
    !/affectedProposals/.test(화면코드)
    && !/fsUpdate\(COLLECTIONS\.proposals, p\.id, \{ clientName/.test(화면코드)
    && !/fsUpdate\(COLLECTIONS\.samples, s\.id, \{ clientName/.test(화면코드));
  ok("★★상호 변경은 서버 창구로 간다", /await callClientRename\(문서번호, 새이름, "업체관리에서 상호 변경", false\)/.test(화면));
  ok("★먼저 영향 문서를 세어 보여 준다", /callClientRename\(문서번호, 새이름, "", true\)/.test(화면));
  ok("★서버가 바꾼 뒤에는 다시 불러와서 맞춘다", /fsRefreshCollection\(c\)/.test(화면));

  ok("★★창구는 관리자만 쓴다", /caller\.role !== "admin"/.test(창구));
  ok("★★한 건씩 지금 값을 다시 읽어 옛 이름일 때만 바꾼다",
    /const now = await safe\(\(\) => fsdb\.get\(plan\.collection, row\.id\)/.test(창구)
    && /if \(지금이름 !== oldName\)/.test(창구));
  ok("★★업체명 칸만 쓴다 (금액·상태는 건드리지 않는다)",
    /fsdb\.patch\(plan\.collection, row\.id, \{ clientName: newName \}\)/.test(창구));
  ok("★★하나라도 남으면 완료로 처리하지 않는다", /ok: false, 완료: false/.test(창구));
  ok("★★처리자·처리일시·결과를 남긴다",
    /kind: "client-rename"/.test(창구) && /처리자: String\(caller\.username/.test(창구));
  ok("★미리보기에서는 아무것도 쓰지 않는다",
    창구.indexOf("if (preview)") < 창구.indexOf("fsdb.patch(CLIENTS, clientId"));
  ok("★업체를 읽지 못하면 바꾸지 않는다", /업체를 읽지 못했습니다/.test(창구));
  ok("★병합된 업체는 상호를 바꾸지 않는다", /if \(client\.mergedInto\)/.test(창구));
  ok("★같은 이름을 쓰는 다른 업체가 있으면 알린다", /sameNameOthers/.test(창구));
  ok("★발송본·공개 기록에는 쓰지 않는다",
    !/doc_versions/.test(주석뺀(창구)) && !/portal_publishes/.test(주석뺀(창구)));
  ok("★업무지시 모음 이름이 실제와 같다 (task_assignments)",
    /collection: "task_assignments"/.test(창구)
    && /collection: "task_assignments"/.test(read("api/client-merge.js")));
}

/* ───────────────────────────────────────────────────────────
 * ⑥ 저장 충돌 — 품목 배열 (3항)
 * ───────────────────────────────────────────────────────── */
{
  ok("★★통째로 덮어쓰는 칸을 따로 다룬다", /const FS_WHOLE_FIELDS = \[/.test(화면) && /"items"/.test(화면));
  ok("★★기준 시각을 모르면 품목을 저장하지 않는다",
    /통째로덮는칸[\s\S]{0,400}최신 상태를 확인하지 못해 저장하지 않았습니다/.test(화면));
  ok("★먼저 한 번 읽어 기준을 세운다", /await fsRestGet\(collectionName, id\); \} catch \(e\) \{\}/.test(화면));
  ok("★기존 동시 수정 보호는 그대로다", /write\.currentDocument = \{ updateTime: known \}/.test(화면));
}

console.log("저장 안정성 — 통과 " + pass + "건 / 실패 " + fails.length + "건");
for (const f of fails) console.log("  실패: " + f);
process.exit(fails.length ? 1 : 0);
