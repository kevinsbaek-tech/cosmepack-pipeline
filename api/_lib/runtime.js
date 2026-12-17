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
const { Firestore } = require("@google-cloud/firestore");
const { ExternalAccountClient, GoogleAuth } = require("google-auth-library");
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

/* 임시 진단 — 오류가 났을 때 **어떤 신분으로** 접속했는지만 남긴다.
   토큰·비밀번호는 찍지 않는다. 원인이 잡히면 지운다. */
async function diag() {
  const out = {};
  try {
    const c = oidcClient();
    out.클라이언트 = c && c.constructor ? c.constructor.name : String(c);
    out.가장설정됨 = Boolean(c && c.serviceAccountImpersonationUrl);
    out.서비스계정 = process.env.GCP_SERVICE_ACCOUNT_EMAIL || "(없음)";
    out.프로젝트 = process.env.GCP_PROJECT_ID || "(없음)";
    out.풀 = (process.env.GCP_WORKLOAD_IDENTITY_POOL_ID || "") + "/" + (process.env.GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID || "");
    out.프로젝트번호 = process.env.GCP_PROJECT_NUMBER || "(없음)";

    /* 실제로 누가 되었는지 — 접근 토큰으로 자기 자신을 물어본다.
       응답에 토큰은 들어 있지 않다. */
    const token = await c.getAccessToken();
    out.토큰받음 = Boolean(token && token.token);
    const res = await fetch(
      "https://cloudresourcemanager.googleapis.com/v1/projects/" + (process.env.GCP_PROJECT_ID || ""),
      { headers: { authorization: "Bearer " + token.token } }
    );
    out.신분확인요청 = res.status;
    if (!res.ok) {
      const t = await res.text();
      out.신분확인응답 = String(t).slice(0, 300);
    }

    /* Firestore 가 왜 거부하는지는 REST 응답이 문장으로 알려 준다.
       (gRPC 는 "Missing or insufficient permissions." 한 줄뿐이라 좁힐 수 없다)
       없는 문서를 읽는 요청이라 운영 자료를 건드리지 않는다. */
    const fsRes = await fetch(
      "https://firestore.googleapis.com/v1/projects/" + (process.env.GCP_PROJECT_ID || "") +
        "/databases/(default)/documents/invoices/zz-진단용-없는번호",
      { headers: { authorization: "Bearer " + token.token } }
    );
    out.파이어스토어요청 = fsRes.status;
    const ft = await fsRes.text();
    out.파이어스토어응답 = String(ft).slice(0, 500);
  } catch (e) {
    out.진단실패 = String((e && e.message) || e).slice(0, 300);
  }
  return out;
}

/* ── Firestore — 직접 연결 (firebase-admin 을 거치지 않는다) ─────────── */
let _db = null;
function db() {
  if (_db) return _db;
  const client = oidcClient();
  const projectId = need("GCP_PROJECT_ID");
  _db = new Firestore({
    projectId,
    /* 라이브러리가 보는 자리가 판마다 달라서 둘 다 넘긴다.
       authClient 만 넘겼을 때 gRPC 경로가 이 자격증명을 쓰지 않아
       인증 없이 요청이 나갔고, Firestore 가 거부했다(PERMISSION_DENIED). */
    auth: new GoogleAuth({ authClient: client, projectId }),
    authClient: client,
    /* 같은 토큰으로 REST 는 정상 동작하는 것을 운영에서 확인했다.
       gRPC 대신 REST 로 말하게 해서 같은 길을 쓴다. */
    preferRest: true,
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

    getAccount: async (username) => {
      const snap = await fsdb.collection("accounts").doc(username).get();
      if (!snap.exists) return null;
      const a = snap.data();
      const sec = await fsdb.collection("staff_secrets").doc(username).get();
      return {
        username,
        name: a.name || "",
        role: a.role || "staff",                                  // 화면 표시용
        active: a.active !== false,
        secretHash: sec.exists ? String(sec.data().hash || "") : "",
        /* ★ 진짜 권한 — 잠긴 저장소에서만 읽는다 */
        secretRole: sec.exists ? String(sec.data().role || "") : "",
      };
    },

    putAccount: async (username, v) => {
      await fsdb.collection("accounts").doc(username).set(
        { username, name: v.name || "", role: v.role || "staff", active: v.active !== false },
        { merge: true }
      );
    },

    putSecretHash: async (username, hash) => {
      await fsdb.collection("staff_secrets").doc(username).set(
        { hash, updatedAt: new Date().toISOString() }, { merge: true }
      );
    },

    putSecretRole: async (username, role) => {
      await fsdb.collection("staff_secrets").doc(username).set({ role }, { merge: true });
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
        await fsdb.collection("audit_log").add(
          Object.assign({ at: new Date().toISOString() }, e)
        );
      } catch (err) { /* 기록 실패가 업무를 막지 않는다 */ }
    },

    /* 시험 서버는 메모리에 셈을 두었지만, 운영은 함수가 매번 새로 뜬다.
       메모리에 두면 잠금이 사실상 동작하지 않으므로 잠긴 저장소에 둔다.
       (없는 아이디로는 기록을 만들지 않는다 — 쓰레기 문서가 생기지 않게.) */
    recordAttempt: async (username, ok) => {
      const ref = fsdb.collection("staff_secrets").doc(username);
      const snap = await ref.get();
      if (!snap.exists) return { fails: 0, lockedUntil: 0, first: Date.now() };

      const d = (snap.data() || {}).attempt || {};
      const s = {
        fails: Number(d.fails || 0),
        lockedUntil: Number(d.lockedUntil || 0),
        first: Number(d.first || Date.now()),
      };
      if (ok === null) return s;

      if (ok) {
        const reset = { fails: 0, lockedUntil: 0, first: Date.now() };
        await ref.set({ attempt: reset }, { merge: true });
        return reset;
      }
      if (Date.now() - s.first > LOCK_MS) { s.fails = 0; s.first = Date.now(); }
      s.fails += 1;
      if (s.fails >= LOCK_FAILS) s.lockedUntil = Date.now() + LOCK_MS;
      await ref.set({ attempt: s }, { merge: true });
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
      try { console.error("진단:", JSON.stringify(await diag())); } catch (e2) { /* 진단은 거들 뿐 */ }
      if (!res.headersSent) send(res, 500, { ok: false, message: "서버 오류" });
    }
  };
}

module.exports = { app, db, auth, makeDeps, callerOf, send, bodyOf, guard };
