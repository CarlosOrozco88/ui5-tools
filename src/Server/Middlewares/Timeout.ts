import { RequestHandler } from 'express';
import { Socket } from 'net';
import { Level, ServerOptions } from '../../Types/Types';
import Log from '../../Utils/LogVscode';

/**
 * Response methods that become no-ops once a request has timed out,
 * so a late response from a proxy/handler does not throw "headers already sent"
 */
const DISABLED_AFTER_TIMEOUT = [
  'setHeaders',
  'write',
  'send',
  'json',
  'status',
  'end',
  'writeHead',
  'addTrailers',
  'writeContinue',
  'append',
  'attachment',
  'download',
  'format',
  'jsonp',
  'location',
  'redirect',
  'render',
  'sendFile',
  'sendStatus',
  'set',
  'type',
  'vary',
];

/**
 * Responds 503 when the request socket is inactive for `timeout` ms
 */
export function timeoutMiddleware({ timeout }: ServerOptions): RequestHandler {
  return function (req, res, next) {
    const start = Date.now();
    let timeoutSocket: Socket | undefined;

    req.socket.setTimeout(timeout);

    res.on('timeout', (socket: Socket) => {
      timeoutSocket = socket;

      if (!res.headersSent) {
        const message = Log.server('UI5 Tools server timeout', Level.ERROR);
        res.status(503).send(message);

        let bLogged = false;
        for (const method of DISABLED_AFTER_TIMEOUT) {
          // @ts-ignore
          res[method] = function () {
            if (!bLogged) {
              bLogged = true;
              Log.server(`Attempted to call res.${method} after timeout (${Date.now() - start} ms)`, Level.ERROR);
            }
            return res;
          };
        }
      }
    });

    res.on('finish', () => {
      timeoutSocket?.destroy();
    });

    next();
  };
}
