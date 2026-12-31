import assert from "node:assert/strict";
import { once } from "node:events";
import { createApp } from "../src/app.js";

const server = createApp({ query: async () => [[{ alive: 1 }]] }).listen(
  0,
  "127.0.0.1",
);
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;

async function probe(method, path, status, type, headers = {}) {
  const response = await fetch(`${base}${path}`, { method, headers });
  assert.equal(response.status, status, `${method} ${path}`);
  assert.match(response.headers.get("content-type") || "", type);
  await response.arrayBuffer();
  console.log(`${method} ${path}: ${status}`);
  return response;
}

try {
  const document = await probe("GET", "/", 200, /text\/html/);
  assert.ok(document.headers.get("content-security-policy"));
  assert.equal(
    document.headers.get("content-security-policy-report-only"),
    null,
  );
  await probe("GET", "/login", 200, /text\/html/);
  await probe("GET", "/new", 200, /text\/html/);
  await probe("GET", "/main.js", 200, /javascript/);
  await probe("GET", "/vendor/quill/quill.js", 200, /javascript/);
  await probe("GET", "/vendor/quill/missing.js", 404, /application\/json/);
  await probe("GET", "/missing.css", 404, /application\/json/);
  await probe("GET", "/health", 200, /application\/json/);
  await probe("GET", "/api/profile", 401, /application\/json/);
  await probe("GET", "/api/tasks", 401, /application\/json/);
  await probe("POST", "/api/tasks", 403, /application\/json/);
  await probe("POST", "/api/tasks", 415, /application\/json/, {
    origin: base,
  });
} finally {
  await new Promise((resolve) => server.close(resolve));
}
