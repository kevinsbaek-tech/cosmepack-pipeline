/* 발송용 제안서 PDF 의 **출력 양식** — 서버가 들고 있는다.
 *
 *  ⚠️ 왜 서버가 양식을 들고 있나
 *     브라우저가 보낸 HTML·CSS·주소를 서버에서 그대로 실행하면, 그 창구로 아무 내용이나
 *     서버 안에서 열어 볼 수 있게 된다. 그래서 서버는 **양식을 직접 들고** 있고,
 *     브라우저에게서는 **값도 받지 않는다** — 저장된 제안서를 서버가 직접 읽어서 그린다.
 *     그래도 혹시 모르니 넣는 값은 전부 글자로 바꿔 넣는다(아래 esc).
 *
 *  ⚠️ 바깥 주소를 열지 않는다
 *     사진은 data: 로 시작하는 그림만 받는다. http(s) 주소는 그림이든 글꼴이든 넣지 않는다.
 *     그래서 PDF 를 만드는 동안 서버가 바깥으로 나가는 일이 없다.
 *
 *  ⚠️ 모양은 운영 제안서 인쇄본을 그대로 옮겼다 (2026-12-19 운영 화면에서 실측)
 *     제목 20px 굵게 #111827 · 본문 14px · 표 12px · 로고 높이 48px
 *     품목표 8열: No / 제품사진 / 제품명 / 재원 / 주문수량 / 단가(ea) / 금액(₩) / 비고
 *     열 폭 비율도 실측값(41·81·106·122·73·73·89·228 → 합 813)을 그대로 쓴다
 *     공급자 표 5줄: 사업자번호 / 업체명·대표 / 주소 / 업태·종목 / 전화·팩스
 *     인사말과 참고사항은 ◎ 로 시작하는 줄들, 하단에 업체명과 브랜드명
 */
"use strict";

const { resolveGreeting, resolveTerms, resolveSupplier } = require("./proposal-doc.js");

const INK = "#111827";       // 운영 화면의 본문 색 rgb(17,24,39)
const LINE = "#cbd5e1";

