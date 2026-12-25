<p align="center">
<img src="static/images/logo_blue.png" width="100" />
<h1 align="center">ui5-tools Extension</h1>
</p>

VSCode extension for ui5 developers. This extension is not intended to replace ui5 cli, its main objective is to provide a fast and global workspace configuration to work with multi root workspaces and projects deployed to on premise systems (Gateway).

Requires VS Code 1.110 or newer. Running the tests requires Chrome, Chromium or Edge installed.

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
- Configurable **proxy** to one or multiple **odata services** (Gateway, Other, None). Command `alt+c alt+o`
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
- Multiple commands: start `alt+s alt+s`, restart `alt+s alt+r`... (check the commands section)

#### Builder

- **Component-preload.js / library-preload.js**, in the format of the configured ui5 version (`ui5-tools.ui5Version`, it must match the target system). Build your project by doing right click in project folder or `alt+b alt+b` and select project
- **Dbg** files creation
- **Typescript** support (ESM)
- **Build less** files (looks for `styles.less`, `PROJECTFOLDERNAME.less` or library.source.less)
- **Minify** files
- Optional **source maps** (`ui5-tools.builder.sourceMaps`)
- **Replace strings**
- Build one project `alt+b alt+b` or all apps `alt+b alt+a` in one command
- Preload, minification and `-dbg` files use the UI5 CLI tools ([@ui5/builder](https://github.com/SAP/ui5-builder)), as `ui5 build`. For UI5 1.54 or newer the modules are bundled as code (`sap.ui.predefine`, no `eval`, works with a Content Security Policy); older versions keep the previous formats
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

QUnit/OPA tests of the UI5 projects, run headless from VS Code, visible to developers (Testing panel, status bar) and to AI agents working in a terminal (script, Claude Code hook, results files).

**Getting started**

1. `UI5 Tools: Tests > Add tests to project` (or right click on the project folder) creates the test suite
2. Run them: Testing panel (flask icon of the activity bar), `UI5 Tools: Tests > Run tests` or the status bar item
3. Optional: `UI5 Tools: Tests > Configure AI agents` so that Claude Code runs and fixes the tests

**Add tests to project** (`UI5 Tools: Tests > Add tests to project`, also in the context menu of a project folder) creates `<working folder>/test` with the UI5 Test Starter (TypeScript or JavaScript, as the project):

- `testsuite.qunit.html/.ts` (configuration shared by every test page: UI5 theme, language, theme roots from the project `index.html`, libraries of the manifest and of the router class, loader paths of the project and of the workspace projects it depends on), `Test.qunit.html`
- `unit/` (a first unit test) and, for apps and components, `integration/` (an OPA5 journey that starts the component and checks its root view, with its page object)
- `mockServer`: the UI5 MockServer for the OData services chosen among the ones configured with *OData > Add services* (metadata from `metadata.xml`, data generated or from `mockdata/<EntitySet>.json`)
- `ui5-tools.d.ts` (TypeScript): types of `assert.screenshot` and `assert.viewport`
- existing files are never overwritten (except `ui5-tools.d.ts` while it is not edited, kept up to date), so it can be run again to add the files a newer version creates; TypeScript projects get a warning when `@types/qunit` is missing or `tsconfig.json` does not map the project namespace to its folder

With the server started, the suite also runs in any browser at `<project>/test-resources/<namespace path>/testsuite.qunit.html` (linked in the home page, List tab).

**Run tests** (`UI5 Tools: Tests > Run tests`, also in the context menu of a project folder and in the status bar): runs the pages of the test suite of a project (or of every project) in the installed Chrome/Chromium/Edge, headless (no browser download), several pages in parallel (each one in its own window), starting the development server if needed.

- Failures point to the TypeScript source line (source maps of the on-the-fly transpiling)
- The result of a page is the QUnit result, as in the browser. Uncaught errors and promise rejections of the app are kept as warnings, with their reason and location (or the frames of the framework code they come from)
- A page that does not finish in `ui5-tools.test.timeout` seconds is a timeout; *Stop* (Testing panel, notification) always ends a run, also when the browser hangs or dies
- Test pages use a fixed viewport (`ui5-tools.test.viewport`, device scale factor 1) and the same rendering flags on every machine. See *Viewports and devices* to test other sizes and devices
- `#qunit-fixture` takes the viewport (QUnit places it off screen with 1000×1000 px): the controls rendered in it get the width of the viewport (1280 px by default, and the one of `assert.viewport`) and a definite height, as an app in full screen
- The pages of the runner do not load livereload: saving a file (or a screenshot baseline written by the run) does not reload them. If a page navigates anyway during the run (e.g. the app reloads itself), the results of the previous document are discarded and a warning tells how many times it loaded. The development server never reloads the browser for `test/screenshots` and `.ui5-tools` files

**Testing panel** (VS Code Testing view, "UI5 tests"): project › test page › QUnit module › test, discovered from the test suite and the test files (`QUnit.module`, `QUnit.test`, `opaTest`) without running them, each test linked to its line (▶ in the editor gutter).

- Run everything, a project, a page, a module or a single test (QUnit `moduleId`/`testId`)
- Failures inline at the assertion line, with an expected/actual diff; *Test Results* shows a summary of every page, warnings and screenshots
- *Continuous run* (eye icon of the panel, or *Start Continuous Run* on an item): the tests run again when a file of the project is saved, until it is turned off (*Stop* also ends the current run)
- Runs started from the command, the status bar or other tools (AI agents) are shown in the panel too
- Profiles (right click › *Execute Using Profile*):
  - **Run** (default)
  - **Run with coverage**: line coverage of the application code (tests and `localService` excluded) from the precise coverage of the browser, no instrumentation, mapped to the TypeScript lines. Shown in the *Test Coverage* view and in the editor (*Test: Toggle Inline Coverage*), and summarized in the results (`coverage 78% (21/27 lines)`)
  - **Debug**: runs the tests in a visible browser with the VS Code debugger attached, so breakpoints in the TypeScript sources of the tests and of the app are hit. Tip: check *Uncaught Exceptions* in the *Breakpoints* section of *Run and Debug* to stop where an uncaught error or promise rejection happens
  - **Run and update screenshots**: replaces the screenshot baselines that differ (see below)

**Status bar**: shown while a project of the workspace has tests. It shows the latest run of the project of the active editor (`🧪 12 ✗ 1`, also when only some tests ran, as the tooltip says); click to run the tests of that project.

**Results** of the last complete run of each project in `.ui5-tools/` (ignored by git): `test-results.json` (every detail), `test-results.md` (short summary with the failing assertions, `file:line` and screenshots to review, e.g. for AI agents) and `junit.xml`.

**Visual regression** (`assert.screenshot`): in a test, `await assert.screenshot('MyControl/disabled', oControl, { threshold: 0.001 })` compares an element (DOM element, UI5 control, jQuery object, id or CSS selector) with its baseline in `<working folder>/test/screenshots/<name>.png` and `.json` (commit them; the name accepts subfolders). Two layers, the test fails if either differs:

- **Layout and styles**: box (rounded, relative to the element) and a bounded set of computed styles (colors, borders, padding, fonts, opacity, visibility, `::before`/`::after` content such as icons...) of every visible node, compared exactly (boxes with a 1 px tolerance). It does not depend on the font rasterization, so it is the same on every platform; the difference is listed node by node (`button.sapMBtnBase > span.sapMBtnInner: padding-left 31px → 16px`). The `.json` has one node per line, so its git diff is readable
- **Pixels**: PNG compared with [pixelmatch](https://github.com/mapbox/pixelmatch) (anti-aliased pixels ignored) and a maximum ratio of different pixels; a size change is a difference
- Options: `threshold` (maximum ratio 0-1 of different pixels, default `ui5-tools.test.screenshotThreshold`), `colorThreshold` (per pixel color tolerance 0-1, default `0.1`), `layoutTolerance` (px, default `1`), `layout: false` or `pixels: false` to skip a layer
- Before capturing: `applyChanges`, every web font of the element loaded, animations and transitions disabled (UI5 animation mode `none` from the first screenshot of the page), no caret or focus, element scrolled into view (an element in `#qunit-fixture` is brought into view while it is captured)
- Same result on every machine: fixed viewport, software rasterization (`--disable-gpu`: the GPU rasterization depends on the GPU and its driver) and other rendering flags. Text rendered with system fonts instead of web fonts (e.g. the "72" font of the theme) is reported as a warning, because system fonts differ between platforms. The baseline records the platform and browser that created it, shown when the pixels of another platform differ
- No baseline: it is created (`new`, the test passes): review it and commit it. On a difference the current capture and a diff image are written to `.ui5-tools/screenshots/<project>/` and listed in the results and the Testing panel
- Accepting visual changes is a decision of a person: `UI5 Tools: Tests > Update screenshots` (also in the context menu of a project), *Run and update screenshots* in the Testing panel or `--update-screenshots` in the AI agents script replace the baselines that differ. The Claude Code hook never does it
- Use it inside the tests, not in `beforeEach`/`afterEach`: the QUnit of UI5 1.71 does not wait for async hooks
- The baselines are excluded from the build

**Viewports and devices**: presets `desktop` (1280×1024), `tablet` (1024×768, Android tablet user agent, touch) and `phone` (375×667, Android phone user agent, mobile and touch), plus the ones of `ui5-tools.test.viewports`.

- Inside a test, `await assert.viewport('phone')` or `await assert.viewport({ width: 800, height: 600 })` resizes the page and resolves when it has adapted: resize event, animation frames, the UI5 resize handlers checked at once (`ResizeHandler` polls every 200 ms in UI5 1.71, and only while the page is active) and `applyChanges`. It changes the size only: `sap.ui.Device.system` and `Device.support.touch` keep the values detected when UI5 started (use devices for that). Responsive layouts, container queries (`sap.ui.layout.Grid` with `containerQuery`), `Device.resize` and media queries follow the new size
- Every test starts with the page viewport: after a test that changed it (and, as a safety net, before the next test) the runner restores it, so a test does not affect the following ones. It is done around the test callbacks, not in `beforeEach`/`afterEach` (the QUnit of UI5 1.71 does not wait for async hooks)
- Screenshots taken with another viewport get it in their baseline name: `EtPar/full@phone.png`, `EtPar/full@800x600.png`
- Per page, in a test of `testsuite.qunit.ts`: `"unit/unitTests": { title: "...", ui5tools: { devices: ["desktop", "phone"] } }` runs the page once per device. User agent, mobile mode, touch and viewport are set before the page loads (mobile devices also get the `width=device-width` meta viewport UI5 apps get from `sap.m.App`), so `sap.ui.Device.system.phone`/`tablet` and `Device.support.touch` are the ones of the device. Results are separated by device (`unit/unitTests [phone]`) in the results files, JUnit and the Testing panel, and screenshots get the device in their name (`name@phone`)

**AI agents** (`UI5 Tools: Tests > Configure AI agents`) adds to the repository:

- `.claude/hooks/ui5-tests.mjs`, to run the tests from a terminal: `node .claude/hooks/ui5-tests.mjs` (projects with uncommitted changes), `[project|file ...]`, `--all`, `--results` (latest results without running them), `--update-screenshots`. Exit code 0 passed, 1 failed, 3 ui5-tools not running (VS Code must be open with the workspace)
- a Claude Code *Stop* hook in `.claude/settings.json`: when Claude finishes, the tests of the projects with uncommitted changes run; failures are sent back to Claude to fix them, at most 3 times per turn, skipped when nothing changed since the last green run; `UI5_TOOLS_TESTS_HOOK=off` disables it
- a section in `CLAUDE.md` (and `AGENTS.md` if present) explaining how to run, read and write the tests and screenshots

Run the command again after updating the extension to refresh them. The script uses a local API of the extension, so its runs also appear in the Testing panel: `127.0.0.1` only, random port and token in `.ui5-tools/api.json` (readable only by the user), requests from browsers rejected. Endpoints (header `Authorization: Bearer <token>`): `GET /api/health`, `GET /api/tests/results[?project=<name>]`, `POST /api/tests/run` with `{ "projects": [...], "files": [...], "all": true, "updateScreenshots": true }` (all optional).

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
- `ui5-tools.ui5Version`: UI5 library version for CDN proxy in server and build correct preload files | default: `1.71.82`
- `ui5-tools.verbose`: Log all messages (and the time of each build step) | default: `false`

#### Server Settings

- `ui5-tools.server.name`: Server name | default: `UI5 Server`
- `ui5-tools.server.host`: Server host | default: `localhost`
- `ui5-tools.server.allowRemoteAccess`: Accept connections from other devices of the network (e.g. to test on a phone, or in a container with published ports). They can also use the OData proxy with the SAP credentials of your `.env` file. Disabled: only this machine | default: `false`
- `ui5-tools.server.port`: Set custom port of UI5 Server | default: `3000`
- `ui5-tools.server.startOnLaunch`: Start server at launch vscode | default: `false`
- `ui5-tools.server.openBrowser`: Open browser at server launch | default: `true`
- `ui5-tools.server.watch`: Activate live reload | default: `true`
- `ui5-tools.server.timeout`: Server timeout (ms), 0 for disable timeout | default: `60000`
- `ui5-tools.server.watchExtensions`: Extensions to listen for live reload | default: `css,js,json,xml,html,properties,jpg,png,gif`
- `ui5-tools.server.generateTsInterfaces`: While the server runs in development mode, run [@ui5/ts-interface-generator](https://www.npmjs.com/package/@ui5/ts-interface-generator) in watch mode to generate the TypeScript interfaces (`*.gen.d.ts`) of your controls. Requires a `tsconfig.json` in the workspace root and TypeScript (up to 6.x) installed in the workspace. Uses the `@ui5/ts-interface-generator` installed in the workspace or, if there is none, the one bundled with UI5 Tools | default: `true`
- `ui5-tools.server.protocol`: Should use http or https. HTTPS requires `cert/server.pem` and `cert/server.key` | default: `http`
- `ui5-tools.server.odataProxy`: Proxy all odata calls to a server | default: `None`
- `ui5-tools.server.odataUri`: Your odata server uri url (example: `http://srvaspgwd.com:8080/`). odataProxy `Other` accepts multiple uris (example: `http://srvaspgwd.com:8080/, http://srvaspgwd.com:8080/`)
- `ui5-tools.server.odataSecure`: Verify odataProxy SSL Certs | default: `false`
- `ui5-tools.server.odataMountPath`: The mountpath for 'Other' odataProxy. Accepts multiple paths, respecting the same order that odataUri for odataProxy type `Other` | default: `/odata`
- `ui5-tools.server.resourcesProxy`: Proxy the UI5 resources (every url beginning with `/resources` or `/test-resources`) to a Gateway, CDN or Local Runtime | default: `CDN SAPUI5`
- `ui5-tools.server.resourcesUri`: Your resources server url (example: http://srvaspgwd.com:8080/)
- `ui5-tools.server.proxyDestinations`: Your own list of destinations | default: `[]`
- `ui5-tools.server.resourcesSecure`: Verify resourcesProxy SSL Certs | default: `false`
- `ui5-tools.server.cacheBuster`: Activate cacheBuster in server mode: `PROD`, `DEV`, `Allways` or `None` | default: `None`

#### Builder Settings

- `ui5-tools.builder.buildPreload`: Build Component-preload and library-preload | default: `true`
- `ui5-tools.builder.debugSources`: Create debug js files when building | default: `true`
- `ui5-tools.builder.uglifyPreload`: Uglify Component-preload.js when building. If uglifySources is activated, this flag is redundant | default: `false`
- `ui5-tools.builder.uglifySources`: Uglify Component-preload.js and all js files when building | default: `true`
- `ui5-tools.builder.uglifySourcesExclude`: Exclude uri for uglify, generate a RelativePattern to exclude, can be n separated by comma | default: ``
- `ui5-tools.builder.sourceMaps`: Generate source maps (.map files) when building, like `ui5 build`: minified, -dbg and preload files map back to the original TypeScript/JavaScript sources. The .map files are also deployed | default: `false`
- `ui5-tools.builder.preloadSrc`: Array with all patterns to include/exclude in Component-preload.js | default: `"**/*.js", "**/*.fragment.html", "**/*.fragment.json", "**/*.fragment.xml", "**/*.view.html", "**/*.view.json", "**/*.view.xml", "**/*.properties", "!**/*-dbg.js", "!**/*-dbg.controller.js", "!test/**", "!localService/**"`
- `ui5-tools.builder.excludeFolders`: Folders of the working folder (`webapp`, `src`...) left out of the build, the deploy and the preload, whatever `preloadSrc` says: tests and mock data are only for development. In production server mode they are still served from the working folder, so tests and mock servers keep working | default: `"test", "localService"`
- `ui5-tools.builder.buildLess`: Auto build less files into css when saving changes | default: `true`
- `ui5-tools.builder.replaceStrings`: Replace strings when building | default: `true`
- `ui5-tools.builder.replaceExtensions`: File extensions to look for keys to replace | default: `xml,js,json,properties`
- `ui5-tools.builder.replaceKeysValues`: Key/Value pair list. Replace <% key %> with 'value' while building the project | default:
  `[ { "key": "TIMESTAMP", "value": "COMPUTED_DATE_TIMESTAMP" }, { "key": "ISODATE", "value": "COMPUTED_DATE_ISO" }, { "key": "DMY", "value": "COMPUTED_DATE_DMY" }, { "key": "YMD", "value": "COMPUTED_DATE_YMD" }, { "key": "MYD", "value": "COMPUTED_DATE_MYD" } ]`

#### Deployer Settings

- `ui5-tools.deployer.deployFolder`: Folder deployed: `Dist Folder` or `Project Folder` | default: `Dist Folder`
- `ui5-tools.deployer.autoSaveOrder`: Saves the transport number in ui5-tools.json file | default: `true`
- `ui5-tools.deployer.autoPrefixBSP`: Auto prefix BSP name in all transport texts while creation | default: `false`
- `ui5-tools.deployer.rejectUnauthorized`: Reject deployments in servers with misconfigured certificates
- `ui5-tools.deployer.method`: How projects are deployed: `Auto` (ABAP Repository when the system provides `/UI5/ABAP_REPOSITORY_SRV`, ADT otherwise), `ABAP Repository` (OData service, one zip, SAP_UI 753+) or `ADT` (ADT Team Provider API, file by file, legacy systems) | default: `Auto`

#### Test Settings

- `ui5-tools.test.browserPath`: Chrome, Chromium or Edge executable to run the tests headless | default: the first one installed
- `ui5-tools.test.parallel`: test pages run in parallel | default: `4`
- `ui5-tools.test.timeout`: seconds a test page can take before it is reported as a timeout | default: `120`
- `ui5-tools.test.viewport`: viewport of the test pages (CSS pixels, device scale factor 1); changing it changes the screenshots | default: `1280x1024`
- `ui5-tools.test.viewports`: viewport and device presets added to `desktop`, `tablet` and `phone` (`{ "wide": { "width": 1920, "height": 1080 } }`; devices may also set `mobile`, `touch` and `userAgent`) | default: `{}`
- `ui5-tools.test.screenshotThreshold`: `assert.screenshot` maximum ratio (0-1) of different pixels, anti-aliasing excluded | default: `0.0001`

#### Importer Settings

- `ui5-tools.importer.uri`: Source gateway system to import BSPs | default: empty
- `ui5-tools.importer.client`: Client of the gateway system | default: empty
- `ui5-tools.importer.generateConfig`: Generate the `ui5-tools.json` file of the imported project | default: `true`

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
- `ui5-tools.deployer.deployMultiple`: Build and deploy multiple projects | Shortcut: `alt+d alt+m`

#### Importer Commands

- `ui5-tools.menu.importer.import`: Import BSP from Gateway system | Shortcut: `alt+i alt+i`

#### OData Commands

- `ui5-tools.odata.addServices`: Add OData services of the Gateway catalog to a project
- `ui5-tools.odata.update`: Download the metadata and generate the TypeScript types of the configured services

#### Test Commands

- `ui5-tools.tests.add`: Add tests to a project (UI5 Test Starter)
- `ui5-tools.tests.run`: Run the tests of a project or of every project
- `ui5-tools.tests.updateScreenshots`: Run the tests replacing the `assert.screenshot` baselines that differ
- `ui5-tools.tests.configureAi`: Configure AI agents (script, Claude Code hook, CLAUDE.md)

#### Configurator Commands

- `ui5-tools.configurator.odataProvider`: Configure odata provider | Shortcut: `alt+c alt+o`
- `ui5-tools.configurator.ui5Provider`: Configure ui5 provider | Shortcut: `alt+c alt+u`
- `ui5-tools.configurator.replaceStrings`: Configure replace strings | Shortcut: `alt+c alt+r`
- `ui5-tools.configurator.uninstallRuntime`: Uninstall SAPUI5 Runtime: lists the downloaded versions with their size and the one in use (`ui5-tools.general.ui5Version`, asks before removing it); select several to remove them at once | Shortcut: `alt+c alt+d`

## Menus

---

Right click on a project folder › **UI5 Tools** submenu:

- **Build**, **Build and Deploy**, **Deploy** (`ui5-tools.menu.builder.build`, `ui5-tools.menu.deployer.deploy`, `ui5-tools.menu.deployer.deployOnly`)
- **Add OData services**, **Update OData metadata and types** (`ui5-tools.menu.odata.addServices`, `ui5-tools.menu.odata.update`)
- **Add tests**, **Run tests**, **Update screenshots** (`ui5-tools.menu.tests.add`, `ui5-tools.menu.tests.run`, `ui5-tools.menu.tests.updateScreenshots`)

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

- Preload, minifier and debug files: [@ui5/builder](https://github.com/SAP/ui5-builder) - [SAP](https://github.com/SAP)
- Deployer: [ui5-nwabap-deployer-core](https://github.com/pfefferf/ui5-nwabap-deployer/blob/master/packages/ui5-nwabap-deployer-core) - [Florian Pfeffer](https://github.com/pfefferf)
- Less library builder: [less-openui5](https://github.com/SAP/less-openui5) - [SAP](https://github.com/SAP)
- Screenshot comparison: [pixelmatch](https://github.com/mapbox/pixelmatch) - [Mapbox](https://github.com/mapbox)
