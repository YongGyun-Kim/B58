import { test } from "node:test";
import assert from "node:assert/strict";
import { slugify } from "../src/slug.ts";

test("공백을 하이픈으로 바꾼다", () => {
  assert.equal(slugify("Hello World"), "hello-world");
});

test("기호를 지운다", () => {
  assert.equal(slugify("Hello, World!"), "hello-world");
});

test("FR1 최대 길이를 넘으면 마지막 하이픈 앞에서 자른다", () => {
  assert.equal(slugify("Hello World", { maxLength: 8 }), "hello");
});

test("FR2 최대 길이 위치에서 끝나는 단어는 남긴다", () => {
  assert.equal(
    slugify("Hello World Again", { maxLength: 11 }),
    "hello-world",
  );
});

test("FR3 첫 단어가 최대 길이보다 길면 빈 문자열을 반환한다", () => {
  assert.equal(slugify("Hello World", { maxLength: 3 }), "");
});

test("FR4 최대 길이 이하이면 자르지 않는다", () => {
  assert.equal(slugify("Hello World", { maxLength: 11 }), "hello-world");
});

test("FR5 옵션이 없으면 기존과 같은 결과를 반환한다", () => {
  assert.equal(slugify("Hello, World!"), "hello-world");
});

test("FR6 1 이상의 정수가 아닌 최대 길이에는 RangeError를 던진다", () => {
  for (const maxLength of [0, -1, 1.5, NaN]) {
    assert.throws(() => slugify("Hello World", { maxLength }), RangeError);
  }
});
