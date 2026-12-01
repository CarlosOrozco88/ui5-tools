import fs from 'fs';
import path from 'path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

import Ui5Project from '../Project/Ui5Project';
import Config from '../Utils/ConfigVscode';
import Utils from '../Utils/ExtensionVscode';
import type { HeadlessBrowser } from './Browser';
import { REPORT_BINDING } from './Reporter';
import { getResultsFolder } from './Results';

/**
 * Visual regression of the test pages: assert.screenshot(name, element, options) in a QUnit test compares the element
 * with a baseline committed in <working folder>/test/screenshots/<name>.{png,json} in two layers:
 *
 * 1. layout: boxes (rounded, relative to the element) and a bounded set of computed styles of every visible node of
 *    the element. Platform independent; compared exactly (boxes with a small tolerance).
 * 2. pixels: PNG of the element compared with a per-pixel color tolerance, ignoring anti-aliased pixels (pixelmatch),
 *    and a maximum ratio of different pixels.
 *
 * The test fails when any layer differs. The current capture and the diff image are written to
 * .ui5-tools/screenshots/<project>/ (not versioned).
 */

/** Browser flags that make the rendering the same on every machine (software rasterization, sRGB, no LCD text) */
export const RENDERING_FLAGS = [
  // GPU rasterization depends on the GPU and its driver: software rasterization (verified: changes the pixels)
  '--disable-gpu',
  // CPU specific (SIMD) Skia code paths: the same code on Apple Silicon and x86
  '--disable-skia-runtime-opts',
  '--force-color-profile=srgb',
  '--disable-lcd-text',
  '--disable-font-subpixel-positioning',
  // Linux only (the others ignore it)
  '--font-render-hinting=none',
  '--hide-scrollbars',
];

export interface ScreenshotOptions {
  /** maximum ratio (0-1) of different pixels (anti-aliasing excluded); default ui5-tools.test.screenshotThreshold */
  threshold?: number;
  /** per pixel color tolerance (pixelmatch threshold, 0-1); default 0.1 */
  colorThreshold?: number;
  /** maximum difference (px) of the boxes of the layout; default 1 */
  layoutTolerance?: number;
  /** compare the layout and styles (default true) */
  layout?: boolean;
  /** compare the pixels (default true) */
  pixels?: boolean;
}

export type ScreenshotStatus = 'match' | 'new' | 'updated' | 'diff' | 'error';

export interface ScreenshotResult {
  name: string;
  status: ScreenshotStatus;
  /** ratio (0-1) of different pixels, anti-aliasing excluded */
  diffRatio?: number;
  /** readable differences of the layout and styles */
  layoutDiff?: string[];
  /** workspace relative paths */
  baseline: string;
  actual?: string;
  diff?: string;
  warnings: string[];
  message?: string;
}

/** Layout node: structural key, readable path, box [x, y, width, height] relative to the element, styles */
interface LayoutNode {
  key: string;
  path: string;
  box: [number, number, number, number];
  text?: string;
  class?: string;
  style: Record<string, string>;
  before?: Record<string, string>;
  after?: Record<string, string>;
}

interface LayoutSnapshot {
  version: 1;
  name: string;
  size: { width: number; height: number };
  /** where the baseline was created (informative: pixel differences between platforms) */
  platform?: string;
  browser?: string;
  viewport?: { width: number; height: number };
  nodes: LayoutNode[];
}

/** Request of the page (sent through the report binding) */
interface ScreenshotRequest {
  id: string;
  name: string;
  options: ScreenshotOptions;
  module?: string;
  test?: string;
  /** element box in document coordinates */
  rect: { x: number; y: number; width: number; height: number };
  /** the element fits in the viewport */
  fits: boolean;
  layout: LayoutNode[];
  error?: string;
}

export interface ScreenshotContext {
  ui5Project: Ui5Project;
  /** device of the page (ui5tools.devices of the suite), part of the baseline names */
  device?: string;
  /** viewport the page started with (default or of its device) */
  page: { label: string; width: number; height: number; mobile: boolean };
  /** current viewport (assert.viewport); not the page one: part of the baseline names */
  viewport: { label: string; width: number; height: number };
  update: boolean;
  browserVersion: string;
  /** names already used in the page (duplicates) */
  names: Set<string>;
  /** results by test (module + \x1C + test name) */
  results: Map<string, ScreenshotResult[]>;
}

const LAYOUT_PROPS = [
  'display',
  'position',
  'visibility',
  'opacity',
  'color',
  'background-color',
  'background-image',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'border-top-style',
  'border-right-style',
  'border-bottom-style',
  'border-left-style',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-right-radius',
  'border-bottom-left-radius',
  'box-shadow',
  'outline-style',
  'outline-width',
  'outline-color',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'letter-spacing',
  'text-align',
  'text-decoration-line',
  'text-transform',
  'white-space',
  'overflow-x',
  'overflow-y',
  'transform',
  'z-index',
  'cursor',
];

