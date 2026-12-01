import { RelativePattern, Uri, workspace } from 'vscode';
import less from 'less';
import Config from '../../Utils/ConfigVscode';
import Log from '../../Utils/LogVscode';
import { Level } from '../../Types/Types';

// XML: same minifier as the UI5 CLI bundler (@ui5/builder uses pretty-data's xmlmin), it keeps attributes and texts.
// JSON and CSS are not minified with pretty-data: its regular expressions change the content of strings
// (e.g. "{i18n>title} | {i18n>appTitle}" -> "{i18n>title}|{i18n>appTitle}", url("a  b.png") -> url("a b.png")).
import { pd as prettyData } from 'pretty-data';
const xmlHtmlPrePattern = /<(?:\w+:)?pre>/;

/** JSON without whitespace, values untouched. Returns undefined if the file is not valid JSON */
export function minifyJson(content: string): string | undefined {
  try {
    return JSON.stringify(JSON.parse(content.replace(/^\uFEFF/, '')));
  } catch (oError) {
    return undefined;
  }
}

/** CSS minified with less (keeps strings, url(), calc()...). Returns undefined if less cannot parse it */
export async function minifyCss(content: string, filename?: string): Promise<string | undefined> {
  try {
    const output = await less.render(content, { compress: true, filename });
    return output.css;
  } catch (oError) {
    return undefined;
  }
}

async function readText(uri: Uri) {
  return Buffer.from(await workspace.fs.readFile(uri)).toString();
}

/**
 * Compresses non-javascript files (javascript is minified in the Minify step)
 */
export default {
  /**
   * Compress files from folderPath
   */
  async all(fsPath: string): Promise<void> {
    if (Config.builder('uglifySources')) {
      try {
        Log.builder(`Compress files from ${fsPath}`);

        await this.json(fsPath);
        await this.xml(fsPath);
        await this.css(fsPath);
      } catch (error: any) {
        throw new Error(error);
      }
    }
  },

  async json(fsPath: string): Promise<void> {
    if (Config.builder('uglifySources')) {
      // Compress json files
      const patternJson = new RelativePattern(fsPath, `**/*.json`);
      const jsonFiles = await workspace.findFiles(patternJson);

      for (const uri of jsonFiles) {
        const jsonMinified = minifyJson(await readText(uri));
        if (jsonMinified === undefined) {
          Log.builder(`${uri.fsPath} is not valid JSON, not compressed`, Level.WARNING);
          continue;
        }
        await workspace.fs.writeFile(uri, Buffer.from(jsonMinified));
      }
    }
  },

  async xml(fsPath: string): Promise<void> {
    if (Config.builder('uglifySources')) {
      // Compress xml files
      const patternXml = new RelativePattern(fsPath, `**/*.xml`);
      const xmlFiles = await workspace.findFiles(patternXml);

      for (const uri of xmlFiles) {
        const cssFileRaw = await workspace.fs.readFile(uri);

        if (!xmlHtmlPrePattern.test(cssFileRaw.toString())) {
          const xmlFileMinified = prettyData.xmlmin(cssFileRaw.toString(), false);
          await workspace.fs.writeFile(uri, Buffer.from(xmlFileMinified));
        }
      }
    }
  },

  async css(fsPath: string): Promise<void> {
    if (Config.builder('uglifySources')) {
      // Compress css files
      const patternCss = new RelativePattern(fsPath, `**/*.css`);
      const cssFiles = await workspace.findFiles(patternCss);

      for (const uri of cssFiles) {
        const cssMinified = await minifyCss(await readText(uri), uri.fsPath);
        if (cssMinified === undefined) {
          Log.builder(`${uri.fsPath} could not be parsed, not compressed`, Level.WARNING);
          continue;
        }
        await workspace.fs.writeFile(uri, Buffer.from(cssMinified));
      }
    }
  },
};
