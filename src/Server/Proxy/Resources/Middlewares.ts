import { RequestHandler } from 'express';

export const removeCacheBusterString: RequestHandler = function (req) {
  req.originalUrl = req.originalUrl.replace('sap-ui-cachebuster/', '/');
  req.url = req.url.replace('sap-ui-cachebuster/', '/');
  // next();
};

/**
 * test-resources files served by ui5-tools itself (FLP sandbox), never proxied to the framework source.
 * They are registered after the resources proxies, so the proxies must skip them.
 */
const LOCAL_TEST_RESOURCES = new Set([
  '/flp/test-resources/sap/ushell/bootstrap/sandbox.js',
  '/flp/test-resources/sap/ushell/shells/sandbox/fioriSandboxConfig.json',
]);

/**
 * Framework part of a request path: from `/test-resources/` or `/resources/` on (UI5 framework files, requested
 * relative to any page, e.g. `/ZN_APP/test/../resources/sap-ui-core.js` or the QUnit test runner under
 * `test-resources`). Undefined for any other path.
 */
export function getFrameworkPath(sPath: string): string | undefined {
  for (const sFolder of ['/test-resources/', '/resources/']) {
    const iIndex = sPath.indexOf(sFolder);
    if (iIndex >= 0) {
      return sPath.slice(iIndex);
    }
  }
  return undefined;
}

/**
 * test-resources of the workspace projects (`/test-resources/<namespace path>/`, the UI5 CLI convention used by the
 * UI5 Test Starter) are served from the test folder of each project, never proxied to the framework source.
 * The resolver is set by the server (it knows the projects), so this module has no dependency on them.
 */
let fnIsProjectTestResource: (sFrameworkPath: string) => boolean = () => false;

export function setProjectTestResourcesResolver(fnResolver: (sFrameworkPath: string) => boolean) {
  fnIsProjectTestResource = fnResolver;
}

/** true if the request must be served from the UI5 framework (CDN, Gateway or local runtime) */
export function isFrameworkPath(sPath: string): boolean {
  const sPathname = sPath.split('?')[0];
  const sFrameworkPath = getFrameworkPath(sPathname);
  if (LOCAL_TEST_RESOURCES.has(sPathname) || sFrameworkPath === undefined) {
    return false;
  }
  return !fnIsProjectTestResource(sFrameworkPath);
}
