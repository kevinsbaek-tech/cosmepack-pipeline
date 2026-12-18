/* 직원 인증 서버 — 실제 동작 시험 (가짜 deps, 네트워크 없음)
   ⚠️ 운영 Firestore 와 운영 인증정보를 쓰지 않는다 (13차 §372). */
"use strict";

const path = require("path");
const { staffLogin, saveStaffAccount, setStaffActive, uidOf, LOCK } =
  require(path.join(__dirname, "..", "..", "api", "_lib", "staff-auth.js"));
const { hashPassword, verifyPassword, hashKind } =
  require(path.join(__dirname, "..", "..", "api", "_lib", "password.js"));

let pass = 0; const fails = [];
function ok(name, cond) { if (cond) pass += 1; else fails.push(name); }
function eq(name, a, b) { ok(name + ` (받은 값: ${JSON.stringify(a)})`, JSON.stringify(a) === JSON.stringify(b)); }

/* ── 가짜 환경 ── */
function makeWorld(accounts, secrets) {
  const world = {
    accounts: new Map(Object.entries(accounts || {})),
    secrets: new Map(Object.entries(secrets || {})),
    secretRoles: new Map(),
    attempts: new Map(),
    logs: [],
    minted: [],
    revoked: [],
    t: 1700000000000,
  };
  /* 잠긴 저장소에 자리가 있는 아이디들 */
  world.enrolled = new Set();
  world.cleared = [];
  world.deps = {
    now: () => world.t,
    getAccount: async (u) => {
      const a = world.accounts.get(u);
      if (!a) return null;
      return Object.assign({}, a, {
        /* 잠긴 저장소에 자리가 있는가 — 해시나 권한 중 하나라도 있으면 등록된 것으로 본다.
           (시험에서 일부러 자리를 비우려면 world.enrolled.delete(u) 를 쓴다) */
        secretExists: world.enrolled.has(u),
        secretHash: world.secrets.get(u) || "",
        secretRole: world.secretRoles.get(u) || "",
        legacyPassword: a.legacyPassword || "",
      });
    },
    putAccount: async (u, v) => { world.accounts.set(u, Object.assign({}, v)); },
    putSecretHash: async (u, h) => { world.secrets.set(u, h); world.enrolled.add(u); },
    clearLegacyPassword: async (u) => {
      const a = world.accounts.get(u);
      if (a) { delete a.legacyPassword; world.cleared.push(u); }
    },
    putSecretRole: async (u, r) => { world.secretRoles.set(u, r); world.enrolled.add(u); },
    mintToken: async (uid, claims) => { world.minted.push({ uid, claims }); return "TOKEN:" + uid; },
    revokeTokens: async (uid) => { world.revoked.push(uid); },
    log: async (e) => { world.logs.push(e); },
    recordAttempt: async (u, okFlag) => {
      const s = world.attempts.get(u) || { fails: 0, lockedUntil: 0, first: world.t };
      if (okFlag === null) return s;
      if (okFlag) { world.attempts.set(u, { fails: 0, lockedUntil: 0, first: world.t }); return world.attempts.get(u); }
      if (world.t - s.first > LOCK.windowMs) { s.fails = 0; s.first = world.t; }
      s.fails += 1;
      if (s.fails >= LOCK.maxFails) s.lockedUntil = world.t + LOCK.lockMs;
      world.attempts.set(u, s);
      return s;
    },
  };
  /* 시험 자료를 만들 때 권한도 잠긴 쪽에 함께 넣어 둔다 (운영과 같은 모양).
     잠긴 쪽에 자리가 있어야 로그인이 되므로 등록 표시도 함께 한다. */
  for (const [u, a] of world.accounts) { world.secretRoles.set(u, a.role || "staff"); world.enrolled.add(u); }
  for (const u of world.secrets.keys()) world.enrolled.add(u);
  return world;
}

