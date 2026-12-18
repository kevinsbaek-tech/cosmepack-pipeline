/* ═══════════════════════════════════════════════════════════════════════
   운영용 공통 바탕 — Vercel 함수가 서비스 계정 키 없이 Google 에 붙는다.

   방식: Vercel 이 각 요청에 발급하는 OIDC 토큰 →
         Google Workload Identity Federation →
         서비스 계정(cosmepack-auth) 가장(impersonation).

   ⚠️ 서비스 계정 키(JSON)를 쓰지 않는다. 저장하지도, 읽지도 않는다.
   ⚠️ 업무 처리 코드는 test-auth/server 의 것을 **그대로** 가져다 쓴다.
      이미 시험을 마친 코드라서, 운영용으로 다시 만들지 않는다.
   ═══════════════════════════════════════════════════════════════════════ */

"use strict";

const admin = require("firebase-admin");
const { makeFirestoreRest, DELETE_FIELD } = require("./firestore-rest.js");
const { ExternalAccountClient } = require("google-auth-library");
const { getVercelOidcToken } = require("@vercel/oidc");

const LOCK_MS = 10 * 60 * 1000;
const LOCK_FAILS = 10;

function need(key) {
  const v = process.env[key];
  if (!v) throw new Error("환경변수 " + key + " 가 설정되지 않았습니다");
  return String(v);
}

/* ── Google 자격증명 (키 없음) ──────────────────────────────────────── */
/* ⚠️ firebase-admin 의 Firestore 는 **서비스 계정 인증서나 기본 자격증명만**
      받아들인다. 키 없는 OIDC 방식(ExternalAccountClient)은 둘 중 어느 쪽도
      아니어서 "Failed to initialize Google Cloud Firestore client ..." 로 막힌다.
      그래서 Firestore 는 firebase-admin 을 거치지 않고 직접 연결하고,
      firebase-admin 은 **인증(Auth)에만** 쓴다. Auth 는 접근 토큰만 쓰므로
      이 자격증명으로 문제없이 돈다. */
let _client = null;
function oidcClient() {
  if (_client) return _client;

  const projectNumber = need("GCP_PROJECT_NUMBER");
  const poolId = need("GCP_WORKLOAD_IDENTITY_POOL_ID");
  const providerId = need("GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID");
  const saEmail = need("GCP_SERVICE_ACCOUNT_EMAIL");

  _client = ExternalAccountClient.fromJSON(
    {
      type: "external_account",
      audience:
        "//iam.googleapis.com/projects/" + projectNumber +
        "/locations/global/workloadIdentityPools/" + poolId +
        "/providers/" + providerId,
      subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
      token_url: "https://sts.googleapis.com/v1/token",
      service_account_impersonation_url:
        "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/" +
        saEmail + ":generateAccessToken",
      /* 토큰은 요청마다 새로 받는다. 모듈을 읽을 때 미리 받아 두면 안 된다. */
      subject_token_supplier: { getSubjectToken: () => getVercelOidcToken() },
    },
    { scopes: ["https://www.googleapis.com/auth/cloud-platform"] }
  );
  if (!_client) throw new Error("OIDC 자격증명을 만들지 못했습니다 (설정 형식 문제)");
  return _client;
}

/* ── Firestore — REST 로 직접 (라이브러리를 거치지 않는다) ──────────── */
let _db = null;
function db() {
  if (_db) return _db;
  _db = makeFirestoreRest(need("GCP_PROJECT_ID"), async () => {
    const got = await oidcClient().getAccessToken();
    if (!got || !got.token) throw new Error("접근 토큰을 받지 못했습니다");
    return got.token;
  });
  return _db;
}

/* ── 인증(Auth) — firebase-admin, 접근 토큰만 쓴다 ───────────────────── */
let _app = null;
function app() {
  if (_app) return _app;
  const client = oidcClient();
  const credential = {
    getAccessToken: async () => {
      const got = await client.getAccessToken();
      const until = (client.credentials && client.credentials.expiry_date) || 0;
      const left = until ? Math.floor((until - Date.now()) / 1000) : 3600;
      return { access_token: got.token, expires_in: Math.max(60, left) };
    },
  };
  _app = admin.initializeApp({
    credential,
    projectId: need("GCP_PROJECT_ID"),
    /* 이 값이 있어야 커스텀 토큰을 **원격 서명**으로 만든다 (키 불필요). */
    serviceAccountId: need("GCP_SERVICE_ACCOUNT_EMAIL"),
  });
  return _app;
}

const auth = () => app().auth();

