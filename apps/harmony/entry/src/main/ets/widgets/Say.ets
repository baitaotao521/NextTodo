import { resourceManager } from '@kit.LocalizationKit';

/** The app's words (`resources/<language>/element`) in the language `code`, `zh`, as the page hands it over
 * (docs/design/languages.md#用哪种); `system`'s with none, English where the app has none. */
export function speaking(system: resourceManager.ResourceManager, code: string): resourceManager.ResourceManager {
  if (code === '') {
    return system;
  }
  const config = system.getOverrideConfiguration();
  config.locale = code;
  return system.getOverrideResourceManager(config);
}

/** The language `say` speaks, as dates are written in it. */
export const languageOf = (say: resourceManager.ResourceManager): string => say.getStringSync($r('app.string.language').id);
