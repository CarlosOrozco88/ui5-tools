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

type GeneratorLaunch = { cli: string; env?: NodeJS.ProcessEnv; description: string };

/**
 * Generator to run:
 * 1. the one installed in the workspace (keeps the version pinned by the project, with its own TypeScript)
 * 2. otherwise the one bundled with the extension (out/ts-interface-generator.js), which uses the
 *    TypeScript installed in the workspace: TypeScript is not bundled, a TypeScript project has it anyway
 */
function resolveGenerator(workspaceRoot: string): GeneratorLaunch | undefined {
  const workspaceRequire = createRequire(path.join(workspaceRoot, 'package.json'));
  try {
    return { cli: workspaceRequire.resolve(GENERATOR), description: 'installed in the workspace' };
  } catch (oError) {
    // not installed in the workspace: use the bundled one
  }

  let typescriptDir: string;
  let typescriptVersion: string;
  try {
    // <workspace>/node_modules/typescript/lib/typescript.js
    typescriptDir = path.dirname(path.dirname(workspaceRequire.resolve('typescript')));
    typescriptVersion = JSON.parse(fs.readFileSync(path.join(typescriptDir, 'package.json'), 'utf8')).version;
  } catch (oError) {
    Log.server(
      `tsconfig.json found but TypeScript is not installed in the workspace: install it (npm install --save-dev typescript) to generate the TypeScript interfaces of your controls`,
      Level.INFO
    );
    return undefined;
  }
  if (parseInt(typescriptVersion, 10) >= 7) {
    Log.server(
      `${GENERATOR} needs the JavaScript API of TypeScript, which TypeScript ${typescriptVersion} (native compiler) does not provide. ` +
        `Install ${GENERATOR} in the workspace with a compatible TypeScript version to generate the TypeScript interfaces of your controls`,
      Level.INFO
    );
    return undefined;
  }
  return {
    cli: path.join(Utils.getExtensionFsPath(), 'out', 'ts-interface-generator.js'),
    // the bundled generator requires `typescript`: resolve it from the workspace
    env: { ...process.env, NODE_PATH: path.dirname(typescriptDir) },
    description: `bundled with ui5-tools, TypeScript ${typescriptVersion} of the workspace`,
  };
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
    const launch = resolveGenerator(workspaceRoot);
    if (!launch) {
      return;
    }

    Log.server(`Starting ${GENERATOR} (${launch.description}) in watch mode for ${tsconfig}`);
    const child = fork(launch.cli, ['--config', tsconfig, '--watch', '--loglevel', 'info'], {
      cwd: workspaceRoot,
      env: launch.env,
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
