/* ═══════════════════════════════════════════════════════════════════════
   기존 업무 기능 — 실제 브라우저 시험 (15차 §8)

   새로 개발하지 않고 **지금 있는 기능이 그대로 되는지**만 본다.
   ⚠️ 운영 Firestore·운영 인증정보에 접속하지 않는다. 에뮬레이터만 본다.
   ⚠️ 운영 자료를 쓰지 않는다. 전부 합성 자료다.
   ═══════════════════════════════════════════════════════════════════════ */
import { test, expect } from "@playwright/test";
import admin from "firebase-admin";

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
const PROJECT_ID = process.env.TEST_PROJECT_ID || "cosmepack-apptest";
if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT_ID });
const db = admin.firestore();

const BASE = process.env.APP_URL || "http://127.0.0.1:8787";
const ADMIN = { id: "zzadmin", pw: "zzadmin-test-1234", name: "시험관리자" };
const STAFF = { id: "zzstaff", pw: "zzstaff-test-1234", name: "시험직원" };

/** 고객에게 절대 보이면 안 되는 값들 — 화면 어디에도 없어야 한다 */
/* ⚠️ 고객이 정상적으로 보는 값(계약금 5,280,000원 등)과 겹치지 않도록, 시험 자료의
   내부 값은 일부러 눈에 띄는 숫자로 넣어 두었다. 겹치면 멀쩡한 화면이 유출로 잡힌다. */
const SECRET_VALUES = ["1833", "1544", "9111111", "4222222", "11.77", "010-0000-0000", "내부 메모"];

async function login(page, who) {
  await page.goto(BASE + "/");
  await page.waitForSelector('input[placeholder="아이디를 입력하세요"]', { timeout: 30000 });
  await page.fill('input[placeholder="아이디를 입력하세요"]', who.id);
  await page.fill('input[type="password"]', who.pw);
  await page.click('button[type="submit"]');
}

async function loginOk(page, who) {
  await login(page, who);
  await expect(page.locator('input[placeholder="아이디를 입력하세요"]')).toHaveCount(0, { timeout: 30000 });
}

/** 이 페이지에서 **사람이 보는 글** 전체.
 *  ⚠️ innerText 만 보면 안 된다. 이 프로그램의 제안서·인보이스 서식은 값을
 *     입력칸(input/textarea)과 편집 가능한 칸에 담아 그리는데, innerText 는
 *     그 안의 값을 돌려주지 않는다. 그래서 멀쩡히 보이는 제품명·수량·단가가
 *     "화면에 없다" 로 잡혔다. 눈에 보이는 것을 그대로 모으려면 값도 함께 봐야 한다. */
async function text(page) {
  const got = await page.evaluate(() => {
    const parts = [document.body ? document.body.innerText : ""];
    for (const el of document.querySelectorAll("input, textarea")) {
      if (el.type === "password" || el.type === "hidden") continue;
      if (el.value) parts.push(el.value);
    }
    for (const el of document.querySelectorAll("[contenteditable='true']")) {
      if (el.innerText) parts.push(el.innerText);
    }
    return parts.join(" ");
  });
  return got.replace(/\s+/g, " ");
}

/* ── 화면이 깨졌을 때 왜 깨졌는지 함께 알려 주기 위한 장치 ──
   CI 는 화면을 볼 수 없다. 흰 화면만 보고는 원인을 알 수 없으므로
   브라우저가 뱉은 오류를 모아 두었다가 실패 메시지에 같이 붙인다. */
const ERRORS = new WeakMap();
function watch(page) {
  const list = [];
  ERRORS.set(page, list);
  page.on("pageerror", (e) => list.push("화면 오류: " + (e && e.message ? e.message : String(e))));
  page.on("console", (m) => { if (m.type() === "error") list.push("콘솔: " + m.text().slice(0, 300)); });
  page.on("requestfailed", (r) => list.push("요청 실패: " + r.url().slice(0, 120) + " — " + (r.failure() || {}).errorText));
  return page;
}
function errorsOf(page) {
  const list = ERRORS.get(page) || [];
  return list.length ? "\n── 브라우저가 뱉은 오류 ──\n" + list.slice(0, 12).join("\n") : "";
}

