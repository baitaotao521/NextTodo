// What `nt.format.markdown` gives (docs/design/plugins.md#主题变量和组件): Markdown as NextTodo shows a
// description, by its rules (ui/Markdown.tsx), as HTML with no raw HTML or script in it. Only links to web
// pages stay links, which a frame opens with `nt.ui.openUrl`; a picture is what it says, frames loading none
// but from where they ask. A checklist item carries its line, for `<nt-markdown checkable>` to tick it.
// Loaded as a plugin first asks for it, with react-markdown.

import { renderToStaticMarkup } from "react-dom/server";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Box } from "../ui/controls";
import { breaks, own, ticked, urlTransform } from "../ui/Markdown";

const components: Components = {
  a: ({ href, children }) => (href && /^https?:/i.test(href) ? <a href={href}>{children}</a> : <span>{children}</span>),
  img: ({ alt }) => <>{alt}</>,
  input: ({ checked }) => <Box checked={!!checked} />,
  li: ({ node, className, children }) =>
    className?.includes("task-list-item") ? (
      <li className={`ck${ticked(node!) ? " on" : ""}`} data-line={node!.position!.start.line}>
        {own(children)}
      </li>
    ) : (
      <li>{children}</li>
    ),
};

export const markdownHtml = (text: string) =>
  renderToStaticMarkup(
    <Markdown remarkPlugins={[remarkGfm, breaks]} urlTransform={urlTransform} components={components}>
      {text}
    </Markdown>,
  );
