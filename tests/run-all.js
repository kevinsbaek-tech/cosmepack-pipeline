/* 시험을 모두 돌린다. 하나라도 실패하면 0이 아닌 값으로 끝난다. */
const path = require("path");
const { execFileSync } = require("child_process");

const TESTS = ["tests/test-syntax.js", "tests/test-shell.js", "tests/test-sent-pdf-wiring.js", "tests/test-sent-badge.js", "tests/test-send-guard.js",
  "tests/test-portal-publish.js", "tests/test-client-merge.js", "tests/test-save-safety.js",
  "tests/test-invoice-tier.js",
  "tests/test-snapshot.js", "tests/mutation-check.js"];
const ROOT = path.join(__dirname, "..");

let bad = 0;
for (const t of TESTS) {
  console.log(`\n───── ${t} ─────`);
  try {
    const out = execFileSync(process.execPath, [t], { cwd: ROOT, encoding: "utf8" });
    process.stdout.write(out);
  } catch (e) {
    bad++;
    process.stdout.write((e.stdout || "") + (e.stderr || ""));
  }
}

console.log("\n═════════════════════════════════════");
console.log(bad ? `실패한 시험 ${bad}개` : "모든 시험 통과");
process.exit(bad ? 1 : 0);
