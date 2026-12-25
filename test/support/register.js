//@ts-check
'use strict';

/**
 * Loaded before every test file (node --require): TypeScript on the fly, the `vscode` module replaced by
 * test/support/vscode.ts and the webpack `?raw` imports as empty strings.
 */
const Module = require('module');
const path = require('path');

require('ts-node').register({ transpileOnly: true, project: path.join(__dirname, '..', 'tsconfig.json') });

const mReplaced = {
  vscode: path.join(__dirname, 'vscode.ts'),
  raw: path.join(__dirname, 'raw.js'),
};
const resolveFilename = /** @type {any} */ (Module)._resolveFilename;
/** @type {any} */ (Module)._resolveFilename = function (/** @type {string} */ sRequest, /** @type {any[]} */ ...args) {
  if (sRequest === 'vscode') {
    return mReplaced.vscode;
  }
  if (sRequest.endsWith('?raw')) {
    return mReplaced.raw;
  }
  return resolveFilename.call(this, sRequest, ...args);
};

// the extension also writes its log to the console: only with UI5_TOOLS_TEST_LOG=1
if (!process.env.UI5_TOOLS_TEST_LOG) {
  console.log = () => undefined;
}
