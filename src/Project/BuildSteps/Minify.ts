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

const sourceMappingUrlComment = /\n?\/\/# sourceMappingURL=(\S+)\s*$/;

/**
 * Copies a non-minified js file to its `-dbg` variant. With source maps, the `.map` of the file
 * (e.g. TypeScript -> js) is copied too and referenced from the `-dbg` file.
 */
function copyDebugFile(fsPath: string, sourceMaps: boolean) {
  const dbgPath = getDebugFilePath(fsPath);
  let content = fs.readFileSync(fsPath, 'utf8');
  const mapPath = `${fsPath}.map`;
  if (sourceMaps && sourceMappingUrlComment.test(content) && fs.existsSync(mapPath)) {
    const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
    map.file = path.basename(dbgPath);
    fs.writeFileSync(`${dbgPath}.map`, JSON.stringify(map));
    content = content.replace(sourceMappingUrlComment, `\n//# sourceMappingURL=${path.basename(dbgPath)}.map`);
  }
  fs.writeFileSync(dbgPath, content);
}

/**
 * terser does not copy `sourcesContent` from the input source map, so the minified map would point to
 * sources that are not deployed (e.g. the .ts files). Embed them: from the input map (TypeScript) or,
 * for plain javascript, the original code (the `-dbg` file)
 */
async function embedSourcesContent(sourceMapResource: any, inputMapResource: any, dbgResource: any) {
  const map = JSON.parse(await sourceMapResource.getString());
  if (map.sourcesContent?.every((content: string | null) => content != null)) {
    return;
  }
  const contents: Record<string, string> = {};
  if (inputMapResource) {
    const inputMap = JSON.parse(await inputMapResource.getString());
    (inputMap.sources || []).forEach((source: string, i: number) => {
      if (inputMap.sourcesContent?.[i] != null) contents[source] = inputMap.sourcesContent[i];
    });
  }
  const dbgName = path.posix.basename(dbgResource.getPath());
  const dbgCode = (await dbgResource.getString()).replace(sourceMappingUrlComment, '');
  map.sourcesContent = map.sources.map((source: string) => contents[source] ?? (source === dbgName ? dbgCode : null));
  sourceMapResource.setString(JSON.stringify(map));
}

export default {
  /**
   * Creates the `-dbg` variants of all javascript files and minifies them (UI5 CLI minifier).
   * With `sourceMaps`, minified and `-dbg` files get a `.map` pointing to the original sources
   * (chaining the TypeScript source maps, as `ui5 build` does)
   */
  async build(
    folderPath: string,
    { debug, minify, sourceMaps = false }: { debug: boolean; minify: boolean; sourceMaps?: boolean }
  ): Promise<void> {
    const toRelative = (uri: Uri) => path.relative(folderPath, uri.fsPath).split(path.sep).join('/');
    const jsFiles = (await workspace.findFiles(new RelativePattern(folderPath, '**/*.js')))
      .filter((uri) => !isDebugFilePath(uri.fsPath))
      .map(toRelative);

    let toMinify: string[] = [];
    if (minify) {
      const uglifySourcesExclude = Config.builder('uglifySourcesExclude') as string;
      toMinify = (await workspace.findFiles(new RelativePattern(folderPath, '**/*.js'), uglifySourcesExclude))
        .filter((uri) => !isDebugFilePath(uri.fsPath))
        .map(toRelative);
    }

    if (debug) {
      Log.builder(`Create dbg files ${folderPath}`);
      // minified files get their -dbg variant from the minifier (with its source map)
      for (const file of jsFiles.filter((f) => !toMinify.includes(f))) {
        copyDebugFile(path.join(folderPath, file), sourceMaps);
      }
    }

    if (toMinify.length) {
      Log.builder(`Minify js files ${folderPath}`);
      const resources = toMinify.map((file) =>
        createResource({ path: `/resources/${file}`, string: fs.readFileSync(path.join(folderPath, file), 'utf8') })
      );
      // fs for the minifier to read the input source maps (/resources/<file> -> folderPath/<file>)
      const mapFs = {
        readFile: (virtualPath: string, ...args: any[]) =>
          (fs.readFile as any)(path.join(folderPath, virtualPath.replace(/^\/resources\//, '')), ...args),
      };
      const results = await minifier({
        resources,
        fs: sourceMaps ? mapFs : undefined,
        options: { addSourceMappingUrl: sourceMaps, readSourceMappingUrl: sourceMaps },
      });

      for (const { resource, dbgResource, sourceMapResource, dbgSourceMapResource } of results) {
        const write = async (res: any) =>
          fs.writeFileSync(path.join(folderPath, res.getPath().replace(/^\/resources\//, '')), await res.getString());
        await write(resource);
        if (sourceMaps) {
          await embedSourcesContent(sourceMapResource, dbgSourceMapResource, dbgResource);
          await write(sourceMapResource);
        }
        if (debug) {
          await write(dbgResource);
          if (sourceMaps && dbgSourceMapResource) await write(dbgSourceMapResource);
        }
      }
    }
  },
};
