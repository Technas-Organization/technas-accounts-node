// AGENTS.md et llms.txt suivent le code : ce sont les fichiers que lisent les agents de code des clients.
// Un appel public ajouté au SDK et oublié dans AGENTS.md échoue ici, comme une erreur du contrat non expliquée.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { VERSION, createTechnasAccounts } from "../src/index.js";

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const contract = JSON.parse(read("contract/accounts-contract.v1.json"));
const pkg = JSON.parse(read("package.json"));
const FILES = ["AGENTS.md", "llms.txt"];

function calls() {
  const client = createTechnasAccounts({ secret: "tps_test_pk_demo12345678.whsec_demo" });
  const found = [];
  for (const [name, value] of Object.entries(client)) {
    if (typeof value === "function") found.push(`accounts.${name}`);
    else if (value && typeof value === "object")
      for (const [method, fn] of Object.entries(value)) if (typeof fn === "function") found.push(`accounts.${name}.${method}`);
  }
  return found;
}

test("the guard sees the public calls", () => {
  const found = calls();
  for (const call of ["accounts.config", "accounts.users.resolve", "accounts.users.setRoles", "accounts.tokens.verify", "accounts.roles.declare"])
    assert.ok(found.includes(call), call);
  assert.ok(found.length >= 11);
});

for (const file of FILES) {
  test(`${file}: every public call, every contract error, the version`, () => {
    const text = read(file);
    assert.deepEqual(calls().filter((call) => !text.includes(`${call}(`)), []);
    const codes = contract.errors.map((e) => e.body.code);
    assert.ok(codes.length >= 6);
    assert.deepEqual(codes.filter((code) => !text.includes(`\`${code}\``)), []);
    assert.ok(text.includes(`technas-accounts-node#v${VERSION}`));
  });
}

test("AGENTS.md: five recipes, what the package does not do, and both files are shipped", () => {
  const text = read("AGENTS.md");
  assert.equal((text.match(/^### [1-5]\. /gm) ?? []).length, 5);
  assert.ok(text.includes("aucun appel pour supprimer un compte"));
  for (const file of FILES) assert.ok(pkg.files.includes(file), `${file} is not in package.json "files"`);
});
