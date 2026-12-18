/* ═══════════════════════════════════════════════════════════════════════
   직원 인증 서버 — 핵심 판단부 (시험 환경 전용)

   13차 §100~§130 / 대표님 기준 10가지

   흐름
     1) 직원이 기존 로그인 화면에 **기존 아이디**와 비밀번호를 넣는다 (기준 1·2)
     2) 브라우저는 그 값을 이 서버로만 보낸다. Firestore 를 직접 보지 않는다 (기준 6)
     3) 서버가 Argon2id 해시로 맞는지 확인한다
     4) 맞으면 **커스텀 토큰**을 발급한다. 토큰 안에 staff·role 이 들어간다
     5) 브라우저는 그 토큰으로 Firebase 에 로그인한다 (기준 3 — 이중 로그인 없음)
     6) Firestore 규칙은 토큰의 staff·role 만 본다 (기준 8)

   지키는 것
     · 비밀번호 원문도, 해시도 브라우저로 돌려보내지 않는다 (§322, 기준 7)
     · 직원이 Firebase 에 따로 가입하지 않는다. 계정은 프로그램이 만든다 (기준 3·5)
     · 대표님은 기존 계정관리 화면만 쓴다 (기준 4)
     · 실패 사유는 "아이디 없음 / 비밀번호 틀림" 만 알려 주고, 그 밖의
       내부 사정은 알려 주지 않는다

   ⚠️ 이 파일은 Firebase 도 네트워크도 직접 건드리지 않는다. 바깥에서
      넣어 주는 deps 로만 움직이므로, 시험에서 가짜 deps 로 전부 확인할 수 있다.
   ═══════════════════════════════════════════════════════════════════════ */

"use strict";

const { verifyPassword, hashPassword, normLogin, dummyVerify } = require("./password");

/** 글자 두 개를 길이에 상관없이 같은 시간 들여 비교한다 */
function sameSecret(a, b) {
  const x = String(a || ""), y = String(b || "");
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return diff === 0 && x.length > 0;
}

/** 토큰에 넣을 수 있는 권한 — 이 둘 말고는 받지 않는다 */
const ROLES = Object.freeze(["admin", "staff"]);

/** 로그인 시도 제한 — 한 아이디에 대해 */
const LOCK = Object.freeze({ maxFails: 10, windowMs: 10 * 60 * 1000, lockMs: 10 * 60 * 1000 });

/** Firebase uid 는 아이디에서 만든다. 대표님이 따로 관리할 것이 없다 (기준 5) */
function uidOf(username) {
  return "staff:" + normLogin(username);
}

/**
 * 직원 로그인.
 * @param {{username:string, password:string}} input  브라우저가 보낸 값
 * @param {object} deps  바깥에서 넣어 주는 것들
 *   getAccount(username)      → {username, name, role, active, secretHash} | null
 *   putSecretHash(username,h) → 비밀번호 해시를 다시 저장 (bcrypt→Argon2id 승급용)
 *   mintToken(uid, claims)    → 커스텀 토큰 문자열
 *   recordAttempt(username, ok) → {fails:number, lockedUntil:number}
 *   now()                     → 밀리초
 *   log(event)                → 기록 (비밀번호는 절대 넣지 않는다)
 */