(async () => {
  /* ═══════ 1. 비밀번호 보관 방식 ═══════ */
  const h = await hashPassword("비밀번호1234");
  ok("Argon2id 로 저장된다", hashKind(h) === "argon2id");
  ok("해시에 원문이 들어 있지 않다", h.indexOf("비밀번호1234") < 0);
  ok("같은 비밀번호라도 해시가 매번 다르다", (await hashPassword("비밀번호1234")) !== h);
  eq("맞는 비밀번호를 통과시킨다", (await verifyPassword("비밀번호1234", h)).ok, true);
  eq("틀린 비밀번호를 막는다", (await verifyPassword("비밀번호1235", h)).ok, false);
  eq("빈 비밀번호를 막는다", (await verifyPassword("", h)).ok, false);

  /* 13차 §320 — SHA-256 이나 평문으로 저장된 것은 맞아도 통과시키지 않는다 */
  const crypto = require("crypto");
  const sha = crypto.createHash("sha256").update("비밀번호1234").digest("hex");
  eq("★SHA-256 으로 저장된 값은 통과시키지 않는다", (await verifyPassword("비밀번호1234", sha)).ok, false);
  eq("★평문으로 저장된 값은 통과시키지 않는다", (await verifyPassword("비밀번호1234", "비밀번호1234")).ok, false);
  eq("★빈 값으로 저장된 계정도 통과시키지 않는다", (await verifyPassword("", "")).ok, false);

  let short = null; try { await hashPassword("12"); } catch (e) { short = e.code; }
  eq("너무 짧은 비밀번호는 저장되지 않는다", short, "TOO_SHORT");

  /* ═══════ 2. 로그인 ═══════ */
  {
    const w = makeWorld(
      { kim: { username: "kim", name: "김대리", role: "staff", active: true },
        admin: { username: "admin", name: "대표", role: "admin", active: true } },
      { kim: await hashPassword("kim1234"), admin: await hashPassword("admin1234") },
    );

    const r = await staffLogin({ username: "kim", password: "kim1234" }, w.deps);
    eq("맞는 아이디·비밀번호로 로그인된다", r.ok, true);
    eq("권한이 토큰에 들어간다", w.minted[0].claims.role, "staff");
    eq("직원 표시가 토큰에 들어간다", w.minted[0].claims.staff, true);
    eq("발급처 표시가 토큰에 들어간다", w.minted[0].claims.provider, "cosmepack-staff");
    eq("uid 는 아이디에서 만든다", w.minted[0].uid, "staff:kim");
    eq("화면에 쓸 이름을 돌려준다", r.user.displayName, "김대리");

    const body = JSON.stringify(r);
    ok("★응답에 비밀번호 원문이 없다", body.indexOf("kim1234") < 0);
    ok("★응답에 해시가 없다", body.indexOf("$argon2id$") < 0);
    ok("★응답에 secretHash 칸이 없다", body.indexOf("secretHash") < 0);
    ok("★기록에 비밀번호가 남지 않는다", JSON.stringify(w.logs).indexOf("kim1234") < 0);

    eq("아이디 대소문자를 가리지 않는다", (await staffLogin({ username: " KIM ", password: "kim1234" }, w.deps)).ok, true);

    const bad = await staffLogin({ username: "kim", password: "틀린비번" }, w.deps);
    eq("틀린 비밀번호는 막힌다", bad.ok, false);
    eq("틀린 비밀번호의 상태코드", bad.status, 401);

    const none = await staffLogin({ username: "없는사람", password: "아무거나" }, w.deps);
    eq("없는 아이디는 막힌다", none.ok, false);
    eq("★없는 아이디와 틀린 비밀번호의 안내문이 같다", none.message, bad.message);

    const ad = await staffLogin({ username: "admin", password: "admin1234" }, w.deps);
    eq("관리자는 admin 권한을 받는다", w.minted[w.minted.length - 1].claims.role, "admin");
    eq("관리자도 같은 화면으로 로그인한다", ad.ok, true);
  }

  /* ═══════ 3. 사용중지·잠김 ═══════ */
  {
    const w = makeWorld({ lee: { username: "lee", name: "이과장", role: "staff", active: false } },
      { lee: await hashPassword("lee1234") });
    const r = await staffLogin({ username: "lee", password: "lee1234" }, w.deps);
    eq("사용중지된 계정은 막힌다", r.ok, false);
    eq("사용중지 상태코드", r.status, 403);
    eq("사용중지 계정에는 토큰을 발급하지 않는다", w.minted.length, 0);
  }
  {
    const w = makeWorld({ park: { username: "park", name: "박주임", role: "staff", active: true } },
      { park: await hashPassword("park1234") });
    for (let i = 0; i < LOCK.maxFails; i++) await staffLogin({ username: "park", password: "x" }, w.deps);
    const locked = await staffLogin({ username: "park", password: "park1234" }, w.deps);
    eq("여러 번 틀리면 잠긴다", locked.code, "LOCKED");
    eq("잠긴 동안에는 맞는 비밀번호도 안 통한다", locked.ok, false);
    w.t += LOCK.lockMs + 1000;
    eq("잠김이 풀리면 다시 들어온다", (await staffLogin({ username: "park", password: "park1234" }, w.deps)).ok, true);
  }

  /* ═══════ 4. bcrypt → Argon2id 조용한 승급 ═══════ */
  {
    let bcrypt = null;
    try { bcrypt = require("bcryptjs"); } catch (e) { bcrypt = null; }
    if (bcrypt) {
      const old = bcrypt.hashSync("choi1234", 10);
      const w = makeWorld({ choi: { username: "choi", name: "최차장", role: "staff", active: true } }, { choi: old });
      eq("예전 bcrypt 해시로도 로그인된다", (await staffLogin({ username: "choi", password: "choi1234" }, w.deps)).ok, true);
      ok("★로그인하면서 Argon2id 로 올라간다", hashKind(w.secrets.get("choi")) === "argon2id");
      ok("직원은 아무것도 하지 않았다 (추가 가입 요구 없음)",
        w.logs.some((l) => l.event === "secret_upgraded"));
    } else {
      fails.push("bcryptjs 가 없어 승급 시험을 돌리지 못했다");
    }
  }

  /* ═══════ 5. 평문으로 남아 있는 계정 ═══════ */
  {
    const w = makeWorld({ old: { username: "old", name: "구계정", role: "staff", active: true } }, { old: "1234" });
    const r = await staffLogin({ username: "old", password: "1234" }, w.deps);
    eq("★평문 계정은 맞는 비밀번호여도 통과하지 않는다", r.ok, false);
    eq("비밀번호 재설정을 안내한다", r.code, "NEEDS_RESET");
    eq("평문 계정에는 토큰을 발급하지 않는다", w.minted.length, 0);
  }

  /* ═══════ 6. 계정관리 — 관리자만 ═══════ */
  {
    const w = makeWorld({}, {});
    const asStaff = { staff: true, role: "staff", username: "kim" };
    const asAdmin = { staff: true, role: "admin", username: "admin" };

    eq("★직원은 계정을 등록할 수 없다",
      (await saveStaffAccount({ username: "new", password: "new1234", role: "admin" }, asStaff, w.deps)).status, 403);
    eq("★로그인하지 않은 사람은 계정을 등록할 수 없다",
      (await saveStaffAccount({ username: "new", password: "new1234" }, null, w.deps)).status, 403);
    eq("★직원 표시가 없는 토큰은 관리자로 보지 않는다",
      (await saveStaffAccount({ username: "new", password: "new1234" }, { role: "admin", username: "x" }, w.deps)).status, 403);

    const made = await saveStaffAccount({ username: "New ", name: "신입", password: "new1234", role: "staff" }, asAdmin, w.deps);
    eq("관리자는 계정을 등록한다", made.ok, true);
    eq("아이디는 정규화해서 저장한다", w.accounts.has("new"), true);
    ok("★등록 응답에 비밀번호·해시가 없다",
      JSON.stringify(made).indexOf("new1234") < 0 && JSON.stringify(made).indexOf("$argon2id$") < 0);
    ok("비밀번호는 Argon2id 로 저장된다", hashKind(w.secrets.get("new")) === "argon2id");
    eq("등록한 계정으로 바로 로그인된다", (await staffLogin({ username: "new", password: "new1234" }, w.deps)).ok, true);

    const before = w.secrets.get("new");
    await saveStaffAccount({ username: "new", name: "신입(수정)", role: "staff" }, asAdmin, w.deps);
    eq("★비밀번호를 안 보내면 기존 비밀번호가 그대로다", w.secrets.get("new"), before);
    eq("이름은 바뀐다", w.accounts.get("new").name, "신입(수정)");

    await saveStaffAccount({ username: "new", password: "reset5678", role: "staff" }, asAdmin, w.deps);
    eq("재설정한 비밀번호로 로그인된다", (await staffLogin({ username: "new", password: "reset5678" }, w.deps)).ok, true);
    eq("예전 비밀번호로는 못 들어온다", (await staffLogin({ username: "new", password: "new1234" }, w.deps)).ok, false);

    eq("★직원은 계정을 중지할 수 없다", (await setStaffActive("new", false, asStaff, w.deps)).status, 403);
    eq("관리자는 계정을 중지한다", (await setStaffActive("new", false, asAdmin, w.deps)).ok, true);
    eq("중지하면 못 들어온다", (await staffLogin({ username: "new", password: "reset5678" }, w.deps)).ok, false);
    eq("중지하면 이미 받은 토큰도 거둔다", w.revoked.indexOf("staff:new") >= 0, true);
    eq("★중지해도 계정 기록은 남는다 (지우지 않는다)", w.accounts.has("new"), true);
    eq("다시 켜면 들어온다", (await setStaffActive("new", true, asAdmin, w.deps)).ok, true);
    eq("다시 켠 뒤 로그인된다", (await staffLogin({ username: "new", password: "reset5678" }, w.deps)).ok, true);
    ok("★중지·해제가 비밀번호를 지우지 않는다", hashKind(w.secrets.get("new")) === "argon2id");
  }

  /* ═══════ 7. 빈 입력 ═══════ */
  {
    const w = makeWorld({}, {});
    eq("아이디가 비면 막는다", (await staffLogin({ username: "", password: "x" }, w.deps)).code, "EMPTY");
    eq("비밀번호가 비면 막는다", (await staffLogin({ username: "kim", password: "" }, w.deps)).code, "EMPTY");
    eq("빈 입력에는 계정 조회도 하지 않는다", w.logs.length, 0);
  }

  /* ═══════ 7-2. ★ 16차 §111 — 바깥에서 accounts 를 고쳐도 권한이 안 바뀐다 ═══════ */
  {
    const w = makeWorld(
      { kim: { username: "kim", name: "김대리", role: "staff", active: true } },
      { kim: await hashPassword("kim1234") },
    );

    /* 전환 기간에는 익명 사용자가 accounts 문서를 고칠 수 있다.
       누군가 자기 계정의 role 을 admin 으로 바꿔 써 넣었다고 하자. */
    w.accounts.set("kim", { username: "kim", name: "김대리", role: "admin", active: true });

    const r = await staffLogin({ username: "kim", password: "kim1234" }, w.deps);
    eq("로그인 자체는 된다", r.ok, true);
    eq("★accounts 를 고쳐도 토큰 권한은 그대로 staff", w.minted[0].claims.role, "staff");
    eq("★응답에 적힌 권한도 staff", r.user.role, "staff");
    ok("★어긋난 것을 기록에 남긴다", w.logs.some((l) => l.event === "role_mismatch"));

    /* ═══════ 전환 — 잠긴 저장소에 자리가 없으면 못 들어온다 ═══════ */
    {
      const w2 = await makeWorld(
        { ghost: { username: "ghost", name: "쓰지않는계정", role: "admin", active: true } },
        {},
      );
      w2.enrolled.delete("ghost");                 // 잠긴 저장소에 자리가 없다
      w2.accounts.get("ghost").legacyPassword = "ghost123";
      const r2 = await staffLogin({ username: "ghost", password: "ghost123" }, w2.deps);
      eq("★등록되지 않은 아이디는 비밀번호가 맞아도 못 들어온다", r2.ok, false);
      eq("★이유를 자세히 알려 주지 않는다", r2.status, 401);
      ok("★기록에는 남는다", w2.logs.some((l) => l.reason === "not_enrolled"));
    }

    /* ═══════ 전환 — 쓰던 비밀번호로 한 번에 옮겨진다 ═══════ */
    {
      const w3 = await makeWorld(
        { lee: { username: "lee", name: "이수림", role: "staff", active: true } },
        {},                                        // 아직 해시가 없다
      );
      w3.secretRoles.set("lee", "staff");
      w3.enrolled.add("lee");                      // 자리는 있다
      w3.accounts.get("lee").legacyPassword = "쓰던비번1234";

      const bad = await staffLogin({ username: "lee", password: "틀린비번" }, w3.deps);
      eq("★틀린 비밀번호로는 옮겨지지 않는다", bad.ok, false);
      ok("★옮겨진 기록도 없다", !w3.logs.some((l) => l.event === "legacy_migrated"));

      const good = await staffLogin({ username: "lee", password: "쓰던비번1234" }, w3.deps);
      eq("★쓰던 비밀번호 그대로 로그인된다", good.ok, true);
      ok("★그 자리에서 Argon2id 로 바뀌어 저장된다", hashKind(w3.secrets.get("lee")) === "argon2id");
      ok("★옮긴 것을 기록에 남긴다", w3.logs.some((l) => l.event === "legacy_migrated"));
      ok("★응답에 비밀번호가 들어 있지 않다", JSON.stringify(good).indexOf("쓰던비번1234") < 0);

      ok("★옮긴 뒤 accounts 의 평문 비밀번호가 지워진다", w3.cleared.indexOf("lee") >= 0);
      ok("★지웠다는 기록을 남긴다", w3.logs.some((l) => l.event === "legacy_password_cleared"));

      /* 두 번째 로그인은 옮기는 길을 쓰지 않는다 — 이미 해시가 있다 */
      w3.logs.length = 0;
      const again = await staffLogin({ username: "lee", password: "쓰던비번1234" }, w3.deps);
      eq("두 번째도 그대로 로그인된다", again.ok, true);
      ok("★두 번째에는 옮기는 길을 쓰지 않는다", !w3.logs.some((l) => l.event === "legacy_migrated"));
    }

    /* ═══════ 전환 — 옮기는 길을 닫을 수 있다 ═══════ */
    {
      const w4 = await makeWorld(
        { park: { username: "park", name: "박직원", role: "staff", active: true } },
        {},
      );
      w4.enrolled.add("park");
      w4.accounts.get("park").legacyPassword = "쓰던비번1234";
      w4.deps.allowLegacyMigration = false;
      const r4 = await staffLogin({ username: "park", password: "쓰던비번1234" }, w4.deps);
      eq("★닫아 두면 쓰던 비밀번호로 들어오지 못한다", r4.ok, false);
      eq("★비밀번호를 다시 정하라고 알려 준다", r4.code, "NEEDS_RESET");
    }

    /* 그 토큰으로는 계정관리도 못 한다 */
    const caller = { staff: true, role: w.minted[0].claims.role, username: "kim" };
    eq("★올린 척한 권한으로 계정을 만들 수 없다",
      (await saveStaffAccount({ username: "zz", password: "zz1234" }, caller, w.deps)).status, 403);

    /* 관리자가 제대로 올려 주면 그때는 바뀐다 */
    const admin = { staff: true, role: "admin", username: "admin" };
    await saveStaffAccount({ username: "kim", name: "김대리", role: "admin" }, admin, w.deps);
    const r2 = await staffLogin({ username: "kim", password: "kim1234" }, w.deps);
    eq("관리자가 올려 주면 관리자가 된다", r2.user.role, "admin");
  }

  /* ═══════ 7-3. 권한이 잠긴 쪽에 없는 옛 계정 ═══════ */
  {
    const w = makeWorld(
      { old: { username: "old", name: "구계정", role: "admin", active: true } },
      { old: await hashPassword("old1234") },
    );
    w.secretRoles.clear();                       // 아직 안 옮긴 상태를 만든다
    const r = await staffLogin({ username: "old", password: "old1234" }, w.deps);
    eq("로그인은 된다", r.ok, true);
    eq("★잠긴 쪽에 권한이 없으면 가장 낮은 권한으로 본다", r.user.role, "staff");
  }

  /* ═══════ 8. uid 규칙 ═══════ */
  eq("uid 규칙", uidOf(" KIM "), "staff:kim");

  console.log(`직원 인증 서버 — 통과 ${pass}건 / 실패 ${fails.length}건`);
  for (const f of fails) console.log("  실패: " + f);
  process.exit(fails.length ? 1 : 0);
})();
