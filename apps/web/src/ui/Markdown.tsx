// Markdown: descriptions, whose checklist items can be ticked in place, and whose references to the
// task's attachments are tags that open them (docs/ui/attachments.md). Raw HTML is not rendered. Loaded when
// first shown, being large and not needed to start (`lazyMarkdown`).

import { File as FileIcon } from "lucide-react";
import { Children, isValidElement, type MouseEvent, type ReactNode } from "react";
import Markdown, { type Components, defaultUrlTransform, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Attachment } from "../api/types/Attachment";
import { tr } from "../i18n";
import { Box } from "./controls";
import { useFeedback } from "./feedback";
import { Icon } from "./icons";
import { AttachmentChip } from "./attachment-chip";
import { positions } from "./md-caret";

const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

/** The source with the checklist item on `line` (1-based) ticked or unticked. */
function toggleLine(source: string, line: number): string {
  const lines = source.split("\n");
  lines[line - 1] = lines[line - 1].replace(TASK, (_, open, mark, close) => `${open}${mark === " " ? "x" : " "}${close}`);
  return lines.join("\n");
}

/** Whether a checklist item is ticked: its box, first in it, or in its first paragraph where blank lines
 * part the items. */
export const ticked = (n: NonNullable<ExtraProps["node"]>): boolean =>
  n.children.some((c) => c.type === "element" && (c.tagName === "input" ? !!c.properties.checked : c.tagName === "p" && ticked(c)));

/** A checklist item's own words, struck through once it is ticked, apart from the lists in it, whose
 * items are ticked on their own. */
export function own(children: ReactNode): ReactNode[] {
  const parts: ReactNode[][] = [[]];
  for (const c of Children.toArray(children)) {
    if (isValidElement(c) && (c.type === "ul" || c.type === "ol")) parts.push([c], []);
    else parts[parts.length - 1].push(c);
  }
  return parts.map((p, i) => (i % 2 || p.every((c) => typeof c === "string" && !c.trim()) ? p : <div key={i} className="ck-own">{p}</div>));
}

/** Whether click `e` on a checklist item was in the margin beside its own words, not beside a list in it. */
function beside(e: MouseEvent<HTMLLIElement>) {
  return (
    e.target === e.currentTarget &&
    [...e.currentTarget.children].some((c) => {
      const r = c.getBoundingClientRect();
      return c.classList.contains("ck-own") && e.clientY >= r.top && e.clientY < r.bottom;
    })
  );
}

/** Of the syntax tree, what turning line breaks into breaks needs. */
type Node = { type: string; value?: string; children?: Node[] };

/** Line endings, as Markdown has them. */
const LINE = /\r\n?|\n/;

/** A line break typed is one shown, as in GitHub's comments: Markdown takes a single one for a space. */
export function breaks() {
  const within = (node: Node): Node[] => {
    if (node.type === "text" && LINE.test(node.value!)) {
      return node.value!.split(LINE).flatMap((line, i) => [...(i ? [{ type: "break" }] : []), { type: "text", value: line }]);
    }
    if (node.children) node.children = node.children.flatMap(within);
    return [node];
  };
  return (tree: Node) => void within(tree);
}

const REFERENCE = "attachment:";

/** The path on a computer a link goes to, as written: `D:\资料`, `\\server\share`, `/Users/…` (not `//`, a
 * website's), `~/…`, or a `file:` URL; none for other links. Written in the link, it comes percent-encoded. */
function localPath(href: string): string | null {
  if (/^file:/i.test(href)) return href;
  let written: string;
  try {
    written = decodeURIComponent(href);
  } catch {
    return null;
  }
  return /^(?:[A-Za-z]:[\\/]|\\\\|\/(?!\/)|~\/)/.test(written) ? written : null;
}

/** The schemes of links opened at once; others open other apps, after asking (docs/ui.md#其他). */
const OPENED = ["http:", "https:", "mailto:"];
/** The schemes of no link: they run script, or tools of Windows that have been used to attack. */
const REFUSED = ["javascript:", "vbscript:", "data:", "ms-msdt:", "search-ms:", "search:", "ms-officecmd:", "ms-appinstaller:"];

/** The scheme of `href` as a browser opening it takes it (`java&#9;script:` is `javascript:`); none for an
 * address without one. */
function scheme(href: string): string | null {
  try {
    return new URL(href).protocol;
  } catch {
    return null;
  }
}

/** What links and pictures written without a scheme are read against: for a plugin's README, the README in
 * its repository, which its anchors are in, and the repository's files as they are. */
