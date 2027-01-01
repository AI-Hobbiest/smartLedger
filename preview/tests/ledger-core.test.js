"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../assets/js/ledger-core.js");

test("extracts a decimal AED amount from a natural-language expense", () => {
  const result = core.extractMoney("Grocery Expense AED 34.5 in west zone today", "AED");
  assert.ok(result);
  assert.equal(result.amount, 34.5);
  assert.equal(result.currency, "AED");
});

test("parses the reported grocery expense as a complete transaction", () => {
  const result = core.parseCommand("Grocery Expense AED 34.5 in west zone today", { currency: "AED" });
  assert.ok(["transaction_draft", "transaction_intent"].includes(result.kind));
  assert.equal(result.transaction.amount, 34.5);
  assert.equal(result.transaction.currency, "AED");
  assert.equal(result.transaction.type, "Expense");
  assert.ok(result.transaction.description);
});

test("extracts decimal amounts and currency suffixes", () => {
  assert.equal(core.extractMoney("Spent 125.75 AED on groceries").amount, 125.75);
  assert.equal(core.extractMoney("Bought lunch for INR 250.50").amount, 250.5);
});

test("normalizes decimal amounts to two decimal places", () => {
  assert.equal(core.normalizeAmount("34.5"), 34.5);
  assert.equal(core.normalizeAmount("34.567"), 34.57);
});

test("does not treat a date alone as a transaction amount", () => {
  assert.equal(core.extractMoney("Expense on 01/01/2027"), null);
  assert.equal(core.extractMoney("Expense on 01.01.2027"), null);
});

test("keeps decimal amounts while excluding dotted dates", () => {
  assert.equal(core.extractMoney("Expense AED 34.5 today").amount, 34.5);
  assert.equal(core.extractMoney("Expense on 01.01.2027").amount, undefined);
});