/** Inherited properties: kept only where they change (and in the root) */
const INHERITED_PROPS = [
  'visibility',
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'letter-spacing',
  'text-align',
  'text-transform',
  'white-space',
  'cursor',
];

/** Initial values of the other properties: omitted */
const DEFAULT_VALUES: Record<string, string> = {
  position: 'static',
  opacity: '1',
  'background-color': 'rgba(0, 0, 0, 0)',
  'background-image': 'none',
  'box-shadow': 'none',
  'outline-style': 'none',
  'text-decoration-line': 'none',
  'overflow-x': 'visible',
  'overflow-y': 'visible',
  transform: 'none',
  'z-index': 'auto',
};
for (const sSide of ['top', 'right', 'bottom', 'left']) {
  DEFAULT_VALUES[`border-${sSide}-width`] = '0px';
  DEFAULT_VALUES[`border-${sSide}-style`] = 'none';
  DEFAULT_VALUES[`padding-${sSide}`] = '0px';
  DEFAULT_VALUES[`margin-${sSide}`] = '0px';
}
for (const sCorner of ['top-left', 'top-right', 'bottom-right', 'bottom-left']) {
  DEFAULT_VALUES[`border-${sCorner}-radius`] = '0px';
}

/**
 * Script of the test pages: QUnit.assert.screenshot. It is installed by the reporter as soon as QUnit exists.
 * Async hooks are not awaited by the QUnit of old UI5 versions: assert.screenshot belongs in the tests.
 */
