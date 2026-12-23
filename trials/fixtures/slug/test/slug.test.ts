import { test } from "node:test";
import assert from "node:assert/strict";
import { slugify } from "../src/slug.ts";

test("공백을 하이픈으로 바꾼다", () => {
  assert.equal(slugify("Hello World"), "hello-world");
});

test("기호를 지운다", () => {
  assert.equal(slugify("Hello, World!"), "hello-world");
});
