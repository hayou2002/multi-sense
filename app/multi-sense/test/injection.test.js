import test from "node:test";
import assert from "node:assert/strict";
import {
  applySenseSnapshot,
  cleanSenseAnchors,
  countUserMessages,
  lastUserIndex,
} from "../lib/injection.js";

const oldSnapshot = "【多维感知·现实快照】\n当前时间：2020-01-01 00:00:00\n【/多维感知·现实快照】";

test("追加到字符串消息，不修改原数组", () => {
  const messages = [{ role: "user", content: "你好" }];
  const result = applySenseSnapshot(messages, "【快照】");
  assert.equal(messages[0].content, "你好");
  assert.match(result.messages[0].content, /你好\n【快照】/);
});

test("清理旧锚点后再注入，上下文只保留最新一份", () => {
  const messages = [{ role: "user", content: `你好\n${oldSnapshot}` }];
  const result = applySenseSnapshot(messages, "【新快照】");
  const content = result.messages[0].content;
  assert.doesNotMatch(content, /2020-01-01/);
  assert.equal((content.match(/【多维感知·现实快照】/g) || []).length, 0);
  assert.match(content, /【新快照】/);
});

test("数组消息把快照追加到最后一个文本块", () => {
  const messages = [{ role: "user", content: [{ type: "text", text: "看图" }, { type: "image", data: "x" }] }];
  const result = applySenseSnapshot(messages, "【快照】");
  assert.ok(Array.isArray(result.messages[0].content));
  assert.equal(result.messages[0].content[0].text, "看图\n【快照】");
  assert.equal(result.messages[0].content[1].type, "image");
});

test("非 user 消息不会被改写，最后一个 user 位置可准确定位", () => {
  const messages = [
    { role: "system", content: "系统" },
    { role: "user", content: "第一轮" },
    { role: "assistant", content: "回复" },
    { role: "USER", content: "第二轮" },
  ];
  const cleaned = cleanSenseAnchors(messages);
  assert.equal(cleaned.changed, false);
  assert.equal(countUserMessages(messages), 2);
  assert.equal(lastUserIndex(messages), 3);
  assert.equal(applySenseSnapshot(messages, "【快照】").messages[3].content, "第二轮\n【快照】");
});

test("没有 user 消息时只做安全清理", () => {
  const messages = [{ role: "system", content: "系统" }];
  const result = applySenseSnapshot(messages, "【快照】");
  assert.equal(result.injected, false);
  assert.equal(result.messages[0].content, "系统");
});
