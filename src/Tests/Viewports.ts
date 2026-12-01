import Config from '../Utils/ConfigVscode';
import type { HeadlessBrowser } from './Browser';
import type { ScreenshotContext } from './Screenshots';

/**
 * Viewports and devices of the test pages.
 *
 * - Every page starts with the default viewport (ui5-tools.test.viewport, device scale factor 1): deterministic.
 * - assert.viewport(preset | { width, height }) resizes the page inside a test (size only: sap.ui.Device keeps the
 *   system and touch support detected when UI5 started). The runner restores the page viewport for the next test.
 * - A test of the suite with ui5tools: { devices: [...] } runs once per device, with its user agent, mobile mode,
 *   touch and viewport set before the page loads, so sap.ui.Device detects that device.
 */

export interface DeviceProfile {
  width: number;
  height: number;
  /** mobile emulation (meta viewport, overlay scrollbars) */
  mobile?: boolean;
  /** touch emulation (navigator.maxTouchPoints, touch events): sap.ui.Device.support.touch */
  touch?: boolean;
  /** user agent; {chromeVersion} is replaced with the version of the browser */
  userAgent?: string;
}

/**
 * Android Chrome user agents: sap.ui.Device (1.71) detects a phone with "Mobile Safari/" and a tablet without it,
 * keeping the browser detected as Chrome (an iPhone/iPad user agent would make UI5 take Safari code paths)
 */
export const DEFAULT_VIEWPORTS: Record<string, DeviceProfile> = {
  desktop: { width: 1280, height: 1024 },
  tablet: {
    width: 1024,
    height: 768,
    touch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{chromeVersion} Safari/537.36',
  },
  phone: {
    width: 375,
    height: 667,
    mobile: true,
    touch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{chromeVersion} Mobile Safari/537.36',
  },
};

const MIN_SIZE = 100;
const MAX_SIZE = 10000;

function validSize(n: unknown) {
  return typeof n === 'number' && Number.isInteger(n) && n >= MIN_SIZE && n <= MAX_SIZE;
}

/** Default viewport of the pages (CSS pixels, device scale factor 1) */
export function getViewport() {
  const aMatch = String(Config.property('viewport', 'test') ?? '').match(/^\s*(\d+)\s*x\s*(\d+)\s*$/i);
  return aMatch ? { width: Number(aMatch[1]), height: Number(aMatch[2]) } : { width: 1280, height: 1024 };
}

/** Presets: the default ones merged with ui5-tools.test.viewports */
export function getPresets(): Record<string, DeviceProfile> {
  const oConfigured = Config.property('viewports', 'test');
  const mPresets: Record<string, DeviceProfile> = { ...DEFAULT_VIEWPORTS };
  if (oConfigured && typeof oConfigured === 'object') {
    for (const [sName, oProfile] of Object.entries(oConfigured as Record<string, DeviceProfile>)) {
      if (oProfile && validSize(oProfile.width) && validSize(oProfile.height)) {
        mPresets[sName] = { ...oProfile };
      }
    }
  }
  return mPresets;
}

/** A preset name or { width, height } */
export function resolveViewport(vViewport: unknown): { label: string; width: number; height: number; preset?: string } {
  if (typeof vViewport === 'string') {
    const oPreset = getPresets()[vViewport];
    if (!oPreset) {
      throw new Error(`unknown viewport "${vViewport}" (presets: ${Object.keys(getPresets()).join(', ')})`);
    }
    return { label: vViewport, width: oPreset.width, height: oPreset.height, preset: vViewport };
  }
  const oSize = vViewport as { width?: unknown; height?: unknown } | undefined;
  if (oSize && validSize(oSize.width) && validSize(oSize.height)) {
    const width = oSize.width as number;
    const height = oSize.height as number;
    return { label: `${width}x${height}`, width, height };
  }
  throw new Error(
    `invalid viewport ${JSON.stringify(vViewport)}: a preset name or { width, height } (integers ${MIN_SIZE}-${MAX_SIZE})`
  );
}

/** Device of a page of the suite (ui5tools.devices): its profile, or an error for an unknown name */
export function resolveDevice(sDevice: string): DeviceProfile {
  const oProfile = getPresets()[sDevice];
  if (!oProfile) {
    throw new Error(`unknown device "${sDevice}" (presets: ${Object.keys(getPresets()).join(', ')})`);
  }
  return oProfile;
}

/**
 * Emulation of a page before it loads: device (user agent, mobile, touch, viewport) or the default viewport.
 * Everything is set every time, so a reused tab (debugging) does not keep the previous device.
 */
