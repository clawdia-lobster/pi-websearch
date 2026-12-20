import assert from "node:assert/strict";
import { test } from "node:test";
import { getContent, storeContent } from "../src/content.ts";

test("the content cache evicts the oldest page and retains the newest", () => {
  const first = storeContent("first", "https://example.test/first", "first");
  let latest = first;
  for (let i = 0; i < 64; i++) {
    latest = storeContent(`page ${i}`, `https://example.test/${i}`, `content ${i}`);
  }

  assert.equal(getContent(first), undefined);
  assert.equal(getContent(latest)?.content, "content 63");
});
