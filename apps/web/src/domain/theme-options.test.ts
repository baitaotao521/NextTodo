import { expect, it } from "vitest";
import shared from "../../../../fixtures/theme-options.json";
import type { PluginTheme } from "../api/types/PluginTheme";
import { type Picks, picked } from "./theme-options";

const theme = shared.theme as PluginTheme;

for (const c of shared.cases) it(c.name, () => expect(picked(theme, c.picks as Picks)).toEqual(c.values));
