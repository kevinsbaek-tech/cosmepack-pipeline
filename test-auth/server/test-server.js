/* ═══════════════════════════════════════════════════════════════════════
   시험용 서버 — 기존 index.html 과 인증·고객 API 를 **한 주소에서** 띄운다.

   운영에서도 같은 프로젝트 안에 API 를 두기로 했으므로(13차 §110), 시험도
   같은 모양으로 맞춘다. 그래야 CORS 같은 것이 시험에만 생기고 운영에서
   달라지는 일이 없다.

   ⚠️ 운영 Firestore 에 접속하지 않는다. Firestore·Auth 에뮬레이터만 본다.
   ⚠️ 운영 인증정보를 읽지 않는다. 서비스 계정 키를 쓰지 않는다
      (에뮬레이터는 키 없이 붙는다).

   주소
     GET  /                       기존 index.html 그대로
     POST /api/staff-login        직원 로그인 → 커스텀 토큰
     POST /api/staff-account      계정 등록·수정·비밀번호 재설정
     POST /api/staff-account-active  계정 사용중지·해제
     GET  /api/customer-doc?kind=&id=   고객 링크용 문서 읽기
     POST /api/customer-doc       고객의 확인·승인·요청사항
     POST /api/customer-contract  계약서 서명
   ═══════════════════════════════════════════════════════════════════════ */

"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");

const { staffLogin, saveStaffAccount, setStaffActive, uidOf } = require("../../api/_lib/staff-auth.js");
const { getCustomerDoc, patchCustomerDoc, signContract } = require("../../api/_lib/customer-api.js");

const ROOT = path.join(__dirname, "..", "..");
const PROJECT_ID = process.env.TEST_PROJECT_ID || "cosmepack-apptest";
const PORT = Number(process.env.TEST_PORT || 8787);

/* ── 에뮬레이터 붙기 ── */
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";

const admin = require("firebase-admin");
admin.initializeApp({ projectId: PROJECT_ID });
const fsdb = admin.firestore();
const fsauth = admin.auth();

/* ── 로그인 시도 기록 (메모리) ── */
const attempts = new Map();
const logs = [];

const deps = {
  now: () => Date.now(),
  getAccount: async (username) => {
    const snap = await fsdb.collection("accounts").doc(username).get();
    if (!snap.exists) return null;
    const a = snap.data();
    const sec = await fsdb.collection("staff_secrets").doc(username).get();
    return {
      username,
      name: a.name || "",
      role: a.role || "staff",                                   // 화면 표시용
      active: a.active !== false,
      secretHash: sec.exists ? String(sec.data().hash || "") : "",
      /* ★ 진짜 권한 — 잠긴 저장소에서만 읽는다 (16차 §111) */
      secretRole: sec.exists ? String(sec.data().role || "") : "",
    };
  },
  putAccount: async (username, v) => {
    const row = { username, name: v.name || "", role: v.role || "staff", active: v.active !== false };
    await fsdb.collection("accounts").doc(username).set(row, { merge: true });
  },
  putSecretHash: async (username, hash) => {
    await fsdb.collection("staff_secrets").doc(username).set({ hash, updatedAt: new Date().toISOString() }, { merge: true });
  },
  putSecretRole: async (username, role) => {
    await fsdb.collection("staff_secrets").doc(username).set({ role }, { merge: true });
  },
  mintToken: async (uid, claims) => {
    /* 토큰을 받는 쪽(브라우저)이 바로 쓸 수 있게, 사용자 레코드도 없으면 만들어 둔다.
       대표님이 Firebase 콘솔에서 직접 만들 것이 없다 (15차 §38·§40). */
    try { await fsauth.getUser(uid); } catch (e) { await fsauth.createUser({ uid }); }
    await fsauth.setCustomUserClaims(uid, claims);
    return await fsauth.createCustomToken(uid, claims);
  },
  revokeTokens: async (uid) => { try { await fsauth.revokeRefreshTokens(uid); } catch (e) { /* 없으면 그만 */ } },
  log: async (e) => { logs.push(e); if (logs.length > 2000) logs.shift(); },
  recordAttempt: async (username, ok) => {
    const s = attempts.get(username) || { fails: 0, lockedUntil: 0, first: Date.now() };
    if (ok === null) return s;
    if (ok) { attempts.set(username, { fails: 0, lockedUntil: 0, first: Date.now() }); return attempts.get(username); }
    if (Date.now() - s.first > 10 * 60 * 1000) { s.fails = 0; s.first = Date.now(); }
    s.fails += 1;
    if (s.fails >= 10) s.lockedUntil = Date.now() + 10 * 60 * 1000;
    attempts.set(username, s);
    return s;
  },
  getDoc: async (collection, id) => {
    const snap = await fsdb.collection(collection).doc(id).get();
    return snap.exists ? Object.assign({ id: snap.id }, snap.data()) : null;
  },
  updateDoc: async (collection, id, patch) => {
    await fsdb.collection(collection).doc(id).set(patch, { merge: true });
  },
};

