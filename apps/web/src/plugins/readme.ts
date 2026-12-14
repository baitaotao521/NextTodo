// A plugin's README as its details and the install dialog show it (docs/ui/settings.md#插件): they are already
// titled with the plugin's name, and already show the README in the interface's language.

const TITLE = /^ {0,3}#[ \t]/;
/** A line of links only to the README in other languages, as `[English](README.en.md)`. */
const LANGUAGES = /^ {0,3}(?:\[[^\]]*\]\(\.?\/?README(?:\.[\w-]+)?\.md\)[ \t|·/]*)+$/;

/** `readme` without the title it starts with and the line of links to its other languages after it. */
export function introductionOf(readme: string): string {
  const lines = readme.split(/\r\n?|\n/);
  let at = 0;
  const blanks = () => {
    while (at < lines.length && !lines[at].trim()) at++;
  };
  for (const line of [TITLE, LANGUAGES]) {
    blanks();
    if (at < lines.length && line.test(lines[at])) at++;
  }
  blanks();
  return lines.slice(at).join("\n");
}
