import { abilityAccessCtrl, Permissions } from '@kit.AbilityKit';
import { geoLocationManager } from '@kit.LocationKit';
import { Shell } from '../shell/Shell';
import { Said } from './Server';
import { words } from './Words';

/** Where the device is, roughly, for a plugin (docs/design/plugins/runtime.md#这台设备): the system's location service, not
 * ArkWeb's geolocation, which would have the app answer each page's prompt itself. */

const PERMISSIONS: Permissions[] = ['ohos.permission.APPROXIMATELY_LOCATION'];

class Spot {
  latitude: number;
  longitude: number;

  constructor(latitude: number, longitude: number) {
    this.latitude = latitude;
    this.longitude = longitude;
  }
}

export class Located {
  at: Spot | null;

  constructor(at: Spot | null) {
    this.at = at;
  }
}

/** Where the device is, `at` null when the user doesn't allow it: asks the user, unless the system no longer does,
 * having been turned down. */
export async function location(): Promise<Located> {
  const asked = await abilityAccessCtrl.createAtManager().requestPermissionsFromUser(Shell.context, PERMISSIONS);
  const answer = asked.authResults[0];
  if (answer === abilityAccessCtrl.GrantStatus.PERMISSION_DENIED) {
    return new Located(null);
  }
  // Neither: the request itself was refused, as when the permission isn't declared.
  if (answer !== abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED) {
    throw new Error(`location permission request: ${answer}`);
  }
  if (!geoLocationManager.isLocationEnabled()) {
    throw new Said(words().getStringSync($r('app.string.location_off').id));
  }
  const l = await geoLocationManager.getCurrentLocation({
    locatingPriority: geoLocationManager.LocatingPriority.PRIORITY_LOCATING_SPEED, locatingTimeoutMs: 15000,
  });
  return new Located(new Spot(l.latitude, l.longitude));
}
