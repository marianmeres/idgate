import assert from "node:assert/strict";
import { test } from "node:test";
import { name } from "../src/idgate.ts";

test("sanity check", () => {
	assert.equal(name(), "it works");
});
