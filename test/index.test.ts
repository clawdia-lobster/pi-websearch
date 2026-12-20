import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

let loadCount = 0;

async function loadTools(): Promise<Map<string, any>> {
	const tools = new Map<string, any>();
	const fakePi = {
		registerTool: (tool: any) => tools.set(tool.name, tool),
	};
	const mod = await import(`../src/index.ts?search-cache=${++loadCount}`);
	mod.default(fakePi);
	return tools;
}

test("the oldest search results are evicted when the cache is full", async () => {
  const originalFetch = globalThis.fetch;
  const originalStatsPath = process.env.SEARCH_STATS_PATH;
  const dir = mkdtempSync(join(tmpdir(), "websearch-cache-"));
  process.env.SEARCH_STATS_PATH = join(dir, "stats.jsonl");
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        results: [
          {
            url: "https://example.test/result",
            title: "Example result",
            content: "Example snippet",
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );

  try {
    const tools = await loadTools();
    const first = await tools.get("web_search").execute("first", {
      query: "first query",
    });
    const firstId = first.details.searchId;

    let latestId = "";
    for (let i = 0; i < 64; i++) {
      const response = await tools.get("web_search").execute(`search-${i}`, {
        query: `query ${i}`,
      });
      latestId = response.details.searchId;
    }

    const cached = await tools.get("get_search_results").execute("cached", {
      searchId: firstId,
    });
    assert.equal(cached.content[0].text, "Search not found.");

    const latest = await tools.get("get_search_results").execute("latest", {
      searchId: latestId,
    });
    assert.match(latest.content[0].text, /Query: "query 63"/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStatsPath === undefined) delete process.env.SEARCH_STATS_PATH;
    else process.env.SEARCH_STATS_PATH = originalStatsPath;
    rmSync(dir, { recursive: true, force: true });
  }
});
