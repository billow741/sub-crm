/**
 * 运行命令：node --test toastQueueModel.test.mjs
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  TOAST_QUEUE_LIMIT,
  createToastQueue,
  durationForType,
  normalizeToast,
  normalizeToastType,
} from "./toastQueueModel.js";

describe("normalizeToastType / durationForType", () => {
  it("三类原样、未知归 info", () => {
    assert.equal(normalizeToastType("success"), "success");
    assert.equal(normalizeToastType("error"), "error");
    assert.equal(normalizeToastType("info"), "info");
    assert.equal(normalizeToastType("warning"), "info");
    assert.equal(normalizeToastType(undefined), "info");
  });
  it("duration：error 7000、其余 4500", () => {
    assert.equal(durationForType("error"), 7000);
    assert.equal(durationForType("success"), 4500);
    assert.equal(durationForType("info"), 4500);
    assert.equal(durationForType("未知"), 4500);
  });
});

describe("normalizeToast 消息归一化", () => {
  it("转字符串、去首尾空白、保留内部换行", () => {
    assert.deepEqual(normalizeToast("  已保存\n请刷新  ", "success"), {
      message: "已保存\n请刷新",
      type: "success",
      duration: 4500,
    });
    assert.equal(normalizeToast(404, "error").message, "404");
  });
  it("空消息返回 null", () => {
    assert.equal(normalizeToast(""), null);
    assert.equal(normalizeToast("   "), null);
    assert.equal(normalizeToast(null), null);
    assert.equal(normalizeToast(undefined), null);
  });
});

describe("createToastQueue 队列", () => {
  it("就绪后 drain 按入队顺序并清空", () => {
    const queue = createToastQueue();
    queue.enqueue("第一条", "info");
    queue.enqueue("第二条", "error");
    queue.enqueue("第三条", "success");
    assert.equal(queue.size, 3);
    assert.deepEqual(
      queue.drain().map((item) => item.message),
      ["第一条", "第二条", "第三条"],
    );
    assert.equal(queue.size, 0);
    assert.deepEqual(queue.drain(), []);
  });
  it("空消息不入队", () => {
    const queue = createToastQueue();
    assert.deepEqual(queue.enqueue("  "), { queued: false, dropped: null });
    assert.equal(queue.size, 0);
  });
  it("上限溢出丢最旧", () => {
    assert.equal(TOAST_QUEUE_LIMIT, 20);
    const queue = createToastQueue(3);
    queue.enqueue("a");
    queue.enqueue("b");
    queue.enqueue("c");
    const result = queue.enqueue("d");
    assert.equal(result.queued, true);
    assert.equal(result.dropped.message, "a");
    assert.deepEqual(
      queue.drain().map((item) => item.message),
      ["b", "c", "d"],
    );
  });
  it("默认上限 20 条", () => {
    const queue = createToastQueue();
    for (let i = 1; i <= 25; i += 1) queue.enqueue(`m${i}`);
    assert.equal(queue.size, 20);
    assert.equal(queue.drain()[0].message, "m6");
  });
  it("入队时 type/duration 已归一化", () => {
    const queue = createToastQueue();
    queue.enqueue("出错了", "error");
    queue.enqueue("怪类型", "warning");
    const [first, second] = queue.drain();
    assert.deepEqual(first, {
      message: "出错了",
      type: "error",
      duration: 7000,
    });
    assert.equal(second.type, "info");
    assert.equal(second.duration, 4500);
  });
});