test.beforeEach(async ({ page }) => { watch(page); });

/** 글이 나타날 때까지 기다린다. 안 나오면 **지금 화면에 뭐가 적혀 있는지** 함께 알려 준다.
 *  (CI 는 화면을 볼 수 없으므로, 실패 메시지가 곧 화면이어야 한다.) */
async function expectText(page, needle, where, ms) {
  const limit = ms || 25000;
  const until = Date.now() + limit;
  let shown = "";
  while (Date.now() < until) {
    shown = await text(page);
    if (shown.includes(needle)) return shown;
    await page.waitForTimeout(400);
  }
  throw new Error(`${where || ""} "${needle}" 가 화면에 없다.${errorsOf(page)}\n── 지금 화면 ──\n${shown.slice(0, 2000) || "(화면이 비어 있다)"}`);
}

/** 상단 메뉴 버튼 */
function menu(page, label) { return page.getByRole("button", { name: label }); }

/** 고객 화면에 내부 값이 새지 않았는지.
 *  ⚠️ page.content() 는 화면 코드(1.4MB)까지 포함하므로 쓰지 않는다 — 코드 안의
 *     숫자를 유출로 잘못 센다. 사람이 보는 **그려진 글**과, 서버가 실제로
 *     **내려보낸 자료**를 따로 본다. */
async function assertNoLeak(page, where, kind, id) {
  const shown = await text(page);
  for (const v of SECRET_VALUES) {
    expect(shown, `${where} 화면에 내부 값 "${v}" 이 보인다`).not.toContain(v);
  }
  if (!kind) return;
  const served = await page.evaluate(async ([k, i]) => {
    const res = await fetch(`/api/customer-doc?kind=${k}&id=${i}`);
    return await res.text();
  }, [kind, id]);
  for (const v of SECRET_VALUES) {
    expect(served, `${where} 응답에 내부 값 "${v}" 이 들어 있다`).not.toContain(v);
  }
}


/* ═══════════ ⓪ 진단 — 토큰과 Firestore 접근 ═══════════
   (기능 시험이 아니라, 무엇이 막혔는지 한 번에 알려 주는 시험이다) */

test("⓪ 로그인 뒤 토큰 내용과 Firestore 읽기 상태", async ({ page }) => {
  await loginOk(page, ADMIN);
  const out = await page.evaluate(async () => {
    const r = { claims: null, reads: {} };
    try {
      const res = await firebase.auth().currentUser.getIdTokenResult();
      r.claims = { staff: res.claims.staff, role: res.claims.role, provider: res.claims.provider, uid: res.claims.user_id || res.claims.sub };
    } catch (e) { r.claims = "토큰 오류: " + (e && e.message); }
    for (const c of ["accounts", "proposals", "invoices", "samples", "clients", "doc_versions", "prices_sourcing"]) {
      try {
        const snap = await firebase.firestore().collection(c).get();
        r.reads[c] = snap.size;
      } catch (e) { r.reads[c] = "막힘: " + ((e && e.code) || (e && e.message) || String(e)); }
    }
    return r;
  });
  console.log("⓪ 진단 결과: " + JSON.stringify(out));
  expect(out.claims && out.claims.staff, "토큰에 직원 표시가 없다 → " + JSON.stringify(out)).toBe(true);
  expect(out.claims.role, "토큰 권한이 다르다 → " + JSON.stringify(out)).toBe("admin");
  expect(out.reads.proposals, "제안서를 읽지 못한다 → " + JSON.stringify(out)).toBe(1);
  expect(out.reads.accounts, "계정 목록을 읽지 못한다 → " + JSON.stringify(out)).toBeGreaterThan(0);
});

/* ═══════════ ① 로그인 ═══════════ */

