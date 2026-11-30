import { ChildProcess, fork } from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { Level } from '../Types/Types';
import Config from '../Utils/ConfigVscode';
import Utils from '../Utils/ExtensionVscode';
import Log from '../Utils/LogVscode';

const GENERATOR = '@ui5/ts-interface-generator';
// eslint-disable-next-line no-control-regex
const ansiEscapes = /\x1b\[[0-9;]*[A-Za-z]|\x1bc/g;

let generator: ChildProcess | undefined;

/**
 * Path of the generator CLI installed in the workspace (it is not bundled: it brings its own TypeScript)
 */
function resolveGenerator(workspaceRoot: string): string | undefined {
  try {
    return createRequire(path.join(workspaceRoot, 'package.json')).resolve(GENERATOR);
  } catch (oError) {
    return undefined;
  }
}

/**
 * Runs @ui5/ts-interface-generator in watch mode while the development server is running.
 * It generates the `*.gen.d.ts` files with the methods UI5 creates from the metadata of
 * TypeScript controls (properties, aggregations, events...), next to the control sources.
 */
const TsInterfaceGenerator = {
  start(): void {
    if (generator || !Config.server('generateTsInterfaces')) {
      return;
    }
    const workspaceRoot = Utils.getWorkspaceRootPath();
    const tsconfig = path.join(workspaceRoot, 'tsconfig.json');
    if (!workspaceRoot || !fs.existsSync(tsconfig)) {
      return;
    }
    const cli = resolveGenerator(workspaceRoot);
    if (!cli) {
      Log.server(
        `tsconfig.json found but ${GENERATOR} is not installed in the workspace. ` +
          `Install it (npm install --save-dev ${GENERATOR}) to generate the TypeScript interfaces of your controls while the server is running`,
        Level.INFO
      );
      return;
    }

    Log.server(`Starting ${GENERATOR} in watch mode (${tsconfig})`);
    const child = fork(cli, ['--config', tsconfig, '--watch', '--loglevel', 'info'], {
      cwd: workspaceRoot,
      silent: true,
      execArgv: [],
    });
    const toLines = (chunk: Buffer) =>
      chunk
        .toString()
        .replace(ansiEscapes, '')
        .split(/\r?\n/)
        .filter((line) => line.trim());
    child.stdout?.on('data', (chunk: Buffer) =>
      toLines(chunk).forEach((line) => Log.server(`ts-interface-generator: ${line}`))
    );

    // stderr: warnings are logged, a crash is logged once with its error message (no stack trace)
    let errorMessage = '';
    let skipSourceLine = false;
    child.stderr?.on('data', (chunk: Buffer) =>
      toLines(chunk).forEach((line) => {
        if (skipSourceLine) {
          // node prints the source line that threw after the "file:line" header
          skipSourceLine = false;
        } else if (/^\/.+:\d+$|^[A-Za-z]:\\.+:\d+$/.test(line)) {
          skipSourceLine = true;
        } else if (/^\s*Error: /.test(line)) {
          errorMessage = errorMessage || line.trim();
        } else if (!/^\s+at\s|^\s*\^+\s*$|^Node\.js v\d|^\s*\.\.\. \d+ lines|^\s*(\[cause\]|hint:|\}|\{)/.test(line)) {
          Log.server(`ts-interface-generator: ${line}`, Level.WARNING);
        }
      })
    );
    child.on('exit', (code) => {
      if (generator === child) {
        generator = undefined;
      }
      if (code) {
        Log.server(`${GENERATOR} stopped: ${errorMessage || `exit code ${code}`}`, Level.ERROR);
      }
    });
    generator = child;
  },

  stop(): void {
    if (generator) {
      Log.server(`Stopping ${GENERATOR}`);
      generator.kill();
      generator = undefined;
    }
  },
};

export default TsInterfaceGenerator;
