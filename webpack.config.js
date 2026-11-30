//@ts-check

'use strict';

const path = require('path');
const webpack = require('webpack');

/**@type {import('webpack').Configuration}*/
module.exports = {
  target: 'node',
  // mode: 'none',

  entry: './src/extension.ts',
  output: {
    path: path.resolve(__dirname, 'out'),
    filename: 'extension.js',
    libraryTarget: 'commonjs2',
    devtoolModuleFilenameTemplate: '../[resource-path]',
    clean: true,
  },
  devtool: process.env.NODE_ENV === 'production' ? undefined : 'eval-source-map',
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
