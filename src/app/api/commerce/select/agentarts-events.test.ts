import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeAgentEvent } from "./agentarts-events";

test("ignores AgentArts connection events and decodes text deltas", () => {
  assert.deepEqual(
    decodeAgentEvent('{"type":"event","event":"connection.ack","payload":{"status":"ready"}}'),
    { kind: "ignore" },
  );
  assert.deepEqual(
    decodeAgentEvent(
      '{"response_kind":"e2a.chunk","status":"in_progress","body":{"delta_kind":"text","delta":"正在查询","event_type":"chat.delta"}}',
    ),
    { delta: "正在查询", kind: "chunk" },
  );
});

test("decodes completed results and AgentArts failure messages", () => {
  assert.deepEqual(
    decodeAgentEvent(
      '{"response_kind":"e2a.complete","status":"succeeded","is_final":true,"body":{"result":{"content":"完成"}}}',
    ),
    { content: "完成", kind: "complete" },
  );
  assert.deepEqual(
    decodeAgentEvent(
      '{"response_kind":"e2a.error","status":"failed","body":{"code":"E2A.AGENT_ERROR","message":"模型未正确配置，请先配置模型信息"}}',
    ),
    { kind: "error", message: "模型未正确配置，请先配置模型信息" },
  );
});

test("rejects malformed JSON and unexpected message shapes", () => {
  assert.deepEqual(decodeAgentEvent("not json"), { kind: "invalid_json" });
  assert.deepEqual(decodeAgentEvent('{"response_kind":"unknown"}'), {
    kind: "invalid_event",
  });
});
