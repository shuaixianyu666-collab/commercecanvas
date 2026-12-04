import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFrame, selectionRequest } from "./cloud-contract";

test("rejects reversed, negative and non-finite budgets", () => {
  for (const input of [
    { max_price: 15, min_price: 40 },
    { max_price: 40, min_price: -1 },
    { max_price: Infinity, min_price: 15 },
  ]) {
    assert.equal(selectionRequest.safeParse(input).success, false);
  }
  assert.equal(selectionRequest.safeParse({ max_price: 40, min_price: 15 }).success, true);
});
test("parses Unicode deltas and empty terminal content without exposing metadata", () => {
  assert.deepEqual(
    parseFrame(
      'event: chat.delta\ndata: {"event_type":"chat.delta","content":"陶瓷","metadata":{"secret":"hidden"}}',
    ),
    { content: "陶瓷", event_type: "chat.delta" },
  );
  assert.deepEqual(
    parseFrame('event: chat.final\ndata: {"event_type":"chat.final","content":""}'),
    { content: "", event_type: "chat.final" },
  );
  assert.equal(parseFrame(": keepalive"), null);
  assert.equal(parseFrame("data: broken"), null);
});
