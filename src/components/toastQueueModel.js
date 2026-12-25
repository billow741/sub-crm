/**
 * toastQueueModel.js — toast 桥接队列纯逻辑（隔离产出，未接生产）。
 * 零依赖、纯函数/纯数据结构；宿主 chunk 未就绪时排队，就绪后按序补发。
 */

/** 排队上限：溢出丢最旧（首屏连发刷屏时保最新信息）。 */
export const TOAST_QUEUE_LIMIT = 20;

/** type 归一化：只认 success/error/info，未知一律 info。 */
export function normalizeToastType(type) {
  return type === "success" || type === "error" || type === "info"
    ? type
    : "info";
}

/** duration 映射（对齐现口径）：error 7 秒，其余 4.5 秒。 */
export function durationForType(type) {
  return normalizeToastType(type) === "error" ? 7000 : 4500;
}

/**
 * 归一化一条 toast：message 转字符串并去首尾空白（内部换行保留，
 * 现站 whitespace-pre-line）；空消息返回 null（不入队、不显示空框）。
 */
export function normalizeToast(message, type = "info") {
  const text = String(message ?? "").trim();
  if (!text) return null;
  const normalizedType = normalizeToastType(type);
  return {
    message: text,
    type: normalizedType,
    duration: durationForType(normalizedType),
  };
}

/**
 * 有界 FIFO 队列。enqueue 返回 { queued, dropped }：
 * 空消息 queued=false；溢出时 dropped 为被丢弃的最旧一条（否则 null）。
 * drain 按入队顺序返回全部并清空。
 */
export function createToastQueue(limit = TOAST_QUEUE_LIMIT) {
  const cap =
    Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : TOAST_QUEUE_LIMIT;
  const items = [];
  return {
    enqueue(message, type = "info") {
      const item = normalizeToast(message, type);
      if (!item) return { queued: false, dropped: null };
      items.push(item);
      const dropped = items.length > cap ? items.shift() : null;
      return { queued: true, dropped };
    },
    drain() {
      return items.splice(0, items.length);
    },
    get size() {
      return items.length;
    },
  };
}
