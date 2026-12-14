// The dialog naming a device and writing its note, from the devices signed in and from the privacy lock's
// other devices (docs/ui/settings.md).

import type { Device } from "../api/types/Device";
import type { Op } from "../api/types/Op";
import { checkDeviceName, checkDeviceNote } from "../domain/text";
import { useFeedback } from "../ui/feedback";
import { tr } from "../i18n";

/** Asks for the name of a device named `name`, by itself `own`, and its `note` unless it has no place for
 * one: what was typed, null for its own name and for no note; null when cancelled. */
export function useEditDevice() {
  const { prompts } = useFeedback();
  return async ({ name, own, note }: { name: string; own: string; note?: string }) => {
    const typed = await prompts({
      title: tr("编辑设备"),
      fields: [
        { label: tr("名称"), value: name, placeholder: own, hint: tr("留空则用默认名称：{{name}}", { name: own }), check: checkDeviceName },
        ...(note === undefined ? [] : [{ label: tr("备注"), value: note, placeholder: tr("如：办公室的电脑"), check: checkDeviceNote }]),
      ],
      ok: tr("保存"),
    });
    if (!typed) return null;
    const [named, noted] = typed;
    return { name: named && named !== own ? named : null, note: noted || null };
  };
}

/** What names device `d` and notes it as `typed` has them: those changed, in one change. */
export function edits(d: Device, typed: { name: string | null; note: string | null }): Op[] {
  return [
    ...(typed.name !== (d.alias ?? null) ? [{ op: "device.alias" as const, id: d.id, alias: typed.name }] : []),
    ...(typed.note !== (d.note ?? null) ? [{ op: "device.note" as const, id: d.id, note: typed.note }] : []),
  ];
}

/** What shows under a device's name: its note, then `state`. */
export const underName = (note: string | undefined, state: string) => (note ? `${note} · ${state}` : state);