/* ── 업무 처리에 넘길 연결고리 ─────────────────────────────────────── */
function makeDeps() {
  const fsdb = db();
  const fsauth = auth();

  return {
    now: () => Date.now(),

    /* 저장소(Storage)에 쓸 접근 토큰. Firestore 와 같은 키 없는 OIDC 자격을 쓴다. */
    getAccessToken: async () => (await oidcClient().getAccessToken()).token,

    /* 서버가 Firestore 를 직접 읽을 때 쓴다 (발송용 PDF 를 만들 때 제안서를 읽는다) */
    fsdb,

    /* 전환 1회 허용 여부 — 전원 전환이 끝나면 ALLOW_LEGACY_MIGRATION=0 으로 닫는다 */
    allowLegacyMigration: process.env.ALLOW_LEGACY_MIGRATION !== "0",

    getAccount: async (username) => {
      /* ⚠️ 운영의 accounts 는 문서 번호가 아이디가 아니라 acc-… 꼴이다.
         그래서 문서 번호가 아니라 username 칸으로 찾는다. */
      const a = (await fsdb.get("accounts", username)) || (await fsdb.findOneBy("accounts", "username", username));
      if (!a) return null;
      /* staff_secrets 는 아이디를 문서 번호로 쓴다 (우리가 만든다) */
      const sec = await fsdb.get("staff_secrets", username);
      return {
        docId: a.id || username,
        username,
        name: a.name || "",
        role: a.role || "staff",                                  // 화면 표시용
        active: a.active !== false,
        /* 잠긴 저장소에 이 직원의 자리가 있는가 — 없으면 전환 대상이 아니다 */
        secretExists: !!sec,
        secretHash: sec ? String(sec.hash || "") : "",
        /* ★ 진짜 권한 — 잠긴 저장소에서만 읽는다 */
        secretRole: sec ? String(sec.role || "") : "",
        /* 전환 1회용 — 바깥으로 절대 내보내지 않는다 */
        legacyPassword: String(a.password || ""),
      };
    },

    /* ★ 전환 — accounts 에 남아 있던 **평문 비밀번호 칸을 지운다**.
       안전한 해시로 옮긴 뒤, 또는 대표님이 비밀번호를 새로 정한 뒤에 부른다. */
    clearLegacyPassword: async (username) => {
      const cur = (await fsdb.get("accounts", username)) || (await fsdb.findOneBy("accounts", "username", username));
      if (!cur || !cur.id) return;
      if (!("password" in cur)) return;                 // 이미 없으면 건드리지 않는다
      await fsdb.patch("accounts", cur.id, { password: DELETE_FIELD });
    },

    putAccount: async (username, v) => {
      /* 기존 문서가 있으면 그 문서를 고친다. 아이디로 새 문서를 만들지 않는다. */
      const cur = (await fsdb.get("accounts", username)) || (await fsdb.findOneBy("accounts", "username", username));
      const id = cur && cur.id ? cur.id : username;
      await fsdb.patch("accounts", id, {
        username, name: v.name || "", role: v.role || "staff", active: v.active !== false,
      });
    },

    putSecretHash: async (username, hash) => {
      await fsdb.patch("staff_secrets", username, { hash, updatedAt: new Date().toISOString() });
    },

    putSecretRole: async (username, role) => {
      await fsdb.patch("staff_secrets", username, { role });
    },

    mintToken: async (uid, claims) => {
      try { await fsauth.getUser(uid); } catch (e) { await fsauth.createUser({ uid }); }
      await fsauth.setCustomUserClaims(uid, claims);
      return await fsauth.createCustomToken(uid, claims);
    },

    revokeTokens: async (uid) => {
      try { await fsauth.revokeRefreshTokens(uid); } catch (e) { /* 없으면 그만 */ }
    },

    log: async (e) => {
      try {
        await fsdb.create("audit_log", Object.assign({ at: new Date().toISOString() }, e));
      } catch (err) { /* 기록 실패가 업무를 막지 않는다 */ }
    },

    /* 시험 서버는 메모리에 셈을 두었지만, 운영은 함수가 매번 새로 뜬다.
       메모리에 두면 잠금이 사실상 동작하지 않으므로 잠긴 저장소에 둔다.
       (없는 아이디로는 기록을 만들지 않는다 — 쓰레기 문서가 생기지 않게.) */
    recordAttempt: async (username, ok) => {
      const row = await fsdb.get("staff_secrets", username);
      if (!row) return { fails: 0, lockedUntil: 0, first: Date.now() };

      const d = row.attempt || {};
      const s = {
        fails: Number(d.fails || 0),
        lockedUntil: Number(d.lockedUntil || 0),
        first: Number(d.first || Date.now()),
      };
      if (ok === null) return s;

      if (ok) {
        const reset = { fails: 0, lockedUntil: 0, first: Date.now() };
        await fsdb.patch("staff_secrets", username, { attempt: reset });
        return reset;
      }
      if (Date.now() - s.first > LOCK_MS) { s.fails = 0; s.first = Date.now(); }
      s.fails += 1;
      if (s.fails >= LOCK_FAILS) s.lockedUntil = Date.now() + LOCK_MS;
      await fsdb.patch("staff_secrets", username, { attempt: s });
      return s;
    },

    getDoc: async (collection, id) => fsdb.get(collection, id),

    updateDoc: async (collection, id, patch) => fsdb.patch(collection, id, patch),
  };
}

/* ── 누가 부르는지 토큰으로 가린다. 브라우저가 보낸 값은 믿지 않는다. ── */
async function callerOf(req) {
  const h = String((req.headers && req.headers.authorization) || "");
  if (!h.startsWith("Bearer ")) return null;
  try {
    const decoded = await auth().verifyIdToken(h.slice(7), true);
    if (decoded.staff !== true || decoded.provider !== "cosmepack-staff") return null;
    return {
      staff: true,
      role: decoded.role === "admin" ? "admin" : "staff",
      username: decoded.username || "",
    };
  } catch (e) { return null; }
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

function bodyOf(req) {
  const b = req.body;
  if (!b) return {};
  if (typeof b === "string") { try { return JSON.parse(b); } catch (e) { return {}; } }
  return b;
}

/* 어떤 오류든 속사정을 고객·직원 화면으로 내보내지 않는다. */
function guard(handler) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (e) {
      console.error("API 오류:", e && e.stack ? e.stack : e);
      if (!res.headersSent) send(res, 500, { ok: false, message: "서버 오류" });
    }
  };
}

module.exports = { app, db, auth, makeDeps, callerOf, send, bodyOf, guard };