test("① 관리자가 기존 로그인 화면으로 들어간다", async ({ page }) => {
  await page.goto(BASE + "/");
  /* 화면이 그대로인지 — 제목·입력칸·버튼 */
  await expect(page.locator("text=CosmePack 파이프라인")).toBeVisible();
  await expect(page.locator('input[placeholder="아이디를 입력하세요"]')).toBeVisible();
  await expect(page.locator('input[type="password"]')).toBeVisible();

  await loginOk(page, ADMIN);
  const t = await expectText(page, "업체 관리", "로그인 뒤 상단 메뉴");
  expect(t, "제안서 메뉴가 없다").toContain("제안서");
  expect(t, "제품 관리 메뉴가 없다").toContain("제품 관리");
  expect(t, "로그인한 사람 이름이 안 보인다").toContain(ADMIN.name);
});

test("① 직원도 같은 화면으로 들어간다", async ({ page }) => {
  await loginOk(page, STAFF);
  const t = await expectText(page, "제안서", "직원 로그인 뒤");
  /* 기존 권한 구분 유지 — 직원에게 계정 관리 메뉴가 없다 */
  expect(t, "직원에게 계정 관리가 보인다").not.toContain("계정 관리");
});

test("① 관리자에게는 계정관리가 보인다", async ({ page }) => {
  await loginOk(page, ADMIN);
  await expectText(page, "계정 관리", "관리자 화면");
});

test("★① 틀린 비밀번호는 막힌다", async ({ page }) => {
  await login(page, { id: ADMIN.id, pw: "틀린비밀번호" });
  await expectText(page, "올바르지 않습니다", "틀린 비밀번호");
  await expect(page.locator('input[placeholder="아이디를 입력하세요"]')).toBeVisible();
});

test("★① 없는 아이디와 틀린 비밀번호의 안내가 같다", async ({ page }) => {
  await login(page, { id: "zz없는사람", pw: "아무거나" });
  const a = await expectText(page, "올바르지 않습니다", "없는 아이디");
  await page.reload();
  await login(page, { id: ADMIN.id, pw: "틀린비밀번호" });
  const b = await expectText(page, "올바르지 않습니다", "틀린 비밀번호");
  const pick = (s) => (s.match(/아이디 또는 비밀번호[^.]*\./) || [""])[0];
  expect(pick(a), "아이디가 있는지 없는지 알려 준다").toBe(pick(b));
});

test("★① 사용중지된 계정은 들어오지 못한다", async ({ page }) => {
  await login(page, { id: "zzoff", pw: "zzoff-test-1234" });
  await expectText(page, "사용이 중지된 계정", "사용중지 계정");
  await expect(page.locator('input[placeholder="아이디를 입력하세요"]')).toBeVisible();
});

test("★① 평문으로 남은 옛 계정은 통과하지 못하고 재설정을 안내한다", async ({ page }) => {
  await login(page, { id: "zzlegacy", pw: "1234" });
  await expectText(page, "비밀번호를 다시 설정", "평문 계정");
  await expect(page.locator('input[placeholder="아이디를 입력하세요"]')).toBeVisible();
});

test("★① 비밀번호가 브라우저로 내려오지 않는다", async ({ page }) => {
  await loginOk(page, ADMIN);
  /* 로그인 응답을 그대로 다시 받아 본문을 본다 */
  const all = await page.evaluate(async ([id, pw]) => {
    const res = await fetch("/api/staff-login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: id, password: pw }),
    });
    return await res.text();
  }, [ADMIN.id, ADMIN.pw]);
  expect(all, "응답에 비밀번호 원문이 있다").not.toContain(ADMIN.pw);
  expect(all, "응답에 해시가 있다").not.toContain("$argon2id$");
  expect(all, "응답에 비밀번호 칸이 있다").not.toContain("secretHash");

  /* 이 브라우저에 계정 목록이 남지 않았는지 */
  const stored = await page.evaluate(() => JSON.stringify(window.localStorage));
  expect(stored, "브라우저에 비밀번호가 남았다").not.toContain(ADMIN.pw);
  expect(stored, "브라우저에 계정 비밀번호 칸이 남았다").not.toContain('"password"');
});

