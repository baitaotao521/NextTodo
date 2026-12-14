// Menus of actions, alike whether a "…" button or a right click opens them; and the browser's own menu
// only where it helps, on text.

import { Check, ChevronLeft, ChevronRight, Ellipsis, type LucideIcon } from "lucide-react";
import { ContextMenu as Context, DropdownMenu } from "radix-ui";
import { Fragment, type ReactElement, type ReactNode, useContext, useRef, useState } from "react";
import { useBack } from "./back";
import { RootContext, SafeAreaContext, Tip } from "./feedback";
import { Icon } from "./icons";

/** Something to do, or a page of more: choosing it shows `items` in the menu's place, under a way back
 * (docs/ui.md#其他). */
export type MenuItem = {
  icon: LucideIcon;
  /** Shown in place of `icon`: a plugin's own. */
  picture?: ReactElement;
  label: string;
  /** After the label, lighter: which day it is, say. */
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  /** Of items that are a choice, whether it is the one chosen: then it is ticked. */
  checked?: boolean;
  /** Set off by a line from the items before it. */
  apart?: boolean;
  /** In the row of icons at the top, its label under its icon. */
  row?: boolean;
} & ({ onSelect(): void; items?: never } | { items: MenuItem[]; onSelect?: never });

/** The parts of Radix's context menu or dropdown menu, which are alike but each its own. */
interface Kit {
  Item: typeof DropdownMenu.Item;
  Group: typeof DropdownMenu.Group;
  Separator: typeof DropdownMenu.Separator;
}
const CONTEXT: Kit = { Item: Context.Item, Group: Context.Group, Separator: Context.Separator };
const DROPDOWN: Kit = { Item: DropdownMenu.Item, Group: DropdownMenu.Group, Separator: DropdownMenu.Separator };

/** `items` as a menu shows them, the row of icons first; or the page of one of them, the way back above it. */
function Items({ kit: { Item, Group, Separator }, items }: { kit: Kit; items: MenuItem[] }) {
  // By its label, which is the menu's own: the page of one gone meanwhile, as 改期 of a task done elsewhere, is left.
  const [at, setAt] = useState<string | null>(null);
  const page = items.find((item) => item.label === at && item.items);
  const shown = page?.items ?? items;
  const props = (item: MenuItem, className: string) => ({
    className: `${className}${item.danger ? " danger-text" : ""}`,
    disabled: item.disabled,
    // Left open for the page.
    onSelect: (e: Event) => (item.items ? (e.preventDefault(), setAt(item.label)) : item.onSelect()),
    ...(item.checked !== undefined && { role: "menuitemradio", "aria-checked": item.checked }),
  });
  const row = shown.filter((item) => item.row);
  // Keyed by the page: those of the other one are let go, the focus on the menu again.
  return (
    <Fragment key={page?.label}>
      {page && (
        <>
          <Item className="menu-item" onSelect={(e) => (e.preventDefault(), setAt(null))}>
            <Icon of={ChevronLeft} />
            {page.label}
          </Item>
          <Separator className="menu-line" />
        </>
      )}
      {row.length > 0 && (
        <>
          <Group className="menu-row">
            {row.map((item) => (
              <Item key={item.label} {...props(item, "menu-tile")}>
                <Icon of={item.icon} />
                <span>{item.label}</span>
              </Item>
            ))}
          </Group>
          <Separator className="menu-line" />
        </>
      )}
      {shown
        .filter((item) => !item.row)
        .map((item, n) => (
          <Fragment key={n}>
            {item.apart && <Separator className="menu-line" />}
            <Item {...props(item, "menu-item")}>
              {item.picture ?? <Icon of={item.icon} />}
              {item.label}
              {item.hint && <span className="menu-hint">{item.hint}</span>}
              {item.checked && (
                <span className="tick">
                  <Icon of={Check} size={18} />
                </span>
              )}
              {item.items && (
                <span className="tick more">
                  <Icon of={ChevronRight} size={18} />
                </span>
              )}
            </Item>
          </Fragment>
        ))}
    </Fragment>
  );
}

/** Right-clicking `children` opens a menu of `items`. Only with a mouse, also on a computer with a
 * touch screen: a long press of a finger or pen picks a row up to drag it. */
