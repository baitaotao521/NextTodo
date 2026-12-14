import { mdns } from '@kit.NetworkKit';
import { Shell } from '../shell/Shell';
import { Args } from './Plugin';

/** What a computer the app is paired with announces itself as, named by its id. */
const SERVICE = '_nexttodo._tcp';

class Found {
  server?: string;

  constructor(server?: string) {
    this.server = server;
  }
}

/** Looks on the local network for the computer with id `computer` for at most `ms`, when its address has
 * changed (docs/local/lan.md#地址变了): `server`, where it is, `http://<ip>:<port>`, if found. */
export function findComputer(args: Args): Promise<Found> {
  return new Promise((done) => {
    const discovery = mdns.createDiscoveryService(Shell.context, SERVICE);
    let looking = true;
    const end = (server?: string): void => {
      if (looking) {
        looking = false;
        clearTimeout(timeout);
        discovery.stopSearchingMDNS();
        done(new Found(server));
      }
    };
    discovery.on('discoveryStart', (started: mdns.DiscoveryEventInfo) => {
      if (started.errorCode !== undefined) {
        end();
      }
    });
    discovery.on('serviceFound', (info: mdns.LocalServiceInfo) => {
      if (info.serviceName === args['computer'] as string) {
        // Not resolved, it may be another time it is found, until the time is up.
        mdns.resolveLocalService(Shell.context, info).then((at) => {
          const address = at.host!.address;
          end(`http://${address.includes(':') ? `[${address}]` : address}:${at.port}`);
        }, (): void => {});
      }
    });
    const timeout = setTimeout((): void => end(), args['ms'] as number);
    discovery.startSearchingMDNS();
  });
}
