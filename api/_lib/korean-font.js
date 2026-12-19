/* 서버 Chrome 에 한글 글꼴을 쥐여 준다
 *
 *  운영에서 확인한 사실 (추측이 아니다):
 *    처음 만들어진 운영 PDF 에 박힌 글꼴이 OpenSans-Regular / OpenSans-Bold
 *    둘뿐이었고, 한글과 한자가 **한 글자도 그려지지 않았다**.
 *    숫자·영문·표 선은 정상이었고 한글 자리만 비어 있었다.
 *    @sparticuz/chromium 이 들고 다니는 글꼴에 한글이 없기 때문이다.
 *
 *  그래서 Chrome 을 띄우기 전에 우리 글꼴을 fontconfig 에 등록한다.
 *  ⚠️ 양식(크기·굵기·칸 너비)은 손대지 않는다 — 글자가 그려지게만 한다.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const 글꼴폴더 = path.join(__dirname, "fonts");
const 둘곳 = "/tmp/cosmepack-fonts";

/** 글꼴을 /tmp 에 두고 fontconfig 가 보도록 한다. 등록한 글꼴 파일 이름을 돌려준다. */
function 한글글꼴을_등록한다(env) {
  fs.mkdirSync(둘곳, { recursive: true });
  fs.mkdirSync(path.join(둘곳, "cache"), { recursive: true });

  const 넣은것 = [];
  for (const 이름 of fs.readdirSync(글꼴폴더)) {
    if (!/\.(otf|ttf)$/i.test(이름)) continue;
    const 목적지 = path.join(둘곳, 이름);
    /* 같은 서버가 다시 쓰일 때 두 번 복사하지 않는다 */
    if (!fs.existsSync(목적지)) fs.copyFileSync(path.join(글꼴폴더, 이름), 목적지);
    넣은것.push(이름);
  }

  /* 우리 글꼴과 꾸러미가 들고 온 글꼴을 **둘 다** 보게 한다 */
  const 설정 = path.join(둘곳, "fonts.conf");
  fs.writeFileSync(설정,
    '<?xml version="1.0"?>\n' +
    '<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n' +
    "<fontconfig>\n" +
    "  <dir>" + 둘곳 + "</dir>\n" +
    "  <dir>/tmp/fonts</dir>\n" +
    "  <cachedir>" + path.join(둘곳, "cache") + "</cachedir>\n" +
    "</fontconfig>\n");

  /* 꾸러미가 먼저 세운 값을 여기서 덮는다 — 이 함수는 그 뒤에 불린다 */
  env.FONTCONFIG_FILE = 설정;
  env.FONTCONFIG_PATH = 둘곳;
  return 넣은것;
}

/** 글꼴 파일이 배포본에 실려 왔는가 */
function 글꼴이_있는가(있는가) {
  return ["NotoSansKR-Regular.otf", "NotoSansKR-Bold.otf"]
    .every((이름) => 있는가(path.join(글꼴폴더, 이름)));
}

module.exports = { 한글글꼴을_등록한다, 글꼴이_있는가, 글꼴폴더 };
