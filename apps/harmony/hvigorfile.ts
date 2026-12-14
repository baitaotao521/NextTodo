import { appTasks } from '@ohos/hvigor-ohos-plugin';

// The version build.sh gives, as the other apps of the same commit have it; a build in DevEco is 0.1.0
// (docs/harmonyos.md#更新).
const version = process.env.NEXTTODO_VERSION;

export default {
  system: appTasks,
  plugins: [],
  config: {
    ohos: {
      overrides: version ? { appOpt: { vendor: 'juniexd', versionCode: Number(version.split('.')[2]), versionName: version } } : {},
    },
  },
};
