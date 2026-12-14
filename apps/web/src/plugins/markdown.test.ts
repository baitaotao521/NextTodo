import { describe, expect, it } from "vitest";
import { markdownHtml } from "./markdown";

describe("Markdown for plugins", () => {
  it("marks each checklist item with its line, ticked or not", () => {
    const html = markdownHtml("合同\n\n- [x] 立项\n- [ ] 招采\n  - [ ] 发标");
    expect([...html.matchAll(/<li class="(ck[^"]*)" data-line="(\d+)"/g)].map((m) => `${m[1]} ${m[2]}`)).toEqual(["ck on 3", "ck 4", "ck 5"]);
  });

  it("leaves out raw HTML, and links that run script or open other than web pages", () => {
    const html = markdownHtml(
      '<script>alert(1)</script><img src=x onerror="alert(1)">\n\n[甲](javascript:alert(1)) [乙](https://example.com) [丙](mailto:a@example.com) [丁](attachment:0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b) ![图](https://example.com/a.png)',
    );
    // As text, escaped: no tag of it, nor an attribute that runs script.
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toMatch(/<script|<img|<[^>]*\son\w+=|javascript:/);
    expect([...html.matchAll(/<a [^>]*>/g)].map((m) => m[0])).toEqual(['<a href="https://example.com">']);
    expect(html).toContain("<span>甲</span>");
    expect(html).toContain("图");
  });

  it("shows a line break typed, as descriptions do", () => {
    expect(markdownHtml("第一行\n第二行")).toBe("<p>第一行<br/>\n第二行</p>");
  });
});