/** 글자로 바꿔 넣는다 — 값에 섞인 태그가 살아나지 않는다 */
function esc(v) {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
/** 줄바꿈을 살린 글자 */
function escLines(v) { return esc(v).replace(/\r?\n/g, "<br>"); }

/** data: 로 된 그림만 받는다. 그 밖(바깥 주소 등)은 통째로 버린다 */
function safeImage(v) {
  const s = String(v == null ? "" : v).trim();
  if (!/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(s)) return "";
  return s.replace(/\s+/g, "");
}

const won = (n) => Math.round(Number(n) || 0).toLocaleString("ko-KR");
const num = (n) => (Number(n) || 0).toLocaleString("ko-KR");

/* 운영 화면에서 실제로 적용되는 값을 그대로 적어 둔 CSS.
   ⚠️ 글꼴만은 서버에 Malgun Gothic 이 없어 Noto Sans KR 을 쓴다.
      지금도 직원 PC 에 따라 글꼴이 달라졌으므로, 서버 생성본은 **항상 같은 글꼴**로 나온다. */
const STYLE = `
@page { size: A4 portrait; margin: 8mm 12mm; }
* { box-sizing: border-box; }
body { margin: 0; color: ${INK}; font-size: 14px; line-height: 1.5;
  font-family: "Noto Sans KR","Noto Sans CJK KR","Malgun Gothic","Apple SD Gothic Neo",
    "Noto Sans SC","Noto Sans CJK SC",system-ui,sans-serif;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 186mm; margin: 0 auto; }
.head { display: flex; align-items: flex-start; justify-content: space-between;
  border-bottom: 2px solid ${INK}; padding-bottom: 16px; margin-bottom: 20px; }
.head h1 { font-size: 20px; font-weight: 700; margin: 0; color: ${INK}; }
.head .no { font-size: 12px; margin-top: 4px; }
.logo { height: 48px; object-fit: contain; }
.info { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px; }
.info .to { width: 48%; font-size: 14px; }
.info .to .name { font-weight: 600; font-size: 16px; margin-bottom: 8px; }
.info .to .small { font-size: 12px; color: #64748b; }
table.supplier { width: 48%; font-size: 12px; border: 1px solid ${LINE}; border-collapse: collapse; table-layout: fixed; }
table.supplier td { border: 1px solid ${LINE}; padding: 3px 6px; }
table.supplier td.k { background: #f8fafc; width: 15%; white-space: nowrap; }
.greet { margin-bottom: 20px; font-size: 13px; line-height: 1.8; }
.greet div { display: flex; gap: 6px; }
.greet .mark { flex: 0 0 auto; }
table.items { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 20px; table-layout: fixed; }
table.items th { border: 1px solid ${LINE}; background: #f1f5f9; padding: 6px 4px; font-weight: 600; text-align: center; }
table.items td { border: 1px solid ${LINE}; padding: 8px 6px; vertical-align: top;
  word-break: break-word; white-space: pre-wrap; line-height: 1.6; }
table.items td.c { text-align: center; }
table.items td.r { text-align: right; }
table.items td.name { font-weight: 500; }
table.items img { max-height: 96px; width: 100%; object-fit: contain; display: block; margin: 0 auto; border-radius: 4px; }
.noimg { width: 100%; height: 64px; background: #f8fafc; border-radius: 4px; color: #cbd5e1;
  font-size: 10px; display: flex; align-items: center; justify-content: center; }
.dim { color: #94a3b8; }
.terms { font-size: 11px; line-height: 1.7; }
.terms .title { font-weight: 700; margin-bottom: 6px; font-size: 12px; }
.terms li { margin-bottom: 3px; }
.foot { margin-top: 24px; text-align: center; font-size: 12px; }
.foot .brand { color: #64748b; font-size: 11px; }
tr { page-break-inside: avoid; }
`;

/** 공급자 표 — 운영 인쇄본과 같은 5줄 구성 */
function supplierTable(sup) {
  const s = sup || {};
  const row = (cells) => "<tr>" + cells.join("") + "</tr>";
  const k = (t) => `<td class="k">${esc(t)}</td>`;
  const v = (t, span) => `<td${span ? ` colspan="${span}"` : ""}>${esc(t)}</td>`;
  return '<table class="supplier"><tbody>' +
    row([k("사업자번호"), v(s.bizNo, 3)]) +
    row([k("업체명"), v(s.company), k("대표"), v((s.ceo || "") + (s.ceo ? " (인)" : ""))]) +
    row([k("주소"), v(s.address, 3)]) +
    row([k("업태"), v(s.bizType), k("종목"), v(s.bizItem)]) +
    row([k("전화"), v(s.tel), k("팩스"), v(s.fax)]) +
    "</tbody></table>";
}

function itemRows(items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return `<tr><td class="c" colspan="8">품목이 없습니다.</td></tr>`;
  return list.map((it, i) => {
    const img = safeImage(it.image);
    const 사진 = img ? `<img src="${img}" alt="">` : `<div class="noimg">No Image</div>`;
    return `<tr>
      <td class="c">${i + 1}</td>
      <td>${사진}</td>
      <td class="name">${escLines(it.productName || it.name || "")}</td>
      <td><div><span class="dim">사이즈:</span> ${escLines(it.specSize || "")}</div><div><span class="dim">재질:</span> ${escLines(it.material || "")}</div></td>
      <td class="c">${num(it.quantity)}</td>
      <td class="r">${num(it.unitPrice)}</td>
      <td class="r">${won(it.totalPrice)}</td>
      <td>${escLines(it.notes || it.note || "")}</td>
    </tr>`;
  }).join("");
}

function lines(v) {
  if (Array.isArray(v)) return v.map((x) => String(x == null ? "" : x)).filter((x) => x.trim() !== "");
  return String(v == null ? "" : v).split(/\r?\n/).filter((x) => x.trim() !== "");
}

/**
 * 발송용 제안서 PDF 의 HTML 을 만든다.
 * @param {object} doc 서버가 Firestore 에서 직접 읽은 제안서
 * @returns {string} 그대로 인쇄하면 되는 HTML
 */
function renderProposalHtml(doc) {
  const d = doc || {};
  const 품목 = Array.isArray(d.items) ? d.items : [];
  const 합계 = d.totalAmount != null ? d.totalAmount
    : 품목.reduce((a, it) => a + (Number(it.totalPrice) || 0), 0);
  const 공급자 = resolveSupplier(d);
  const 인사말 = lines(resolveGreeting(d));
  const 참고사항 = lines(resolveTerms(d));

  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8">
<title>${esc(d.proposalTitle || "제품공급제안서")}</title>
<style>${STYLE}</style></head>
<body><div class="page">

  <div class="head">
    <div>
      <h1>제품공급제안서</h1>
      ${d.code ? `<div class="no">No. <b>${esc(d.code)}</b></div>` : ""}
    </div>
    ${safeImage(d.supplierLogo) ? `<img class="logo" src="${safeImage(d.supplierLogo)}" alt="">` : ""}
  </div>

  <div class="info">
    <div class="to">
      <div class="name">${esc(d.clientName || "")} 貴下</div>
      <div>제안금액: <b>₩${won(합계)}</b> <span class="small">(부가세 별도)</span></div>
      <div>작성일자: ${esc(d.issuedDate || d.createdAt || "")}
        <span class="small">(유효기간: 30일, ~${esc(d.validUntil || "")})</span></div>
    </div>
    ${supplierTable(공급자)}
  </div>

  <div class="greet">
    ${인사말.map((t) => `<div><span class="mark">◎</span><span>${escLines(t)}</span></div>`).join("")}
  </div>

  <table class="items">
    <colgroup><col style="width:5.0%"><col style="width:10.0%"><col style="width:13.0%"><col style="width:15.0%">
      <col style="width:9.0%"><col style="width:9.0%"><col style="width:11.0%"><col style="width:28.0%"></colgroup>
    <thead><tr>
      <th>No</th><th>제품사진</th><th>제품명</th><th>재원</th><th>주문수량</th><th>단가(ea)</th><th>금액(₩)</th><th>비고</th>
    </tr></thead>
    <tbody>${itemRows(품목)}</tbody>
  </table>

  ${참고사항.length ? `<div class="terms">
    <div class="title">◎ 참고사항</div>
    <ul>${참고사항.map((t) => `<li>${escLines(t)}</li>`).join("")}</ul>
  </div>` : ""}

  <div class="foot">
    <div><b>${esc(공급자.company || "")}</b></div>
    ${공급자.brand ? `<div class="brand">(브랜드명: ${esc(공급자.brand)})</div>` : ""}
  </div>

</div></body></html>`;
}

module.exports = { renderProposalHtml, esc, escLines, safeImage, lines, STYLE };