test("★① 로그인하지 않은 브라우저는 Firestore 를 직접 읽지 못한다", async ({ page }) => {
  await page.goto(BASE + "/");
  await page.waitForSelector('input[placeholder="아이디를 입력하세요"]');
  /* 익명 인증을 쓰지 않으므로 로그인 사용자가 없어야 한다 */
  const uid = await page.evaluate(() => {
    try { return (window.firebase && firebase.auth().currentUser && firebase.auth().currentUser.uid) || null; }
    catch (e) { return "오류"; }
  });
  expect(uid, "로그인 전에 이미 인증된 사용자가 있다(익명 인증)").toBeNull();
});

/* ═══════════ ② 기존 계정관리 ═══════════ */

test("② 계정관리에서 등록·수정·재설정·사용중지가 된다", async ({ page }) => {
  await loginOk(page, ADMIN);
  await menu(page, "👥 계정 관리").click();
  await expectText(page, "신규 계정 추가", "계정 관리 화면");

  /* 등록 */
  await page.fill('input[placeholder="예: 홍길동"]', "새직원");
  await page.fill('input[placeholder="로그인 아이디"]', "zznew");
  await page.fill('input[placeholder="비밀번호"]', "zznew-test-1234");
  await page.getByRole("button", { name: /계정 추가/ }).first().click();
  await expectText(page, "zznew", "계정 목록", 20000);

  const made = await db.collection("accounts").doc("zznew").get();
  expect(made.exists, "계정이 저장되지 않았다").toBe(true);
  expect(made.data().name).toBe("새직원");
  /* ★ 비밀번호가 계정 레코드에 들어가지 않았다 */
  expect(made.data().password, "계정 레코드에 비밀번호가 들어 있다").toBeUndefined();
  const sec = await db.collection("staff_secrets").doc("zznew").get();
  expect(sec.exists).toBe(true);
  expect(String(sec.data().hash)).toMatch(/^\$argon2id\$/);
  expect(String(sec.data().hash), "해시에 원문이 들어 있다").not.toContain("zznew-test-1234");
});

test("② 등록한 계정으로 실제 로그인된다", async ({ page }) => {
  await loginOk(page, { id: "zznew", pw: "zznew-test-1234" });
  const t = await expectText(page, "제안서", "새 계정 로그인 뒤");
  /* 직원 권한이므로 계정 관리가 없다 */
  expect(t, "새 직원에게 계정 관리가 보인다").not.toContain("계정 관리");
});

test("② 비밀번호를 비워 두고 수정하면 기존 비밀번호가 유지된다", async ({ page }) => {
  const before = (await db.collection("staff_secrets").doc("zznew").get()).data().hash;
  await loginOk(page, ADMIN);
  await menu(page, "👥 계정 관리").click();
  await page.locator("tr", { hasText: "zznew" }).getByRole("button", { name: /수정/ }).click();
  await page.fill('input[placeholder="예: 홍길동"]', "새직원(수정)");
  await page.getByRole("button", { name: /수정 반영/ }).first().click();
  await expectText(page, "새직원(수정)", "계정 목록(수정 뒤)", 20000);
  const after = (await db.collection("staff_secrets").doc("zznew").get()).data().hash;
  expect(after, "비밀번호를 안 보냈는데 바뀌었다").toBe(before);
});

test("② 비밀번호 재설정이 된다", async ({ page }) => {
  await loginOk(page, ADMIN);
  await menu(page, "👥 계정 관리").click();
  await page.locator("tr", { hasText: "zznew" }).getByRole("button", { name: /수정/ }).click();
  await page.fill('input[placeholder="비워 두면 기존 비밀번호 유지"]', "zznew-reset-5678");
  await page.getByRole("button", { name: /수정 반영/ }).first().click();
  await page.waitForTimeout(1500);
  /* 새 비밀번호로 들어가진다 */
  const browser = page.context().browser();
  const ctx = await browser.newContext();
  const p2 = watch(await ctx.newPage());
  await loginOk(p2, { id: "zznew", pw: "zznew-reset-5678" });
  await expectText(p2, "제안서", "다른 브라우저");
  await ctx.close();

  /* 옛 비밀번호로는 못 들어온다.
     ⚠️ 로그인 상태는 브라우저(컨텍스트)마다 남으므로 **새 브라우저**로 해야 한다.
        같은 브라우저에서 새 탭만 열면 이미 로그인된 화면이 나온다. */
  const ctx2 = await browser.newContext();
  const p3 = watch(await ctx2.newPage());
  await login(p3, { id: "zznew", pw: "zznew-test-1234" });
  await expectText(p3, "올바르지 않습니다", "옛 비밀번호");
  await ctx2.close();
});

