import { describe, expect, it } from "vitest";
import { introductionOf } from "./readme";

describe("introductionOf", () => {
  it("leaves out the title and the links to the README in other languages", () => {
    expect(introductionOf("# 番茄钟\n\n[English](README.en.md)\n\n按番茄工作法交替专注和休息。\n")).toBe("按番茄工作法交替专注和休息。\n");
    expect(introductionOf("# Habits\n[简体中文](./README.md) | [日本語](README.ja-JP.md)\n\nCheck in daily.")).toBe("Check in daily.");
    expect(introductionOf("# Plugin\r\n\r\n[English](README.en.md)\r\n\r\n插件介绍。")).toBe("插件介绍。");
  });

  it("keeps the indent of what follows, and code that looks like a title", () => {
    expect(introductionOf("# Plugin\n\n    # 初始化\n    interval = 25\n")).toBe("    # 初始化\n    interval = 25\n");
    expect(introductionOf("    # 初始化\n    interval = 25\n")).toBe("    # 初始化\n    interval = 25\n");
  });

  it("keeps what is more than that", () => {
    expect(introductionOf("## 功能\n\n- 计时\n")).toBe("## 功能\n\n- 计时\n");
    expect(introductionOf("# 番茄钟\n\n英文介绍见 [English](README.en.md)。\n")).toBe("英文介绍见 [English](README.en.md)。\n");
    expect(introductionOf("# 番茄钟\n\n[官网](https://example.com)\n")).toBe("[官网](https://example.com)\n");
  });
});
