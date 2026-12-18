/* 일반 조회(HTTPS) 자료 계층 시험.
 *
 *  네트워크를 쓰지 않는다 — fetch 를 가짜로 바꿔 끼워 **어떤 주소로 어떤 몸체를** 보내는지,
 *  돌아온 값을 어떻게 읽는지, 그리고 **실패했을 때 무엇을 하지 않는지**를 확인한다.
 *
 *  이번 복구의 핵심을 지키는지 본다
 *    · 장애가 난 실시간 구독(onSnapshot)을 쓰지 않는다
 *    · 조회 실패와 "자료 0건"을 구분한다 — 실패하면 화면 자료를 지우지 않는다
 *    · 조회가 실패한 자료는 저장을 막는다
 *    · 다른 직원이 먼저 고친 자료를 덮어쓰지 않는다
 *
 *  돌리는 법:  node tests/test-rest-layer.js
 */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const SRC = fs.readFileSync(path.join(__dirname, "..", "src", "app.jsx"), "utf8");

/* ── index.html 에서 자료 계층 부분만 떼어낸다 ── */
function cut(startMark, endMark) {
  const i = SRC.indexOf(startMark);
  if (i < 0) throw new Error("찾지 못함: " + startMark);
  const j = SRC.indexOf(endMark, i);
  if (j < 0) throw new Error("끝을 찾지 못함: " + startMark);
  return SRC.slice(i, j);
}
function cutNamed(name) {
  const re = new RegExp("(^|\\n)(async\\s+)?function\\s+" + name + "\\s*\\(");
  const m = re.exec(SRC);
  if (!m) throw new Error("함수를 찾지 못함: " + name);
  const start = m.index + (m[1] ? 1 : 0);
  let i = SRC.indexOf("{", SRC.indexOf("(", start));
  let depth = 0;
  for (; i < SRC.length; i++) {
    if (SRC[i] === "{") depth++;
    else if (SRC[i] === "}") { depth--; if (depth === 0) break; }
  }
  return SRC.slice(start, i + 1);
}

const layer = cut("const FS_HOST = ()", "/* ===================== 구글 드라이브 썸네일 변환");
const helpers = cutNamed("pruneUndefined") + "\n" + cutNamed("parseCreatedAt");

/* ── 가짜 브라우저 환경 ── */
function makeEnv(fetchImpl) {
  const listeners = {};
  const sandbox = {
    console, JSON, Object, Array, String, Number, Boolean, Math, Date, Map, Set, Error,
    isNaN, parseInt, parseFloat, encodeURIComponent, decodeURIComponent, Uint8Array, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchImpl,
    db: {},                                    // "연결됨" 표시로만 쓰인다
    firebaseConfig: { projectId: "testproj" },
    auth: { currentUser: { getIdToken: async () => "TOKEN-ZZ" } },
    document: {
      hidden: false,
      addEventListener: (k, fn) => { (listeners[k] = listeners[k] || []).push(fn); },
      removeEventListener: () => {},
      activeElement: null,
      querySelector: () => null,
    },
    window: {
      addEventListener: (k, fn) => { (listeners[k] = listeners[k] || []).push(fn); },
      removeEventListener: () => {},
      crypto: { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = (i * 7 + 3) % 256; return a; } },
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(helpers + "\n" + layer, sandbox, { filename: "index.html(자료계층)" });
  return sandbox;
}

/* 가짜 fetch 만들기 */
function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url: String(url), opts: opts || {} });
    const r = handler(String(url), opts || {}, calls.length);
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      json: async () => (typeof r.body === "string" ? JSON.parse(r.body) : (r.body || {})),
      text: async () => (typeof r.body === "string" ? r.body : JSON.stringify(r.body || {})),
    };
  };
  fn.calls = calls;
  return fn;
}

let pass = 0;
const fails = [];
async function ok(name, fn) {
  try { await fn(); pass++; }
  catch (e) { fails.push(name + " — " + ((e && e.message) || e)); }
}

