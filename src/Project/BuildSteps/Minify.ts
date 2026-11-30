import fs from 'fs';
import path from 'path';
import { RelativePattern, Uri, workspace } from 'vscode';
// @ts-ignore
import { createResource } from '@ui5/fs/resourceFactory';
// @ts-ignore
import minifier from '@ui5/builder/processors/minifier';
import Config from '../../Utils/ConfigVscode';
import Log from '../../Utils/LogVscode';

/**
 * JS resource extension including the UI5 sub types that keep the `-dbg` marker in front of them,
 * e.g. `Main.controller.js` -> `Main-dbg.controller.js`, `Main.view.js` -> `Main-dbg.view.js`.
 * Same convention as the UI5 loader and the UI5 CLI minifier.
 */
const jsExtension = /((?:\.view|\.fragment|\.controller|\.designtime|\.support)?\.js)$/;
const debugJsExtension = /-dbg((?:\.view|\.fragment|\.controller|\.designtime|\.support)?\.js)$/;

/**
 * Returns the debug file path of a javascript resource
 */
export function getDebugFilePath(filePath: string): string {
  return filePath.replace(jsExtension, '-dbg$1');
}

/**
 * Checks if the given path is a debug variant (`-dbg`) of a javascript resource
 */
export function isDebugFilePath(filePath: string): boolean {
  return debugJsExtension.test(filePath);
}

/**
 * Minifies javascript contents with the UI5 CLI minifier (terser with the UI5 options:
 * keeps copyright comments, does not mangle `jQuery`/`sap`)
 * @param files map of a unique path (e.g. relative path) to its content
 * @returns map of the same paths to the minified content
 */
export async function minifyContents(files: Record<string, string>): Promise<Record<string, string>> {
  const names = Object.keys(files);
  const resources = names.map((name) => createResource({ path: `/resources/${name}`, string: files[name] }));
  const results = await minifier({ resources, options: { addSourceMappingUrl: false } });
  const minified: Record<string, string> = {};
  for (let i = 0; i < names.length; i++) {
    minified[names[i]] = await results[i].resource.getString();
  }
  return minified;
}

export default {
  /**
   * Creates the `-dbg` variants of all javascript files and minifies them (UI5 CLI minifier)
   */
  async build(folderPath: string, { debug, minify }: { debug: boolean; minify: boolean }): Promise<void> {
    const toRelative = (uri: Uri) => path.relative(folderPath, uri.fsPath).split(path.sep).join('/');
    const jsFiles = (await workspace.findFiles(new RelativePattern(folderPath, '**/*.js'))).filter(
      (uri) => !isDebugFilePath(uri.fsPath)
    );

    if (debug) {
      Log.builder(`Create dbg files ${folderPath}`);
      for (const uri of jsFiles) {
        await workspace.fs.copy(uri, Uri.file(getDebugFilePath(uri.fsPath)), { overwrite: true });
      }
    }

    if (minify) {
      Log.builder(`Minify js files ${folderPath}`);
      const uglifySourcesExclude = Config.builder('uglifySourcesExclude') as string;
      const toMinify = (await workspace.findFiles(new RelativePattern(folderPath, '**/*.js'), uglifySourcesExclude))
        .filter((uri) => !isDebugFilePath(uri.fsPath))
        .map(toRelative);

      const contents: Record<string, string> = {};
      for (const file of toMinify) {
        contents[file] = fs.readFileSync(path.join(folderPath, file), 'utf8');
      }
      const minified = await minifyContents(contents);
      for (const [file, content] of Object.entries(minified)) {
        await workspace.fs.writeFile(Uri.file(path.join(folderPath, file)), Buffer.from(content));
      }
    }
  },
};
