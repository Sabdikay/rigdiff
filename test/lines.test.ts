import assert from "node:assert/strict";
import { test } from "node:test";
import { changedLines, renderLines } from "../src/lines.ts";

const diff = (a: string, b: string) => changedLines(a, b).map((line) => line.op + line.text);

test("only changed lines are listed, in file order", () => {
  assert.deepEqual(diff("a\nb\nc\n", "a\nx\nc\nd\n"), ["-b", "+x", "+d"]);
  assert.deepEqual(diff("a\nb\n", "b\na\n"), ["-a", "+a"]);
  assert.deepEqual(diff("same\n", "same\n"), []);
  assert.deepEqual(diff("", "a\n"), ["+a"]);
  assert.deepEqual(diff("a\r\nb\r\n", "a\nb\n"), [], "line endings alone are not a changed line");
});

test("long changes are cut and control characters are hidden", () => {
  const many = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
  const shown = renderLines("", many);
  assert.equal(shown.length, 13);
  assert.equal(shown.at(-1), "… 28 more changed lines");
  assert.deepEqual(renderLines("", "a\u001b[31mred"), ["+ a?[31mred"]);
  assert.equal(renderLines("", "x".repeat(500))[0]?.length, 162);
  assert.deepEqual(renderLines("a\r\n", "a\n"), ["only line endings or the final newline changed"]);
});

test("a very large rewrite is summarized instead of compared line by line", () => {
  const big = (word: string) => Array.from({ length: 5000 }, (_, i) => word + i).join("\n");
  const started = Date.now();
  assert.deepEqual(renderLines(big("a"), big("b")), ["5000 lines replaced by 5000 lines"]);
  assert.ok(Date.now() - started < 2000);
});
