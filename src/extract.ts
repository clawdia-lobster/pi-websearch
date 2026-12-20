// SPDX-License-Identifier: MIT
// Derived from pi-searxng (https://github.com/jcha0713/pi-searxng), MIT licensed.
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
});

const DEFAULT_TIMEOUT = 30000;
const MAX_SIZE = 5 * 1024 * 1024;

export interface ExtractedContent {
  url: string;
  title: string;
  content: string;
  error?: string;
}

async function readBody(res: Response): Promise<string> {
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > MAX_SIZE) throw new Error("Content too large");
    return text;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_SIZE) {
        // Cancellation is best-effort; the size error is the public contract.
        await reader.cancel().catch(() => undefined);
        throw new Error("Content too large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function discardBody(res: Response): Promise<void> {
  // Early returns must not leave a response stream or connection open.
  await res.body?.cancel().catch(() => undefined);
}

export async function fetchContent(
  url: string,
  signal?: AbortSignal,
): Promise<ExtractedContent> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });

    if (!res.ok) {
      await discardBody(res);
      return { url, title: "", content: "", error: `HTTP ${res.status}` };
    }

    const contentLength = res.headers.get("content-length");
    if (contentLength && parseInt(contentLength) > MAX_SIZE) {
      await discardBody(res);
      return { url, title: "", content: "", error: "Content too large" };
    }

    const contentType = res.headers.get("content-type") ?? "";

    // Guard: only parse bodies that look like HTML/XML. Anything else
    // (json, binary, redirect bodies, ...) gets a clean extraction error
    // rather than Readability's raw internal error.
    if (contentType && !contentType.includes("html") && !contentType.includes("xml")) {
      await discardBody(res);
      return { url, title: "", content: "", error: "Could not extract content" };
    }

    const html = await readBody(res);
    const { document } = parseHTML(html);
    if (!document?.documentElement) {
      return { url, title: "", content: "", error: "Could not extract content" };
    }

    let article;
    try {
      article = new Readability(document).parse();
    } catch {
      return { url, title: "", content: "", error: "Could not extract content" };
    }

    if (!article) {
      return { url, title: "", content: "", error: "Could not extract content" };
    }

    return {
      url,
      title: article.title || url,
      content: turndown.turndown(article.content),
    };
  } catch (err) {
    return {
      url,
      title: "",
      content: "",
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", onAbort);
  }
}