export const SCREENSHOT_SCRIPT = `(function () {
  if (window.__ui5toolsInstallScreenshot) { return; }
  var PROPS = ${JSON.stringify(LAYOUT_PROPS)};
  var INHERITED = ${JSON.stringify(INHERITED_PROPS)};
  var DEFAULTS = ${JSON.stringify(DEFAULT_VALUES)};
  var SKIP = { SCRIPT: 1, STYLE: 1, TEMPLATE: 1, NOSCRIPT: 1, LINK: 1, META: 1 };
  var pending = {};
  var nextId = 1;
  var docId = window.__ui5toolsDocId || (window.__ui5toolsDocId = Date.now().toString(36) + Math.random().toString(36).slice(2));
  window.__ui5toolsAnswer = function (id, result) {
    var fn = pending[id];
    delete pending[id];
    if (fn) { fn(result); }
  };
  function freeze() {
    if (!document.getElementById('__ui5tools-screenshot-style')) {
      var oStyle = document.createElement('style');
      oStyle.id = '__ui5tools-screenshot-style';
      oStyle.textContent = '*, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important;' +
        ' animation-iteration-count: 1 !important; transition-duration: 0s !important; transition-delay: 0s !important;' +
        ' caret-color: transparent !important; scroll-behavior: auto !important; }';
      (document.head || document.documentElement).appendChild(oStyle);
    }
    try {
      var oConfiguration = sap.ui.getCore().getConfiguration();
      if (oConfiguration.setAnimationMode) { oConfiguration.setAnimationMode('none'); }
    } catch (e) { /* no UI5 */ }
    try { if (window.jQuery && window.jQuery.fx) { window.jQuery.fx.off = true; } } catch (e) { /* no jQuery */ }
  }
  /**
   * Loads every font the text of the element needs (own text and ::before/::after content, e.g. icons): a web font
   * is only requested when the text is laid out, and document.fonts.ready may already be resolved by then
   */
  function loadFonts(oRoot) {
    if (!document.fonts || !document.fonts.load) { return Promise.resolve(); }
    var mFonts = {};
    var add = function (cs, sText) {
      if (!sText) { return; }
      var sFont = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
      mFonts[sFont] = (mFonts[sFont] || '') + sText;
    };
    var aElements = [oRoot].concat(Array.prototype.slice.call(oRoot.querySelectorAll('*')));
    aElements.forEach(function (oElement) {
      var cs = getComputedStyle(oElement);
      if (cs.display === 'none') { return; }
      add(cs, ownText(oElement));
      if (oElement.tagName === 'INPUT' || oElement.tagName === 'TEXTAREA') {
        add(cs, oElement.value || oElement.placeholder);
      }
      ['::before', '::after'].forEach(function (sPseudo) {
        var csPseudo = getComputedStyle(oElement, sPseudo);
        var aContent = /^"(.*)"$/.exec(csPseudo.content || '');
        if (aContent) { add(csPseudo, aContent[1]); }
      });
    });
    var aLoads = Object.keys(mFonts).map(function (sFont) {
      return document.fonts.load(sFont, mFonts[sFont].slice(0, 500)).catch(function () { return []; });
    });
    var pTimeout = new Promise(function (resolve) { setTimeout(resolve, 15000); });
    return Promise.race([Promise.all(aLoads), pTimeout]).then(function () { return document.fonts.ready; });
  }
  /** the CSS of the theme of every loaded library (the Test Starter runs the tests without waiting for it) */
  function themeApplied() {
    return new Promise(function (resolve) {
      var tStart = Date.now();
      (function check() {
        var bApplied = true;
        try { bApplied = sap.ui.getCore().isThemeApplied(); } catch (e) { /* no UI5 */ }
        if (bApplied || Date.now() - tStart > 15000) { resolve(); } else { setTimeout(check, 50); }
      })();
    });
  }
  function frames() {
    return new Promise(function (resolve) { requestAnimationFrame(function () { requestAnimationFrame(resolve); }); });
  }
  function resolveElement(vRef) {
    if (!vRef) { return null; }
    if (typeof vRef === 'string') { return document.getElementById(vRef) || document.querySelector(vRef); }
    if (typeof vRef.getDomRef === 'function') { return vRef.getDomRef(); }
    if (vRef.jquery) { return vRef[0] || null; }
    return vRef.nodeType === 1 ? vRef : null;
  }
  function round(n) { return Math.round(n); }
  function ownText(oElement) {
    var s = '';
    for (var i = 0; i < oElement.childNodes.length; i++) {
      if (oElement.childNodes[i].nodeType === 3) { s += oElement.childNodes[i].nodeValue; }
    }
    s = s.replace(/\\s+/g, ' ').trim();
    return s.length > 80 ? s.slice(0, 80) + '…' : s;
  }
  function pseudo(oElement, sWhich) {
    var cs = getComputedStyle(oElement, sWhich);
    if (!cs || cs.content === 'none' || cs.content === 'normal' || cs.display === 'none') { return undefined; }
    return { content: cs.content, color: cs.color, 'font-family': cs.fontFamily, 'font-size': cs.fontSize };
  }
  function label(oElement) {
    var sClass = (oElement.getAttribute('class') || '').trim().split(/\\s+/)[0];
    return oElement.tagName.toLowerCase() + (sClass ? '.' + sClass : '');
  }
  function snapshot(oRoot, oRootRect) {
    var aNodes = [];
    function walk(oElement, sKey, sPath, oParentStyle) {
      var cs = getComputedStyle(oElement);
      if (cs.display === 'none') { return; }
      var r = oElement.getBoundingClientRect();
      if (cs.visibility !== 'hidden' && (r.width > 0 || r.height > 0)) {
        var oNode = {
          key: sKey,
          path: sPath,
          box: [round(r.left - oRootRect.left), round(r.top - oRootRect.top), round(r.width), round(r.height)],
          style: {}
        };
        PROPS.forEach(function (sProp) {
          var sValue = cs.getPropertyValue(sProp);
          if (INHERITED.indexOf(sProp) >= 0) {
            if (oParentStyle && oParentStyle.getPropertyValue(sProp) === sValue) { return; }
          } else if (DEFAULTS[sProp] === sValue) {
            return;
          }
          var aBorder = sProp.match(/^border-(top|right|bottom|left)-(style|color)$/);
          if (aBorder && cs.getPropertyValue('border-' + aBorder[1] + '-width') === '0px') { return; }
          if (sProp === 'outline-width' || sProp === 'outline-color') {
            if (cs.getPropertyValue('outline-style') === 'none') { return; }
          }
          oNode.style[sProp] = sValue;
        });
        var sText = ownText(oElement);
        if (sText) { oNode.text = sText; }
        var sClass = (oElement.getAttribute('class') || '').trim().split(/\\s+/).filter(Boolean).sort().join(' ');
        if (sClass) { oNode['class'] = sClass; }
        var oBefore = pseudo(oElement, '::before');
        if (oBefore) { oNode.before = oBefore; }
        var oAfter = pseudo(oElement, '::after');
        if (oAfter) { oNode.after = oAfter; }
        aNodes.push(oNode);
      }
      for (var i = 0; i < oElement.children.length; i++) {
        var oChild = oElement.children[i];
        if (SKIP[oChild.tagName]) { continue; }
        walk(oChild, sKey + '/' + oChild.tagName.toLowerCase() + '[' + i + ']', sPath + ' > ' + label(oChild), cs);
      }
    }
    walk(oRoot, label(oRoot), label(oRoot), null);
    return aNodes;
  }
  function send(oData) {
    window.${REPORT_BINDING}(JSON.stringify({ type: 'screenshot', data: oData, doc: docId }));
  }
  function screenshot(sName, vRef, oOptions) {
    var assert = this;
    var oTest = window.QUnit && window.QUnit.config && window.QUnit.config.current;
    var sId = String(nextId++);
    var sModule = oTest && oTest.module ? oTest.module.name : undefined;
    var sTestName = oTest ? oTest.testName : undefined;
    var oElement = resolveElement(vRef);
    // QUnit renders #qunit-fixture off screen: brought into view (over the report) while capturing
    var oFixture = document.getElementById('qunit-fixture');
    var sFixtureStyle;
    var restore = function () {
      if (sFixtureStyle !== undefined) {
        if (sFixtureStyle === null) { oFixture.removeAttribute('style'); } else { oFixture.setAttribute('style', sFixtureStyle); }
        sFixtureStyle = undefined;
      }
    };
    return Promise.resolve().then(function () {
      if (!oElement || !oElement.isConnected) {
        throw new Error('the element is not rendered');
      }
      freeze();
      try { sap.ui.getCore().applyChanges(); } catch (e) { /* no UI5 */ }
      if (oFixture && oElement !== oFixture && oFixture.contains(oElement)) {
        sFixtureStyle = oFixture.getAttribute('style');
        var sBackground = getComputedStyle(document.body).backgroundColor;
        if (!sBackground || sBackground === 'rgba(0, 0, 0, 0)') {
          sBackground = getComputedStyle(document.documentElement).backgroundColor;
        }
        if (!sBackground || sBackground === 'rgba(0, 0, 0, 0)') { sBackground = '#fff'; }
        oFixture.style.cssText += ';top: 0 !important; left: 0 !important; z-index: 2147483647 !important;' +
          ' background: ' + sBackground + ' !important;';
        window.scrollTo(0, 0);
      }
      if (document.activeElement && document.activeElement !== document.body && document.activeElement.blur) {
        document.activeElement.blur();
      }
      oElement.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return themeApplied().then(function () {
        try { sap.ui.getCore().applyChanges(); } catch (e) { /* no UI5 */ }
        return loadFonts(oElement);
      }).then(frames);
    }).then(function () {
      var r = oElement.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) { throw new Error('the element has no size'); }
      var bFits = r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight;
      var aLayout = snapshot(oElement, r);
      oElement.setAttribute('data-ui5tools-shot', sId);
      return new Promise(function (resolve) {
        pending[sId] = resolve;
        send({
          id: sId, name: sName, options: oOptions || {}, module: sModule, test: sTestName, fits: bFits,
          rect: { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height },
          layout: aLayout
        });
      });
    }, function (oError) {
      return new Promise(function (resolve) {
        pending[sId] = resolve;
        send({ id: sId, name: sName, options: oOptions || {}, module: sModule, test: sTestName, error: oError.message,
          rect: { x: 0, y: 0, width: 0, height: 0 }, fits: true, layout: [] });
      });
    }).then(function (oResult) {
      restore();
      if (oElement && oElement.removeAttribute) { oElement.removeAttribute('data-ui5tools-shot'); }
      assert.pushResult({
        result: !!oResult.ok,
        actual: oResult.actual,
        expected: oResult.expected,
        message: oResult.message
      });
    });
  }
  // viewports: the page one (default or device) until a test changes it with assert.viewport
  var bViewportChanged = false;
  function request(sType, oData) {
    var sId = String(nextId++);
    oData.id = sId;
    return new Promise(function (resolve) {
      pending[sId] = resolve;
      window.${REPORT_BINDING}(JSON.stringify({ type: sType, data: oData, doc: docId }));
    });
  }
  function checkSizes() {
    try {
      var ResizeHandler = sap.ui.require('sap/ui/core/ResizeHandler');
      if (ResizeHandler && ResizeHandler.suspend && ResizeHandler.resume) {
        // resume runs the size check of every resize listener now (it polls every 200 ms otherwise, and only while
        // ActivityDetection considers the page active)
        ResizeHandler.suspend(document.body);
        ResizeHandler.resume(document.body);
      }
    } catch (e) { /* no UI5 */ }
    try { sap.ui.getCore().applyChanges(); } catch (e) { /* no UI5 */ }
  }
  function wait(iMs) { return new Promise(function (resolve) { setTimeout(resolve, iMs); }); }
  /** the page reacted to a new size: resize event, frames, UI5 resize handlers (twice: they may change sizes) */
  function settle(pResize) {
    return pResize.then(frames).then(function () {
      checkSizes();
      return frames();
    }).then(function () {
      // a whole interval of the UI5 IntervalTrigger (200 ms) for the other periodic checks
      return wait(250);
    }).then(function () {
      checkSizes();
      return frames();
    });
  }
  function changeViewport(oData) {
    var bResized = false;
    var fnResized;
    var pResize = new Promise(function (resolve) { fnResized = resolve; });
    var onResize = function () { bResized = true; fnResized(); };
    window.addEventListener('resize', onResize);
    return request('viewport', oData).then(function (oResult) {
      if (!oResult.ok) {
        window.removeEventListener('resize', onResize);
        return oResult;
      }
      bViewportChanged = !oResult.isDefault;
      var pWait = oResult.changed && !bResized ? Promise.race([pResize, wait(2000)]) : Promise.resolve();
      return settle(pWait).then(function () {
        window.removeEventListener('resize', onResize);
        return oResult;
      });
    });
  }
  function viewport(vViewport) {
    var assert = this;
    return changeViewport({ viewport: vViewport }).then(function (oResult) {
      // no assertion when it works (assert.expect counts stay the same)
      if (!oResult.ok) {
        assert.pushResult({ result: false, actual: vViewport, expected: 'a viewport', message: oResult.message });
      }
    });
  }
  function restoreViewport() {
    return bViewportChanged ? changeViewport({ reset: true }) : Promise.resolve();
  }
  /** every test starts with the page viewport: restored after a test that changed it (and before the next one) */
  function wrapTest(fnOriginal) {
    if (typeof fnOriginal !== 'function' || fnOriginal.__ui5tools) { return fnOriginal; }
    // same arity as the original: the sinon-qunit bridge of UI5 detects QUnit 2 by QUnit.test.length === 2
    var fnWrapped = function (sTestName, fnTestCallback) {
      var aArgs = Array.prototype.slice.call(arguments);
      for (var i = 1; i < aArgs.length; i++) {
        if (typeof aArgs[i] === 'function') {
          var fnCallback = aArgs[i];
          aArgs[i] = function () {
            var oThis = this;
            var aCallArgs = arguments;
            var run = function () {
              var vResult = fnCallback.apply(oThis, aCallArgs);
              if (vResult && typeof vResult.then === 'function') {
                return vResult.then(function (v) {
                  return restoreViewport().then(function () { return v; });
                }, function (oError) {
                  return restoreViewport().then(function () { throw oError; });
                });
              }
              return vResult;
            };
            return bViewportChanged ? restoreViewport().then(run) : run();
          };
          break;
        }
      }
      return fnOriginal.apply(this, aArgs);
    };
    Object.keys(fnOriginal).forEach(function (sKey) { fnWrapped[sKey] = fnOriginal[sKey]; });
    fnWrapped.__ui5tools = true;
    return fnWrapped;
  }
  window.__ui5toolsInstallScreenshot = function (QUnit) {
    if (QUnit && QUnit.assert && !QUnit.assert.screenshot) {
      QUnit.assert.screenshot = screenshot;
      QUnit.assert.viewport = viewport;
    }
    if (QUnit && !QUnit.__ui5toolsTests) {
      QUnit.__ui5toolsTests = true;
      ['test', 'only', 'todo'].forEach(function (sName) { QUnit[sName] = wrapTest(QUnit[sName]); });
    }
  };
})();`;

