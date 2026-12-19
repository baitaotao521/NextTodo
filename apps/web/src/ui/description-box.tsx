// The box a description is written in, a task's, a new one's or a folder's: as tall as what is written in
// it, the line with the cursor in sight as it is written, and the list buttons below it.

import { type ComponentProps, type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { tr } from "../i18n";
import { ListButtons } from "./md-lists";

/** Makes `box` as tall as what is written in it, measured on `copy`, as wide: the box itself, cut short to
 * be measured, would cut short what scrolls around it, which would jump. */
function fit(box: HTMLTextAreaElement, copy: HTMLTextAreaElement) {
  copy.value = box.value;
  box.style.height = `${copy.scrollHeight}px`;
}

/** Scrolls what `box` is in, as little as it takes, to bring the line with the cursor in sight: `copy`,
 * measured up to the cursor, is put on that line for it. */
function reveal(box: HTMLTextAreaElement, copy: HTMLTextAreaElement) {
  const { lineHeight, paddingBottom } = getComputedStyle(box);
  const line = parseFloat(lineHeight);
  copy.value = box.value.slice(0, box.selectionEnd);
  copy.style.top = `${box.offsetTop + copy.scrollHeight - parseFloat(paddingBottom) - line}px`;
  copy.style.height = `${line}px`;
  copy.scrollIntoView({ block: "nearest" });
  copy.style.height = "";
}

/** The box and the list buttons below it, in a group with `writing`. Opens `initial` tall, as what it
 * takes the place of, until fitted: what scrolls around it is not cut short meanwhile. With `start`,
 * focused as it opens, the cursor there. `version` changes as its undo starts again from what is in it;
 * 完成, with `onDone`, ends the writing. */
export function DescriptionBox({
  area,
  text,
  onText,
  initial,
  start,
  version,
  onDone,
  ...on
}: {
  area: RefObject<HTMLTextAreaElement | null>;
  text: string;
  onText(text: string): void;
  initial?: number;
  start?: number;
  version?: number;
  onDone?(): void;
} & Pick<ComponentProps<"textarea">, "onFocus" | "onBlur" | "onPaste" | "onDrop">) {
  const copy = useRef<HTMLTextAreaElement>(null);
  /** Whether it was last written in by a key or a list button, which brings the cursor in sight. */
  const typed = useRef(false);
  useLayoutEffect(() => {
    const [box, measure] = [area.current!, copy.current!];
    fit(box, measure);
    if (!typed.current) return;
    typed.current = false;
    // Once the edit has put the cursor where it goes, as a list button does after putting the text in.
    queueMicrotask(() => reveal(box, measure));
  });
  useLayoutEffect(() => {
    if (start === undefined) return;
    const box = area.current!;
    box.focus({ preventScroll: true });
    box.setSelectionRange(start, start);
    reveal(box, copy.current!);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as it opens
  }, []);
  // Wrapped anew as it is narrowed or widened: the copy is as wide, and only its width changes.
  useEffect(() => {
    const [box, measure] = [area.current!, copy.current!];
    const sized = new ResizeObserver(() => fit(box, measure));
    sized.observe(measure);
    return () => sized.disconnect();
  }, [area]);
  return (
    <>
      <textarea
        ref={area}
        className="md-edit"
        style={{ height: initial }}
        value={text}
        placeholder={tr("添加描述，支持 Markdown")}
        aria-label={tr("描述")}
        onChange={(e) => {
          typed.current = true;
          onText(e.target.value);
        }}
        {...on}
      />
      <textarea ref={copy} className="md-edit md-copy" />
      <ListButtons key={version} area={area} onDone={onDone} />
    </>
  );
}
