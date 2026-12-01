/** Name of the CDP binding the test pages report through */
export const REPORT_BINDING = '__ui5toolsReport';

/**
 * Script evaluated in every test page before its own scripts (Page.addScriptToEvaluateOnNewDocument).
 * QUnit is loaded asynchronously by the UI5 Test Starter: a setter on window.QUnit registers the callbacks as soon
 * as QUnit defines itself, before any test runs. Events are sent as JSON through the CDP binding.
 */
export const REPORTER_SCRIPT = `(function () {
  if (window.__ui5toolsReporter) { return; }
  window.__ui5toolsReporter = true;
  // id of this document: a reload during the run is detected and its previous results discarded
  var docId = window.__ui5toolsDocId || (window.__ui5toolsDocId = Date.now().toString(36) + Math.random().toString(36).slice(2));
  var send = function (type, data) {
    try { window.${REPORT_BINDING}(JSON.stringify({ type: type, data: data, doc: docId })); } catch (e) { /* not tested by ui5-tools */ }
  };
  var serialize = function (value) {
    try {
      if (value === undefined) { return 'undefined'; }
      if (typeof value === 'function') { return 'function'; }
      var s = JSON.stringify(value);
      return s && s.length > 2000 ? s.slice(0, 2000) + '...' : s;
    } catch (e) { return String(value); }
  };
  var hook = function (QUnit) {
    if (!QUnit || QUnit.__ui5tools || typeof QUnit.log !== 'function') { return; }
    QUnit.__ui5tools = true;
    // assert.screenshot (visual regression)
    var installScreenshot = function () {
      if (window.__ui5toolsInstallScreenshot) { window.__ui5toolsInstallScreenshot(QUnit); }
    };
    installScreenshot();
    var assertions = [];
    QUnit.begin(function (details) {
      installScreenshot();
      send('begin', { total: details.totalTests });
    });
    QUnit.testStart(function () { assertions = []; });
    QUnit.log(function (details) {
      if (!details.result) {
        assertions.push({
          message: details.message || '',
          actual: serialize(details.actual),
          expected: serialize(details.expected),
          source: details.source || ''
        });
      }
    });
    QUnit.testDone(function (details) {
      send('testDone', {
        module: details.module,
        name: details.name,
        failed: details.failed,
        passed: details.passed,
        total: details.total,
        runtime: details.runtime,
        skipped: !!details.skipped,
        todo: !!details.todo,
        assertions: assertions
      });
    });
    QUnit.done(function (details) {
      send('done', { failed: details.failed, passed: details.passed, total: details.total, runtime: details.runtime });
    });
  };
  var current = window.QUnit;
  if (current) { hook(current); }
  Object.defineProperty(window, 'QUnit', {
    configurable: true,
    enumerable: true,
    get: function () { return current; },
    set: function (value) { current = value; hook(value); }
  });
  window.addEventListener('error', function (event) {
    send('error', {
      message: event.message,
      source: (event.filename || '') + ':' + (event.lineno || 0) + ':' + (event.colno || 0),
      stack: event.error && event.error.stack ? String(event.error.stack) : ''
    });
  });
})();`;