async function staffLogin(input, deps) {
  const username = normLogin(input && input.username);
  const password = String((input && input.password) != null ? input.password : "");
  const now = deps.now ? deps.now() : Date.now();

  if (!username || !password) {
    return { ok: false, status: 400, code: "EMPTY", message: "아이디와 비밀번호를 입력해주세요." };
  }

  /* 잠김 확인이 먼저다 — 잠긴 동안에는 해시 계산도 하지 않는다 */
  const state = (await deps.recordAttempt(username, null)) || { fails: 0, lockedUntil: 0 };
  if (state.lockedUntil && state.lockedUntil > now) {
    const mins = Math.ceil((state.lockedUntil - now) / 60000);
    await deps.log({ event: "login_locked", username, at: now });
    return { ok: false, status: 429, code: "LOCKED", message: `시도 횟수가 많아 ${mins}분 뒤에 다시 시도해주세요.` };
  }

  const account = await deps.getAccount(username);

  /* 아이디가 없어도 비밀번호를 확인한 것처럼 시간을 쓴다 — 아이디 존재 여부가 새지 않게 */
  if (!account) {
    await dummyVerify();
    await deps.recordAttempt(username, false);
    await deps.log({ event: "login_fail", reason: "no_account", username, at: now });
    return { ok: false, status: 401, code: "NO_ACCOUNT", message: "아이디 또는 비밀번호가 올바르지 않습니다." };
  }

  if (account.active === false) {
    await deps.recordAttempt(username, false);
    await deps.log({ event: "login_fail", reason: "inactive", username, at: now });
    return { ok: false, status: 403, code: "INACTIVE", message: "사용이 중지된 계정입니다. 관리자에게 문의해주세요." };
  }

  /* ★ 전환 대상만 들어온다.
     잠긴 저장소(staff_secrets)에 자리가 없는 아이디는 로그인시키지 않는다.
     쓰지 않는 기본 계정과, 바깥에서 accounts 에 몰래 끼워 넣은 계정을 함께 막는다.
     (전환 기간에도 accounts 는 익명으로 고칠 수 있기 때문이다) */
  if (!account.secretExists) {
    await dummyVerify();
    await deps.recordAttempt(username, false);
    await deps.log({ event: "login_fail", reason: "not_enrolled", username, at: now });
    return { ok: false, status: 401, code: "NO_ACCOUNT", message: "아이디 또는 비밀번호가 올바르지 않습니다." };
  }

  let check = await verifyPassword(password, account.secretHash);

  /* ── 전환 1회 — 직원은 아무것도 하지 않는다 ──
     자리는 있는데 아직 비밀번호가 옮겨지지 않은 상태라면, 지금까지 쓰던
     비밀번호가 맞을 때 그 자리에서 Argon2id 로 바꿔 저장한다. 한 번 옮기면
     해시가 생기므로 이 길은 다시 쓰이지 않는다.
     환경변수 ALLOW_LEGACY_MIGRATION=0 으로 언제든 닫을 수 있다. */
  if (!check.ok && check.kind === "none" && deps.allowLegacyMigration !== false) {
    if (sameSecret(password, account.legacyPassword)) {
      try {
        await deps.putSecretHash(username, await hashPassword(password));
        /* 옮겼으면 accounts 에 남아 있던 평문 비밀번호를 지운다 — 더 쓸 일이 없다 */
        if (deps.clearLegacyPassword) {
          try { await deps.clearLegacyPassword(username); await deps.log({ event: "legacy_password_cleared", username, at: now }); }
          catch (e2) { await deps.log({ event: "legacy_password_clear_failed", username, at: now }); }
        }
        await deps.log({ event: "legacy_migrated", username, at: now });
        check = { ok: true, kind: "argon2id" };
      } catch (e) {
        await deps.log({ event: "legacy_migrate_failed", username, at: now });
      }
    }
  }

  /* 평문·SHA-256 으로 남아 있는 계정 — 통과시키지 않는다 (§320).
     대표님이 계정관리에서 비밀번호를 다시 정하면 그때 Argon2id 로 저장된다. */
  if (!check.ok && (check.kind === "none" || check.kind === "unsupported")) {
    await deps.recordAttempt(username, false);
    await deps.log({ event: "login_fail", reason: "needs_reset", username, kind: check.kind, at: now });
    return {
      ok: false, status: 409, code: "NEEDS_RESET",
      message: "비밀번호를 다시 설정해야 합니다. 관리자에게 비밀번호 재설정을 요청해주세요.",
    };
  }

  if (!check.ok) {
    const after = await deps.recordAttempt(username, false);
    await deps.log({ event: "login_fail", reason: "bad_password", username, at: now });
    const left = Math.max(0, LOCK.maxFails - ((after && after.fails) || 0));
    return {
      ok: false, status: 401, code: "BAD_PASSWORD",
      message: left > 0 && left <= 3
        ? `아이디 또는 비밀번호가 올바르지 않습니다. (${left}번 더 틀리면 잠깁니다)`
        : "아이디 또는 비밀번호가 올바르지 않습니다.",
    };
  }

  /* bcrypt 로 저장돼 있던 것은 조용히 Argon2id 로 올린다 — 직원은 아무것도 하지 않는다 */
  if (check.upgradeTo) {
    try {
      await deps.putSecretHash(username, check.upgradeTo);
      await deps.log({ event: "secret_upgraded", username, at: now });
    } catch (e) {
      await deps.log({ event: "secret_upgrade_failed", username, at: now });
      /* 올리지 못해도 로그인은 막지 않는다 — 다음 로그인에 다시 시도한다 */
    }
  }

  /* ★ 16차 §111 — 권한은 **잠긴 저장소에 적힌 것**만 믿는다.
     전환 기간에는 기존 익명 접근으로 accounts 문서를 고칠 수 있어, accounts 의
     role 을 믿으면 누구나 스스로를 관리자로 만들 수 있다. secretRole 은
     staff_secrets(아무도 못 읽고 못 쓰는 곳)에서 온다. */
  const trusted = account.secretRole;
  const role = ROLES.indexOf(trusted) >= 0 ? trusted : "staff";
  if (trusted && trusted !== account.role) {
    /* 바깥에서 accounts 를 고친 흔적이다. 토큰은 잠긴 쪽을 따르고, 기록만 남긴다. */
    await deps.log({ event: "role_mismatch", username, shown: account.role, used: role, at: now });
  }
  const claims = {
    staff: true,
    role,
    username,
    provider: "cosmepack-staff",
  };
  const token = await deps.mintToken(uidOf(username), claims);

  await deps.recordAttempt(username, true);
  await deps.log({ event: "login_ok", username, role, at: now });

  /* ⚠️ 돌려주는 것에 비밀번호·해시가 들어가지 않는지 — 시험이 이 줄을 지킨다 */
  return {
    ok: true, status: 200,
    token,
    user: { username, displayName: account.name || username, role },
  };
}

