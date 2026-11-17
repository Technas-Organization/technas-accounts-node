// The SDK against a fake fetch that answers from the shared contract.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { TechnasError, createTechnasAccounts } from "../src/index.js";

const contract = JSON.parse(readFileSync(new URL("../contract/accounts-contract.v1.json", import.meta.url), "utf8"));
const routes = new Map(contract.routes.map((r) => [`${r.method} ${r.path}`, r]));
const UID = contract.user_id;
const SECRET = "tps_test_pk_demo12345678.whsec_demo";

function fake(answer) {
  const seen = [];
  const doFetch = async (url, init) => {
    const u = new URL(url);
    seen.push({ method: init.method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers: init.headers, body: init.body });
    if (answer) return new Response(JSON.stringify(answer.body), { status: answer.status });
    const route = routes.get(`${init.method} ${u.pathname}`);
    assert.ok(route, `not in the contract: ${init.method} ${u.pathname}`);
    if (route.request) assert.deepEqual(JSON.parse(init.body), route.request, route.name);
    if (route.query) assert.deepEqual(Object.fromEntries(u.searchParams), route.query, route.name);
    return new Response(JSON.stringify(route.response), { status: route.status });
  };
  return { seen, sdk: createTechnasAccounts({ secret: SECRET, fetch: doFetch }) };
}

test("every route of the contract is spoken", async () => {
  const { seen, sdk } = fake();
  const config = await sdk.config();
  assert.ok(config.issuer.endsWith("/realms/app-demo"));
  assert.deepEqual(config.methods, ["email", "whatsapp"]);
  const check = await sdk.tokens.verify("eyJhbGciOiJSUzI1NiJ9.demo.signature");
  assert.equal(check.valid && check.userId, UID);
  const resolved = await sdk.users.resolve({ phone: "+22890000002", proof: "verified" });
  assert.deepEqual([resolved.id, resolved.created, resolved.phoneVerified], [UID, true, true]);
  const page = await sdk.users.list({ search: "awa", pageSize: 10 });
  assert.equal(page.total, 1);
  assert.equal(page.users[0].name, "Awa Mensah");
  assert.equal(page.users[0].roles, undefined);
  const one = await sdk.users.get(UID);
  assert.deepEqual([one.roles, one.openSessions, one.methods], [["admin"], 1, ["whatsapp"]]);
  assert.deepEqual(await sdk.users.setRoles(UID, ["admin"]), ["admin"]);
  assert.equal(await sdk.users.disable(UID), undefined);
  assert.equal(await sdk.users.revokeSessions(UID), 2);
  assert.deepEqual(await sdk.roles.list(), ["admin", "staff"]);
  assert.deepEqual(await sdk.roles.declare(["staff"]), ["admin", "staff"]);
  assert.deepEqual(new Set(seen.map((r) => `${r.method} ${r.path}`)), new Set(routes.keys()));
});

test("only the API key part of the secret travels, never in the URL", async () => {
  const { seen, sdk } = fake();
  await sdk.roles.list();
  assert.equal(seen[0].headers.Authorization, "Bearer pk_demo12345678");
  assert.ok(!JSON.stringify(seen[0]).includes("whsec_demo"));
  assert.equal(sdk.testMode, true);
});

test("a malformed secret is refused before any call and never quoted", async () => {
  const before = { a: process.env.TECHNAS_SECRET, b: process.env.TECHNAS_PAY_SECRET };
  delete process.env.TECHNAS_SECRET;
  delete process.env.TECHNAS_PAY_SECRET;
  try {
    const sdk = createTechnasAccounts({ secret: "not-a-secret-value", fetch: async () => assert.fail("a call left") });
    await assert.rejects(sdk.roles.list(), (e) => e instanceof TechnasError && e.code === "invalid_secret" && !e.message.includes("not-a-secret-value"));
    process.env.TECHNAS_PAY_SECRET = SECRET;
    assert.equal(createTechnasAccounts().testMode, true);
  } finally {
    for (const [k, v] of [["TECHNAS_SECRET", before.a], ["TECHNAS_PAY_SECRET", before.b]]) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
});

for (const error of contract.errors) {
  test(`error ${error.body.code} carries a stable code`, async () => {
    const { sdk } = fake(error);
    await assert.rejects(sdk.users.get(UID), (e) => e instanceof TechnasError && e.code === error.body.code && e.status === error.status && e.retryable === error.retryable);
  });
}

test("nothing leaves for a bad argument", async () => {
  const { seen, sdk } = fake();
  for (const bad of [() => sdk.users.get("../balance"), () => sdk.users.resolve(), () => sdk.users.list({ pageSize: 500 }),
    () => sdk.users.resolve({ phone: "+22890000002", email: "a@b.fr" }), () => sdk.users.setRoles(UID, "admin")]) {
    await assert.rejects(bad(), TechnasError);
  }
  assert.deepEqual(await sdk.tokens.verify("short"), { valid: false, reason: "malformed" });
  assert.equal(seen.length, 0);
});

test("a rejected token is an answer, not an exception", async () => {
  const { sdk } = fake({ status: 200, body: { valid: false, reason: "expired" } });
  assert.deepEqual(await sdk.tokens.verify("x".repeat(40)), { valid: false, reason: "expired" });
});

test("an unreachable server is a retryable error", async () => {
  const sdk = createTechnasAccounts({ secret: SECRET, fetch: async () => { throw new TypeError("fetch failed"); } });
  await assert.rejects(sdk.roles.list(), (e) => e.code === "unavailable" && e.retryable);
});
