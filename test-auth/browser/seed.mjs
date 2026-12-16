/* 시험 자료 — 에뮬레이터에만 넣는다. 운영 자료를 복사하지 않는다 (15차 §-운영 데이터 보호).
   전부 합성 자료다. 실제 고객명·금액·비밀번호가 아니다. */
import admin from "firebase-admin";
import { hashPassword } from "../server/password.js";

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";

const PROJECT_ID = process.env.TEST_PROJECT_ID || "cosmepack-apptest";
admin.initializeApp({ projectId: PROJECT_ID });
const db = admin.firestore();

/* 시험용 계정 — 실제 운영 비밀번호가 아니다 */
export const ACCOUNTS = [
  { username: "zzadmin", name: "시험관리자", role: "admin", pw: "zzadmin-test-1234" },
  { username: "zzstaff", name: "시험직원", role: "staff", pw: "zzstaff-test-1234" },
  { username: "zzoff", name: "중지된직원", role: "staff", pw: "zzoff-test-1234", active: false },
];

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/* ⚠️ 칸 이름을 실제 발송 확정본 구조(buildDocSnapshot)에 맞춘다.
   qty/amount 가 아니라 quantity/totalPrice 이고, 규격은 specSize·material 로 나뉜다. */
const ITEMS = [
  {
    id: "I1", productName: "시험용 크림용기 100ml", image: PNG,
    specSize: "지름 50mm × 높이 70mm", material: "PETG / 무광", category: "PETG용기",
    quantity: 5000, unitPrice: 3200, totalPrice: 16000000,
    cbm: 2.4, notes: "", leadTime: "45일",
  },
];

async function main() {
  /* 싹 비우고 시작한다 — 에뮬레이터 안이다 */
  for (const c of ["accounts", "staff_secrets", "proposals", "invoices", "samples", "clients", "doc_versions", "products", "prices_sourcing", "settings"]) {
    const snap = await db.collection(c).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }

  for (const a of ACCOUNTS) {
    await db.collection("accounts").doc(a.username).set({
      username: a.username, name: a.name, role: a.role, active: a.active !== false,
    });
    /* 권한도 잠긴 저장소에 함께 적는다 — 로그인할 때 믿는 것은 이쪽이다 (16차 §111) */
    await db.collection("staff_secrets").doc(a.username).set({ hash: await hashPassword(a.pw), role: a.role });
  }

  /* 평문으로 남아 있는 옛 계정 — 운영 전환 때 재설정이 필요한 상황을 재현한다 */
  await db.collection("accounts").doc("zzlegacy").set({ username: "zzlegacy", name: "구계정", role: "staff", active: true });
  await db.collection("staff_secrets").doc("zzlegacy").set({ hash: "1234", role: "staff" });

  await db.collection("clients").doc("ZC1").set({
    name: "시험고객사A", ceo: "홍길동", code: "ZC1",
    clientPhone: "010-0000-0000", internalMemo: "내부 메모 — 고객에게 보이면 안 됨",
  });

  await db.collection("proposals").doc("ZP1").set({
    code: "2026121601", clientName: "시험고객사A", clientId: "ZC1",
    items: ITEMS, totalAmount: 16000000, reviewStatus: "발송완료", status: "발송완료",
    createdBy: "시험직원", viewCount: 0, createdAt: "2026-12-15", validUntil: "2027-01-14",
    costKrw: 1833, marginRate: 44, factoryPrice: 1544,   // 고객에게 나가면 안 되는 값
  });

  await db.collection("invoices").doc("ZI1").set({
    code: "2026121601-INV", clientName: "시험고객사A", clientId: "ZC1",
    items: ITEMS, totalAmount: 16000000, grandTotal: 17600000,
    depositRequestedAt: "2026-12-10 09:00",
    factoryPayment: 9111111, receivedAmount: 4222222,     // 고객에게 나가면 안 되는 값
  });

  await db.collection("samples").doc("ZS1").set({
    clientName: "시험고객사A", productName: "시험용 크림용기 100ml", quantity: 5,
    sampleType: "general", status: "발송", invoiceAmount: 120000, clientCeo: "홍길동",
  });
  await db.collection("samples").doc("ZS2").set({
    clientName: "시험고객사A", productName: "시험용 CT 맞춤샘플", quantity: 3,
    sampleType: "ct", status: "발주", ctProductionCost: 850000, ctExpressCost: 120000, clientCeo: "홍길동",
  });

  /* 발송 확정본 — 실제 구조대로(buildDocSnapshot) 채운다. 고객이 보는 내용이 전부 여기 들어 있다. */
  await db.collection("doc_versions").doc("ZV1").set({
    docKind: "proposal", version: 1, sentAt: "2026-12-15 09:00", snapshotHash: "zz-ZV1",
    snapshot: {
      docId: "ZP1", code: "2026121601", clientId: "ZC1", clientName: "시험고객사A",
      clientContact: "홍길동", supplierName: "주식회사 비케이브로", supplierLogo: "",
      createdAt: "2026-12-15", validUntil: "2027-01-14",
      items: ITEMS, totalAmount: 16000000,
      adjustAmount: null, adjustLabel: "", discountAmount: null,
      paymentTerms: "계약금 30% · 중도금 60% · 잔금 10%",
      remark: "", notes: "",
      depositRate: 30, interimRate: 60, balanceRate: 10,
      depositAmount: 5280000, interimAmount: 10560000, balanceAmount: 1760000,
      greeting: ["귀사의 무궁한 발전을 기원합니다."],
      terms: ["원화 가격이며 부가세는 별도입니다."],
    },
  });

  /* ⚠️ 제품 목록이 보는 칸은 productName 이 아니라 name 이다 */
  await db.collection("products").doc("ZPR1").set({ name: "시험용 크림용기 100ml", category: "PETG용기", createdAt: "2026-12-15 09:00" });
  await db.collection("prices_sourcing").doc("ZSR1").set({ productName: "시험용 크림용기 100ml", factoryPriceRmb: 11.77 });

  const counts = {};
  for (const c of ["accounts", "staff_secrets", "proposals", "invoices", "samples", "clients", "doc_versions"]) {
    counts[c] = (await db.collection(c).get()).size;
  }
  console.error("시험 자료 준비 완료: " + JSON.stringify(counts));
}

main().catch((e) => { console.error(e); process.exit(1); });
