import fs from 'fs';
import path from 'path';
import { Uri, workspace } from 'vscode';
import { minimatch } from 'minimatch';
import { pd as prettyData } from 'pretty-data';
// @ts-ignore
import { createResource } from '@ui5/fs/resourceFactory';
// @ts-ignore
import moduleBundler from '@ui5/builder/processors/bundlers/moduleBundler';
import Ui5Project from '../Ui5Project';
import { minifyJson } from './Compress';
import Config from '../../Utils/ConfigVscode';
import Log from '../../Utils/LogVscode';
import { Level } from '../../Types/Types';
import { parseUi5Version } from '../../Utils/Ui5';
import { isDebugFilePath, minifyContents } from './Minify';

/** XML views with an HTML <pre> tag must keep their whitespace */
const xmlHtmlPrePattern = /<(?:\w+:)?pre>/;

type PreloadFormat = 'bundler' | 'legacy-js' | 'legacy-json';

/**
 * Preload format by target UI5 version:
 * - 1.54+ (and edge): official UI5 CLI bundler (sap.ui.predefine + sap.ui.require.preload)
 * - libraries 1.40-1.53 / components < 1.54: jQuery.sap.registerPreloadedModules
 * - libraries < 1.40: library-preload.json
 */
function getPreloadFormat(ui5Version: string, isLibrary: boolean): PreloadFormat {
  const { major, minor } = parseUi5Version(ui5Version);
  if (!major || major > 1 || minor >= 54) {
    return 'bundler';
  }
  return isLibrary && minor < 40 ? 'legacy-json' : 'legacy-js';
}

/**
 * Relative paths (posix) of all files below `folder`
 */
function listFiles(folder: string): string[] {
  return (fs.readdirSync(folder, { recursive: true, withFileTypes: true }) as fs.Dirent[])
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'));
}

/**
 * Files matching the `preloadSrc` patterns: any positive pattern and no negated pattern,
 * regardless of their order (same semantics as globby in openui5-preload)
 */
export function selectPreloadFiles(files: string[], patterns: string[]): string[] {
  const includes = patterns.filter((pattern) => !pattern.startsWith('!'));
  const excludes = patterns.filter((pattern) => pattern.startsWith('!')).map((pattern) => pattern.slice(1));
  return files.filter(
    (file) =>
      includes.some((pattern) => minimatch(file, pattern)) && !excludes.some((pattern) => minimatch(file, pattern))
  );
}

function minifyNonJs(content: string, fileName: string): string {
  if (fileName.endsWith('.json')) {
    return minifyJson(content) ?? content;
  }
  if (fileName.endsWith('.xml') && !xmlHtmlPrePattern.test(content)) {
    return prettyData.xmlmin(content, false);
  }
  return content;
}

async function bundleOnce(
  modules: Record<string, string>,
  bundleName: string,
  ui5Version: string,
  bOptimize: boolean,
  sourceMaps: Record<string, string> | undefined
): Promise<{ content: string; sourceMap?: string }> {
  const { major, minor, patch } = parseUi5Version(ui5Version);
  // source maps of the modules are only read by the bundler, they are not part of the bundle
  const resources = Object.entries({ ...modules, ...sourceMaps }).map(([moduleName, content]) =>
    createResource({ path: `/resources/${moduleName}`, string: content })
  );
  const [result] = await moduleBundler({
    resources,
    options: {
      bundleDefinition: {
        name: bundleName,
        sections: [
          {
            mode: 'preload',
            // exact module names: the selection is already done with the preloadSrc patterns
            filters: Object.keys(modules),
            resolve: false,
            resolveConditional: false,
            renderer: false,
          },
        ],
      },
      bundleOptions: {
        // like openui5-preload `compress`: minify JSON and XML (JS is minified before)
        optimize: bOptimize,
        ignoreMissingModules: true,
        sourceMap: !!sourceMaps,
      },
      targetUi5CoreVersion: major ? `${major}.${minor}.${patch}` : undefined,
      // UI5 1.x can load non-AMD modules embedded as strings (eval); UI5 2.x can not
      allowStringBundling: !major || major < 2,
    },
  });
  return {
    content: await result.bundle.getString(),
    sourceMap: sourceMaps ? await result.sourceMap?.getString() : undefined,
  };
}

/** XML documents the UI5 bundler can not analyze (it aborts the whole build) */
const xmlAnalysisError = /(?:Invalid empty XML document: |Error while parsing XML document )(\S+?\.xml)\b/;

/**
 * Bundles with the UI5 CLI bundler. Empty or malformed XML views/fragments make the bundler fail
 * (it analyzes them for dependencies); like openui5-preload did, they are embedded as plain text
 * in an additional sap.ui.require.preload call instead of failing the build
 */
