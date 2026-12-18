/* index.html 에서 순수 함수와 상수만 떼어내 Node 에서 돌릴 수 있게 만든다.
 *
 *  이 프로그램은 화면 전체가 index.html 한 파일에 들어 있어서 보통 방법으로는 시험할 수 없다.
 *  그래서 "이름을 적은 것만" 골라 꺼낸다. 꺼내는 범위는 괄호 짝을 세어 정확히 잘라낸다.
 *
 *  ⚠️ 운영 파일을 고치지 않는다. 읽기만 한다.
 *  ⚠️ 이름을 못 찾으면 조용히 넘어가지 않고 멈춘다 — 함수 이름이 바뀌었는데 시험이 통과한 것처럼
 *     보이는 일을 막기 위해서다.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = path.join(__dirname, "..", "src", "app.jsx");

/** 여는 괄호에서 시작해 짝이 맞는 닫는 괄호의 위치를 돌려준다 (문자열·주석을 건너뛴다) */
function matchFrom(src, openIdx) {
  const open = src[openIdx];
  const close = { "{": "}", "[": "]", "(": ")" }[open];
  if (!close) throw new Error("괄호가 아님: " + open);
  let depth = 0;
  let i = openIdx;
  while (i < src.length) {
    const c = src[i];
    const nx = src[i + 1];
    if (c === "/" && nx === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && nx === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
    if (c === '"' || c === "'" || c === "`") {
      const q = c; i++;
      while (i < src.length) {
        if (src[i] === "\\") { i += 2; continue; }
        if (src[i] === q) { i++; break; }
        i++;
      }
      continue;
    }
    if (c === open) depth++;
    else if (c === close) { depth--; if (depth === 0) return i; }
    i++;
  }
  throw new Error("짝이 맞는 괄호를 찾지 못했다");
}

function cutFunction(src, name) {
  const re = new RegExp("^function\\s+" + name + "\\s*\\(", "m");
  const m = re.exec(src);
  if (!m) throw new Error(`함수를 찾지 못했다: ${name}`);
  const parenOpen = src.indexOf("(", m.index);
  const parenClose = matchFrom(src, parenOpen);
  const braceOpen = src.indexOf("{", parenClose);
  const braceClose = matchFrom(src, braceOpen);
  return src.slice(m.index, braceClose + 1);
}

function cutConst(src, name) {
  const re = new RegExp("^const\\s+" + name + "\\s*=\\s*", "m");
  const m = re.exec(src);
  if (!m) throw new Error(`상수를 찾지 못했다: ${name}`);
  const valStart = m.index + m[0].length;
  const first = src[valStart];
  if (first === "{" || first === "[") {
    const end = matchFrom(src, valStart);
    return src.slice(m.index, end + 1) + ";";
  }
  // 한 줄짜리 값
  const nl = src.indexOf("\n", valStart);
  return src.slice(m.index, nl);
}

/** 이름들을 꺼내 하나의 sandbox 로 만든다 */
function load({ functions = [], constants = [] } = {}) {
  const src = fs.readFileSync(SRC, "utf8");
  const parts = [];
  for (const c of constants) parts.push(cutConst(src, c));
  for (const f of functions) parts.push(cutFunction(src, f));
  const names = [...constants, ...functions];
  /* const 는 vm 의 전역 객체에 올라가지 않으므로, 마지막에 이름들을 모아 돌려받는다 */
  const code = parts.join("\n\n") + "\n;({ " + names.join(", ") + " });";
  const sandbox = { console, JSON, Object, Array, String, Number, Boolean, Math, Date, isNaN, parseInt, parseFloat };
  vm.createContext(sandbox);
  let out;
  try {
    out = vm.runInContext(code, sandbox, { filename: "index.html(extract)" });
  } catch (e) {
    throw new Error("꺼낸 코드를 실행하지 못했다: " + (e && e.message));
  }
  for (const n of names) {
    if (out[n] === undefined) throw new Error(`꺼냈지만 값이 없다: ${n}`);
  }
  return out;
}

/** 운영 파일 본문을 그대로 읽는다 (코드에 특정 문구가 있는지 확인할 때 쓴다) */
function readSource() { return fs.readFileSync(SRC, "utf8"); }

/** 주석을 지운 본문 — 주석에 적힌 설명이 코드인 것처럼 잡히지 않게 한다 */
function readSourceNoComments() {
  return readSource()
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

module.exports = { load, readSource, readSourceNoComments, cutFunction, cutConst };
