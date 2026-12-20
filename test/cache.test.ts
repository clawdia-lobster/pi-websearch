import assert from "node:assert/strict";
import { test } from "node:test";
import { setBounded } from "../src/cache.ts";

test("setBounded evicts an undefined key using iterator completion", () => {
  const cache = new Map<undefined | string, number>();
  cache.set(undefined, 1);
  cache.set("second", 2);

  setBounded(cache, "third", 3, 2);

  assert.deepEqual([...cache.entries()], [["second", 2], ["third", 3]]);
});