export async function emulate(oBrowser: HeadlessBrowser, sessionId: string, sDevice?: string) {
  const oProfile: DeviceProfile = sDevice ? resolveDevice(sDevice) : { ...getViewport() };
  const sChrome = (oBrowser.version.match(/\/([\d.]+)/) ?? [])[1] ?? '120.0.0.0';
  const sUserAgent = oProfile.userAgent ? oProfile.userAgent.replace('{chromeVersion}', sChrome) : oBrowser.userAgent;
  if (sUserAgent) {
    await oBrowser.send('Emulation.setUserAgentOverride', { userAgent: sUserAgent }, sessionId);
  }
  await oBrowser.send(
    'Emulation.setTouchEmulationEnabled',
    oProfile.touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false },
    sessionId
  );
  await oBrowser.send(
    'Emulation.setDeviceMetricsOverride',
    { width: oProfile.width, height: oProfile.height, deviceScaleFactor: 1, mobile: !!oProfile.mobile },
    sessionId
  );
  return { width: oProfile.width, height: oProfile.height, mobile: !!oProfile.mobile };
}

/**
 * Mobile devices: the meta viewport UI5 apps get from sap/ui/util/Mobile (sap.m.App, Shell), so the layout viewport
 * is the device width and not the 980px of a mobile browser page without it. A meta viewport of the page is kept.
 */
export const MOBILE_VIEWPORT_SCRIPT = `(function () {
  function add() {
    if (document.querySelector('meta[name="viewport"]')) { return true; }
    if (!document.head) { return false; }
    var oMeta = document.createElement('meta');
    oMeta.name = 'viewport';
    oMeta.content = 'width=device-width, initial-scale=1.0';
    document.head.insertBefore(oMeta, document.head.firstChild);
    return true;
  }
  if (!add()) {
    var oObserver = new MutationObserver(function () { if (add()) { oObserver.disconnect(); } });
    oObserver.observe(document, { childList: true, subtree: true });
  }
})();`;

/**
 * Pages of the runner: #qunit-fixture takes the viewport (QUnit places it off screen with 1000x1000 px), so the
 * controls rendered in it get the width of the viewport (assert.viewport, container queries such as
 * sap.ui.layout.Grid) and a definite height (controls with height 100%, like an app in full screen)
 */
export const RUNNER_PAGE_SCRIPT = `(function () {
  var sCss = '#qunit-fixture { top: 0 !important; left: 0 !important; width: 100% !important; height: 100% !important; }';
  function add() {
    if (!document.head) { return false; }
    var oStyle = document.createElement('style');
    oStyle.id = '__ui5tools-runner-style';
    oStyle.textContent = sCss;
    document.head.appendChild(oStyle);
    return true;
  }
  if (!add()) {
    var oObserver = new MutationObserver(function () { if (add()) { oObserver.disconnect(); } });
    oObserver.observe(document, { childList: true, subtree: true });
  }
})();`;

/** Request of assert.viewport (or of the runner restoring the page viewport between tests) */
interface ViewportRequest {
  id: string;
  viewport?: unknown;
  reset?: boolean;
}

/** assert.viewport: size only (the page keeps its user agent, mobile mode and touch) */
export async function handleViewport(
  oBrowser: HeadlessBrowser,
  sessionId: string,
  oRequest: ViewportRequest,
  oContext: ScreenshotContext
) {
  let oAnswer: object;
  try {
    const oTarget = oRequest.reset
      ? { label: oContext.page.label, width: oContext.page.width, height: oContext.page.height }
      : resolveViewport(oRequest.viewport);
    const bChanged = oTarget.width !== oContext.viewport.width || oTarget.height !== oContext.viewport.height;
    if (bChanged) {
      await oBrowser.send(
        'Emulation.setDeviceMetricsOverride',
        { width: oTarget.width, height: oTarget.height, deviceScaleFactor: 1, mobile: oContext.page.mobile },
        sessionId
      );
    }
    const bDefault = oTarget.width === oContext.page.width && oTarget.height === oContext.page.height;
    oContext.viewport = {
      label: bDefault ? oContext.page.label : oTarget.label,
      width: oTarget.width,
      height: oTarget.height,
    };
    oAnswer = { ok: true, changed: bChanged, label: oContext.viewport.label, isDefault: bDefault };
  } catch (oError: any) {
    oAnswer = { ok: false, message: `viewport: ${oError.message}` };
  }
  await oBrowser
    .send(
      'Runtime.evaluate',
      { expression: `window.__ui5toolsAnswer(${JSON.stringify(oRequest.id)}, ${JSON.stringify(oAnswer)})` },
      sessionId
    )
    .catch(() => undefined);
}