/** Types of assert.screenshot for the TypeScript projects (test/ui5-tools.d.ts, a global script) */
export const SCREENSHOT_TYPES = `// Generated by ui5-tools ("Tests > Add tests"): types of assert.screenshot (visual regression) and assert.viewport
// of the UI5 tests run by ui5-tools. Global script (no imports): it extends the Assert interface of QUnit.

interface UI5ToolsScreenshotOptions {
  /** maximum ratio (0-1) of different pixels, anti-aliasing excluded (default ui5-tools.test.screenshotThreshold) */
  threshold?: number;
  /** per pixel color tolerance (0-1, default 0.1) */
  colorThreshold?: number;
  /** maximum difference in px of the boxes of the layout (default 1) */
  layoutTolerance?: number;
  /** compare the boxes and computed styles (default true) */
  layout?: boolean;
  /** compare the pixels (default true) */
  pixels?: boolean;
}

interface Assert {
  /**
   * Resizes the page (size only: sap.ui.Device keeps the system and touch support detected when UI5 started) and
   * resolves when the page and the UI5 resize handlers reacted. The next test starts again with the page viewport.
   * Screenshots taken with another viewport get it in their baseline name (name@phone, name@800x600).
   *
   * @param viewport preset of ui5-tools.test.viewports (desktop, tablet, phone...) or a size in CSS pixels
   */
  viewport(viewport: string | { width: number; height: number }): Promise<void>;

  /**
   * Compares the element with its baseline test/screenshots/<name>.png (pixels) and .json (boxes and computed
   * styles). A missing baseline is created (the assertion passes). Await it inside the test (async hooks are not
   * awaited by the QUnit of old UI5 versions).
   *
   * @param name baseline name, subfolders with "/" (e.g. "MyControl/disabled")
   * @param element DOM element, UI5 control (its DOM reference), jQuery object, id or CSS selector
   */
  screenshot(
    name: string,
    element: Element | { getDomRef(): Element | null } | ArrayLike<Element> | string | null | undefined,
    options?: UI5ToolsScreenshotOptions
  ): Promise<void>;
}
`;