export interface Base {
  links: string;
  pictures: string;
}

/** `url` read against `base`; none when it doesn't read as an address, as `https://` with nothing after. */
function within(url: string, base: string) {
  try {
    return new URL(url, base).href;
  } catch {
    return "";
  }
}

/** Links of all but the refused schemes, references, and paths on a computer: links only, a picture loading
 * only from where react-markdown allows. Those without a scheme are relative to `base`, or none without it:
 * not to NextTodo's own address. */
export const urlsFrom =
  (base?: Base) =>
  (url: string, key: string): string => {
    // A README's `/a/b` is on its website, not this computer.
    if (url.startsWith(REFERENCE) || (key === "href" && !base && localPath(url))) return url;
    const s = scheme(url);
    // `//example.com` is a website's.
    if (s === null && !url.startsWith("//")) return base ? within(url, key === "href" ? base.links : base.pictures) : "";
    return key !== "href" || s === null ? defaultUrlTransform(url) : REFUSED.includes(s) ? "" : url;
  };
export const urlTransform = urlsFrom();

/** A reference: the attachment's name as it is now, which opens it; greyed out, with the name it was
 * written with, when it is not one of the task's, or where there are none to open. Written `from` `to`
 * in the source (`positions`). */
function Reference({ a, written, from, to, onOpen }: { a: Attachment | undefined; written: ReactNode; from?: number; to?: number; onOpen?(a: Attachment): void }) {
  if (!a || !onOpen) {
    return (
      <span className="ref-chip gone" data-from={from} data-to={to}>
        <Icon of={FileIcon} size={14} />
        <span>{written}</span>
      </span>
    );
  }
  return <AttachmentChip a={a} from={from} to={to} onOpen={onOpen} />;
}

export function Description({
  source,
  attachments,
  onChange,
  onAttachment,
  onPath,
  base,
}: {
  source: string;
  /** The task's; none for a folder's, which refers to none (docs/ui.md#文件夹的描述). */
  attachments?: Attachment[];
  /** None where the task can't be changed: its checklist doesn't tick. */
  onChange?: (source: string) => void;
  onAttachment?(a: Attachment): void;
  /** A path on a computer clicked (docs/desktop.md). */
  onPath(written: string): void;
  base?: Base;
}) {
  const feedback = useFeedback();
  // Web pages and mail open outside the app as links. Paths on a computer, and links to other apps once the
  // user has seen where, open only as the app handles them: buttons, with no address for a middle click or
  // a menu to open past it.
  const link: Components["a"] = ({ node, href, children, ...props }) => {
    if (!href) return <span {...props}>{children}</span>;
    if (href.startsWith(REFERENCE)) {
      return (
        <Reference
          a={attachments?.find((a) => a.id === href.slice(REFERENCE.length))}
          written={children}
          from={node?.position?.start.offset}
          to={node?.position?.end.offset}
          onOpen={onAttachment}
        />
      );
    }
    const button = (title: string, open: () => void) => (
      <button type="button" className="md-link" title={title} data-from={node?.position?.start.offset} data-to={node?.position?.end.offset} onClick={open}>
        {children}
      </button>
    );
    const path = localPath(href);
    if (path) return button(path, () => onPath(path));
    const s = scheme(href);
    if (s !== null && !OPENED.includes(s)) {
      return button(href, () => void feedback.confirm({ title: tr("用其他应用打开此链接？"), body: tr("将交给系统，由对应的应用打开。"), detail: href, ok: tr("打开"), link: href }));
    }
    return (
      <a {...props} href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  };
  return (
    <Markdown
      remarkPlugins={[remarkGfm, breaks]}
      rehypePlugins={[positions]}
      urlTransform={urlsFrom(base)}
      components={{
        a: link,
        img: ({ node, src, ...props }) => (src ? <img {...props} src={src} /> : null),
        input: ({ checked }) => <Box checked={!!checked} />,
        li: ({ node, className, children, ...props }) => {
          if (!className?.includes("task-list-item")) return <li {...props}>{children}</li>;
          const checked = ticked(node!);
          const line = node!.position!.start.line;
          return (
            <li
              {...props}
              className={`ck${checked ? " on" : ""}`}
              onClick={(e) => {
                // The box ticks it, and the margin beside its words; the words are for editing, as the rest.
                if (!onChange || !(e.target instanceof Element && (e.target.closest(".box") || beside(e)))) return;
                e.stopPropagation();
                onChange(toggleLine(source, line));
              }}
            >
              {own(children)}
            </li>
          );
        },
      }}
    >
      {source}
    </Markdown>
  );
}
