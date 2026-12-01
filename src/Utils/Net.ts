import http from 'http';
import https from 'https';
import net from 'net';
import os from 'os';

/**
 * Hosts where a port must be free: the wildcard address plus every local interface.
 * On macOS a wildcard bind can succeed while another process owns 127.0.0.1:port,
 * so checking only one address is not enough (same strategy as `portfinder`).
 */
function getHostsToCheck(): string[] {
  const hosts = new Set(['0.0.0.0']);
  try {
    for (const addresses of Object.values(os.networkInterfaces())) {
      for (const { address } of addresses ?? []) {
        hosts.add(address);
      }
    }
  } catch (oError) {
    // WSL1 does not support os.networkInterfaces(), fall back to the wildcard address
  }
  return Array.from(hosts);
}

/**
 * Resolves true if the port can be bound on the host, false if it is in use.
 * Hosts that cannot be bound at all (e.g. link-local IPv6 without scope) are ignored.
 */
function isPortFreeOnHost(port: number, host: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const tester = net.createServer();
    tester.unref();
    tester.once('error', (oError: NodeJS.ErrnoException) => {
      if (oError.code === 'EADDRINUSE' || oError.code === 'EACCES') {
        resolve(false);
      } else if (oError.code === 'EADDRNOTAVAIL' || oError.code === 'EINVAL' || oError.code === 'EAFNOSUPPORT') {
        resolve(true);
      } else {
        reject(oError);
      }
    });
    tester.once('listening', () => tester.close(() => resolve(true)));
    tester.listen({ port, host });
  });
}

/**
 * Returns the first port, starting at `startPort`, that is free on every local address
 */
export async function findFreePort(startPort: number, stopPort = 65535): Promise<number> {
  const hosts = getHostsToCheck();
  for (let port = startPort; port <= stopPort; port++) {
    let bFree = true;
    for (const host of hosts) {
      if (!(await isPortFreeOnHost(port, host))) {
        bFree = false;
        break;
      }
    }
    if (bFree) {
      return port;
    }
  }
  throw new Error(`No open ports found in between ${startPort} and ${stopPort}`);
}

/**
 * Stops accepting connections, closes idle keep-alive sockets and,
 * after `gracefulTimeout` ms, destroys the connections that are still active
 */
export function terminateServer(server: http.Server | https.Server, gracefulTimeout = 1000): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeIdleConnections();
    setTimeout(() => server.closeAllConnections(), gracefulTimeout).unref();
  });
}
