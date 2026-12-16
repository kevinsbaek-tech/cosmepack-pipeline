/* ═══════════════════════════════════════════════════════════════════════
   비밀번호 보관 — Argon2id

   13차 §320 — "비밀번호는 Argon2id 또는 검증된 bcrypt 등 비밀번호 전용
   해싱 방식으로 보관해주세요. 단순 SHA-256 해싱이나 복호화 가능한
   비밀번호 저장 방식은 사용하지 마세요."

   그래서
     · 새로 저장하는 비밀번호는 전부 Argon2id 입니다.
     · 되돌릴 수 없습니다. 서버도 원문을 알 수 없습니다.
     · 기존에 bcrypt 로 저장된 것이 있다면 그대로 확인은 되고(제작관리와
       같은 방식), 다음 로그인 때 Argon2id 로 조용히 바꿔 답니다.
     · SHA-256 이나 평문은 **확인 자체를 거부**합니다. 그런 값이 남아 있으면
       비밀번호 재설정을 받도록 안내합니다.

   ⚠️ 이 파일은 해시만 다룹니다. 원문 비밀번호를 적거나 로그에 남기지
      않습니다 (13차 §322).
   ═══════════════════════════════════════════════════════════════════════ */

"use strict";

const crypto = require("crypto");

/* Argon2id 설정 — OWASP 권고(메모리 19MiB·반복 2·병렬 1) 이상으로 잡는다.
   서버리스에서도 한 번 계산에 100ms 안팎이라 로그인 체감에 지장이 없다. */
const ARGON2 = Object.freeze({
  memoryCost: 19456, // KiB = 19 MiB
  timeCost: 2,
  parallelism: 1,
});

/** 쓸 수 있는 보관 방식인지 — 접두사만 보고 가린다. */
function hashKind(stored) {
  const s = String(stored || "");
  if (s.startsWith("$argon2id$")) return "argon2id";
  if (s.startsWith("$2a$") || s.startsWith("$2b$") || s.startsWith("$2y$")) return "bcrypt";
  if (s === "") return "none";
  return "unsupported"; // 평문·SHA-256 등 — 확인하지 않는다
}

/** 지금 저장된 값이 "다시 해시해 둬야 하는" 것인지 (bcrypt → Argon2id 승급) */
function needsUpgrade(stored) {
  return hashKind(stored) === "bcrypt";
}

/* argon2 · bcrypt 모듈은 서버에서만 불러온다. 없으면 즉시 알려 준다 —
   조용히 약한 방식으로 내려가지 않는다. */
function loadArgon2() {
  try {
    return require("@node-rs/argon2");
  } catch (e) {
    const err = new Error("Argon2id 모듈을 불러오지 못했습니다. @node-rs/argon2 설치가 필요합니다.");
    err.code = "ARGON2_MISSING";
    throw err;
  }
}

function loadBcrypt() {
  try {
    return require("bcryptjs");
  } catch (e) {
    const err = new Error("bcrypt 모듈을 불러오지 못했습니다.");
    err.code = "BCRYPT_MISSING";
    throw err;
  }
}

/** 새 비밀번호를 Argon2id 로 만든다. 돌려주는 것은 해시 문자열뿐이다. */
async function hashPassword(plain) {
  const p = String(plain == null ? "" : plain);
  if (p.length < 4) {
    const err = new Error("비밀번호가 너무 짧습니다.");
    err.code = "TOO_SHORT";
    throw err;
  }
  const argon2 = loadArgon2();
  return await argon2.hash(p, {
    algorithm: 2, // Argon2id
    memoryCost: ARGON2.memoryCost,
    timeCost: ARGON2.timeCost,
    parallelism: ARGON2.parallelism,
  });
}

/**
 * 비밀번호가 맞는지 확인한다.
 * @returns {Promise<{ok: boolean, kind: string, upgradeTo?: string}>}
 *   ok        맞으면 true
 *   kind      어떤 방식으로 보관돼 있었는지
 *   upgradeTo 맞았고 승급이 필요하면, 새로 저장할 Argon2id 해시
 * ⚠️ 어떤 경우에도 원문을 돌려주지 않는다.
 */
async function verifyPassword(plain, stored) {
  const p = String(plain == null ? "" : plain);
  const kind = hashKind(stored);

  if (kind === "none" || kind === "unsupported") {
    /* 평문·SHA-256 등 — 맞든 틀리든 통과시키지 않는다 (13차 §320).
       계정관리에서 비밀번호를 다시 정해야 한다. */
    return { ok: false, kind };
  }

  if (kind === "argon2id") {
    const argon2 = loadArgon2();
    let ok = false;
    try { ok = await argon2.verify(String(stored), p); } catch (e) { ok = false; }
    return { ok, kind };
  }

  /* bcrypt — 제작관리와 같은 방식이라 그대로 확인되지만, 맞으면 Argon2id 로 올린다 */
  const bcrypt = loadBcrypt();
  let ok = false;
  try { ok = await bcrypt.compare(p, String(stored)); } catch (e) { ok = false; }
  if (!ok) return { ok: false, kind };
  let upgradeTo;
  try { upgradeTo = await hashPassword(p); } catch (e) { upgradeTo = undefined; }
  return { ok: true, kind, upgradeTo };
}

/** 로그인 아이디 정규화 — 기존 화면(normLogin)과 같은 규칙이어야 한다 (기준 2) */
function normLogin(v) {
  return String(v == null ? "" : v).trim().toLowerCase();
}

/** 타이밍 차이로 아이디 존재 여부가 새지 않도록 쓰는 더미 해시 비교 */
async function dummyVerify() {
  try {
    const argon2 = loadArgon2();
    await argon2.verify(
      "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$" +
        crypto.randomBytes(32).toString("base64").replace(/=+$/, ""),
      "x",
    );
  } catch (e) { /* 실패해도 상관없다 — 시간만 쓰면 된다 */ }
}

module.exports = { ARGON2, hashKind, needsUpgrade, hashPassword, verifyPassword, normLogin, dummyVerify };
