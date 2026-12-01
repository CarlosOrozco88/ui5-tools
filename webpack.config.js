//@ts-check

'use strict';

const path = require('path');
const webpack = require('webpack');

/**@type {import('webpack').Configuration}*/
const extensionConfig = {
  target: 'node',
  // mode: 'none',

  entry: './src/extension.ts',
  output: {
    path: path.resolve(__dirname, 'out'),
    filename: 'extension.js',
    libraryTarget: 'commonjs2',
    devtoolModuleFilenameTemplate: '../[resource-path]',
    // keep the ts-interface-generator bundle, emitted by the second configuration
    clean: { keep: /^ts-interface-generator\.js/ },
  },
  // set from the webpack mode (or NODE_ENV) in the exported function
  devtool: 'eval-source-map',
  externals: {
    vscode: 'commonjs vscode',
    // optional native addons of `ws`, required inside try/catch; not shipped, ws falls back to JS
    bufferutil: 'commonjs bufferutil',
    'utf-8-validate': 'commonjs utf-8-validate',
    'clean-css': 'commonjs clean-css',
    babylon: 'commonjs babylon',
    'source-map': 'commonjs source-map',
  },
  resolve: {
    alias: {},
    extensions: ['.ts', '.js', '.json'],
  },
  module: {
    parser: {
      // @ui5/builder references its worker scripts with new URL(); workers are not used, do not emit them
      javascript: { url: false },
    },
    rules: [
      {
        test: /\.ts$/,
        exclude: /(node_modules)/,
        use: 'ts-loader',
      },
      {
        // import x from 'file?raw': file content as a string (e.g. the livereload browser client)
        resourceQuery: /raw/,
        type: 'asset/source',
      },
    ],
  },
  // infrastructureLogging: {
  //   level: 'log', // enables logging required for problem matchers
  // },
  plugins: [
    new webpack.ProgressPlugin(),
    // keep a single out/extension.js (dynamic imports of @ui5/builder are inlined)
    new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 }),
  ],
};

/**
 * @ui5/ts-interface-generator CLI, run by the extension as a child process (src/Server/TsInterfaceGenerator.ts).
 * TypeScript is not bundled: the child process uses the TypeScript installed in the user's workspace (NODE_PATH).
 * @type {import('webpack').Configuration}
 */
const tsInterfaceGeneratorConfig = {
  target: 'node',
  entry: require.resolve('@ui5/ts-interface-generator'),
  output: {
    path: path.resolve(__dirname, 'out'),
    filename: 'ts-interface-generator.js',
    libraryTarget: 'commonjs2',
  },
  devtool: false,
  externals: {
    typescript: 'commonjs typescript',
  },
  plugins: [new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
};

/**
 * Production builds (webpack --mode production, as in vscode:prepublish, or NODE_ENV=production) have no source maps;
 * before, only NODE_ENV was checked, so packaging with vsce shipped the eval-source-map bundle.
 * @param {Record<string, any>} env
 * @param {{ mode?: string }} argv
 */
module.exports = (env, argv = {}) => {
  const production = argv.mode === 'production' || process.env.NODE_ENV === 'production';
  return [{ ...extensionConfig, devtool: production ? false : 'eval-source-map' }, tsInterfaceGeneratorConfig];
};
