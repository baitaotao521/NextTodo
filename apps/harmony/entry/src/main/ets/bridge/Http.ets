import { BusinessError } from '@kit.BasicServicesKit';
import { http } from '@kit.NetworkKit';
import { Args, Plugin } from './Plugin';

/** An answer, as CapacitorHttp gives one: the body as the text it is. */
class Answered {
  status: number;
  headers: Object;
  data: string;

  constructor(status: number, headers: Object, data: string) {
    this.status = status;
    this.headers = headers;
    this.data = data;
  }
}

/** Requests to the server by native HTTP, which the server needs no CORS for, as CapacitorHttp on Android
 * and iOS (docs/harmonyos.md#和网页端的桥). A request that does not reach the server fails. */
export const httpPlugin: Plugin = {
  'request': async (args: Args) => {
    const request = http.createHttp();
    try {
      const answer = await request.request(args['url'] as string, {
        method: args['method'] as http.RequestMethod,
        header: args['headers'],
        extraData: args['data'] as string | undefined,
        connectTimeout: args['connectTimeout'] as number,
        readTimeout: args['readTimeout'] as number,
        expectDataType: http.HttpDataType.STRING,
      });
      return new Answered(answer.responseCode, answer.header, answer.result as string);
    } finally {
      request.destroy();
    }
  },
};

/** curl's `CURLE_PEER_FAILED_VERIFICATION`, as the network kit gives it. */
const PEER_FAILED_VERIFICATION = 2300060;

class Checked {
  invalid: boolean;

  constructor(invalid: boolean) {
    this.invalid = invalid;
  }
}

/** Whether connecting to `url` fails for the certificate the server shows: one not trusted, out of date
 * or for another name (docs/web.md#出错). */
export async function certificateInvalid(args: Args): Promise<Checked> {
  const request = http.createHttp();
  try {
    await request.request(args['url'] as string, { method: http.RequestMethod.HEAD, connectTimeout: 10_000, readTimeout: 10_000 });
    return new Checked(false);
  } catch (e) {
    return new Checked((e as BusinessError).code === PEER_FAILED_VERIFICATION);
  } finally {
    request.destroy();
  }
}
