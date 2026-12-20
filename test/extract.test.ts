import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchContent } from "../src/extract.ts";

function streamedResponse(chunks: Uint8Array[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/html" },
  });
}

test("fetchContent rejects an oversized streamed body without Content-Length", async () => {
  const originalFetch = globalThis.fetch;
  const chunk = new Uint8Array(1024 * 1024).fill(120);
  globalThis.fetch = async () => streamedResponse(Array(6).fill(chunk));

  try {
    const result = await fetchContent("https://example.test/large");
    assert.equal(result.error, "Content too large");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fetchContent measures a bodyless fallback in bytes", async () => {
  const originalFetch = globalThis.fetch;
  const body = "é".repeat(3 * 1024 * 1024);
  globalThis.fetch = async () =>
    ({
      ok: true,
      body: null,
      headers: new Headers({ "Content-Type": "text/html" }),
      text: async () => body,
    }) as unknown as Response;

  try {
    const result = await fetchContent("https://example.test/multibyte");
    assert.equal(result.error, "Content too large");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fetchContent preserves the size error when stream cancellation fails", async () => {
  const originalFetch = globalThis.fetch;
  const chunk = new Uint8Array(5 * 1024 * 1024 + 1);
  globalThis.fetch = async () =>
    ({
      ok: true,
      body: {
        getReader: () => ({
          read: async () => ({ done: false, value: chunk }),
          cancel: async () => {
            throw new Error("cancel failed");
          },
          releaseLock: () => {},
        }),
      },
      headers: new Headers({ "Content-Type": "text/html" }),
    }) as unknown as Response;

  try {
    const result = await fetchContent("https://example.test/cancel");
    assert.equal(result.error, "Content too large");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function cancelTrackingResponse(
  status: number,
  headers: Record<string, string>,
  onCancel: () => void,
): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([120]));
    },
    cancel() {
      onCancel();
    },
  });
  return new Response(stream, { status, headers });
}

test("fetchContent cancels a non-HTML response body", async () => {
  const originalFetch = globalThis.fetch;
  let cancelled = false;
  globalThis.fetch = async () =>
    cancelTrackingResponse(200, { "Content-Type": "application/json" }, () => {
      cancelled = true;
    });

  try {
    const result = await fetchContent("https://example.test/json");
    assert.equal(result.error, "Could not extract content");
    assert.equal(cancelled, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fetchContent cancels an HTTP error response body", async () => {
  const originalFetch = globalThis.fetch;
  let cancelled = false;
  globalThis.fetch = async () =>
    cancelTrackingResponse(500, { "Content-Type": "text/html" }, () => {
      cancelled = true;
    });

  try {
    const result = await fetchContent("https://example.test/error");
    assert.equal(result.error, "HTTP 500");
    assert.equal(cancelled, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fetchContent cancels a response with an oversized Content-Length", async () => {
  const originalFetch = globalThis.fetch;
  let cancelled = false;
  globalThis.fetch = async () =>
    cancelTrackingResponse(
      200,
      { "Content-Type": "text/html", "Content-Length": String(5 * 1024 * 1024 + 1) },
      () => {
        cancelled = true;
      },
    );

  try {
    const result = await fetchContent("https://example.test/length");
    assert.equal(result.error, "Content too large");
    assert.equal(cancelled, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fetchContent reads a small HTML body without Content-Length", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      "<html><head><title>Example</title></head><body><article><h1>Example title</h1><p>This is a useful paragraph with enough text for readability extraction.</p></article></body></html>",
      { status: 200, headers: { "Content-Type": "text/html" } },
    );

  try {
    const result = await fetchContent("https://example.test/small");
    assert.equal(result.error, undefined);
    assert.match(result.content, /useful paragraph/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
