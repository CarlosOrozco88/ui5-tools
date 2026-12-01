<p align="center">
<img src="static/images/logo_blue.png" width="100" />
<h1 align="center">ui5-tools Extension</h1>
</p>

VSCode extension for ui5 developers. This extension is not intended to replace ui5 cli, its main objective is to provide a fast and global workspace configuration to work with multi root workspaces and projects deployed to on premise systems (Gateway).

## Examples

> You can find examples of vscode workspace configuration in [this repository](https://github.com/CarlosOrozco88/ui5-tools-examples).

## Features

---

### ui5-tools

- **Automatic less builder**. Looks for `styles.less` and `PROJECTFOLDER.less`
- **Automatic themes builder**. Build `library.source.less` themes
- **Configurator** commands for odata proxy, resources proxy and replace strings

#### Server

- **Handles AppCachebuster** in localhost (by default only in PROD mode). Only use this feature to test your cachebuster behaviour with no deployment needed.
- Configurable **proxy** to one o multiple **odata service** (Gateway, Other, None). Command `alt+c alt+o`
- Supports `.env` file for odata service authentication. Example of `.env` file:

```json
UI5TOOLS_ODATA_USER=
UI5TOOLS_ODATA_PASSWORD=
UI5TOOLS_ODATA_USER_2=
UI5TOOLS_ODATA_PASSWORD_2=
UI5TOOLS_ODATA_USER_N=
UI5TOOLS_ODATA_PASSWORD_N=
```

- Configurable **proxy** to **resources** (Gateway, CDN SAPUI5, CDN OpenUI5, Local Runtime, None). Command `alt+c alt+u`
- Configurable UI5 version (when using gateway proxy, extension will detect sapui5 version automatically)
- **Live reload browser**, css and images hot reload
- **Typescript** support (ESM)
- **Built in localhost home** page server, with apps launchpad, readme.md, docs (md files), links, server info...
- **QUnit/OPA tests**: the `test` folder of each project is served at `<project>/test-resources/<namespace path>/` (UI5 CLI convention, used by the UI5 Test Starter), TypeScript tests are transpiled on the fly and live reloaded; the framework `test-resources` (QUnit test runner) come from the configured resources proxy; the home page (List tab) links the test suite of each project
- **Built in launchpad** for resources: Gateway, CDN SAPUI5 and Runtime. Configurable with file `fioriSandboxConfig.json`
- Server uses **folder hierarchy**. For product apps and Z apps, is possible to emulate gateway bsp paths
- Start server in **development mode** `alt+s alt+s` or **production mode** `alt+s alt+p` (launches `appFolder/libraryFolder` or `distFolder` folder of each project)
- Multiple comands: start `alt+s alt+s`, restart `alt+s alt+r`... (check commands secction)

#### Builder

- **Component-preload.js**, checking configured ui5 version for correct build. Build your project by doing right click in project folder or `alt+b alt+b` and select project
- **Dbg** files creation
- **Typescript** support (ESM)
- **Build less** files (looks for `styles.css`, `PROJECTFOLDERNAME.less` or library.source.less)
- **Uglify** files
- **Replace strings**
- Build one project `alt+b alt+b` or all apps `alt+b alt+a` in one command
- Building preload (Component-preload and library-preload) process uses [openui5-preload](https://github.com/r-murphy/openui5-preload)
- Building theme (library.source.less) process uses [less-openui5](https://github.com/SAP/less-openui5)
- Building styles (styles.less and PROJECTFOLDER.less) process uses [less](https://github.com/less/less.js)

#### Deployer

- **Gateway deploy**, process includes build process. Deploy your project doing right click in project folder or `alt+d alt+d` and select project
- **ui5-tools.json** file located at project folder, with deployment configuration: [ui5-tools.json example](https://github.com/CarlosOrozco88/ui5-tools-examples/blob/main/single-project/ui5-tools.json)
- **Create, update and save** last order in ui5-tools.json file (configurable)
- **Autoprefix** BSP name in order text while creation (optional)
- Supports `.env` file for gateway authentication.

```json
UI5TOOLS_DEPLOY_USER=
UI5TOOLS_DEPLOY_PASSWORD=
```

- Deploy process uses [ui5-nwabap-deployer-core
  ](https://github.com/pfefferf/ui5-nwabap-deployer/blob/master/packages/ui5-nwabap-deployer-core), so the extension uses the same configuration in file ui5-tools.json (property deployer.options)
- **Legacy and current systems**: by default (`ui5-tools.deployer.method`: `Auto`) the extension checks once per system whether it provides the OData service `/UI5/ABAP_REPOSITORY_SRV` (SAP_UI 753 or newer, service activated, see SAP note 2999557):
  - Available: the whole app is deployed as one zip with the service (ui5-nwabap-deployer-core 2.x).
  - Not available: it is deployed file by file with the ADT Team Provider API (ui5-nwabap-deployer-core 1.x), as in previous versions.
  - It can be forced per project with `"method": "ABAP Repository"` or `"method": "ADT"` in the `deployer` section of ui5-tools.json.

#### Importer

- **Import BSP** directly from Gateway systems `alt+i alt+i`
- Supports `.env` file for gateway authentication.

```json
UI5TOOLS_IMPORT_USER=
UI5TOOLS_IMPORT_PASSWORD=
```

#### Tests

- **Add tests to project** (`UI5 Tools: Tests > Add tests to project`, also in the context menu of a project folder): creates `<working folder>/test` with the UI5 Test Starter (TypeScript or JavaScript, as the project):
  - `testsuite.qunit.html/.ts` (configuration shared by every test page: UI5 theme, language, theme roots from the project `index.html`, libraries of the manifest and of the router class, loader paths of the project and of the workspace projects it depends on), `Test.qunit.html`
  - `unit/` (a first unit test) and, for apps and components, `integration/` (an OPA5 journey that starts the component and checks its root view, with its page object)
  - `mockServer`: the UI5 MockServer for the OData services chosen among the ones configured with *OData > Add services* (metadata from `metadata.xml`, data generated or from `mockdata/<EntitySet>.json`)
  - existing files are never overwritten; TypeScript projects get a warning when `@types/qunit` is missing or `tsconfig.json` does not map the project namespace to its folder
- Run them with the server started at `<project>/test-resources/<namespace path>/testsuite.qunit.html` (linked in the home page)
- **Run tests** (`UI5 Tools: Tests > Run tests`, also in the context menu of a project folder and in the status bar): runs the pages of the test suite of a project (or of every project) in the installed Chrome/Chromium/Edge, headless (no browser download), several pages in parallel, starting the development server if needed. Failures point to the TypeScript source line (source maps of the on-the-fly transpiling). The result of a page is the QUnit result, as in the browser; uncaught errors of the app are kept as warnings
- **Testing panel** (VS Code Testing view, "UI5 tests"): project › test page › QUnit module › test, discovered from the test suite and the test files (`QUnit.module`, `QUnit.test`, `opaTest`) without running them, each test linked to its line. Run everything, a project, a page, a module or a single test (QUnit `moduleId`/`testId`), see failures inline at the assertion line with an expected/actual diff, and use *continuous run* to run them again when a file of the project is saved. Runs started from the command, the status bar or other tools are shown in the panel too
- **Coverage** (Testing panel, *Run with coverage*): line coverage of the application code (tests and `localService` excluded) from the precise coverage of the browser, no instrumentation, mapped to the TypeScript lines; shown in the editor and summarized in the results (`coverage 78% (21/27 lines)`)
- **Debug** (Testing panel, *Debug*): runs the tests in a visible browser with the VS Code debugger attached, so breakpoints in the TypeScript sources of the tests and of the app are hit (the on-the-fly transpiled code maps to the absolute source files)
- **AI agents** (`UI5 Tools: Tests > Configure AI agents`): adds to the repository a script to run the tests from a terminal (`node .claude/hooks/ui5-tests.mjs [project|file ...] | --all | --results`, exit code 0 passed, 1 failed, 3 ui5-tools not running), a Claude Code *Stop* hook in `.claude/settings.json` (when Claude finishes, the tests of the projects with uncommitted changes run; failures are sent back to Claude to fix them, at most 3 times per turn; `UI5_TOOLS_TESTS_HOOK=off` disables it) and a section in `CLAUDE.md` (and `AGENTS.md`) explaining how to run, read and write the tests. The script uses a local API of the extension (`127.0.0.1`, random port and token in `.ui5-tools/api.json`), so the runs also appear in the Testing panel
- **Visual regression** (`assert.screenshot`): in a test, `await assert.screenshot('MyControl/disabled', oControl, { threshold: 0.001 })` compares an element (DOM element, UI5 control, jQuery object, id or CSS selector) with its baseline in `<working folder>/test/screenshots/<name>.png` and `.json` (commit them; the name accepts subfolders). Two layers, the test fails if either differs:
  - **Layout and styles**: box (rounded, relative to the element) and a bounded set of computed styles (colors, borders, padding, fonts, opacity, visibility, `::before`/`::after` content such as icons...) of every visible node, compared exactly (boxes with a 1 px tolerance, `layoutTolerance`). It does not depend on the font rasterization, so it is the same on every platform; the difference is listed node by node (`button.sapMBtnBase > span.sapMBtnInner: padding-left 31px → 16px`)
  - **Pixels**: PNG compared with [pixelmatch](https://github.com/mapbox/pixelmatch) (per pixel color tolerance `colorThreshold`, anti-aliased pixels ignored) and a maximum ratio of different pixels (`threshold`, default `ui5-tools.test.screenshotThreshold`); a size change is a difference
  - Before capturing: `applyChanges`, every web font of the element loaded, animations and transitions disabled, no caret or focus, element scrolled into view (an element in `#qunit-fixture` is brought into view while it is captured)
  - Same result on every machine: fixed viewport (`ui5-tools.test.viewport`, device scale factor 1), software rasterization (`--disable-gpu`, the GPU rasterization depends on the GPU and its driver) and other rendering flags; text rendered with system fonts instead of web fonts (e.g. the "72" font of the theme) is reported as a warning, because system fonts differ between platforms. The baseline records the platform and browser that created it, shown when the pixels of another platform differ
  - No baseline: it is created (`new`, the test passes). On a difference the current capture and a diff image are written to `.ui5-tools/screenshots/<project>/` and listed in the results and the Testing panel
  - Accepting visual changes is a decision of a person: `UI5 Tools: Tests > Update screenshots` (also in the context menu of a project), *Run and update screenshots* in the Testing panel or `--update-screenshots` in the AI agents script replace the baselines that differ. The Claude Code hook never does it
  - `Tests > Add tests to project` adds `test/ui5-tools.d.ts` with the types of `assert.screenshot` (run it again in a project with tests to add the missing file). Use it inside the tests: the QUnit of UI5 1.71 does not wait for async hooks
  - The baselines are excluded from the build
- Results of the last complete run of each project in `.ui5-tools/` (ignored by git): `test-results.json`, `test-results.md` (short summary, e.g. for AI agents) and `junit.xml`. The status bar shows the result of the project of the active editor

#### OData metadata and TypeScript types

- **Add services** (`UI5 Tools: OData > Add services`, also in the context menu of a project folder): lists the services of the Gateway catalog (`/IWFND/CATALOGSERVICE` and the OData V4 catalog) of the system configured in the OData proxy, using its credentials (`.env`) and certificate settings. The first time it asks the folders and language; everything is saved in the `odata` section of the project `ui5-tools.json`:

```json
{
  "odata": {
    "metadataFolder": "webapp/localService",
    "typesFolder": "@types/odata",
    "typesNamespace": "{service}",
    "language": "EN",
    "services": [{ "name": "ZMY_SRV", "uri": "/sap/opu/odata/sap/ZMY_SRV/" }]
  }
}
```

- **Update metadata and types** (`UI5 Tools: OData > Update metadata and types`): downloads `<metadataFolder>/<service>/metadata.xml` and generates `<typesFolder>/<service>.d.ts`, with a summary of the changes of each service. The types are regenerated automatically when a `metadata.xml` changes (e.g. after a `git pull`). The metadata folder is excluded from the build/deploy.
- **Generated types**: a global namespace per service (no imports needed), typed as the UI5 OData models deliver the data (OData V2: `Edm.DateTime` → `Date`, `Edm.Time` → `{ ms, __edmType }`, `Edm.Decimal`/`Int64`/`Guid` → `string`, expanded to-many navigations → `{ results: T[] }`), with the `sap:label` as documentation. Names follow odata2ts: entity interfaces, `<Entity>Id` (key), `Editable<Entity>` (create/update payload), `<FunctionImport>Params`, plus `EntitySets` and `FunctionImports` maps by path. Hand-written types can extend them: `interface MyEntity extends ZMY_SRV.MyEntity { STATUS: 'A' | 'B' }`

### String replacer

- **Default replace patterns** `<% TIMESTAMP %>`, `<% ISODATE %>`, `<% DMY %>`, `<% YMD %>`, `<% MYD %>`
- **Create custom replacements** like `<% CUSTOMKEY %>` in workspace environment (configurable with command `alt+c alt+r`)
- **Computed values** `COMPUTED_DATE_TIMESTAMP`, `COMPUTED_DATE_ISO`, `COMPUTED_DATE_DMY`, `COMPUTED_DATE_YMD`, `COMPUTED_DATE_MYD` and the special value `COMPUTED_DATE_FORMATTED`
- **Suports custom computed date format**, replacements using dayjs during the build process:

```json
"ui5-tools.builder.replaceKeysValues": [
  {
    "key": "DATE_FORMATED_EXAMPLE",
    "value": "COMPUTED_DATE_FORMAT",
    "param": "DD/MM/YYYY HH:mm:SS"
  }
]
```

## Settings

---

#### General Settings

- `ui5-tools.appFolder`: Transpiled folder for applications (js) | default: `webapp`
- `ui5-tools.libraryFolder`: Transpiled folder for libraries (js) | default: `src`
- `ui5-tools.distFolder`: Destination folder in your project (final build) | default: `dist`
- `ui5-tools.ui5Version`: UI5 library version for CDN proxy in server and build correct preload files: `1.71.63`
- `ui5-tools.verbose`: Log al messages `false`

#### Server Settings

- `ui5-tools.server.name`: Server name | default: `UI5 Server`
- `ui5-tools.server.port`: Set custom port of UI5 Server | default: `3000`
- `ui5-tools.server.startOnLaunch`: Start server at launch vscode | default: `false`
- `ui5-tools.server.openBrowser`: Open browser al launch server | default: `true`
- `ui5-tools.server.watch`: Activate live reload | default: `true`
- `ui5-tools.server.timeout`: Server timeout (ms), 0 for disable timeout | default: `60000`
- `ui5-tools.server.watchExtensions`: Extensions to listen for live reload | default: `css,js,json,xml,html,properties`
- `ui5-tools.server.generateTsInterfaces`: While the server runs in development mode, run [@ui5/ts-interface-generator](https://www.npmjs.com/package/@ui5/ts-interface-generator) in watch mode to generate the TypeScript interfaces (`*.gen.d.ts`) of your controls. Requires a `tsconfig.json` in the workspace root and TypeScript (up to 6.x) installed in the workspace. Uses the `@ui5/ts-interface-generator` installed in the workspace or, if there is none, the one bundled with UI5 Tools | default: `true`
- `ui5-tools.server.protocol`: Should use http or https. HTTPS requires `cert/server.pem` and `cert/server.key` | default: `http`
- `ui5-tools.server.odataProxy`: Proxy all odata calls to a server | default: `None`
- `ui5-tools.server.odataUri`: Your odata server uri url (example: `http://srvaspgwd.com:8080/`). odataProxy `Other` accepts multiple uris (example: `http://srvaspgwd.com:8080/, http://srvaspgwd.com:8080/`)
- `ui5-tools.server.odataSecure`: Verify odataProxy SSL Certs | default: `false`
- `ui5-tools.server.odataMountPath`: The mountpath for 'Other' odataProxy. Accepts multiple paths, respecting the same order that odataUri for odataProxy type `Other` | default: `/odata`
- `ui5-tools.server.resourcesProxy`: Proxy all odata calls to a Gateway, CDN or Local Runtime (proxy all url begining with /resources) | default: `CDN SAPUI5`
- `ui5-tools.server.resourcesUri`: Your resources server url (example: http://srvaspgwd.com:8080/)
- `ui5-tools.server.proxyDestinations`: Your own list of destinations | default: `[]`
- `ui5-tools.server.resourcesSecure`: Verify resourcesProxy SSL Certs | default: `false`
- `ui5-tools.server.cacheBuster`: Activate cacheBuster in server mode: | Default: `None`

#### Builder Settings

- `ui5-tools.builder.debugSources`: Create debug js files when building | default: `true`
- `ui5-tools.builder.uglifyPreload`: Uglify Component-preload.js when building. If uglifySources is activated, this flag is redundant | default: `false`
- `ui5-tools.builder.uglifySources`: Uglify Component-preload.js and all js files when building | default: `true`
- `ui5-tools.builder.uglifySourcesExclude`: Exclude uri for uglify, generate a RelativePattern to exclude, can be n separated by comma | default: ``
- `ui5-tools.builder.sourceMaps`: Generate source maps (.map files) when building, like `ui5 build`: minified, -dbg and preload files map back to the original TypeScript/JavaScript sources. The .map files are also deployed | default: `false`
- `ui5-tools.builder.preloadSrc`: Array with all patterns to include/exclude in Component-preload.js | default: `"**/*.js", "**/*.fragment.html", "**/*.fragment.json", "**/*.fragment.xml", "**/*.view.html", "**/*.view.json", "**/*.view.xml", "**/*.properties", "!**/*-dbg.js"`
- `ui5-tools.builder.buildLess`: Auto build less files into css when saving changes | default: `true`
- `ui5-tools.builder.replaceStrings`: Replace strings when building | default: `true`
- `ui5-tools.builder.replaceExtensions`: File extensions to look for keys to replace | default: `xml,js,json,properties`
- `ui5-tools.builder.replaceKeysValues`: Key/Value pair list. Replace <% key %> with 'value' while building the project | default:
  `[ { "key": "TIMESTAMP", "value": "COMPUTED_DATE_TIMESTAMP" }, { "key": "ISODATE", "value": "COMPUTED_DATE_ISO" }, { "key": "DMY", "value": "COMPUTED_DATE_DMY" }, { "key": "YMD", "value": "COMPUTED_DATE_YMD" }, { "key": "MYD", "value": "COMPUTED_DATE_MYD" } ]`

#### Deployer Settings

- `ui5-tools.deployer.autoSaveOrder`: Saves de transport number in ui5-tools.json file | default: `true`
- `ui5-tools.deployer.autoPrefixBSP`: Auto prefix BSP name in all transport texts while creation | default: `false`
- `ui5-tools.deployer.rejectUnauthorized`: Reject deployments in servers with misconfigured certificates
- `ui5-tools.deployer.method`: How projects are deployed: `Auto` (ABAP Repository when the system provides `/UI5/ABAP_REPOSITORY_SRV`, ADT otherwise), `ABAP Repository` (OData service, one zip, SAP_UI 753+) or `ADT` (ADT Team Provider API, file by file, legacy systems) | default: `Auto`

#### Test Settings

- `ui5-tools.test.browserPath`: Chrome, Chromium or Edge executable to run the tests headless | default: the first one installed
- `ui5-tools.test.parallel`: test pages run in parallel | default: `4`
- `ui5-tools.test.timeout`: seconds a test page can take before it is reported as a timeout | default: `120`
- `ui5-tools.test.viewport`: viewport of the test pages (CSS pixels, device scale factor 1); changing it changes the screenshots | default: `1280x1024`
- `ui5-tools.test.screenshotThreshold`: `assert.screenshot` maximum ratio (0-1) of different pixels, anti-aliasing excluded | default: `0.0001`

#### Importer Settings

- `ui5-tools.importer.uri`: Source gateway system to import BSPs | default: ``

## Commands

---

#### General Commands

- `ui5-tools.general.refreshProjects`: Search for UI5 projects | Shortcut: `alt+g alt+r`
- `ui5-tools.general.showOutput`: Open the extension output | Shortcut: `alt+g alt+o`

#### Server Commands

- `ui5-tools.server.startDevelopment`: Start server in development mode (appFolder/libraryFolder) | Shortcut: `alt+s alt+s`
- `ui5-tools.server.startProduction`: Start server in production mode (distFolder) | Shortcut: `alt+s alt+p`
- `ui5-tools.server.startBuildProduction`: Build workspace and start server in production mode | Shortcut: `alt+s alt+b`
- `ui5-tools.server.stop`: Stop server | Shortcut: `alt+s alt+x`
- `ui5-tools.server.restart`: Restart server | Shortcut: `alt+s alt+r`
- `ui5-tools.server.toggle`: Toggle server | Shortcut: `alt+s alt+t`

#### Builder Commands

- `ui5-tools.builder.build`: Build ui5 project | Shortcut: `alt+b alt+b`
- `ui5-tools.builder.buildAll`: Build workspace | Shortcut: `alt+b alt+a`

#### Deployer Commands

- `ui5-tools.deployer.deploy`: Build and deploy project | Shortcut: `alt+d alt+d`
- `ui5-tools.deployer.deployOnly`: Deploy project | Shortcut: `alt+d alt+o`
- `ui5-tools.deployer.deployMultiple`: Build and deploy multiple projects | Shortcut: `alt+m alt+m`

#### Importer Commands

- `ui5-tools.importer.import`: Import BSP from Gateway system | Shortcut: `alt+i alt+i`

#### Configurator Commands

- `ui5-tools.configurator.odataProvider`: Configure odata provider | Shortcut: `alt+c alt+o`
- `ui5-tools.configurator.ui5Provider`: Configure ui5 provider | Shortcut: `alt+c alt+u`
- `ui5-tools.configurator.replaceStrings`: Configure replace strings | Shortcut: `alt+c alt+r`
- `ui5-tools.configurator.uninstallRuntime`: Uninstall SAPUI5 Runtime | Shortcut: `alt+c alt+d`

## Menus

---

- `ui5-tools.menu.builder.build`: Build option in project folder menu (right click)
- `ui5-tools.menu.deployer.deploy`: Build and deploy option in project folder menu (right click)
- `ui5-tools.menu.deployer.deployOnly`: Deploy option in project folder menu (right click)

## Contributors

<table>
  <tbody>
    <tr>
      <td align="center" valign="top" width="14.28%">
        <a href="https://github.com/CarlosOrozco88">
          <img src="https://avatars.githubusercontent.com/u/11719827?v=4&s=100" width="100px" alt="Carlos Orozco Jiménez">
          <br />
          <sub><b>Carlos Orozco Jiménez</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="14.28%">
        <a href="https://github.com/dperezbr">
          <img src="https://avatars.githubusercontent.com/u/33299683?v=4&s=100" width="100px" alt="David Perez Bris">
          <br />
          <sub><b>David Perez Bris</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="14.28%">
        <a href="https://github.com/sergio-gracia">
          <img src="https://avatars.githubusercontent.com/u/9425120?v=4&s=100" width="100px" alt="Sergio Gracia Diaz">
          <br />
          <sub><b>Sergio Gracia Diaz</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="14.28%">
        <a href="https://github.com/Santi517">
          <img src="https://avatars.githubusercontent.com/u/145746607?v=4&s=100" width="100px" alt="Santiago de Arriba Cortijo">
          <br />
          <sub><b>Santiago de Arriba Cortijo</b></sub>
        </a>
      </td>
      <td align="center" valign="top" width="14.28%">
        <a href="https://github.com/jeremies">
          <img src="https://avatars.githubusercontent.com/u/18210819?v=4&s=100" width="100px" alt="Joaquim Monserrat Companys">
          <br />
          <sub><b>Joaquim Monserrat Companys</b></sub>
        </a>
      </td>
    </tr>
  </tbody>
</table>

## Credits

---

- Preload javascript builder: [openui5-preload](https://github.com/r-murphy/openui5-preload) - [Ryan Murphy](https://github.com/r-murphy)
- Deployer: [ui5-nwabap-deployer-core](https://github.com/pfefferf/ui5-nwabap-deployer/blob/master/packages/ui5-nwabap-deployer-core) - [Florian Pfeffer](https://github.com/pfefferf)
- Less library builder: [less-openui5](https://github.com/SAP/less-openui5) - [SAP](https://github.com/SAP)
