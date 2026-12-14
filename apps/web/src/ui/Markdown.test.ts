import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { pathLink } from "../attach";
import { Description } from "./Markdown";

// Where elements were written is said for placing the cursor, not looked at here.
const shown = (source: string) =>
  renderToStaticMarkup(createElement(Description, { source, attachments: [], onChange() {}, onAttachment() {}, onPath() {} })).replace(/ data-(from|to)="\d+"/g, "");

test("a line break typed in a description is one shown, in lists and checklists too, not in code", () => {
  expect(shown("买菜\n做饭")).toBe("<p>买菜<br/>\n做饭</p>");
  expect(shown("买菜\r做饭")).toBe("<p>买菜<br/>\n做饭</p>");
  expect(shown("- 鸡蛋\n  两盒")).toContain("<li>鸡蛋<br/>\n两盒</li>");
  expect(shown("- [ ] 签合同\n  带上身份证")).toContain("签合同<br/>\n带上身份证");
  expect(shown("```\na\nb\n```")).toContain("<code>a\nb\n</code>");
  // A blank line still starts a paragraph.
  expect(shown("一\n\n二")).toBe("<p>一</p>\n<p>二</p>");
});

test("ticking an item strikes through its own words, not the items under it", () => {
  // What is in its own runs, beside the lists in it: these hold no checklist items of their own.
  const own = (source: string) => {
    const html = shown(source);
    return [...html.slice(html.indexOf('<li class="ck on">')).matchAll(/<div class="ck-own">(.*?)<\/div>/gs)].map((m) => m[1]).join();
  };
  expect(own("- [x] 搬家\n  - 订车\n  - 打包")).not.toMatch(/订车|打包/);
  expect(own("- [x] 搬家\n  - 订车\n\n  周六上午")).toMatch(/搬家.*周六上午/s);
  // Blank lines between items put each in a paragraph, the box too.
  expect(own("- [x] 搬家\n\n- [ ] 订车")).toContain("搬家");
});

test("a link to a path on a computer keeps it, for the desktop app to show, with no address to open past it; other links stay as they were", () => {
  expect(shown("[北京](D:\\资料\\北京)")).toContain('title="D:\\资料\\北京"');
  expect(shown("[共享](\\\\\\\\nas\\合同)")).toContain('title="\\\\nas\\合同"');
  expect(shown("[下载](~/Downloads)")).toContain('title="~/Downloads"');
  expect(shown("<file:///Users/me/a.pdf>")).toContain('title="file:///Users/me/a.pdf"');
  expect(shown("[北京](D:\\资料\\北京)")).not.toContain("href");
  expect(shown("[官网](https://example.com)")).toContain('target="_blank"');
  expect(shown("[手册](//example.com/manual)")).toContain('target="_blank"');
  expect(shown("![图](file://nas/a.png)")).not.toContain("nas");
});

test("a link put in for a picked file or folder shows that path, named as it, whatever its characters", () => {
  const html = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const button = (path: string, name: string) => `<button type="button" class="md-link" title="${html(path)}">${html(name)}</button>`;
  for (const [path, name] of [
    ["/Users/me/项目 资料/合同 (终版).pdf", "合同 (终版).pdf"],
    ["D:\\资料\\北京", "北京"],
    ["C:\\a\\!b\\[x]&<y>", "[x]&<y>"],
    ["D:\\", "D:"],
    ["\\\\nas\\合同", "合同"],
    ["/tmp/AB%20CD%.pdf", "AB%20CD%.pdf"],
    ["/tmp/a&copy;\\b.pdf", "a&copy;\\b.pdf"],
    ["/tmp/_a_ *b* `c` ~~d~~ <a@example.com>", "_a_ *b* `c` ~~d~~ <a@example.com>"],
  ]) expect(shown(pathLink(path))).toContain(button(path, name));
  expect(shown(pathLink("/tmp/a\nb"))).toContain(button("/tmp/a\nb", "a b"));
  expect(shown(`${pathLink("/a")}\n${pathLink("/b")}`)).toMatch(/title="\/a".*<br\/>\n.*title="\/b"/);
});

test("links and pictures written without an address are to the base given, a plugin's repository; with none, the words alone", () => {
  const base = { links: "https://github.com/a/b/blob/HEAD/README.md", pictures: "https://github.com/a/b/raw/HEAD/" };
  const readme = (source: string) => renderToStaticMarkup(createElement(Description, { source, onPath() {}, base }));
  expect(readme("[English](README.en.md)")).toContain('href="https://github.com/a/b/blob/HEAD/README.en.md"');
  expect(readme("[用法](#usage)")).toContain('href="https://github.com/a/b/blob/HEAD/README.md#usage"');
  expect(readme("[作者](/a)")).toContain('href="https://github.com/a"');
  expect(readme("![计时](docs/timer.png)")).toContain('src="https://github.com/a/b/raw/HEAD/docs/timer.png"');
  // Not an address at all, with the base or without: the words.
  expect(readme("[文档](https://)")).not.toContain("href");
  expect(shown("[English](README.en.md)")).toBe("<p><span>English</span></p>");
  expect(shown("![计时](docs/timer.png)")).toBe("<p></p>");
});

test("links to other apps open once asked, with no address to open past it; those running script, or tools of Windows used to attack, are their text only", () => {
  expect(shown("[笔记](obsidian://open?vault=工作)")).toBe('<p><button type="button" class="md-link" title="obsidian://open?vault=%E5%B7%A5%E4%BD%9C">笔记</button></p>');
  expect(shown("[发邮件](mailto:a@example.com)")).toContain('href="mailto:a@example.com"');
  // As a browser opening it takes the scheme: a tab or a capital letter in it changes nothing.
  for (const href of ["javascript:alert(1)", "java&#9;script:alert(1)", "JavaScript:alert(1)", "data:text/html,x", "ms-msdt:/id", "search-ms:query=a"]) {
    expect(shown(`[坏的](${href})`)).toBe("<p><span>坏的</span></p>");
  }
});
