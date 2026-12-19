# 서버 PDF 용 한글 글꼴

운영에서 만든 제안서 PDF 에 **한글이 통째로 빠지는 것**을 확인하고 넣은 글꼴이다.
서버 Chrome(@sparticuz/chromium)에는 Open Sans 만 들어 있어서, 한글·한자 글자가
하나도 그려지지 않았다. PDF 에 박힌 글꼴이 OpenSans-Regular/Bold 둘뿐이었다.

- 원본: Noto Sans CJK KR (Regular / Bold) — SIL Open Font License 1.1
- 담긴 글자: 현대 한글 음절 전체(11,172) + KS X 1001 전체(한자 4,620 포함)
  + 라틴 · 숫자 · 문장부호 · ₩ · ◎ ※ 등 기호
- 크기: 각 2.3 MB (원본 16 MB 에서 쓰는 글자만 추려냄)

직원이 Windows 에서 인쇄할 때 쓰는 맑은 고딕은 상용 글꼴이라 서버에 넣을 수 없다.
Noto Sans KR 은 그에 가장 가까운 자유 글꼴이며, 양식 자체(크기·굵기·칸 너비)는
그대로다.
