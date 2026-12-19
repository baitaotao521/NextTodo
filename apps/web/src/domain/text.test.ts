import { expect, test } from "vitest";
import cases from "../../../../fixtures/text.json";
import { type Checked, checkDescription, checkFileName, checkFolderName, checkJobText, checkNoteText, checkTag, checkTitle, conflicted, cutTitle, oneLine, tooLongTitle } from "./text";

const checks: Record<string, (s: string) => Checked> = {
  title: checkTitle,
  folder_name: checkFolderName,
  description: checkDescription,
  file_name: checkFileName,
  job_text: checkJobText,
  note_text: checkNoteText,
  tag: checkTag,
};

// The server takes what the app makes of the text as it is, and turns down the same; it turns down
// what the app cleans, as `server_error` says (crates/core/tests/text.rs).
test.each(cases)("text is checked as the fixtures say: $name", (c) => {
  const input = c.input.repeat(c.times ?? 1);
  expect(checks[c.kind](input)).toEqual("error" in c ? { ok: false, error: c.error } : { ok: true, value: c.value ?? input });
});

test("a copy kept beside an attachment is marked before its extension, as long as a name may be", () => {
  expect([conflicted("报价单.xlsx"), conflicted(".bashrc"), conflicted("说明")]).toEqual(["报价单（冲突）.xlsx", ".bashrc（冲突）", "说明（冲突）"]);
  const long = conflicted(`${"長".repeat(200)}.docx`);
  expect([long.endsWith("（冲突）.docx"), checkFileName(long).ok]).toEqual([true, true]);
});

test("text pasted or shared as a title goes on one line, and past the longest a title may be is cut there", () => {
  expect(oneLine("周会\r\n\n  改到周四\n")).toBe("周会 改到周四 ");
  expect(oneLine("a\t\tb  c")).toBe("a\t\tb  c");
  const long = oneLine(`${"字".repeat(150)}\n${"文".repeat(100)}`);
  expect(tooLongTitle(long)).toBe(true);
  expect(cutTitle(long)).toBe(`${"字".repeat(150)} ${"文".repeat(49)}`);
  expect(tooLongTitle("\u0007".repeat(300) + "短")).toBe(false);
});