(async () => {
  /* ── 1. 값 변환 ── */
  await ok("1 글자·숫자·참거짓·목록·꾸러미를 제대로 바꾼다", () => {
    const env = makeEnv(fakeFetch(() => ({ status: 200, body: {} })));
    const { fsEnc, fsDec } = env;
    assert.deepEqual(fsEnc("가"), { stringValue: "가" });
    assert.deepEqual(fsEnc(3), { integerValue: "3" });
    assert.deepEqual(fsEnc(1.5), { doubleValue: 1.5 });
    assert.deepEqual(fsEnc(true), { booleanValue: true });
    assert.deepEqual(fsEnc(null), { nullValue: null });
    assert.equal(fsDec(fsEnc("가")), "가");
    assert.equal(fsDec(fsEnc(3)), 3);
    assert.deepEqual(fsDec(fsEnc([1, "둘"])), [1, "둘"]);
    assert.deepEqual(fsDec(fsEnc({ a: 1, b: "둘" })), { a: 1, b: "둘" });
  });

  /* ── 2. 목록 조회 ── */
  await ok("2 목록을 일반 조회로 받아오고 문서번호를 붙인다", async () => {
    const f = fakeFetch(() => ({ status: 200, body: {
      documents: [
        { name: "projects/testproj/databases/(default)/documents/clients/c1", updateTime: "T1", fields: { name: { stringValue: "가나다" } } },
      ],
    } }));
    const env = makeEnv(f);
    const list = await env.fsRestList("clients");
    assert.equal(list.length, 1);
    assert.equal(list[0].id, "c1");
    assert.equal(list[0].name, "가나다");
    assert.ok(f.calls[0].url.indexOf("/documents/clients?pageSize=") >= 0, "주소가 다르다: " + f.calls[0].url);
    assert.equal(f.calls[0].opts.headers.authorization, "Bearer TOKEN-ZZ");
  });

  await ok("3 자료가 많으면 쪽을 나눠 전부 받아온다", async () => {
    const f = fakeFetch((url, o, n) => n === 1
      ? ({ status: 200, body: { documents: [{ name: "x/y/clients/a", fields: {} }], nextPageToken: "T2" } })
      : ({ status: 200, body: { documents: [{ name: "x/y/clients/b", fields: {} }] } }));
    const env = makeEnv(f);
    const list = await env.fsRestList("clients");
    assert.equal(list.length, 2);
    assert.ok(f.calls[1].url.indexOf("pageToken=T2") >= 0, "다음 쪽을 요청하지 않았다");
  });

  /* ── 4. 실시간 구독을 쓰지 않는다 ── */
  await ok("4 ★실시간 구독(onSnapshot)을 코드에서 쓰지 않는다", () => {
    const code = SRC.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
    assert.equal(/\.onSnapshot\s*\(/.test(code), false, "onSnapshot 이 아직 남아 있다");
    assert.equal(/db\.collection\s*\(/.test(code), false, "db.collection 직접 호출이 아직 남아 있다");
  });

  /* ── 5. 조회 실패와 0건을 구분한다 ── */
  await ok("5 ★조회 실패하면 화면 자료를 지우지 않는다", async () => {
    const env = makeEnv(fakeFetch(() => ({ status: 500, body: {} })));
    let dataCalls = 0, errCalls = 0;
    const stop = env.fsSubscribe("clients", () => { dataCalls++; }, () => { errCalls++; });
    await new Promise((r) => setTimeout(r, 5000));   // 다시 시도를 모두 기다린다
    stop();
    assert.equal(dataCalls, 0, "실패했는데 목록을 덮어썼다");
    assert.equal(errCalls, 1, "실패를 알리지 않았다");
  });

  await ok("6 자료가 정말 0건이면 0건으로 알려 준다", async () => {
    const env = makeEnv(fakeFetch(() => ({ status: 200, body: { documents: [] } })));
    let got = null;
    const stop = env.fsSubscribe("clients", (list) => { got = list; }, () => {});
    await new Promise((r) => setTimeout(r, 30));
    stop();
    assert.ok(Array.isArray(got), "0건일 때는 빈 목록을 넘겨야 한다");
    assert.equal(got.length, 0);
  });

  /* ── 7. 조회 실패 자료는 저장을 막는다 ── */
  await ok("7 ★조회가 실패한 자료는 저장되지 않는다", async () => {
    const f = fakeFetch(() => ({ status: 500, body: {} }));
    const env = makeEnv(f);
    const stop = env.fsSubscribe("clients", () => {}, () => {});
    await new Promise((r) => setTimeout(r, 5000));   // 다시 시도를 모두 기다린다
    stop();
    const before = f.calls.length;
    let blocked = false;
    try { await env.fsUpdate("clients", "c1", { name: "덮어쓰기" }); }
    catch (e) { blocked = /불러오지 못했습니다/.test(e.message); }
    assert.ok(blocked, "실패 상태인데 저장이 막히지 않았다");
    assert.equal(f.calls.length, before, "저장 요청이 서버로 나갔다");
  });

  await ok("8 정상 조회된 자료는 저장된다", async () => {
    const f = fakeFetch((url) => url.indexOf(":commit") >= 0
      ? ({ status: 200, body: { writeResults: [{ updateTime: "T9" }] } })
      : ({ status: 200, body: { documents: [] } }));
    const env = makeEnv(f);
    const stop = env.fsSubscribe("clients", () => {}, () => {});
    await new Promise((r) => setTimeout(r, 30));
    stop();
    await env.fsUpdate("clients", "c1", { name: "새이름" });
    const put = f.calls.find((c) => c.url.indexOf(":commit") >= 0);
    assert.ok(put, "저장 요청이 나가지 않았다");
    const w = JSON.parse(put.opts.body).writes[0];
    assert.deepEqual(w.updateMask.fieldPaths, ["name"], "보낸 칸만 고치도록 하지 않았다");
    assert.equal(w.update.fields.name.stringValue, "새이름");
    /* 맞춤 표시는 **서버 시각**으로 찍는다 — 직원 컴퓨터 시계를 쓰지 않는다 */
    assert.ok((w.updateTransforms || []).some((t) => t.fieldPath === "_syncAt" && t.setToServerValue === "REQUEST_TIME"),
      "맞춤 표시를 서버 시각으로 찍지 않는다");
  });

  /* ── 9. 보내지 않은 칸은 건드리지 않는다 ── */
  await ok("9 ★보낸 칸만 고치고 나머지 칸은 그대로 둔다", async () => {
    const f = fakeFetch(() => ({ status: 200, body: { writeResults: [{ updateTime: "T9" }] } }));
    const env = makeEnv(f);
    await env.fsRestSet("clients", "c1", { memo: "메모만" });
    const w = JSON.parse(f.calls[0].opts.body).writes[0];
    /* 보낸 칸만 고친다 — 다른 칸은 건드리지 않는다 (맞춤 표시는 서버가 따로 찍는다) */
    assert.deepEqual(w.updateMask.fieldPaths, ["memo"], "고칠 칸이 다르다: " + w.updateMask.fieldPaths.join(","));
    assert.ok(!w.update.fields._syncAt, "맞춤 표시를 값으로도 보냈다");
  });

  /* ── 10. 다른 직원이 먼저 고친 자료 보호 ── */
  await ok("10 ★먼저 불러온 뒤 바뀌지 않았을 때만 저장한다", async () => {
    const f = fakeFetch((url) => url.indexOf(":commit") >= 0
      ? ({ status: 200, body: { writeResults: [{ updateTime: "T2" }] } })
      : ({ status: 200, body: { documents: [{ name: "x/y/clients/c1", updateTime: "T1", fields: {} }] } }));
    const env = makeEnv(f);
    await env.fsRestList("clients");
    await env.fsRestSet("clients", "c1", { memo: "내용" });
    const w = JSON.parse(f.calls.find((c) => c.url.indexOf(":commit") >= 0).opts.body).writes[0];
    assert.deepEqual(w.currentDocument, { updateTime: "T1" }, "수정시각 확인 조건을 붙이지 않았다");
  });

  await ok("11 ★다른 직원이 먼저 고쳤으면 덮어쓰지 않고 알려 준다", async () => {
    const f = fakeFetch((url) => url.indexOf(":commit") >= 0
      ? ({ status: 400, body: { error: { status: "FAILED_PRECONDITION" } } })
      : ({ status: 200, body: { documents: [{ name: "x/y/clients/c1", updateTime: "T1", fields: {} }] } }));
    const env = makeEnv(f);
    await env.fsRestList("clients");
    let conflict = false;
    try { await env.fsRestSet("clients", "c1", { memo: "내용" }); }
    catch (e) { conflict = /먼저 수정/.test(e.message); }
    assert.ok(conflict, "충돌을 알려 주지 않았다");
  });

  await ok("11-2 ★잘못된 요청(400)을 충돌로 착각하지 않는다", async () => {
    const f = fakeFetch(() => ({ status: 400, body: { error: { status: "INVALID_ARGUMENT", message: "나쁜 요청" } } }));
    const env = makeEnv(f);
    let msg = "";
    try { await env.fsRestSet("clients", "c1", { memo: "내용" }, { guard: false }); } catch (e) { msg = e.message; }
    assert.ok(/저장 실패/.test(msg), "충돌로 잘못 알렸다: " + msg);
    assert.ok(!/먼저 수정/.test(msg));
  });

  /* ── 12. 서버 시각 칸 ── */
  await ok("12 서버 시각이 필요한 칸은 서버 시각으로 채운다", async () => {
    const f = fakeFetch(() => ({ status: 200, body: { writeResults: [{ updateTime: "T5" }] } }));
    const env = makeEnv(f);
    await env.fsRestSet("clients", "c1", { name: "가", _serverCreatedAt: { __serverTime: true } }, { guard: false });
    const c = f.calls[0];
    assert.ok(c.url.indexOf(":commit") >= 0, "commit 으로 보내지 않았다");
    const body = JSON.parse(c.opts.body);
    assert.equal(body.writes[0].updateTransforms[0].fieldPath, "_serverCreatedAt");
    assert.equal(body.writes[0].updateTransforms[0].setToServerValue, "REQUEST_TIME");
    assert.ok(!body.writes[0].update.fields._serverCreatedAt, "서버 시각 칸을 값으로도 보냈다");
    assert.ok(body.writes[0].update.fields.name, "다른 칸이 빠졌다");
  });

  /* ── 13. 삭제 ── */
  await ok("13 삭제는 DELETE 로 보낸다", async () => {
    const f = fakeFetch(() => ({ status: 200, body: {} }));
    const env = makeEnv(f);
    await env.fsRestDelete("clients", "c1");
    assert.equal(f.calls[0].opts.method, "DELETE");
    assert.ok(f.calls[0].url.indexOf("/clients/c1") >= 0);
  });

  /* ── 14. 로그인 전에는 아무 요청도 보내지 않는다 ── */
  await ok("14 로그인 전에는 서버에 요청하지 않는다", async () => {
    const f = fakeFetch(() => ({ status: 200, body: {} }));
    const env = makeEnv(f);
    env.auth.currentUser = null;
    let threw = false;
    try { await env.fsRestList("clients"); } catch (e) { threw = true; }
    assert.ok(threw, "로그인 전인데 조회를 시도했다");
    assert.equal(f.calls.length, 0, "로그인 전인데 서버로 요청이 나갔다");
  });

  /* ── 15. 같은 자료를 짧은 사이에 거듭 불러오지 않는다 ── */
  await ok("15 ★과도한 반복 조회를 하지 않는다", async () => {
    const f = fakeFetch(() => ({ status: 200, body: { documents: [] } }));
    const env = makeEnv(f);
    const stop = env.fsSubscribe("clients", () => {}, () => {});
    await new Promise((r) => setTimeout(r, 30));
    const after1 = f.calls.length;
    env.fsRefreshCollection("clients");          // 저장 직후 갱신은 강제로 한 번 더
    await new Promise((r) => setTimeout(r, 30));
    stop();
    assert.ok(f.calls.length >= after1, "갱신이 아예 되지 않았다");
    assert.ok(f.calls.length <= after1 + 1, "짧은 사이에 너무 여러 번 불러왔다");
  });

  /* ── 16. 한꺼번에 몰아 부르지 않는다 (운영 장애의 원인) ── */
  await ok("16 ★동시에 두 개까지만 부른다", async () => {
    let 동시 = 0, 최대동시 = 0;
    const f = async () => {
      동시++; 최대동시 = Math.max(최대동시, 동시);
      await new Promise((r) => setTimeout(r, 60));
      동시--;
      return { ok: true, status: 200, json: async () => ({ documents: [] }), text: async () => "{}" };
    };
    const env = makeEnv(f);
    await Promise.all(["a", "b", "c", "d", "e", "f", "g"].map((c) => env.fsRestList(c)));
    assert.ok(최대동시 <= 2, "한꺼번에 " + 최대동시 + "개를 불렀다");
  });

  /* ── 17. 끊기면 쪽을 줄여 다시 시도한다 ── */
  await ok("17 ★끊기면 한 번에 받는 양을 줄여 다시 시도한다", async () => {
    const 크기들 = [];
    const f = fakeFetch((url, o, n) => {
      const m = /pageSize=(\d+)/.exec(url);
      크기들.push(Number(m && m[1]));
      if (n < 3) throw new Error("Failed to fetch");       // 처음 두 번은 끊긴다
      return { status: 200, body: { documents: [] } };
    });
    const env = makeEnv(f);
    await env.fsRestList("proposals");
    assert.ok(크기들.length >= 3, "다시 시도하지 않았다");
    assert.ok(크기들[1] < 크기들[0], "쪽을 줄이지 않았다: " + 크기들.join(","));
    assert.ok(크기들[크기들.length - 1] >= 5, "너무 잘게 쪼갰다");
  });

  /* ── 18~ : 느린 회선에서도 요청 수가 폭증하지 않는다 (운영에서 확인한 문제) ── */
  await ok("18 ★잘 되면 한 번에 받는 양을 단계적으로 늘린다", async () => {
    const 크기들 = [];
    const f = fakeFetch((url, o, n) => {
      크기들.push(Number((/pageSize=(\d+)/.exec(url) || [])[1]));
      return { status: 200, body: n < 8
        ? { documents: [{ name: "x/y/c/d" + n, fields: {} }], nextPageToken: "T" + n }
        : { documents: [{ name: "x/y/c/last", fields: {} }] } };
    });
    const env = makeEnv(f);
    await env.fsRestList("proposals");
    assert.ok(크기들.length >= 8, "쪽을 충분히 받지 않았다");
    assert.ok(크기들[크기들.length - 1] > 크기들[0], "양을 늘리지 않았다: " + 크기들.join(","));
    assert.ok(Math.max(...크기들) <= 300, "윗값을 넘었다: " + 크기들.join(","));
  });

  await ok("19 ★끊겼다가 살아나면 다시 늘어난다 (5건씩 수십 번 부르지 않는다)", async () => {
    const 크기들 = [];
    const f = fakeFetch((url, o, n) => {
      const sz = Number((/pageSize=(\d+)/.exec(url) || [])[1]);
      크기들.push(sz);
      if (n <= 2) throw new Error("Failed to fetch");          // 처음 두 번 끊긴다
      return { status: 200, body: n < 10
        ? { documents: [{ name: "x/y/c/d" + n, fields: {} }], nextPageToken: "T" + n }
        : { documents: [] } };
    });
    const env = makeEnv(f);
    await env.fsRestList("proposals");
    const 줄어든값 = Math.min(...크기들);
    const 마지막 = 크기들[크기들.length - 1];
    assert.ok(줄어든값 < 100, "끊겼는데 양을 줄이지 않았다: " + 크기들.join(","));
    assert.ok(마지막 > 줄어든값, "살아났는데 양이 그대로다: " + 크기들.join(","));
  });

  await ok("20 ★지난번에 잘 되던 양을 기억해 다음 조회에 쓴다", async () => {
    let 첫조회끝 = false;
    const 크기들 = [];
    const f = fakeFetch((url, o, n) => {
      const sz = Number((/pageSize=(\d+)/.exec(url) || [])[1]);
      크기들.push(sz);
      if (!첫조회끝 && n <= 2) throw new Error("Failed to fetch");
      return { status: 200, body: { documents: [] } };
    });
    const env = makeEnv(f);
    await env.fsRestList("proposals");
    첫조회끝 = true;
    const 첫번째마지막 = 크기들[크기들.length - 1];
    크기들.length = 0;
    await env.fsRestList("proposals");
    assert.equal(크기들[0], 첫번째마지막, "지난번에 잘 되던 양으로 시작하지 않았다");
  });

  await ok("21 ★쪽이 겹쳐도 같은 자료를 두 번 담지 않는다", async () => {
    const f = fakeFetch((url, o, n) => ({ status: 200, body: n === 1
      ? { documents: [{ name: "x/y/c/a", fields: {} }, { name: "x/y/c/b", fields: {} }], nextPageToken: "T1" }
      : { documents: [{ name: "x/y/c/b", fields: {} }, { name: "x/y/c/c", fields: {} }] } }));
    const env = makeEnv(f);
    const list = await env.fsRestList("clients");
    assert.deepEqual(list.map((x) => x.id).sort(), ["a", "b", "c"], "중복이 섞였다: " + list.map((x) => x.id).join(","));
  });

  await ok("22 ★한 쪽이라도 끝내 실패하면 일부만 돌려주지 않는다", async () => {
    const f = fakeFetch((url, o, n) => {
      if (n === 1) return { status: 200, body: { documents: [{ name: "x/y/c/a", fields: {} }], nextPageToken: "T1" } };
      throw new Error("Failed to fetch");                      // 둘째 쪽은 끝내 실패
    });
    const env = makeEnv(f);
    let 부분결과 = null, 실패함 = false;
    try { 부분결과 = await env.fsRestList("clients"); } catch (e) { 실패함 = true; }
    assert.ok(실패함, "일부만 받고도 성공으로 돌려줬다");
    assert.equal(부분결과, null, "일부 목록이 화면으로 나갔다");
  });

  await ok("23 ★무한히 다시 시도하지 않는다", async () => {
    let 횟수 = 0;
    const f = fakeFetch(() => { 횟수++; throw new Error("Failed to fetch"); });
    const env = makeEnv(f);
    try { await env.fsRestList("clients"); } catch (e) {}
    assert.ok(횟수 <= 4, "한 쪽에 " + 횟수 + "번이나 다시 시도했다");
  });

  /* ── 24. 실제 상황 흉내 — 느린 회선에서 제안서 470건을 받을 때 요청 수 ── */
  await ok("24 ★느린 회선에서도 요청 수가 폭증하지 않는다", async () => {
    const 전체 = 470;
    let 남은 = 전체;
    let 요청수 = 0;
    const f = fakeFetch((url) => {
      요청수++;
      const sz = Number((/pageSize=(\d+)/.exec(url) || [])[1]);
      /* 느린 회선 흉내: 한 번에 50건을 넘게 달라고 하면 끊긴다 */
      if (sz > 50) throw new Error("Failed to fetch");
      const n = Math.min(sz, 남은);
      남은 -= n;
      const docs = [];
      for (let i = 0; i < n; i++) docs.push({ name: "x/y/proposals/d" + (전체 - 남은 - n + i), fields: {} });
      return { status: 200, body: 남은 > 0 ? { documents: docs, nextPageToken: "T" + 남은 } : { documents: docs } };
    });
    const env = makeEnv(f);
    const list = await env.fsRestList("proposals");
    assert.equal(list.length, 전체, "자료가 누락됐다: " + list.length + "건");
    /* 고치기 전에는 한 번 줄어든 양이 끝까지 유지됐다 (운영에서 5건까지 떨어졌다).
       5건씩이면 470건에 94번이 필요하다. 지금은 성공하면 다시 늘어난다. */
    assert.ok(요청수 <= 30, "요청이 너무 많다: " + 요청수 + "번");
    console.log("      · 470건을 요청 " + 요청수 + "번에 받아옴 (줄어든 양이 유지되면 94번)");
  });

  /* ── 25~ : 변경분만 자동 갱신 ── */
  const 변경분환경 = (handler) => {
    const f = fakeFetch(handler);
    return { f, env: makeEnv(f) };
  };
  const 목록응답 = (docs, token) => ({ status: 200, body: token ? { documents: docs, nextPageToken: token } : { documents: docs } });
  const 서버표시 = (t) => ({ _syncAt: { timestampValue: t } });
  const 문서 = (id, 칸) => ({ name: "x/y/c/" + id, updateTime: "T" + id,
    fields: Object.assign({}, 서버표시("2026-12-19T00:00:00.000000Z"), 칸 || {}) });

  await ok("25 ★두 번째부터는 전체가 아니라 바뀐 것만 받아온다", async () => {
    const { f, env } = 변경분환경((url) => url.indexOf(":runQuery") >= 0
      ? { status: 200, body: [] }
      : 목록응답([문서("a"), 문서("b")]));
    const stop = env.fsSubscribe("clients", () => {}, () => {});
    await new Promise((r) => setTimeout(r, 50));
    const 전체요청 = f.calls.filter((c) => c.url.indexOf("pageSize=") >= 0).length;
    env.fsRefreshCollection("clients");
    await new Promise((r) => setTimeout(r, 50));
    stop();
    assert.equal(f.calls.filter((c) => c.url.indexOf("pageSize=") >= 0).length, 전체요청, "전체를 또 받았다");
    assert.ok(f.calls.some((c) => c.url.indexOf(":runQuery") >= 0), "변경분을 받지 않았다");
  });

  await ok("26 ★다른 직원이 고친 자료가 목록에 반영된다", async () => {
    let 단계 = 0;
    const { env } = 변경분환경((url) => {
      if (url.indexOf(":runQuery") >= 0) {
        단계 += 1;
        return { status: 200, body: 단계 === 1
          ? [{ document: { name: "x/y/c/b", updateTime: "Tb", fields: Object.assign({}, 서버표시("2026-12-19T01:00:00.000000Z"), { name: { stringValue: "다른직원이 고침" } }) } }]
          : [] };
      }
      return 목록응답([문서("a", { name: { stringValue: "가" } }), 문서("b", { name: { stringValue: "나" } })]);
    });
    let 마지막 = null;
    const stop = env.fsSubscribe("clients", (list) => { 마지막 = list; }, () => {});
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(마지막.find((x) => x.id === "b").name, "나");
    env.fsRefreshCollection("clients");
    await new Promise((r) => setTimeout(r, 50));
    stop();
    assert.equal(마지막.find((x) => x.id === "b").name, "다른직원이 고침", "고친 내용이 반영되지 않았다");
    assert.equal(마지막.length, 2, "목록 개수가 달라졌다");
  });

  await ok("27 ★다른 직원이 새로 만든 자료도 들어온다", async () => {
    let 단계 = 0;
    const { env } = 변경분환경((url) => {
      if (url.indexOf(":runQuery") >= 0) {
        단계 += 1;
        return { status: 200, body: 단계 === 1
          ? [{ document: { name: "x/y/c/c", updateTime: "Tc", fields: Object.assign({}, 서버표시("2026-12-19T01:00:00.000000Z"), { name: { stringValue: "새 업체" } }) } }]
          : [] };
      }
      return 목록응답([문서("a"), 문서("b")]);
    });
    let 마지막 = null;
    const stop = env.fsSubscribe("clients", (list) => { 마지막 = list; }, () => {});
    await new Promise((r) => setTimeout(r, 50));
    env.fsRefreshCollection("clients");
    await new Promise((r) => setTimeout(r, 50));
    stop();
    assert.equal(마지막.length, 3, "새 자료가 들어오지 않았다");
    assert.ok(마지막.some((x) => x.id === "c"));
  });

  await ok("28 ★한꺼번에 너무 많이 바뀌면 전체를 다시 맞춘다 (빠뜨리지 않는다)", async () => {
    const 많음 = [];
    for (let i = 0; i < 500; i++) 많음.push({ document: 문서("d" + i) });
    let 전체횟수 = 0;
    const { env } = 변경분환경((url) => {
      if (url.indexOf(":runQuery") >= 0) return { status: 200, body: 많음 };
      전체횟수 += 1;
      return 목록응답([문서("a")]);
    });
    const stop = env.fsSubscribe("clients", () => {}, () => {});
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(전체횟수, 1);
    env.fsRefreshCollection("clients");
    await new Promise((r) => setTimeout(r, 80));
    stop();
    assert.equal(전체횟수, 2, "변경분이 너무 많은데 전체를 다시 받지 않았다");
  });

  await ok("29 ★변경분 조회가 실패해도 기존 자료가 사라지지 않는다", async () => {
    const { env } = 변경분환경((url) => url.indexOf(":runQuery") >= 0
      ? { status: 500, body: {} }
      : 목록응답([문서("a"), 문서("b")]));
    let 마지막 = null, 실패알림 = 0;
    const stop = env.fsSubscribe("clients", (list) => { 마지막 = list; }, () => { 실패알림++; });
    await new Promise((r) => setTimeout(r, 50));
    const 처음개수 = 마지막.length;
    env.fsRefreshCollection("clients");
    await new Promise((r) => setTimeout(r, 50));
    stop();
    assert.equal(마지막.length, 처음개수, "기존 자료가 줄었다");
    assert.equal(실패알림, 0, "변경분 실패를 조회 실패로 잘못 알렸다");
  });

  await ok("30 ★직원이 쓰고 있는 동안인지 가려낸다", async () => {
    const { env } = 변경분환경(() => ({ status: 200, body: { documents: [] } }));
    assert.equal(env.fsIsEditing(), false, "아무것도 안 쓰는데 쓰는 중이라고 했다");
    env.document.activeElement = { tagName: "TEXTAREA", isContentEditable: false };
    assert.equal(env.fsIsEditing(), true, "글을 쓰는 중을 가려내지 못했다");
    env.document.activeElement = { tagName: "INPUT", isContentEditable: false };
    assert.equal(env.fsIsEditing(), true, "입력칸에 쓰는 중을 가려내지 못했다");
    env.document.activeElement = null;
    env.document.querySelector = () => ({});
    assert.equal(env.fsIsEditing(), true, "모달이 열린 것을 가려내지 못했다");
  });

  await ok("31 ★자동 갱신은 쓰는 중이면 건너뛰도록 되어 있다", () => {
    /* 저장 직후처럼 **일부러** 부르는 갱신(force)은 그대로 하고,
       1분마다·화면 복귀 때 도는 자동 갱신만 건너뛴다 */
    const 조각 = SRC.slice(SRC.indexOf("const run = async (force)"), SRC.indexOf("const run = async (force)") + 420);
    assert.ok(/if \(!force && fsIsEditing\(\)\) return;/.test(조각), "자동 갱신이 쓰는 중을 확인하지 않는다");
    assert.ok(/if \(!force && Date\.now\(\) - lastTouch < FS_REFRESH_MIN_MS\) return;/.test(조각), "너무 잦은 갱신을 막지 않는다");
  });

  /* ── 32~ : 목록과 상세를 나눠 받기 (엑셀보관함 51번 요청 문제) ── */
  await ok("32 ★엑셀보관함 목록은 큰 칸을 빼고 받아온다", async () => {
    const f = fakeFetch(() => ({ status: 200, body: { documents: [] } }));
    const env = makeEnv(f);
    await env.fsRestList("excel_archive");
    const url = f.calls[0].url;
    assert.ok(url.indexOf("mask.fieldPaths=fileName") >= 0, "목록에 필요한 칸을 지정하지 않았다");
    assert.ok(url.indexOf("mask.fieldPaths=uploadedAt") >= 0, "등록일자를 받지 않는다");
    assert.ok(url.indexOf("mask.fieldPaths=clientName") >= 0, "업체명을 받지 않는다");
    assert.ok(url.indexOf("parsedItems") < 0, "품목 전체를 그대로 받아온다");
    assert.ok(url.indexOf("fileData") < 0, "엑셀 원본을 그대로 받아온다");
  });

  await ok("33 다른 자료는 전과 같이 통째로 받아온다", async () => {
    const f = fakeFetch(() => ({ status: 200, body: { documents: [] } }));
    const env = makeEnv(f);
    await env.fsRestList("proposals");
    assert.ok(f.calls[0].url.indexOf("mask.fieldPaths") < 0, "제안서까지 칸을 줄였다");
  });

  await ok("34 ★큰 칸이 필요하면 그 문서만 통째로 받아온다", async () => {
    const f = fakeFetch(() => ({ status: 200, body: {
      name: "x/y/excel_archive/E1", updateTime: "T1",
      fields: { fileName: { stringValue: "견적.xlsx" }, fileData: { stringValue: "data:xlsx;base64,AAA" },
                parsedItems: { arrayValue: { values: [{ mapValue: { fields: { name: { stringValue: "크림" } } } }] } } },
    } }));
    const env = makeEnv(f);
    const 목록줄 = { id: "E1", fileName: "견적.xlsx", clientName: "가나다" };   // 목록에는 큰 칸이 없다
    const 채운것 = await env.fsEnsureFull("excel_archive", 목록줄);
    assert.equal(f.calls.length, 1, "문서를 받아오지 않았다");
    assert.equal(채운것.fileData, "data:xlsx;base64,AAA", "엑셀 원본이 채워지지 않았다");
    assert.equal(채운것.parsedItems[0].name, "크림", "품목이 채워지지 않았다");
    assert.equal(채운것.clientName, "가나다", "목록에 있던 내용이 사라졌다");
  });

  await ok("35 이미 들고 있으면 다시 받아오지 않는다", async () => {
    const f = fakeFetch(() => ({ status: 200, body: {} }));
    const env = makeEnv(f);
    const 이미찬것 = { id: "E1", fileName: "견적.xlsx", fileData: "data:...", parsedItems: [] };
    const r = await env.fsEnsureFull("excel_archive", 이미찬것);
    assert.equal(f.calls.length, 0, "필요 없는데 또 받아왔다");
    assert.equal(r.fileData, "data:...");
  });

  await ok("36 ★원본 내려받기·파이프라인 적용은 통째로 받은 뒤에 한다", () => {
    const 받기 = SRC.slice(SRC.indexOf("const download = async (item)"), SRC.indexOf("const download = async (item)") + 700);
    assert.ok(/fsEnsureFull\(COLLECTIONS\.excelArchive, item\)/.test(받기), "내려받기가 원본을 받아오지 않는다");
    assert.ok(/full\.fileData/.test(받기), "받아온 원본을 쓰지 않는다");
    const 적용 = SRC.slice(SRC.indexOf("const applyExcelToPipeline"), SRC.indexOf("const applyExcelToPipeline") + 700);
    assert.ok(/fsEnsureFull\(COLLECTIONS\.excelArchive, rawItem\)/.test(적용), "적용이 품목 전체를 받아오지 않는다");
  });

  /* ── 37~ : 서버 시각 기준 · 생략한 칸 보호 ── */
  await ok("37 ★변경분 기준은 서버가 찍어 준 시각이다 (직원 컴퓨터 시계를 쓰지 않는다)", async () => {
    let 질의본문 = null;
    const f = fakeFetch((url, o) => {
      if (url.indexOf(":runQuery") >= 0) { 질의본문 = JSON.parse(o.body); return { status: 200, body: [] }; }
      return { status: 200, body: { documents: [
        { name: "x/y/c/a", updateTime: "T1", fields: { _syncAt: { timestampValue: "2026-12-19T03:00:00.000000Z" } } },
        { name: "x/y/c/b", updateTime: "T2", fields: { _syncAt: { timestampValue: "2026-12-19T05:30:00.000000Z" } } },
      ] } };
    });
    const env = makeEnv(f);
    const stop = env.fsSubscribe("clients", () => {}, () => {});
    await new Promise((r) => setTimeout(r, 40));
    env.fsRefreshCollection("clients");
    await new Promise((r) => setTimeout(r, 40));
    stop();
    assert.ok(질의본문, "변경분을 묻지 않았다");
    const 조건 = 질의본문.structuredQuery.where.fieldFilter;
    assert.equal(조건.field.fieldPath, "_syncAt");
    assert.ok(조건.value.timestampValue, "시각이 아니라 글자로 비교한다");
    assert.equal(조건.value.timestampValue, "2026-12-19T05:30:00.000000Z", "가장 늦은 서버 시각을 기준으로 삼지 않았다");
    assert.equal(조건.op, "GREATER_THAN_OR_EQUAL", "경계에 걸친 자료를 빠뜨릴 수 있다");
  });

  await ok("38 ★서버 표시가 하나도 없어도 변경분으로 따라간다 (전체를 또 받지 않는다)", async () => {
    let 전체횟수 = 0, 물어본기준 = [];
    const f = fakeFetch((url, o) => {
      if (url.indexOf(":runQuery") >= 0) {
        물어본기준.push(JSON.parse(o.body).structuredQuery.where.fieldFilter.value.timestampValue);
        /* 바뀐 자료가 없을 때 Firestore 는 "읽은 시각"만 돌려준다 */
        return { status: 200, body: [{ readTime: "2026-12-19T09:00:00.000000Z" }] };
      }
      전체횟수 += 1;
      return { status: 200, body: { documents: [{ name: "x/y/c/a", updateTime: "T1", fields: {} }] } };   // 표시 없음
    });
    const env = makeEnv(f);
    const stop = env.fsSubscribe("clients", () => {}, () => {});
    await new Promise((r) => setTimeout(r, 40));
    env.fsRefreshCollection("clients");
    await new Promise((r) => setTimeout(r, 40));
    env.fsRefreshCollection("clients");
    await new Promise((r) => setTimeout(r, 40));
    stop();
    assert.equal(전체횟수, 1, "전체를 또 받았다 (" + 전체횟수 + "번)");
    assert.equal(물어본기준.length, 2, "변경분을 묻지 않았다");
    assert.equal(물어본기준[0], "1970-01-01T00:00:00.000000Z", "처음 기준이 잘못됐다");
    assert.equal(물어본기준[1], "2026-12-19T09:00:00.000000Z", "서버가 읽은 시각을 다음 기준으로 삼지 않았다");
  });

  await ok("39 ★한 칸만 고쳐 저장해도 목록에서 생략한 큰 칸이 지워지지 않는다", async () => {
    const f = fakeFetch((url) => url.indexOf(":commit") >= 0
      ? { status: 200, body: { writeResults: [{ updateTime: "T9" }] } }
      : { status: 200, body: { documents: [] } });
    const env = makeEnv(f);
    const stop = env.fsSubscribe("excel_archive", () => {}, () => {});
    await new Promise((r) => setTimeout(r, 40));
    stop();
    /* 목록에는 parsedItems·fileData 가 없다. 그 상태에서 한 칸만 고쳐 저장한다. */
    await env.fsUpdate("excel_archive", "E1", { pipelineApplied: true });
    const w = JSON.parse(f.calls.find((c) => c.url.indexOf(":commit") >= 0).opts.body).writes[0];
    assert.deepEqual(w.updateMask.fieldPaths, ["pipelineApplied"], "고칠 칸이 더 있다: " + w.updateMask.fieldPaths.join(","));
    assert.ok(w.update.fields.parsedItems === undefined, "품목 전체를 빈 값으로 보냈다");
    assert.ok(w.update.fields.fileData === undefined, "엑셀 원본을 빈 값으로 보냈다");
    assert.ok(!w.updateMask.fieldPaths.includes("parsedItems"), "품목 전체가 지워진다");
    assert.ok(!w.updateMask.fieldPaths.includes("fileData"), "엑셀 원본이 지워진다");
  });

  console.log("");
  console.log("일반 조회 자료 계층 — 통과 " + pass + "건 / 실패 " + fails.length + "건");
  if (fails.length) {
    for (const x of fails) console.log("  실패: " + x);
    process.exit(1);
  }
  console.log("이상 없음");
})();