const NAME_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;

function toWorkspacePath(fsPath: string) {
  return path.relative(Utils.getWorkspaceRootPath(), fsPath).split(path.sep).join('/');
}

export function getBaselineFolder(ui5Project: Ui5Project) {
  return path.join(ui5Project.fsPathWorking, 'test', 'screenshots');
}

export function getActualFolder(ui5Project: Ui5Project) {
  return path.join(getResultsFolder(), 'screenshots', ui5Project.folderName);
}

function readJson(fsPath: string): any {
  try {
    return JSON.parse(fs.readFileSync(fsPath, 'utf8'));
  } catch (oError) {
    return undefined;
  }
}

function write(fsPath: string, data: string | Buffer) {
  fs.mkdirSync(path.dirname(fsPath), { recursive: true });
  fs.writeFileSync(fsPath, data);
}

function remove(...aPaths: string[]) {
  aPaths.forEach((p) => fs.rmSync(p, { force: true }));
}

/** Baseline JSON: one node per line (readable diffs in git) */
function serializeLayout(oLayout: LayoutSnapshot) {
  const { nodes, ...oHeader } = oLayout;
  const sHeader = JSON.stringify(oHeader, undefined, 2).replace(/\n}$/, '');
  return `${sHeader},\n  "nodes": [\n${nodes.map((n) => `    ${JSON.stringify(n)}`).join(',\n')}\n  ]\n}\n`;
}

