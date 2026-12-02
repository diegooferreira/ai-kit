"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert");
const http = require("http");
const path = require("path");
const { ROOT } = require("./helpers.cjs");
const { createStudioServer } = require(path.join(ROOT, "bin", "ai-kit-studio.cjs"));

let server;
let port;

before(async () => {
  server = createStudioServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});

after(() => new Promise((resolve) => server.close(resolve)));

function request(method, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1", port, method, path: urlPath,
      headers: { Host: `127.0.0.1:${port}`, ...headers }
    }, (res) => {
      let data = "";
      res.on("data", (c) => { data += c; });
      res.on("end", () => resolve({ status: res.statusCode, body: data }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

const JSON_HEADERS = { "Content-Type": "application/json" };

test("studio: POST sem token responde 403", async () => {
  const r = await request("POST", "/api/item", { headers: JSON_HEADERS, body: "{}" });
  assert.strictEqual(r.status, 403);
  assert.match(r.body, /Token/);
});

test("studio: PUT e DELETE sem token respondem 403", async () => {
  assert.strictEqual((await request("PUT", "/api/file", { headers: JSON_HEADERS, body: "{}" })).status, 403);
  assert.strictEqual((await request("DELETE", "/api/item", { headers: JSON_HEADERS })).status, 403);
});

test("studio: token errado responde 403", async () => {
  const r = await request("POST", "/api/item", {
    headers: { ...JSON_HEADERS, "X-Studio-Token": "errado" }, body: "{}"
  });
  assert.strictEqual(r.status, 403);
});

test("studio: POST /api/cli sem token responde 403", async () => {
  const r = await request("POST", "/api/cli", { headers: JSON_HEADERS, body: "{}" });
  assert.strictEqual(r.status, 403);
});

test("studio: Host estranho responde 403 (DNS rebinding)", async () => {
  const r = await request("GET", "/api/inventory", { headers: { Host: "evil.example.com" } });
  assert.strictEqual(r.status, 403);
  assert.match(r.body, /Host/);
});

test("studio: Origin estranho responde 403", async () => {
  const r = await request("GET", "/api/inventory", { headers: { Origin: "http://evil.example.com" } });
  assert.strictEqual(r.status, 403);
  assert.match(r.body, /Origin/);
});

test("studio: GET / injeta o token e a mutação com ele passa da checagem de segurança", async () => {
  const home = await request("GET", "/");
  assert.strictEqual(home.status, 200);
  const m = home.body.match(/window\.STUDIO_TOKEN="([0-9a-f]+)"/);
  assert.ok(m, "token injetado no HTML");
  const r = await request("POST", "/api/item", {
    headers: { ...JSON_HEADERS, "X-Studio-Token": m[1] }, body: "{}"
  });
  assert.notStrictEqual(r.status, 403);
});

test("studio: mutação com token mas sem Content-Type JSON responde 403", async () => {
  const home = await request("GET", "/");
  const token = home.body.match(/window\.STUDIO_TOKEN="([0-9a-f]+)"/)[1];
  const r = await request("POST", "/api/item", {
    headers: { "X-Studio-Token": token, "Content-Type": "text/plain" }, body: "{}"
  });
  assert.strictEqual(r.status, 403);
  assert.match(r.body, /Content-Type/);
});
