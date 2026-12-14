import { expect, test } from "vitest";
import { ownOf } from "./variables";

test("a theme that gives only fonts changes only the font", () => {
  expect(ownOf({ font: "LXGW WenKai, Kaiti SC" }, false, "serif")).toEqual({ "--font": '"LXGW WenKai", "Kaiti SC", serif' });
});

test("what a theme's colours make is a colour Chromium 99 reads, #RGB too", () => {
  const own = ownOf({ surface: "#fff", "surface-high": "#EEEEEE", group: "#FFFFFF", text: "#000000", outline: "#808080", "outline-variant": "#C0C0C0" }, false, "serif");
  expect(own).toMatchObject({ "--rail": "#b0b0b0", "--bar-bg": "rgba(255, 255, 255, 0.92)", "--press": "rgba(0, 0, 0, 0.07)" });
});
