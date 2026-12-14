import { expect, test } from "vitest";
import { type NativeLook, type WidgetLook, widgetColors } from "./widget-look";

/** The default theme's, emerald's (styles/base.css). */
const emerald: NativeLook = {
  light: {
    primary: "#1B6B51", onPrimary: "#FFFFFF", primaryContainer: "#A6F2D1", onPrimaryContainer: "#002116", secondaryContainer: "#CEE9DB",
    onSecondaryContainer: "#082016", surface: "#F5FBF6", surfaceContainer: "#E9EFEA", surfaceHigh: "#E4EAE5",
    surfaceHighest: "#DEE4DF", onSurface: "#171D1A", onSurfaceVariant: "#404944", outline: "#707973", rail: "#BFC9C2", segOn: "#FFFFFF",
    error: "#BA1A1A", errorContainer: "#FFDAD6", warn: "#8A5100", onWarn: "#FFFFFF", divider: "#DEE4DF",
  },
  dark: {
    primary: "#8BD6B6", onPrimary: "#003827", primaryContainer: "#00513B", onPrimaryContainer: "#A6F2D1", secondaryContainer: "#334B40",
    onSecondaryContainer: "#CEE9DB", surface: "#0F1512", surfaceContainer: "#222825", surfaceHigh: "#2A302D",
    surfaceHighest: "#343A37", onSurface: "#DEE4DF", onSurfaceVariant: "#BFC9C2", outline: "#89938D", rail: "#56605A", segOn: "#3A413D",
    error: "#FFB4AB", errorContainer: "#93000A", warn: "#FFB870", onWarn: "#4A2800", divider: "#2A302D",
  },
  serif: false,
};

const look: WidgetLook = { background: "system", opacity: 100, text: "auto", title: true, refresh: true, add: true, size: "standard", week: "today", folders: "auto", due: "follow" };

test("by default the widgets are as the system is, light or dark", () => {
  expect([widgetColors(look, false, emerald).text, widgetColors(look, true, emerald).text]).toEqual(["#171D1A", "#DEE4DF"]);
  expect(widgetColors(look, true, emerald).background).toBe("rgb(15 21 18 / 1)");
});

test("on a background of its own the text goes by how light it is, unless mostly the wallpaper shows", () => {
  expect(widgetColors({ ...look, background: "white" }, true, emerald).text).toBe("#171D1A");
  expect(widgetColors({ ...look, background: "#1b6b51" }, false, emerald).text).toBe("#DEE4DF");
  expect(widgetColors({ ...look, background: "black", opacity: 40 }, false, emerald)).toMatchObject({ text: "#171D1A", background: "rgb(0 0 0 / 0.4)" });
});

test("a text colour of one's own, fainter for the rest; the marks those for its background", () => {
  const c = widgetColors({ ...look, text: "white" }, false, emerald);
  expect([c.text, c.secondary, c.divider, c.overdue]).toEqual(["#ffffff", "rgb(255 255 255 / 0.7)", "rgb(255 255 255 / 0.15)", "#FFB4AB"]);
});