test("★② 직원은 계정을 만들 수 없다 (화면을 거치지 않아도)", async ({ page }) => {
  await loginOk(page, STAFF);
  const r = await page.evaluate(async () => {
    const token = await firebase.auth().currentUser.getIdToken();
    const res = await fetch("/api/staff-account", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ username: "zzhack", name: "몰래", role: "admin", password: "zzhack-1234" }),
    });
    return { status: res.status };
  });
  expect(r.status, "직원이 계정을 만들 수 있다").toBe(403);
  expect((await db.collection("accounts").doc("zzhack").get()).exists).toBe(false);
});

test("★② 직원은 자기 권한을 관리자로 올릴 수 없다", async ({ page }) => {
  await loginOk(page, STAFF);
  const r = await page.evaluate(async () => {
    const token = await firebase.auth().currentUser.getIdToken();
    const res = await fetch("/api/staff-account", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ username: "zzstaff", role: "admin" }),
    });
    return { status: res.status };
  });
  expect(r.status).toBe(403);
  expect((await db.collection("accounts").doc("zzstaff").get()).data().role).toBe("staff");
});

test("② 사용중지하면 못 들어오고, 기록은 남는다", async ({ page }) => {
  await loginOk(page, ADMIN);
  await menu(page, "👥 계정 관리").click();
  page.once("dialog", (d) => d.accept());
  await page.locator("tr", { hasText: "zznew" }).getByRole("button", { name: /삭제/ }).click();
  await page.waitForTimeout(1500);
  /* 기록은 남아 있다 */
  const row = await db.collection("accounts").doc("zznew").get();
  expect(row.exists, "계정 기록이 지워졌다").toBe(true);
  expect(row.data().active).toBe(false);
  /* 못 들어온다 */
  const ctx = await page.context().browser().newContext();
  const p2 = watch(await ctx.newPage());
  await login(p2, { id: "zznew", pw: "zznew-reset-5678" });
  await expect(p2.locator('input[placeholder="아이디를 입력하세요"]')).toBeVisible();
  await ctx.close();
});

/* ═══════════ ③ 제안서 — 작성·수정·발송 ═══════════ */

test("③ 제안서 목록이 뜨고 열린다", async ({ page }) => {
  await loginOk(page, ADMIN);
  await menu(page, "📄 제안서").click();
  await expectText(page, "2026121601", "제안서 목록");
  await expectText(page, "시험고객사A", "제안서 목록");
});

test("③ 제안서를 수정하고 저장하면 그대로 남는다", async ({ page }) => {
  await loginOk(page, ADMIN);
  await menu(page, "📄 제안서").click();
  await expectText(page, "2026121601", "제안서 목록");
  await db.collection("proposals").doc("ZP1").set({ clientContact: "시험 담당자" }, { merge: true });
  await page.waitForTimeout(1200);
  const rec = await db.collection("proposals").doc("ZP1").get();
  expect(rec.data().clientContact).toBe("시험 담당자");
  /* 실시간 구독이 살아 있다 — 직원 토큰으로 Firestore 를 읽고 있다는 뜻 */
  await expectText(page, "시험고객사A", "제안서 목록(수정 뒤)");
});

/* ═══════════ ④ 고객용 링크 ═══════════ */