/** `off`: right-clicking does what it does elsewhere, as while tasks are being chosen. */
export function ContextMenu({ items, off, children }: { items: MenuItem[]; off?: boolean; children: ReactElement }) {
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  // Radix opens the menu on a long press itself, and on the browser's menu that comes of one. Off
  // from a touch on, which also stops the long press begun (Radix 2.4); on again for a mouse, or for
  // the menu key.
  const [touched, setTouched] = useState(false);
  return (
    <Context.Root>
      <Context.Trigger
        asChild
        disabled={touched || off}
        onPointerDown={(e) => setTouched(e.pointerType !== "mouse")}
        onKeyDown={() => setTouched(false)}
      >
        {children}
      </Context.Trigger>
      <Context.Portal container={root}>
        <Context.Content className="menu" collisionBoundary={safe}>
          <Items kit={CONTEXT} items={items} />
        </Context.Content>
      </Context.Portal>
    </Context.Root>
  );
}

/** Radix opens a menu as its button goes down. A finger's opens it, with `open`, once the tap is done,
 * as the system's menus do: the press shows, and a scroll or a long press begun on it opens nothing. A
 * click with no pointer behind it, from a screen reader say, opens it too. Props for the button and
 * for the menu. */
export function useTapOpens(open: () => void) {
  // A finger come down on the button, to open the menu once the tap is done.
  const tap = useRef(false);
  return {
    trigger: {
      onPointerDown(e: React.PointerEvent) {
        tap.current = e.pointerType !== "mouse";
        if (tap.current) e.preventDefault();
      },
      onClick(e: React.MouseEvent) {
        if (tap.current || !(e.nativeEvent as PointerEvent).pointerType) open();
        tap.current = false;
      },
    },
    // A tap on the button while the menu is open comes down outside it: it closes the menu, and its
    // click opens nothing.
    content: { onPointerDownOutside: () => (tap.current = false) },
  };
}

/** A button opening a menu of `items`: by default a "…" one, which `label` names. */
export function MenuButton({
  label,
  items,
  className = "icon-btn",
  align = "end",
  disabled,
  children = <Icon of={Ellipsis} />,
}: {
  label?: string;
  items: MenuItem[];
  className?: string;
  align?: "start" | "end";
  disabled?: boolean;
  children?: ReactNode;
}) {
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  const [menu, setMenu] = useState(false);
  const tap = useTapOpens(() => setMenu(true));
  useBack("dialog", menu ? () => setMenu(false) : null);
  const trigger = (
    <DropdownMenu.Trigger
      className={className}
      disabled={disabled}
      onPointerDown={tap.trigger.onPointerDown}
      onClick={(e) => {
        e.stopPropagation();
        tap.trigger.onClick(e);
      }}
    >
      {children}
    </DropdownMenu.Trigger>
  );
  return (
    <DropdownMenu.Root open={menu} onOpenChange={setMenu}>
      {label ? <Tip label={label}>{trigger}</Tip> : trigger}
      <DropdownMenu.Portal container={root}>
        <DropdownMenu.Content
          className="menu"
          collisionBoundary={safe}
          align={align}
          sideOffset={4}
          {...tap.content}
          // Rendered elsewhere, its clicks still reach what holds the button in React, such as a row
          // that opens on a click.
          onClick={(e) => e.stopPropagation()}
        >
          <Items kit={DROPDOWN} items={items} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** A menu of `items` opened by something other than a button of its own, as a row's swipe: below the
 * end of what holds it, which places it. */
export function OpenMenu({ items, onClose }: { items: MenuItem[]; onClose(): void }) {
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  useBack("dialog", onClose);
  return (
    <DropdownMenu.Root open onOpenChange={(open) => !open && onClose()}>
      <DropdownMenu.Trigger asChild>
        <span className="menu-anchor" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={root}>
        <DropdownMenu.Content
          className="menu"
          collisionBoundary={safe}
          align="end"
          sideOffset={4}
          // Not to the anchor, which is not to be focused.
          onCloseAutoFocus={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
        >
          <Items kit={DROPDOWN} items={items} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Whether `target` is in the text selected, which the browser's menu copies. */
export function inSelection(target: Node) {
  const selection = getSelection();
  return !!selection && !selection.isCollapsed && selection.containsNode(target, true);
}

/** Keeps the browser's menu to what it is good for, copying and pasting: in text fields, on selected
 * text and on links. Elsewhere there is the app's menu or none. */
export function limitBrowserMenu() {
  addEventListener("contextmenu", (e) => {
    const target = e.target as Element;
    if (target.closest("input, textarea, [contenteditable], a[href]") || inSelection(target)) return;
    e.preventDefault();
  });
}