/* ── 토큰으로 "누가 부르는지" 가린다. 브라우저가 보낸 값은 믿지 않는다. ── */
async function callerOf(req) {
  const h = String(req.headers.authorization || "");
  if (!h.startsWith("Bearer ")) return null;
  try {
    const decoded = await fsauth.verifyIdToken(h.slice(7));
    if (decoded.staff !== true || decoded.provider !== "cosmepack-staff") return null;
    return { staff: true, role: decoded.role === "admin" ? "admin" : "staff", username: decoded.username || "" };
  } catch (e) { return null; }
}

function send(res, status, body) {
  const s = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", connection: "close" });
  res.end(s);
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (c) => { raw += c; if (raw.length > 2_000_000) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(raw || "{}")); } catch (e) { resolve({}); } });
  });
}


/* ── 화면 코드는 그대로, 변환만 미리 해 둔다 ──
   운영에서는 브라우저가 Babel(CDN)로 JSX 를 그때그때 변환한다. 22,000 줄짜리
   한 파일이라 한 번 여는 데 수십 초가 걸려, 브라우저 시험이 끝나지 않는다.
   그래서 **시험 서버가 띄울 때 한 번만** 같은 변환을 해 두고, 변환된 것을
   내보낸다. 코드 내용은 바꾸지 않는다 — 변환 시점만 앞당기는 것이다.
   (변환기가 없으면 원본을 그대로 내보낸다. 느릴 뿐 결과는 같다.) */
let _servedHtml = null;
function servedHtml() {
  if (_servedHtml) return _servedHtml;
  const raw = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  try {
    const esbuild = require("esbuild");
    const open = raw.indexOf('<script type="text/babel">');
    const bodyStart = raw.indexOf(">", open) + 1;
    const bodyEnd = raw.indexOf("</script>", bodyStart);
    if (open < 0 || bodyEnd < 0) throw new Error("화면 코드를 찾지 못했다");
    const jsx = raw.slice(bodyStart, bodyEnd);
    const out = esbuild.transformSync(jsx, { loader: "jsx", jsx: "transform", format: "iife", target: "es2020" });
    const head = raw.slice(0, open)
      /* 미리 변환했으므로 Babel 내려받기는 필요 없다 (300KB 절약). 나머지 CDN 은 그대로 둔다. */
      .replace('<script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>', "");
    _servedHtml = head + "<script>" + out.code + "</script>" + raw.slice(bodyEnd + "</script>".length);
    console.error("화면 코드 미리 변환 완료 (" + Math.round(out.code.length / 1024) + "KB)");
  } catch (e) {
    console.error("미리 변환 실패 — 원본을 그대로 내보낸다:", e && e.message);
    _servedHtml = raw;
  }
  return _servedHtml;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const p = url.pathname;

  try {
    /* ───── 직원 인증 ───── */
    if (p === "/api/staff-login" && req.method === "POST") {
      const body = await readBody(req);
      const r = await staffLogin(body, deps);
      return send(res, r.status, r);
    }

    if (p === "/api/staff-account" && req.method === "POST") {
      const caller = await callerOf(req);
      const body = await readBody(req);
      const r = await saveStaffAccount(body, caller, deps);
      return send(res, r.status, r);
    }

    if (p === "/api/staff-account-active" && req.method === "POST") {
      const caller = await callerOf(req);
      const body = await readBody(req);
      const r = await setStaffActive(body.username, body.active === true, caller, deps);
      return send(res, r.status, r);
    }

    /* ───── 고객 링크 ───── */
    if (p === "/api/customer-doc" && req.method === "GET") {
      const r = await getCustomerDoc({ kind: url.searchParams.get("kind"), id: url.searchParams.get("id") }, deps);
      return send(res, r.status, r);
    }

    if (p === "/api/customer-doc" && req.method === "POST") {
      const body = await readBody(req);
      const r = await patchCustomerDoc({ kind: body.kind, id: body.id }, body.patch || {}, deps);
      return send(res, r.status, r);
    }

    if (p === "/api/customer-contract" && req.method === "POST") {
      const body = await readBody(req);
      const r = await signContract(body, deps);
      return send(res, r.status, r);
    }

    /* ───── 시험용 들여다보기 (운영에는 없는 길) ───── */
    if (p === "/__logs") return send(res, 200, { logs });
    if (p === "/__reset-attempts") { attempts.clear(); return send(res, 200, { ok: true }); }

    /* ───── 기존 화면 그대로 ───── */
    if (p === "/" || p === "/index.html" || p === "/agree") {
      const html = servedHtml();
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close" });
      return res.end(html);
    }
    if (p === "/og-image.jpg") {
      const img = fs.readFileSync(path.join(ROOT, "og-image.jpg"));
      res.writeHead(200, { "content-type": "image/jpeg", connection: "close" });
      return res.end(img);
    }

    res.writeHead(404, { "content-type": "text/plain; charset=utf-8", connection: "close" });
    res.end("not found");
  } catch (e) {
    console.error("시험 서버 오류:", e && e.stack ? e.stack : e);
    send(res, 500, { ok: false, message: "서버 오류" });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.error(`시험 서버 — http://127.0.0.1:${PORT} (프로젝트 ${PROJECT_ID}, 에뮬레이터 전용)`);
});

module.exports = { server, deps, uidOf };