/**
 * 계정관리 화면에서 직원을 등록·수정한다 (기준 4).
 * 관리자 토큰으로만 부를 수 있다. 권한은 **토큰에서만** 읽는다 (§340).
 */
async function saveStaffAccount(input, caller, deps) {
  if (!caller || caller.staff !== true || caller.role !== "admin") {
    return { ok: false, status: 403, code: "NOT_ADMIN", message: "관리자만 계정을 관리할 수 있습니다." };
  }
  const username = normLogin(input && input.username);
  if (!username) return { ok: false, status: 400, code: "EMPTY", message: "아이디를 입력해주세요." };

  const role = ROLES.indexOf(input && input.role) >= 0 ? input.role : "staff";
  const name = String((input && input.name) || "").trim();
  const active = input && input.active === false ? false : true;

  await deps.putAccount(username, { username, name, role, active });

  /* 비밀번호를 같이 보냈을 때만 바꾼다. 안 보내면 기존 것을 그대로 둔다. */
  let passwordSet = false;
  if (input && input.password) {
    const hash = await hashPassword(String(input.password));
    await deps.putSecretHash(username, hash);
    /* 새 비밀번호는 잠긴 저장소에만 둔다 — accounts 에 남아 있던 평문 칸은 지운다 */
    if (deps.clearLegacyPassword) {
      try { await deps.clearLegacyPassword(username); }
      catch (e) { await deps.log({ event: "legacy_password_clear_failed", username, at: deps.now ? deps.now() : Date.now() }); }
    }
    passwordSet = true;
  }
  /* 권한은 잠긴 저장소에도 적어 둔다 — 로그인할 때 믿는 것은 이쪽이다 (§111) */
  if (deps.putSecretRole) await deps.putSecretRole(username, role);

  await deps.log({ event: "account_saved", username, role, active, passwordSet, by: caller.username, at: deps.now ? deps.now() : Date.now() });

  /* ⚠️ 비밀번호도 해시도 돌려주지 않는다 (기준 7) */
  return { ok: true, status: 200, user: { username, displayName: name || username, role, active }, passwordSet };
}

/** 계정 사용중지 — 지우지 않고 막는다 (기존 기록 보존) */
async function setStaffActive(username, active, caller, deps) {
  if (!caller || caller.staff !== true || caller.role !== "admin") {
    return { ok: false, status: 403, code: "NOT_ADMIN", message: "관리자만 계정을 관리할 수 있습니다." };
  }
  const u = normLogin(username);
  const account = await deps.getAccount(u);
  if (!account) return { ok: false, status: 404, code: "NO_ACCOUNT", message: "등록되지 않은 아이디입니다." };
  await deps.putAccount(u, { ...account, secretHash: undefined, active: !!active });
  if (deps.revokeTokens) await deps.revokeTokens(uidOf(u));
  await deps.log({ event: active ? "account_enabled" : "account_disabled", username: u, by: caller.username, at: deps.now ? deps.now() : Date.now() });
  return { ok: true, status: 200 };
}

module.exports = { ROLES, LOCK, uidOf, staffLogin, saveStaffAccount, setStaffActive };