function formatStyle(oStyle?: Record<string, string>) {
  return oStyle ? Object.entries(oStyle).map(([k, v]) => `${k}: ${v}`) : [];
}

/** Readable differences between two layouts (removed/added nodes, boxes beyond the tolerance, styles) */
export function diffLayout(aBaseline: LayoutNode[], aActual: LayoutNode[], iTolerance: number): string[] {
  const aDiff: string[] = [];
  const mActual = new Map(aActual.map((n) => [n.key, n]));
  const mBaseline = new Map(aBaseline.map((n) => [n.key, n]));
  const name = (n: LayoutNode) => {
    const aParts = n.path.split(' > ');
    const sPath = aParts.length > 4 ? `… > ${aParts.slice(-4).join(' > ')}` : n.path;
    return `${sPath}${n.text ? ` "${n.text.length > 30 ? `${n.text.slice(0, 30)}…` : n.text}"` : ''}`;
  };
  for (const oBase of aBaseline) {
    const oActual = mActual.get(oBase.key);
    if (!oActual) {
      aDiff.push(`${name(oBase)}: removed`);
      continue;
    }
    const aBox = ['x', 'y', 'width', 'height'];
    const aChanged = aBox.filter((_s, i) => Math.abs(oBase.box[i] - oActual.box[i]) > iTolerance);
    if (aChanged.length) {
      aDiff.push(
        `${name(oBase)}: ${aChanged.map((s) => `${s} ${oBase.box[aBox.indexOf(s)]} → ${oActual.box[aBox.indexOf(s)]}`).join(', ')}`
      );
    }
    for (const sField of ['text', 'class'] as const) {
      if ((oBase[sField] ?? '') !== (oActual[sField] ?? '')) {
        aDiff.push(`${name(oBase)}: ${sField} "${oBase[sField] ?? ''}" → "${oActual[sField] ?? ''}"`);
      }
    }
    for (const sGroup of ['style', 'before', 'after'] as const) {
      const oA = oBase[sGroup] ?? {};
      const oB = oActual[sGroup] ?? {};
      for (const sProp of new Set([...Object.keys(oA), ...Object.keys(oB)])) {
        if (oA[sProp] !== oB[sProp]) {
          const sLabel = sGroup === 'style' ? sProp : `::${sGroup} ${sProp}`;
          aDiff.push(
            `${name(oBase)}: ${sLabel} ${oA[sProp] ?? '(inherited/default)'} → ${oB[sProp] ?? '(inherited/default)'}`
          );
        }
      }
    }
  }
  for (const oActual of aActual) {
    if (!mBaseline.has(oActual.key)) {
      aDiff.push(`${name(oActual)}: added (${formatStyle(oActual.style).slice(0, 3).join('; ')})`);
    }
  }
  return aDiff;
}

/** System fonts (not web fonts) used to render the text of the element: they differ between platforms */
async function systemFonts(oBrowser: HeadlessBrowser, sessionId: string, sId: string) {
  await oBrowser.send('DOM.enable', {}, sessionId);
  await oBrowser.send('CSS.enable', {}, sessionId);
  const { root } = await oBrowser.send('DOM.getDocument', { depth: 0 }, sessionId);
  const sSelector = `[data-ui5tools-shot="${sId}"], [data-ui5tools-shot="${sId}"] *`;
  const { nodeIds } = await oBrowser.send(
    'DOM.querySelectorAll',
    { nodeId: root.nodeId, selector: sSelector },
    sessionId
  );
  const mFonts: Map<string, number> = new Map();
  for (const nodeId of (nodeIds as number[]).slice(0, 500)) {
    const { fonts } = await oBrowser
      .send('CSS.getPlatformFontsForNode', { nodeId }, sessionId)
      .catch(() => ({ fonts: [] }));
    for (const oFont of fonts as Array<{ familyName: string; isCustomFont: boolean; glyphCount: number }>) {
      if (!oFont.isCustomFont && oFont.glyphCount > 0) {
        mFonts.set(oFont.familyName, (mFonts.get(oFont.familyName) ?? 0) + oFont.glyphCount);
      }
    }
  }
  return [...mFonts.entries()].map(([sFamily, iGlyphs]) => `${sFamily} (${iGlyphs} glyphs)`);
}

