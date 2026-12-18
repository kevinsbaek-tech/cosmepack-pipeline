/* 발송용 제안서 PDF 의 **출력 양식** — 서버가 들고 있는다.
 *
 *  ⚠️ 왜 서버가 양식을 들고 있나
 *     브라우저가 보낸 HTML·CSS·주소를 서버에서 그대로 실행하면, 그 창구로 아무 내용이나
 *     서버 안에서 열어 볼 수 있게 된다. 그래서 서버는 **양식을 직접 들고** 있고,
 *     브라우저에게서는 **값만** 받는다. 받은 값은 전부 글자로 바꿔 넣는다(아래 esc).
 *
 *  ⚠️ 바깥 주소를 열지 않는다
 *     사진은 data: 로 시작하는 그림만 받는다. http(s) 주소는 그림이든 글꼴이든 넣지 않는다.
 *     그래서 PDF 를 만드는 동안 서버가 바깥으로 나가는 일이 없다.
 *
 *  ⚠️ 고객에게 보여도 되는 값만 들어온다
 *     원가·이익·공장 정보는 고객용 거르개(customer-api 의 허용 목록)를 이미 지난 값만 쓴다.
 *     혹시 섞여 들어와도 이 양식은 적어 둔 칸만 꺼내 쓰므로 찍히지 않는다.
 */
"use strict";

const DARK = "#1E3A8A";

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

/* 화면 제안서와 같은 모양을 내는 최소한의 CSS.
   화면은 Tailwind 로 그리지만, 여기서는 그때 실제로 적용되는 값을 직접 적어 둔다. */
const STYLE = `
@page { size: A4 portrait; margin: 8mm 12mm; }
* { box-sizing: border-box; }
body { margin: 0; color: ${DARK}; font-size: 12px; line-height: 1.5;
  font-family: "Noto Sans KR","Noto Sans CJK KR","Malgun Gothic","Apple SD Gothic Neo",
    "Noto Sans SC","Microsoft YaHei", sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 186mm; margin: 0 auto; }
.head { display: flex; align-items: flex-start; justify-content: space-between;
  border-bottom: 2px solid ${DARK}; padding-bottom: 16px; margin-bottom: 20px; }
.head h1 { font-size: 20px; font-weight: 700; margin: 0; color: ${DARK}; }
.head .no { font-size: 12px; margin-top: 4px; }
.logo { height: 48px; object-fit: contain; }
.info { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px; }
.info .to { width: 48%; }
.info .to .name { font-weight: 600; font-size: 16px; margin-bottom: 8px; }
.info .small { font-size: 12px; color: #64748b; }
table.supplier { width: 48%; font-size: 11px; border: 1px solid #cbd5e1; border-collapse: collapse; table-layout: fixed; }
table.supplier td { border: 1px solid #cbd5e1; padding: 3px 6px; }
table.supplier td.k { background: #f8fafc; width: 34%; }
table.items { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 20px; table-layout: fixed; }
table.items th { border: 1px solid #cbd5e1; background: #f1f5f9; padding: 6px 4px; font-weight: 600; }
table.items td { border: 1px solid #cbd5e1; padding: 8px 6px; vertical-align: top; word-break: break-word; white-space: pre-wrap; }
table.items td.c { text-align: center; }
table.items td.r { text-align: right; }
table.items img { max-height: 96px; width: 100%; object-fit: contain; margin: 0 auto; display: block; border-radius: 4px; }
.noimg { width: 100%; height: 64px; background: #f8fafc; border-radius: 4px; color: #cbd5e1;
  font-size: 10px; display: flex; align-items: center; justify-content: center; }
.dim { color: #94a3b8; }
table.sum { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 20px; }
table.sum td { border: 1px solid #cbd5e1; padding: 6px 12px; }
table.sum td.k { background: #f8fafc; font-weight: 500; width: 50%; }
table.sum td.v { text-align: right; width: 25%; }
table.sum tr.grand td { background: #f1f5f9; font-weight: 700; }
.block { margin-bottom: 16px; }
.block h2 { font-size: 12px; font-weight: 700; margin: 0 0 6px; color: ${DARK}; }
.block .body { font-size: 11px; white-space: pre-wrap; line-height: 1.7; }
.foot { margin-top: 24px; padding-top: 10px; border-top: 1px solid #e2e8f0; font-size: 10px; color: #64748b; }
tr { page-break-inside: avoid; }
`;

