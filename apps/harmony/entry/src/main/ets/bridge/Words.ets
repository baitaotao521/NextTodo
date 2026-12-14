import { resourceManager } from '@kit.LocalizationKit';
import { Shell } from '../shell/Shell';
import { languageOf, speaking } from '../widgets/Say';
import { prefs } from './Preferences';

/** The app's words in its language: the web app's, which it hands over as it starts
 * (docs/design/languages.md#用哪种); till it first has, the system's. */
export const words = (): resourceManager.ResourceManager => speaking(Shell.context.resourceManager, appLanguage());

/** The page's language as it handed it over, `zh`; empty till it has. */
export const appLanguage = (): string => prefs().getSync('language', '') as string;

/** The app's language, as `words` speaks it. */
export const language = (): string => languageOf(words());