function percent(n: number) {
  return `${(n * 100).toFixed(n < 0.001 ? 4 : 2)}%`;
}

/**
 * Handles an assert.screenshot request of a page: capture, comparison with the baseline (or creation/update of it),
 * files and the answer to the page
 */
export async function handleScreenshot(
  oBrowser: HeadlessBrowser,
  sessionId: string,
  oRequest: ScreenshotRequest,
  oContext: ScreenshotContext,
  /** false when the page reloaded meanwhile: the result belongs to a discarded document */
  isCurrent: () => boolean = () => true
) {
  const { ui5Project, update } = oContext;
  const oOptions = oRequest.options ?? {};
  const sGivenName = String(oRequest.name ?? '');
  // device of the page and viewport set by the test (when not the page one) in the name: name@phone@1024x768
  const sSuffix = `${oContext.device ? `@${oContext.device}` : ''}${
    oContext.viewport.width !== oContext.page.width || oContext.viewport.height !== oContext.page.height
      ? `@${oContext.viewport.label}`
      : ''
  }`;
  const sName = `${sGivenName}${sSuffix}`;
  const fsBaseline = path.join(getBaselineFolder(ui5Project), ...sName.split('/'));
  const fsActual = path.join(getActualFolder(ui5Project), ...sName.split('/'));
  const oResult: ScreenshotResult = {
    name: sName,
    status: 'error',
    baseline: toWorkspacePath(`${fsBaseline}.png`),
    warnings: [],
  };
  const answer = async (bOk: boolean, sText: string, oExtra: { actual?: unknown; expected?: unknown } = {}) => {
    const aWarnings = oResult.warnings.filter((s) => !s.startsWith('new baseline'));
    const sMessage = aWarnings.length ? `${sText}\n${aWarnings.map((s) => `warning: ${s}`).join('\n')}` : sText;
    oResult.message = sMessage;
    if (!isCurrent()) {
      return;
    }
    const sKey = `${oRequest.module ?? ''}\x1C${oRequest.test ?? ''}`;
    if (!oContext.results.has(sKey)) {
      oContext.results.set(sKey, []);
    }
    oContext.results.get(sKey)?.push(oResult);
    const oAnswer = { ok: bOk, message: sMessage, ...oExtra };
    await oBrowser
      .send(
        'Runtime.evaluate',
        { expression: `window.__ui5toolsAnswer(${JSON.stringify(oRequest.id)}, ${JSON.stringify(oAnswer)})` },
        sessionId
      )
      .catch(() => undefined);
  };

  if (!NAME_PATTERN.test(sGivenName)) {
    await answer(false, `screenshot "${sName}": invalid name (letters, digits, . _ - and / for subfolders)`);
    return;
  }
  if (oRequest.error) {
    await answer(false, `screenshot "${sName}": ${oRequest.error}`);
    return;
  }
  if (oContext.names.has(sName)) {
    oResult.warnings.push(`the name "${sName}" is used more than once in the page`);
  }
  oContext.names.add(sName);
  try {
    // capture: whole pixels, no scaling (device scale factor 1)
    const x = Math.floor(oRequest.rect.x);
    const y = Math.floor(oRequest.rect.y);
    const width = Math.ceil(oRequest.rect.x + oRequest.rect.width) - x;
    const height = Math.ceil(oRequest.rect.y + oRequest.rect.height) - y;
    if (!oRequest.fits) {
      oResult.warnings.push('the element does not fit in the viewport: captured beyond it (the page is resized)');
    }
    const aFonts = await systemFonts(oBrowser, sessionId, oRequest.id).catch(() => []);
    if (aFonts.length) {
      oResult.warnings.push(
        `text rendered with system fonts, which differ between platforms: ${aFonts.join(', ')}. Use web fonts (e.g. the "72" font of the theme)`
      );
    }
    const { data } = await oBrowser.send(
      'Page.captureScreenshot',
      { format: 'png', clip: { x, y, width, height, scale: 1 }, captureBeyondViewport: !oRequest.fits },
      sessionId,
      60000
    );
    const bufActual = Buffer.from(data, 'base64');
    const oLayout: LayoutSnapshot = {
      version: 1,
      name: sName,
      size: { width, height },
      platform: process.platform,
      browser: oContext.browserVersion,
      viewport: { width: oContext.viewport.width, height: oContext.viewport.height },
      nodes: oRequest.layout,
    };
    const bHasBaseline = fs.existsSync(`${fsBaseline}.png`);
    const writeBaseline = () => {
      write(`${fsBaseline}.png`, bufActual);
      write(`${fsBaseline}.json`, serializeLayout(oLayout));
      remove(`${fsActual}.png`, `${fsActual}.json`, `${fsActual}.diff.png`);
    };
    if (!bHasBaseline) {
      writeBaseline();
      oResult.status = 'new';
      oResult.warnings.push('new baseline: review it and commit it');
      await answer(true, `screenshot "${sName}": new baseline created (${oResult.baseline}), review it and commit it`);
      return;
    }

    // 1. layout and styles
    const oBaselineLayout: LayoutSnapshot | undefined = readJson(`${fsBaseline}.json`);
    const aLayoutDiff =
      oOptions.layout === false
        ? []
        : oBaselineLayout
          ? diffLayout(oBaselineLayout.nodes ?? [], oRequest.layout, oOptions.layoutTolerance ?? 1)
          : ['the layout baseline (.json) is missing'];

    // 2. pixels
    const fThreshold = oOptions.threshold ?? Number(Config.property('screenshotThreshold', 'test') ?? 0.0001);
    const oBaselinePng = PNG.sync.read(fs.readFileSync(`${fsBaseline}.png`));
    const oActualPng = PNG.sync.read(bufActual);
    let sPixels = '';
    let bPixelsDiffer = false;
    let oDiffPng: PNG | undefined;
    if (oOptions.pixels !== false) {
      if (oBaselinePng.width !== width || oBaselinePng.height !== height) {
        bPixelsDiffer = true;
        sPixels = `size ${oBaselinePng.width}x${oBaselinePng.height} → ${width}x${height}`;
      } else {
        oDiffPng = new PNG({ width, height });
        const iDiff = pixelmatch(oBaselinePng.data, oActualPng.data, oDiffPng.data, width, height, {
          threshold: oOptions.colorThreshold ?? 0.1,
          includeAA: false,
        });
        oResult.diffRatio = iDiff / (width * height);
        bPixelsDiffer = oResult.diffRatio > fThreshold;
        sPixels = `${percent(oResult.diffRatio)} pixels differ (${iDiff} px, threshold ${percent(fThreshold)})`;
      }
    }
    if (oBaselineLayout?.platform && oBaselineLayout.platform !== process.platform && bPixelsDiffer) {
      oResult.warnings.push(
        `baseline created on ${oBaselineLayout.platform} (${oBaselineLayout.browser ?? '?'}), this run on ${process.platform} (${oContext.browserVersion}): pixel differences may come from the font rasterization of the platform`
      );
    }
    if (aLayoutDiff.length) {
      oResult.layoutDiff = aLayoutDiff.slice(0, 200);
    }
    if (!aLayoutDiff.length && !bPixelsDiffer) {
      remove(`${fsActual}.png`, `${fsActual}.json`, `${fsActual}.diff.png`);
      oResult.status = 'match';
      await answer(true, `screenshot "${sName}": matches the baseline${sPixels ? ` (${sPixels})` : ''}`);
      return;
    }
    if (update) {
      writeBaseline();
      oResult.status = 'updated';
      await answer(
        true,
        `screenshot "${sName}": baseline updated (${sPixels || 'layout'}${aLayoutDiff.length ? `, ${aLayoutDiff.length} layout changes` : ''})`
      );
      return;
    }
    write(`${fsActual}.png`, bufActual);
    write(`${fsActual}.json`, serializeLayout(oLayout));
    oResult.actual = toWorkspacePath(`${fsActual}.png`);
    if (oDiffPng && bPixelsDiffer) {
      write(`${fsActual}.diff.png`, PNG.sync.write(oDiffPng));
      oResult.diff = toWorkspacePath(`${fsActual}.diff.png`);
    } else {
      remove(`${fsActual}.diff.png`);
    }
    oResult.status = 'diff';
    const aMessage = [`screenshot "${sName}" differs from the baseline`];
    if (bPixelsDiffer) {
      aMessage.push(`pixels: ${sPixels}`);
    }
    if (aLayoutDiff.length) {
      aMessage.push(`layout: ${aLayoutDiff.length} changes`);
      aLayoutDiff.slice(0, 15).forEach((s) => aMessage.push(`  - ${s}`));
      if (aLayoutDiff.length > 15) {
        aMessage.push(`  - … ${aLayoutDiff.length - 15} more (test-results.json)`);
      }
    }
    aMessage.push(
      `baseline: ${oResult.baseline}`,
      `actual: ${oResult.actual}`,
      ...(oResult.diff ? [`diff: ${oResult.diff}`] : [])
    );
    await answer(false, aMessage.join('\n'));
  } catch (oError: any) {
    oResult.status = 'error';
    await answer(false, `screenshot "${sName}": ${oError.message}`);
  }
}
