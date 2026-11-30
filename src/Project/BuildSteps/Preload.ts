import fs from 'fs';
import path from 'path';
import { Uri, workspace } from 'vscode';
import { minimatch } from 'minimatch';
import { minify } from 'terser';
import { pd as prettyData } from 'pretty-data';
// @ts-ignore
import { createResource } from '@ui5/fs/resourceFactory';
// @ts-ignore
import moduleBundler from '@ui5/builder/processors/bundlers/moduleBundler';
import Ui5Project from '../Ui5Project';
import Config from '../../Utils/ConfigVscode';
import Log from '../../Utils/LogVscode';
import { parseUi5Version } from '../../Utils/Ui5';

/** Comments kept when minifying JS for the preload (same as openui5-preload) */
const copyrightCommentsPattern = /copyright|\(c\)|released under|license|\u00a9/i;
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

async function minifyJs(content: string, fileName: string): Promise<string> {
  try {
    const result = await minify(content, { format: { comments: copyrightCommentsPattern } });
    return result.code ?? content;
  } catch (oError: any) {
    throw new Error(`Error minifying ${fileName}: ${oError.message ?? oError}`);
  }
}

function minifyNonJs(content: string, fileName: string): string {
  if (fileName.endsWith('.json')) {
    return JSON.stringify(JSON.parse(content));
  }
  if (fileName.endsWith('.xml') && !xmlHtmlPrePattern.test(content)) {
    return prettyData.xmlmin(content, false);
  }
  return content;
}

async function bundle(
  modules: Record<string, string>,
  bundleName: string,
  ui5Version: string,
  bOptimize: boolean
): Promise<string> {
  const { major, minor, patch } = parseUi5Version(ui5Version);
  const resources = Object.entries(modules).map(([moduleName, content]) =>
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
        sourceMap: false,
      },
      targetUi5CoreVersion: major ? `${major}.${minor}.${patch}` : undefined,
      // UI5 1.x can load non-AMD modules embedded as strings (eval); UI5 2.x can not
      allowStringBundling: !major || major < 2,
    },
  });
  return result.bundle.getString();
}

export default {
  async clean(ui5Project: Ui5Project, destPath: string): Promise<void> {
    const { isLibrary } = ui5Project;

    const aFiles = isLibrary ? [`library-preload.json`, `library-preload.js`] : [`Component-preload.js`];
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

  async build(ui5Project: Ui5Project, srcPath: string, destPath: string): Promise<void> {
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
    const files = selectPreloadFiles(listFiles(destPath), preloadSrc).filter((file) => file !== preloadFileName);
    if (!files.length) {
      throw new Error(`No files found for preload pattern(s): '${preloadSrc.join("', '")}'`);
    }

    const modules: Record<string, string> = {};
    for (const file of files) {
      let content = fs.readFileSync(path.join(destPath, file), 'utf8');
      if (bCompress && file.endsWith('.js')) {
        content = await minifyJs(content, file);
      } else if (bCompress && format !== 'bundler') {
        // the bundler minifies JSON/XML itself with `optimize`
        content = minifyNonJs(content, file);
      }
      modules[`${namespaceBars}/${file}`] = content;
    }

    let output: string;
    if (format === 'bundler') {
      output = await bundle(modules, `${preloadModuleName}.js`, ui5Version, bCompress);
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
