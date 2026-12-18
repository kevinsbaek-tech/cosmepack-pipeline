/* ═══════════════════════════════════════════════════════════════════════
   훅 순서 검사 — 조기 return 뒤에 훅을 두지 않았는지

   왜 필요한가
     고객에게 보낸 발송본 링크(/agree?type=sent&id=…)가 흰 화면으로 뜨는 일이
     있었다. 화면이 "문서를 불러오는 중입니다…" 로 먼저 빠져나간 **뒤에**
     React.useEffect 를 하나 더 선언해, 문서를 다 받은 순간 훅 개수가 늘어난
     것이 원인이었다. React 는 렌더마다 훅 개수가 같기를 요구하므로
     "Rendered more hooks than during the previous render"(오류 #310)를 내며
     화면 전체를 멈춘다. 오류 안내조차 없이 빈 화면만 남는다.

     눈으로는 좀처럼 보이지 않는다. 컴포넌트가 길면 조기 return 과 훅이 수십 줄
     떨어져 있기 때문이다. 그래서 기계가 본다.

   무엇을 보는가
     각 컴포넌트 함수의 **본문 바로 아래**(중괄호 깊이 1)에서
       · 처음 나오는 return 의 위치
       · 모든 훅 호출(useState/useEffect/useMemo/useCallback/useRef/…)의 위치
     를 찾아, return 보다 뒤에 있는 훅이 하나라도 있으면 실패로 본다.
     콜백 안이나 중첩 함수 안의 return·훅은 세지 않는다.

   ⚠️ 운영 데이터를 읽지 않는다. index.html 글자만 본다.
   ═══════════════════════════════════════════════════════════════════════ */

"use strict";

const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "..", "src", "app.jsx");
const HOOK = /(?:React\.)?use(?:State|Effect|Memo|Callback|Ref|Reducer|LayoutEffect|ImperativeHandle|DeferredValue|Transition|Id|SyncExternalStore)\s*\(/y;

/** 함수 본문을 한 글자씩 걸으며 깊이 1의 return 과 훅 위치를 모은다. */
function scanBody(src, afterName) {
  /* 매개변수 목록의 중괄호({ versionId })를 본문으로 착각하지 않도록
     먼저 여는 괄호의 짝을 찾고, 그 뒤에서 본문 { 를 찾는다. */
  let k = src.indexOf("(", afterName);
  if (k < 0) return null;
  let d = 0;
  for (; k < src.length; k++) {
    if (src[k] === "(") d += 1;
    else if (src[k] === ")") { d -= 1; if (d === 0) break; }
  }
  const open = src.indexOf("{", k);
  if (open < 0) return null;

  let i = open + 1;
  let depth = 1;
  const rets = [];
  const hooks = [];
  while (i < src.length && depth > 0) {
    const c = src[i];

    /* 따옴표 안 */
    if (c === "'" || c === '"' || c === "`") {
      const q = c; i += 1;
      while (i < src.length) {
        if (src[i] === "\\") { i += 2; continue; }
        if (src[i] === q) break;
        i += 1;
      }
      i += 1; continue;
    }
    /* 주석 */
    if (c === "/" && src[i + 1] === "/") { i = src.indexOf("\n", i); if (i < 0) break; continue; }
    if (c === "/" && src[i + 1] === "*") { i = src.indexOf("*/", i) + 2; continue; }

    if (c === "{") { depth += 1; i += 1; continue; }
    if (c === "}") { depth -= 1; i += 1; continue; }

    if (depth === 1) {
      if (src.startsWith("return", i)) {
        const before = src[i - 1] || " ";
        const after = src[i + 6] || " ";
        const word = (ch) => /[A-Za-z0-9_$.]/.test(ch);
        if (!word(before) && !word(after)) rets.push(i);
      }
      HOOK.lastIndex = i;
      if (HOOK.test(src)) hooks.push(i);
    }
    i += 1;
  }
  return { rets, hooks };
}

function lineOf(src, pos) { return src.slice(0, pos).split("\n").length; }

function main() {
  const src = fs.readFileSync(FILE, "utf8");
  const found = [];
  let checked = 0;

  const re = /\nfunction ([A-Z][A-Za-z0-9_]*)\s*\(/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const name = m[1];
    const got = scanBody(src, m.index + m[0].length - 1);
    if (!got) continue;
    checked += 1;
    if (!got.rets.length || !got.hooks.length) continue;
    const firstReturn = Math.min.apply(null, got.rets);
    const late = got.hooks.filter((h) => h > firstReturn);
    if (late.length) {
      found.push({
        name,
        line: lineOf(src, m.index) + 1,
        returnLine: lineOf(src, firstReturn),
        hookLine: lineOf(src, late[0]),
        count: late.length,
      });
    }
  }

  if (found.length) {
    console.log(`훅 순서 검사 — 문제 ${found.length}건 / 검사한 컴포넌트 ${checked}개`);
    for (const f of found) {
      console.log(`  · ${f.name} (${f.line}행) — ${f.returnLine}행의 return 뒤에 훅 ${f.count}개 (첫 번째 ${f.hookLine}행)`);
    }
    console.log("");
    console.log("  조기 return 뒤에 훅을 두면 렌더마다 훅 개수가 달라져 React 가 화면을 멈춥니다(오류 #310).");
    console.log("  그 훅을 return 보다 **위로** 옮기고, 자료가 아직 없을 때를 함수 안에서 걸러 주세요.");
    process.exit(1);
  }

  console.log(`훅 순서 검사 — 통과 ${checked}건 / 실패 0건`);
  console.log("이상 없음 (조기 return 뒤에 선언된 훅 없음)");
}

main();
