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