async function bundle(
  modules: Record<string, string>,
  bundleName: string,
  ui5Version: string,
  bOptimize: boolean,
  sourceMaps: Record<string, string> | undefined
): Promise<{ content: string; sourceMap?: string }> {
  const pending = { ...modules };
  const raw: Record<string, string> = {};
  for (;;) {
    let result;
    try {
      result = await bundleOnce(pending, bundleName, ui5Version, bOptimize, sourceMaps);
    } catch (oError: any) {
      const moduleName = xmlAnalysisError.exec(oError?.message ?? '')?.[1];
      if (!moduleName || !(moduleName in pending)) {
        throw oError;
      }
      Log.builder(`${moduleName} is not a valid XML document, added to the preload as plain text`, Level.WARNING);
      // with `optimize` the bundler would have minified it: do the same (xmlmin also works on invalid XML)
      raw[moduleName] = bOptimize ? minifyNonJs(pending[moduleName], moduleName) : pending[moduleName];
      delete pending[moduleName];
      continue;
    }
    if (Object.keys(raw).length) {
      const rawPreload = `sap.ui.require.preload(${JSON.stringify(raw, null, '\t')});\n`;
      // keep the sourceMappingURL comment as the last line
      const mapComment = /\/\/# sourceMappingURL=\S+\s*$/.exec(result.content);
      result.content = mapComment
        ? result.content.slice(0, mapComment.index) + rawPreload + mapComment[0]
        : result.content.replace(/\n?$/, '\n') + rawPreload;
    }
    return result;
  }
}

export default {
  async clean(ui5Project: Ui5Project, destPath: string): Promise<void> {
    const { isLibrary } = ui5Project;

    const aFiles = isLibrary
      ? [`library-preload.json`, `library-preload.js`, `library-preload.js.map`]
      : [`Component-preload.js`, `Component-preload.js.map`];
    for (let i = 0; i < aFiles.length; i++) {
      const uriToDelete = Uri.file(path.join(destPath, aFiles[i]));
      Log.builder(`Deleting file ${uriToDelete.fsPath}`);
      try {
        await workspace.fs.delete(uriToDelete, {
          useTrash: false,
        });
        Log.builder(`Deleted successfully`);
      } catch (oError) {
        Log.builder(`File does not exist`);
      }
    }
  },

  async build(
    ui5Project: Ui5Project,
    srcPath: string,
    destPath: string,
    { sourceMaps = false }: { sourceMaps?: boolean } = {}
  ): Promise<void> {
    const { isLibrary, namespace } = ui5Project;

    Log.builder(`Create preload into ${destPath}`);
    const fileName = isLibrary ? 'library.js' : 'Component.js';
    const componentUri = Uri.file(path.join(srcPath, fileName));

    try {
      await workspace.fs.readFile(componentUri);
    } catch (oError) {
      Log.builder(`${fileName} not found in path ${srcPath}, skiping preload creation...`);
      return;
    }

    const ui5Version = String(Config.general('ui5Version'));
    const namespaceBars = namespace.split('.').join('/');
    const preloadSrc = Config.builder('preloadSrc') as string[];
    const bCompress = !!Config.builder('uglifyPreload');
    const format = getPreloadFormat(ui5Version, isLibrary);

    const preloadModuleName = `${namespaceBars}/${isLibrary ? 'library-preload' : 'Component-preload'}`;
    const preloadFileName = path.basename(preloadModuleName) + (format === 'legacy-json' ? '.json' : '.js');
    // debug variants never belong to the preload (as in the UI5 CLI), whatever preloadSrc says
    // nor the excluded folders (tests, mock data), whatever preloadSrc says
    const files = selectPreloadFiles(listFiles(destPath), preloadSrc).filter(
      (file) => file !== preloadFileName && !isDebugFilePath(file) && !ui5Project.isInExcludedFolder(file)
    );
    if (!files.length) {
      throw new Error(`No files found for preload pattern(s): '${preloadSrc.join("', '")}'`);
    }

    const contents: Record<string, string> = {};
    for (const file of files) {
      contents[file] = fs.readFileSync(path.join(destPath, file), 'utf8');
    }
    if (bCompress) {
      const jsFiles = files.filter((file) => file.endsWith('.js'));
      const minified = await minifyContents(Object.fromEntries(jsFiles.map((file) => [file, contents[file]])));
      Object.assign(contents, minified);
      if (format !== 'bundler') {
        // the bundler minifies JSON/XML itself with `optimize`
        for (const file of files.filter((f) => !f.endsWith('.js'))) {
          contents[file] = minifyNonJs(contents[file], file);
        }
      }
    }
    const modules: Record<string, string> = {};
    for (const file of files) {
      modules[`${namespaceBars}/${file}`] = contents[file];
    }

    let output: string;
    if (format === 'bundler') {
      let moduleSourceMaps: Record<string, string> | undefined;
      if (sourceMaps) {
        moduleSourceMaps = {};
        for (const file of files.filter((f) => fs.existsSync(path.join(destPath, `${f}.map`)))) {
          moduleSourceMaps[`${namespaceBars}/${file}.map`] = fs.readFileSync(
            path.join(destPath, `${file}.map`),
            'utf8'
          );
        }
      }
      const result = await bundle(modules, `${preloadModuleName}.js`, ui5Version, bCompress, moduleSourceMaps);
      output = result.content;
      if (result.sourceMap) {
        await workspace.fs.writeFile(
          Uri.file(path.join(destPath, `${preloadFileName}.map`)),
          Buffer.from(result.sourceMap)
        );
      }
    } else {
      const preloadObject = {
        version: '2.0',
        name: isLibrary ? preloadModuleName.replace(/\//g, '.') : preloadModuleName,
        modules,
      };
      output =
        format === 'legacy-json'
          ? JSON.stringify(preloadObject, null, '\t')
          : `jQuery.sap.registerPreloadedModules(${JSON.stringify(preloadObject, null, '\t')});`;
    }

    await workspace.fs.writeFile(Uri.file(path.join(destPath, preloadFileName)), Buffer.from(output));
    Log.builder(`File ${preloadFileName} created with ${files.length} files`);
  },
};
