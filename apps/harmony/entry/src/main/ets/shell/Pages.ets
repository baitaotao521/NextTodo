import { webview, WebNetErrorList } from '@kit.ArkWeb';
import { fileIo } from '@kit.CoreFileKit';
import { Shell } from './Shell';

/** Where the page comes from, as on Android: the server allows this origin across origins
 * (docs/harmonyos.md#和网页端的桥). */
export const ORIGIN = 'https://localhost';

/** Files the app wrote on the device, which the page fetches at `ORIGIN` + this + their path. */
const FILES = '/_file_';

const TYPES: Record<string, string> = {
  'css': 'text/css',
  'html': 'text/html',
  'ico': 'image/x-icon',
  'jpg': 'image/jpeg',
  'js': 'text/javascript',
  'json': 'application/json',
  'png': 'image/png',
  'svg': 'image/svg+xml',
  'txt': 'text/plain',
  'wasm': 'application/wasm',
  'webmanifest': 'application/manifest+json',
  'webp': 'image/webp',
  'woff2': 'font/woff2',
};

/** Serves `ORIGIN` from the web app in the HAP (`rawfile/web`): a path with no file there is a page of the
 * web app, its `index.html`. Other addresses go to the network. */
export function servePages(controller: webview.WebviewController): void {
  const handler = new webview.WebSchemeHandler();
  handler.onRequestStart((request: webview.WebSchemeHandlerRequest, resource: webview.WebResourceHandler) => {
    const url = request.getRequestUrl();
    if (!url.startsWith(`${ORIGIN}/`)) {
      return false;
    }
    const path = decodeURIComponent(url.slice(ORIGIN.length).split(/[?#]/)[0]);
    const read = path.startsWith(`${FILES}/`) ? readFile(path.slice(FILES.length)) : readWeb(path);
    read.then((file) => answer(resource, file.name, file.bytes)).catch(() => notFound(resource));
    return true;
  });
  controller.setWebSchemeHandler('https', handler);
}

interface Found {
  name: string;
  bytes: Uint8Array;
}

async function readWeb(path: string): Promise<Found> {
  // The app's pages have no dot in the last segment (docs/web.md#部署); one in the middle may be a plugin repository's name.
  const file = path.slice(path.lastIndexOf('/') + 1).includes('.') ? path : '/index.html';
  return { name: file, bytes: await Shell.context.resourceManager.getRawFileContent(`web${file}`) };
}

/** A file in the app's cache, where it copies what other apps share; nothing else on the device. */
async function readFile(path: string): Promise<Found> {
  if (!path.startsWith(`${Shell.context.cacheDir}/`) || path.includes('/../')) {
    throw new Error(`not served: ${path}`);
  }
  const file = await fileIo.open(path, fileIo.OpenMode.READ_ONLY);
  try {
    const buffer = new ArrayBuffer((await fileIo.stat(file.fd)).size);
    await fileIo.read(file.fd, buffer);
    return { name: path, bytes: new Uint8Array(buffer) };
  } finally {
    await fileIo.close(file);
  }
}

/** Answers that nothing is at the URL: `didFail` before a response leaves the request open. */
function notFound(resource: webview.WebResourceHandler): void {
  const response = new webview.WebSchemeHandlerResponse();
  response.setNetErrorCode(WebNetErrorList.NET_OK);
  response.setStatus(404);
  response.setStatusText('Not Found');
  resource.didReceiveResponse(response);
  resource.didFinish();
}

/** Answers with the file `name`, at the URL asked for: `setUrl` would make it a redirect. */
function answer(resource: webview.WebResourceHandler, name: string, bytes: Uint8Array): void {
  const response = new webview.WebSchemeHandlerResponse();
  response.setNetErrorCode(WebNetErrorList.NET_OK);
  response.setStatus(200);
  response.setStatusText('OK');
  const type = TYPES[name.slice(name.lastIndexOf('.') + 1)] ?? 'application/octet-stream';
  response.setMimeType(type);
  if (type.startsWith('text/') || type.endsWith('json') || type.endsWith('xml')) {
    response.setEncoding('utf-8');
  }
  // The web app is replaced with the HAP: none of it is kept from an earlier version.
  response.setHeaderByName('Cache-Control', 'no-cache', true);
  resource.didReceiveResponse(response);
  resource.didReceiveResponseBody(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  resource.didFinish();
}
