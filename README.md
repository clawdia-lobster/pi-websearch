# pi-websearch

Web search for pi that talks to independent engines -- mwmbl and Mojeek --
falling back to Kagi, then keyless DuckDuckGo Lite, and then an optional
SearXNG instance. It provides four tools, `web_search`, `fetch_content`,
`get_search_results`, and `get_search_content`, and is a drop-in replacement
for `pi-searxng`.

Requires Node 22.18 or newer for the built-in TypeScript support (`engines`
in `package.json`).

## Engines

By default search fans out to the engines in priority order and stops at the
first that returns results: mwmbl, then Mojeek, then kagi, then ddg, then
SearXNG.

The caller can instead select exactly which engines to query by passing
`engines` to `web_search`, e.g. `["mwmbl", "ddg"]` to skip the rest.
Every selected engine is queried and results are merged with round-robin
interleaving (deduplicated by URL), so each engine contributes; one engine's
zero results or network failure does not prevent the others from answering.
Unknown or unconfigured engine names raise an error rather than being skipped
silently.

When an engine fails rather than returning nothing (a suspended upstream, a
timeout, a bot challenge), the failure is reported after the results as an
`Engine notes:` line, so an empty answer is never mistaken for "the web has
nothing on this".

- **mwmbl** works without a key.
- **Mojeek** needs `MOJEEK_API_KEY`; it is skipped when that variable is unset.
- **kagi** needs `KAGI_API_KEY`; it is skipped when that variable is unset. It
  is a paid index (API credit at ~$12 per 1,000 queries), so it sits after the
  independent engines and is only reached when they both return zero results;
  its cost is bounded by that fallback position.
- **ddg** works without a key: DuckDuckGo's Lite HTML endpoint, parsed for
  result titles, snippets and URLs. It is the mainstream-index fallback, and
  the only engine that honours `site:` filters. DuckDuckGo is an American
  advertising engine read through public HTML, so it is queried only after the
  independent engines come up empty (or on explicit selection); requests are
  serialised at least `DDG_SEARCH_INTERVAL_MS` apart, and a bot challenge is
  reported as an engine note rather than retried.
- **searxng** needs `SEARXNG_URL` (the instance's search endpoint, e.g.
  `https://example.com/search`); it is skipped when unset. It sits last in the
  chain: a SearXNG instance is a meta-engine that queries the major upstream
  engines from its own egress, so it is reserved for queries the independent
  engines cannot answer. `SEARXNG_API_KEY` is used when the instance runs its
  bot limiter.
- **marginalia** is *selection-only*: it is never part of the automatic
  fallback chain (its public key is slow and bot-prevention sometimes times
  it out), but it is queryable on explicit request via `engines: ["marginalia"]`
  for its non-commercial, small-web angle. Uses `MARGINALIA_API_KEY`, falling
  back to the shared `public` key when unset.
- **kagi-enrich-web** / **kagi-enrich-news** are *selection-only placeholders*
  for Kagi's Teclis (web) and TinyGem (news) enrichment indexes. They are
  registered but not yet available: Kagi only exposes enrichment through the
  legacy v0 API with an old `Bot` token, which this extension's v1 `KAGI_API_KEY`
  cannot authenticate, and there is no v1 /enrich endpoint yet. They will be
  enabled when Kagi ships a v1 endpoint (see `src/engines/kagi-enrich.ts`).

## Configuration

| Variable | Engine | Required? |
| --- | --- | --- |
| `MOJEEK_API_KEY` | Mojeek | Yes, to use Mojeek |
| `KAGI_API_KEY` | kagi | Yes, to use kagi |
| `SEARXNG_URL` | searxng | Yes, to use searxng |
| `SEARXNG_API_KEY` | searxng | No, only for limiter-enabled instances |
| `DDG_SEARCH_INTERVAL_MS` | ddg | No, default 2000; minimum 500 |
| `MARGINALIA_API_KEY` | marginalia (selection-only) | No, defaults to `public` |
| `USEFUL_LIST_PATH` | useful-list | No, defaults to `./useful-domains.txt` |
| `SEARCH_STATS_PATH` | usage meter | No, defaults to `./search-stats.jsonl` |
| `AGENT` | usage meter | No, set by the fleet setup; `unknown` when unset |

Keys are read only from the environment and are never committed, logged, or
returned in tool output.

## Retrieving fetched content

`fetch_content` shows the first 30 000 characters of an extracted page inline
and retains the full markdown for the session, so long pages are not silently
lost. `get_search_content` pages through the retained text:

- `get_search_content({ responseId })` returns the first slice.
- `get_search_content({ responseId, offset: 30000 })` returns the next slice.
- `get_search_content({ responseId, limit: 5000 })` returns a shorter slice.
- `get_search_content({ responseId, findText: "installation" })` returns
  bounded passages around each match, with a default case-insensitive mode
  (`findMode: "exact"` for exact matching).

Retention is in-memory only (lost on session end), capped at 500 000 characters
per page and 64 pages, oldest evicted first. The `responseId` to page by is
returned in `fetch_content`'s `details`.

## Resource bounds

The in-memory search-result cache holds at most 64 entries; the oldest entry is
evicted first. Fetched response bodies are limited to 5 MiB while streaming,
including responses without a `Content-Length` header.

## Useful-hit list

Whenever `fetch_content` successfully retrieves a page, its domain is appended
to a flat list (`useful-domains.txt`; configure the location with
`USEFUL_LIST_PATH`).
The signal is *consumption*, not appearance in results: a URL only qualifies
once it was actually fetched. Maintainers can batch-submit the accumulated
domains to an independent index (e.g. `mwmbl-mod add`) so the pages the
assistant genuinely relied on feed back into the commons. Entries are
deduplicated, `www.`-stripped, and best-effort -- list writing can never break
a fetch.

## Usage meter

Every completed search appends one JSON line to a meter file
(`search-stats.jsonl`; configure the location with `SEARCH_STATS_PATH`), so
per-engine and per-agent volume is measured from inside the extension instead
of being reconstructed from session transcripts. A line records the agent,
whether the call answered, the engine that won a fallback chain, and one entry
per engine consulted -- whether it answered, returned nothing, or failed, with
its result count and wall time. Query text is never stored. Per-agent
attribution uses the `AGENT` environment variable; without it every record
lands in the `unknown` bucket. A call rejected before any engine runs (an
empty `engines` list, or unknown or unconfigured names) raises and is not
metered.

```sh
node scripts/usage.mjs            # defaults to $SEARCH_STATS_PATH
node scripts/usage.mjs /path/to/search-stats.jsonl
```

That prints per-engine attempts/answers/empties/fails/wins and per-agent call
volume, warns and exits 2 if any line was unreadable. It runs from the installed
package (pi checks the git tag out under `/pi/<agent>/git/...`), so the command
is `node scripts/usage.mjs` inside that checkout. The file is append-only and
grows by roughly 170-300 bytes per search; rotate or truncate it when it gets
large. Meter writing is best-effort: an unwritable file warns once on stderr and
never breaks a search.

See [SPEC.md](SPEC.md) for the system specification.

## License

MIT. Derived in part from [pi-searxng](https://github.com/jcha0713/pi-searxng)
(`index.ts`, `extract.ts`, `github.ts`), also MIT licensed. See [LICENSE](LICENSE).
