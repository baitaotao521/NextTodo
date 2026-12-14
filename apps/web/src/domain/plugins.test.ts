import { describe, expect, it } from "vitest";
import type { Device } from "../api/types/Device";
import { type Enabling, turned } from "./plugins";

const on = (on: Enabling["on"]): Enabling => ({ on });

const device = (id: string, kind: Device["kind"]): Device => ({ id, name: id, app: kind === "phone" ? "ios" : "browser", kind, pin: false, locked: false });
const [phone, tablet, mac, pc] = [device("1", "phone"), device("2", "phone"), device("3", "computer"), device("4", "computer")];
const devices = [phone, tablet, mac];

describe("turning a plugin on or off on this device", () => {
  it("adds this one to those it was on, whose kind may not be this one's", () => {
    expect(turned(on("phones"), mac.id, "computer", [...devices, pc], true)).toEqual(["1", "2", "3"]);
    expect(turned(on(["2"]), phone.id, "phone", devices, true)).toEqual(["1", "2"]);
  });

  it("turns one back on for all devices, those to come too, once it is on every one", () => {
    expect(turned(on(["1", "2"]), mac.id, "computer", devices, true)).toBe("all");
    expect(turned(on("phones"), mac.id, "computer", devices, true)).toBe("all");
  });

  it("turns one off nowhere on for all devices, and one for a single device for this one alone", () => {
    expect(turned(on("none"), mac.id, "computer", devices, true)).toBe("all");
    expect(turned({ on: "none", single: true }, mac.id, "computer", devices, true)).toEqual(["3"]);
  });

  it("leaves the others on, as they were, as it turns off here", () => {
    expect(turned(on("all"), tablet.id, "phone", devices, false)).toEqual(["1", "3"]);
    expect(turned(on("phones"), tablet.id, "phone", devices, false)).toEqual(["1"]);
    expect(turned(on(["2"]), tablet.id, "phone", devices, false)).toBe("none");
    expect(turned(on("all"), mac.id, "computer", [mac], false)).toBe("none");
  });

  it("changes nothing where it is so already, and what the server runs everywhere or nowhere", () => {
    expect(turned(on("phones"), phone.id, "phone", devices, true)).toBe("phones");
    expect(turned({ on: "all", server: true }, mac.id, "computer", devices, false)).toBe("none");
    expect(turned({ on: "none", server: true }, phone.id, "phone", devices, true)).toBe("all");
  });
});
