import assert from "node:assert/strict";
import { once } from "node:events";
import { get } from "node:http";
import express from "express";
import { createApp } from "../src/app.js";
import { responseText, sendDocumentError } from "../src/http/document-view.js";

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
  const result = response.clone();
  await response.arrayBuffer();
  console.log(`${method} ${path}: ${status}`);
  return result;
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
  const unknownPath = "/missing-%3Cscript%3E";
  const missingDocument = await probe("GET", unknownPath, 404, /text\/html/, {
    accept: "text/html",
  });
  const missingHtml = await missingDocument.text();
  assert.match(missingHtml, new RegExp(responseText.get(404)[0]));
  assert.match(missingHtml, new RegExp(responseText.get(404)[1]));
  assert.doesNotMatch(missingHtml, /<script>|missing-|%3Cscript/i);
  assert.match(
    missingDocument.headers.get("content-security-policy"),
    /style-src-attr 'none'/,
  );
  const missingHead = await probe("HEAD", "/missing-page", 404, /text\/html/, {
    accept: "text/html",
  });
  assert.ok(missingHead.headers.get("content-security-policy"));
  await probe("GET", "/api/unknown", 404, /application\/json/, {
    accept: "text/html",
  });
  await probe("GET", "/missing-page", 404, /application\/json/);
  const invalidApi = await fetch(`${base}/api/tasks`, {
    method: "POST",
    headers: {
      accept: "text/html",
      "content-type": "application/json",
    },
    body: "{",
  });
  assert.equal(invalidApi.status, 400);
  assert.deepEqual(await invalidApi.json(), { error: "invalid_json" });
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

const failedDocumentServer = createApp(
  { query: async () => [[{ alive: 1 }]] },
  { documentPath: "C:/missing-daily-document-for-test.html" },
).listen(0, "127.0.0.1");
await once(failedDocumentServer, "listening");
try {
  const response = await fetch(
    `http://127.0.0.1:${failedDocumentServer.address().port}/login`,
    { headers: { accept: "text/html" } },
  );
  assert.equal(response.status, 500);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(
    response.headers.get("content-security-policy"),
    /style-src-attr 'none'/,
  );
  const html = await response.text();
  assert.match(html, new RegExp(responseText.get(500)[0]));
  assert.match(html, new RegExp(responseText.get(500)[1]));
  assert.doesNotMatch(html, /missing-daily-document-for-test|ENOENT/);
} finally {
  await new Promise((resolve) => failedDocumentServer.close(resolve));
}

const expectedStatuses = [
  400, 401, 402, 403, 404, 405, 406, 407, 408, 409, 410, 411, 412, 413, 414,
  415, 416, 417, 421, 422, 423, 424, 425, 426, 428, 429, 431, 451, 500, 501,
  502, 503, 504, 505, 506, 507, 508, 511,
];
assert.deepEqual([...responseText.keys()], expectedStatuses);
const statusApp = express();
statusApp.get("/:status", (request, response) =>
  sendDocumentError(response, Number(request.params.status)),
);
const statusServer = statusApp.listen(0, "127.0.0.1");
await once(statusServer, "listening");
try {
  const statusBase = `http://127.0.0.1:${statusServer.address().port}`;
  for (const status of expectedStatuses) {
    const response = await new Promise((resolve, reject) => {
      get(`${statusBase}/${status}`, (incoming) => {
        let html = "";
        incoming.setEncoding("utf8");
        incoming.on("data", (chunk) => (html += chunk));
        incoming.on("end", () =>
          resolve({
            status: incoming.statusCode,
            type: incoming.headers["content-type"],
            html,
          }),
        );
        incoming.on("error", reject);
      }).on("error", reject);
    });
    assert.equal(response.status, status);
    assert.match(response.type, /text\/html/);
    const [title, message] = responseText.get(status);
    assert.ok(response.html.includes(`<h1 id="error-title">${title}</h1>`));
    assert.ok(response.html.includes(`<p>${message}</p>`));
  }
} finally {
  await new Promise((resolve) => statusServer.close(resolve));
}