/** 공급자 표 — 적어 둔 칸만 꺼내 쓴다 */
function supplierTable(sup) {
  const s = sup || {};
  const rows = [
    ["상호", s.company], ["대표자", s.ceo], ["사업자등록번호", s.bizNo],
    ["업태", s.bizType], ["종목", s.bizItem], ["주소", s.address],
    ["전화", s.tel], ["팩스", s.fax],
  ].filter((r) => String(r[1] || "").trim() !== "");
  if (!rows.length) return "";
  return '<table class="supplier"><tbody>' +
    rows.map((r) => `<tr><td class="k">${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join("") +
    "</tbody></table>";
}

function itemRows(items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return `<tr><td class="c" colspan="8">품목이 없습니다.</td></tr>`;
  return list.map((it, i) => {
    const img = safeImage(it.image);
    const 사진 = img ? `<img src="${img}" alt="">` : `<div class="noimg">No Image</div>`;
    const 재원 =
      `<div><span class="dim">사이즈:</span> ${escLines(it.specSize || "")}</div>` +
      `<div><span class="dim">재질:</span> ${escLines(it.material || "")}</div>`;
    return `<tr>
      <td class="c">${i + 1}</td>
      <td>${사진}</td>
      <td><b>${escLines(it.productName || it.name || "")}</b></td>
      <td>${재원}</td>
      <td class="c">${num(it.quantity)}</td>
      <td class="r">${won(it.unitPrice)}</td>
      <td class="r"><b>${won(it.totalPrice)}</b></td>
      <td>${escLines(it.notes || it.note || "")}</td>
    </tr>`;
  }).join("");
}

/**
 * 발송용 제안서 PDF 의 HTML 을 만든다.
 * @param {object} doc 고객용 거르개를 지난 제안서 값
 * @returns {string} 그대로 인쇄하면 되는 HTML
 */
function renderProposalHtml(doc) {
  const d = doc || {};
  const 품목 = Array.isArray(d.items) ? d.items : [];
  const 합계 = d.totalAmount != null ? d.totalAmount
    : 품목.reduce((a, it) => a + (Number(it.totalPrice) || 0), 0);

  const 금액표 = [
    ['합　계', won(합계) + "원"],
    d.discountAmount ? ['차감/할인' + (d.discountReason ? ` (${esc(d.discountReason)})` : ""), "-" + won(d.discountAmount) + "원"] : null,
    d.vat != null ? ['부가가치세', won(d.vat) + "원"] : null,
  ].filter(Boolean);
  const 총액 = d.grandTotal != null ? d.grandTotal : null;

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
      <div>제안금액: <b>${won(합계)}원</b> <span class="small">(부가세 별도)</span></div>
      <div class="small">작성일자: ${esc(d.issuedDate || d.createdAt || "")}
        ${d.validUntil ? ` (유효기간: ~${esc(d.validUntil)})` : ""}</div>
      ${d.clientCeo ? `<div class="small">담당: ${esc(d.clientCeo)}</div>` : ""}
    </div>
    ${supplierTable(d.supplier)}
  </div>

  ${d.greeting ? `<div class="block"><div class="body">${escLines(d.greeting)}</div></div>` : ""}

  <table class="items">
    <colgroup><col style="width:5%"><col style="width:14%"><col style="width:21%"><col style="width:18%">
      <col style="width:8%"><col style="width:10%"><col style="width:11%"><col style="width:13%"></colgroup>
    <thead><tr>
      <th>No</th><th>사진</th><th>품명</th><th>재원</th><th>수량</th><th>단가</th><th>금액</th><th>비고</th>
    </tr></thead>
    <tbody>${itemRows(품목)}</tbody>
  </table>

  <table class="sum"><tbody>
    ${금액표.map((r) => `<tr><td class="k">${r[0]}</td><td class="v">${r[1]}</td><td></td></tr>`).join("")}
    ${총액 != null ? `<tr class="grand"><td class="k">합계금액</td><td class="v">${won(총액)}원</td><td></td></tr>` : ""}
  </tbody></table>

  ${d.terms ? `<div class="block"><h2>거래조건</h2><div class="body">${escLines(d.terms)}</div></div>` : ""}
  ${d.itemSummary ? `<div class="block"><h2>비고</h2><div class="body">${escLines(d.itemSummary)}</div></div>` : ""}

  <div class="foot">${esc((d.supplier && d.supplier.company) || "")}
    ${d.supplier && d.supplier.brand ? " · " + esc(d.supplier.brand) : ""}
    ${d.supplier && d.supplier.tel ? " · TEL " + esc(d.supplier.tel) : ""}</div>

</div></body></html>`;
}

module.exports = { renderProposalHtml, esc, escLines, safeImage, STYLE };