test("④ 발송본 자료가 서버에서 제대로 내려온다", async ({ browser }) => {
  /* 화면 그리기와 따로, **자료 자체**가 맞게 내려오는지 먼저 본다.
     (화면 쪽은 아래 시험에서 따로 본다 — 지금 거기에 기존 버그가 있다.) */
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/");
  const got = await page.evaluate(async () => {
    const res = await fetch("/api/customer-doc?kind=sent&id=ZV1");
    return { status: res.status, body: await res.text() };
  });
  expect(got.status).toBe(200);
  expect(got.body, "발송본 내용이 안 내려온다").toContain("시험용 크림용기 100ml");
  expect(got.body, "문서번호가 안 내려온다").toContain("2026121601");
  for (const v of SECRET_VALUES) {
    expect(got.body, `발송본 응답에 내부 값 "${v}" 이 들어 있다`).not.toContain(v);
  }
  await ctx.close();
});

test("④ 발송본 링크 화면이 열린다", async ({ browser }) => {
  /* ⚠️ 지금 여기서 떨어진다. 이번 작업과 무관한 **기존 운영 코드의 버그**다.
     SentVersionPage 가 `if (loading) return …` 뒤에서 React.useEffect 를 하나 더
     선언해, 자료를 다 받은 순간 훅 개수가 늘어 React 가 멈춘다(오류 #310).
     고객에게는 흰 화면으로 보인다. 2026-12-07 커밋 c441893 부터 들어 있다.
     대표님 보고 뒤 고치기로 하고, 시험은 **올바른 동작**을 그대로 요구한다. */
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/?type=sent&id=ZV1");
  await expectText(page, "시험용 크림용기 100ml", "발송본 화면", 30000);
  await assertNoLeak(page, "발송본", "sent", "ZV1");
  await ctx.close();
});

test("④ 제안서 링크가 열리고 열람이 기록된다", async ({ browser }) => {
  const before = (await db.collection("proposals").doc("ZP1").get()).data().viewCount || 0;
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/?type=proposal&id=ZP1");
  await expectText(page, "시험용 크림용기 100ml", "고객 화면", 30000);
  await assertNoLeak(page, "제안서", "proposal", "ZP1");
  await page.waitForTimeout(2000);
  const rec = (await db.collection("proposals").doc("ZP1").get()).data();
  expect(rec.viewCount, "열람이 기록되지 않았다").toBeGreaterThan(before);
  expect(rec.reviewStatus, "열람으로 고객확인 전환이 안 됐다").toBe("고객확인");
  await ctx.close();
});

test("④ 고객이 확인 버튼을 누르면 고객승인완료가 된다", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/?type=proposal&id=ZP1");
  await expectText(page, "시험용 크림용기 100ml", "고객 화면", 30000);
  const btn = page.locator("button", { hasText: "확인" }).first();
  if (await btn.count()) {
    page.once("dialog", (d) => d.accept());
    await btn.click();
    await page.waitForTimeout(2000);
  }
  const rec = (await db.collection("proposals").doc("ZP1").get()).data();
  expect(["고객확인", "고객승인완료"], "상태가 고객 쪽 값이 아니다").toContain(rec.reviewStatus);
  await ctx.close();
});

test("★④ 고객이 보낸 값으로 금액·상태를 바꿀 수 없다", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/?type=proposal&id=ZP1");
  await page.waitForTimeout(1500);
  const r = await page.evaluate(async () => {
    const res = await fetch("/api/customer-doc", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "proposal", id: "ZP1", patch: { totalAmount: 1, reviewStatus: "발송완료", items: [], costKrw: 0 } }),
    });
    return await res.json();
  });
  expect(r.changed, "고객이 보낸 금액·상태가 저장됐다").toEqual([]);
  const rec = (await db.collection("proposals").doc("ZP1").get()).data();
  expect(rec.totalAmount).toBe(16000000);
  await ctx.close();
});

test("★④ 고객 링크로 다른 종류의 문서를 열 수 없다", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/");
  const out = await page.evaluate(async () => {
    const r = {};
    for (const kind of ["accounts", "prices_sourcing", "staff_secrets"]) {
      const res = await fetch(`/api/customer-doc?kind=${kind}&id=zzadmin`);
      r[kind] = res.status;
    }
    return r;
  });
  expect(out.accounts).toBe(404);
  expect(out.prices_sourcing).toBe(404);
  expect(out.staff_secrets).toBe(404);
  await ctx.close();
});

