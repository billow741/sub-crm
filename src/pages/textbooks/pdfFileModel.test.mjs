/**
 * 运行命令：node --test pdfFileModel.test.mjs
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  formatFileSize,
  isPdfFile,
  rejectionMessage,
} from "./pdfFileModel.js";

describe("isPdfFile 类型判定", () => {
  it("正常 pdf（type+扩展名齐）", () => {
    assert.equal(
      isPdfFile({ name: "教材.pdf", type: "application/pdf" }),
      true,
    );
  });
  it("空 type 靠扩展名放行", () => {
    assert.equal(isPdfFile({ name: "教材.pdf", type: "" }), true);
    assert.equal(isPdfFile({ name: "教材.pdf" }), true);
    assert.equal(
      isPdfFile({ name: "教材.pdf", type: "application/octet-stream" }),
      true,
    );
  });
  it("大写 .PDF 放行", () => {
    assert.equal(isPdfFile({ name: "BOOK.PDF", type: "" }), true);
    assert.equal(
      isPdfFile({ name: "BOOK.PDF", type: "application/pdf" }),
      true,
    );
  });
  it("type 是 pdf 时扩展名被改也认", () => {
    assert.equal(
      isPdfFile({ name: "教材.bin", type: "application/pdf" }),
      true,
    );
  });
  it("非 pdf 拒绝", () => {
    assert.equal(isPdfFile({ name: "封面.png", type: "image/png" }), false);
    assert.equal(isPdfFile({ name: "说明.docx", type: "" }), false);
    assert.equal(isPdfFile({ name: "无扩展名", type: "" }), false);
  });
  it(".pdf 扩展名但 type 明确是其它类型拒绝（疑似改名）", () => {
    assert.equal(isPdfFile({ name: "伪装.pdf", type: "image/png" }), false);
  });
  it("空输入不报错", () => {
    assert.equal(isPdfFile(null), false);
    assert.equal(isPdfFile(undefined), false);
    assert.equal(isPdfFile({}), false);
  });
});

describe("rejectionMessage 拒绝文案", () => {
  it("类型不对", () => {
    assert.equal(
      rejectionMessage([
        { file: { name: "a.png" }, errors: [{ code: "file-invalid-type" }] },
      ]),
      "只支持 PDF 文件",
    );
  });
  it("多文件只取一本提示", () => {
    assert.equal(
      rejectionMessage([
        { file: { name: "a.pdf" }, errors: [{ code: "too-many-files" }] },
        { file: { name: "b.pdf" }, errors: [{ code: "too-many-files" }] },
      ]),
      "一次只能选择一本 PDF，请只拖入一个文件",
    );
  });
  it("未知拒绝与空数组", () => {
    assert.equal(
      rejectionMessage([{ file: {}, errors: [{ code: "something" }] }]),
      "文件无法接受，请重新选择 PDF",
    );
    assert.equal(rejectionMessage([]), "");
    assert.equal(rejectionMessage(undefined), "");
  });
});

describe("formatFileSize 大小格式化", () => {
  it("0 字节与 B 档", () => {
    assert.equal(formatFileSize(0), "0 B");
    assert.equal(formatFileSize(512), "512 B");
    assert.equal(formatFileSize(1023), "1023 B");
  });
  it("KB/MB/GB 边界", () => {
    assert.equal(formatFileSize(1024), "1 KB");
    assert.equal(formatFileSize(1536), "1.5 KB");
    assert.equal(formatFileSize(1024 * 1024), "1 MB");
    assert.equal(formatFileSize(25 * 1024 * 1024), "25 MB");
    assert.equal(formatFileSize(1024 * 1024 * 1024), "1 GB");
  });
  it("非法大小不编数", () => {
    assert.equal(formatFileSize(-1), "—");
    assert.equal(formatFileSize(Number.NaN), "—");
    assert.equal(formatFileSize(undefined), "—");
  });
});