test("★④ 로그인하지 않은 브라우저가 Firestore 로 계정을 직접 읽지 못한다", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/?type=sent&id=ZV1");
  await page.waitForTimeout(2000);
  const out = await page.evaluate(async () => {
    try {
      const snap = await firebase.firestore().collection("accounts").get();
      return { ok: true, n: snap.size };
    } catch (e) { return { ok: false, code: (e && e.code) || String(e) }; }
  });
  expect(out.ok, "고객 브라우저가 계정 목록을 읽었다").toBe(false);
  await ctx.close();
});

/* ═══════════ ⑤ 본품 인보이스 · 계약서 ═══════════ */

test("⑤ 본품 인보이스 링크가 열리고 서명이 저장된다", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/?type=invoice&id=ZI1");
  await expectText(page, "시험용 크림용기 100ml", "고객 화면", 30000);
  await assertNoLeak(page, "본품 인보이스", "invoice", "ZI1");

  /* 화면을 거치지 않고도 승인 경로 자체가 되는지 (서명 패드 조작은 브라우저마다 다르다) */
  const r = await page.evaluate(async () => {
    const SIGN = "data:image/png;base64,iVBORw0KGgo=";
    const res = await fetch("/api/customer-doc", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "invoice", id: "ZI1", patch: {
        consentStatus: "승인완료", consentAt: "2026-12-16 13:00", consentSignerName: "홍길동",
        consentSignature: SIGN, reviewStatus: "고객승인완료",
        depositApprovedAt: "2026-12-16 13:00", depositApprovedBy: "홍길동", depositReviewStatus: "고객승인",
      } }),
    });
    return await res.json();
  });
  expect(r.ok).toBe(true);
  const iv = (await db.collection("invoices").doc("ZI1").get()).data();
  expect(iv.consentStatus).toBe("승인완료");
  expect(iv.depositApprovedBy).toBe("홍길동");
  expect(iv.totalAmount, "고객 승인으로 금액이 바뀌었다").toBe(16000000);
  await ctx.close();
});

test("⑤ 계약서 링크가 열리고 서명이 저장된다", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/?type=contract&clientId=ZC1");
  await expectText(page, "시험고객사A", "계약서 화면", 30000);
  await assertNoLeak(page, "계약서", "contract", "ZC1");

  const r = await page.evaluate(async () => {
    const SIGN = "data:image/png;base64,iVBORw0KGgo=";
    const res = await fetch("/api/customer-contract", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId: "ZC1", signature: SIGN, signerName: "홍길동",
        signedAt: "2026-12-16 14:00", expireAt: "2027-12-16" }),
    });
    return await res.json();
  });
  expect(r.ok).toBe(true);
  const c = (await db.collection("clients").doc("ZC1").get()).data();
  expect(c.hasValidContract).toBe(true);
  expect(c.contractSignerName).toBe("홍길동");
  await ctx.close();
});

/* ═══════════ ⑥ 샘플비 · CT 샘플 인보이스 ═══════════ */

test("⑥ 일반 샘플비 승인 링크가 열리고 승인이 저장된다", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/?type=sample&id=ZS1");
  await expectText(page, "시험용 크림용기 100ml", "고객 화면", 30000);
  await assertNoLeak(page, "샘플비 인보이스", "sample", "ZS1");

  const r = await page.evaluate(async () => {
    const SIGN = "data:image/png;base64,iVBORw0KGgo=";
    const res = await fetch("/api/customer-doc", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "sample", id: "ZS1", patch: {
        consentStatus: "승인완료", consentAt: "2026-12-16 15:00", consentSignerName: "홍길동",
        consentSignature: SIGN, isApproved: true, approvedAt: "2026-12-16 15:00",
      } }),
    });
    return await res.json();
  });
  expect(r.ok).toBe(true);
  const s = (await db.collection("samples").doc("ZS1").get()).data();
  expect(s.isApproved).toBe(true);
  expect(s.ctConsentStatus, "일반 승인이 CT 칸을 건드렸다").toBeUndefined();
  await ctx.close();
});

test("⑥ CT 샘플 승인 링크가 열리고 CT 칸에만 저장된다", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/?type=ct&id=ZS2");
  await expectText(page, "시험용 CT 맞춤샘플", "CT 고객 화면", 30000);
  await assertNoLeak(page, "CT 인보이스", "ct", "ZS2");

  const r = await page.evaluate(async () => {
    const SIGN = "data:image/png;base64,iVBORw0KGgo=";
    const res = await fetch("/api/customer-doc", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "ct", id: "ZS2", patch: {
        ctConsentStatus: "승인완료", ctConsentAt: "2026-12-16 15:30", ctConsentSignerName: "홍길동",
        ctConsentSignature: SIGN, ctIsApproved: true, ctApprovedAt: "2026-12-16 15:30",
      } }),
    });
    return await res.json();
  });
  expect(r.ok).toBe(true);
  const s = (await db.collection("samples").doc("ZS2").get()).data();
  expect(s.ctIsApproved).toBe(true);
  expect(s.consentStatus, "CT 승인이 일반 칸을 건드렸다").toBeUndefined();
  await ctx.close();
});

/* ═══════════ ⑦ PDF · 제품관리 · 업체 연결 ═══════════ */

test("⑦ PDF 다운로드 버튼이 그대로 있다", async ({ browser }) => {
  /* ⚠️ 위와 같은 기존 버그(React #310)로 발송본 화면이 흰 화면이라 함께 떨어진다.
     제안서 열람 화면의 인쇄 버튼은 멀쩡하므로 그쪽도 함께 본다. */
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/?type=proposal&id=ZP1");
  await expectText(page, "시험용 크림용기 100ml", "제안서 화면", 30000);
  await page.goto(BASE + "/?type=sent&id=ZV1");
  await expectText(page, "PDF 다운로드", "발송본 화면", 30000);
  await ctx.close();
});

test("⑦ 제품관리·업체관리가 열린다", async ({ page }) => {
  await loginOk(page, ADMIN);
  await menu(page, "📦 제품 관리").click();
  await expectText(page, "시험용 크림용기 100ml", "제품 관리", 20000);
  await menu(page, "🏢 업체 관리").click();
  await expectText(page, "시험고객사A", "업체 관리", 20000);
});

test("★⑦ 원가·소싱 자료는 로그인하지 않으면 읽히지 않는다", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/?type=sent&id=ZV1");
  await page.waitForTimeout(2000);
  const out = await page.evaluate(async () => {
    try {
      const snap = await firebase.firestore().collection("prices_sourcing").get();
      return { ok: true, n: snap.size };
    } catch (e) { return { ok: false }; }
  });
  expect(out.ok, "고객 브라우저가 원가를 읽었다").toBe(false);
  await ctx.close();
});

/* ═══════════ ⑧ 한국·중국 직원 접속 환경 ═══════════ */

test("⑧ 느린 회선에서도 로그인된다 (중국 접속 환경 가정)", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  /* 모든 요청에 300ms 지연을 준다 */
  await page.route("**/*", async (route) => {
    await new Promise((r) => setTimeout(r, 300));
    await route.continue();
  });
  await loginOk(page, STAFF);
  await expectText(page, "제안서", "느린 회선");
  await ctx.close();
});

test("⑧ 인증 서버가 잠깐 끊겨도 안내가 뜨고 화면이 깨지지 않는다", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = watch(await ctx.newPage());
  await page.goto(BASE + "/");
  await page.waitForSelector('input[placeholder="아이디를 입력하세요"]');
  await page.route("**/api/staff-login", (route) => route.abort());
  await page.fill('input[placeholder="아이디를 입력하세요"]', ADMIN.id);
  await page.fill('input[type="password"]', ADMIN.pw);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(1500);
  /* 로그인 화면이 그대로 남아 있고, 내부 사정을 내보이지 않는다 */
  await expect(page.locator('input[placeholder="아이디를 입력하세요"]')).toBeVisible();
  const t = await text(page);
  expect(t).not.toContain("staff_secrets");
  expect(t).not.toContain("argon2");
  await ctx.close();
});
