## 4.1.2 (unreleased)

- **Security**: the development server and the live reload only accept connections from this machine. Before, any device of the network could connect and use the OData proxy with the SAP credentials of the `.env` file. To test from other devices or in a container with published ports, enable the new setting `ui5-tools.server.allowRemoteAccess`
- **Security**: SAP credentials are no longer sent to another server when a SAP system redirects to it (deploy checks, import, OData downloads)
- **Fix**: the `.ui5-tools` folder and the local API for AI agents are only created in workspaces with UI5 projects
- **Fix**: `Tests > Configure AI agents` no longer overwrites a `.claude/settings.json` that is not valid JSON (e.g. with comments): the file is kept and the hook is not added
- Dependencies updated

## 4.1.1 (09/12/2026)

- **Improvement**: the options of the project folder context menu are grouped in a **UI5 Tools** submenu (build and deploy, OData, tests) instead of eight entries in the Explorer menu
- **Improvement**: `Configurator > Uninstall SAPUI5 Runtime` shows the size of every downloaded version and the one in use (`ui5-tools.general.ui5Version`, asking before removing it), newest first, and removes several versions at once, telling the space freed

## 4.1.0 (09/12/2026)

- **Improvement**: the build no longer includes the tests and the mock data: `ui5-tools.builder.excludeFolders` (`test` and `localService` by default) leaves those folders of the working folder out of the dist folder, the deploy and `Component-preload.js` (the default `preloadSrc` also excludes them: before, every `test/**/*.js` was bundled in the preload). In production server mode they are served from the working folder
- **Fix**: the `/UI5/ABAP_REPOSITORY_SRV` deploy declares the file types of the app in `.Ui5RepositoryTextFiles` and `.Ui5RepositoryBinaryFiles` (every extension of the zip, and files without extension by name; merged with the project's own files), so systems that do not know fonts or svg no longer reject the whole upload with "Type of file ... is unknown"
- **New feature**: QUnit/OPA tests run in the development server. The `test` folder of each project is served at `<project>/test-resources/<namespace path>/` (UI5 CLI convention, required by the UI5 Test Starter); the resources proxies (CDN, Gateway, Runtime) also serve the framework `test-resources` (QUnit test runner); TypeScript tests are transpiled on the fly and live reloaded; the ui5-tools home page (List tab) links the test suite of each project
- **New feature**: `Tests > Add tests to project` creates the tests of a project with the UI5 Test Starter (TypeScript or JavaScript): shared configuration (theme, language, libraries, loader paths of the workspace projects it depends on), a unit test, an OPA5 journey with its page object and a mock server for the OData services configured with `OData > Add services`. It avoids issues of the SAP 1.71 templates (QUnit running 0 tests, wrong module paths) and warns about a missing `@types/qunit` or a `tsconfig.json` that does not map the project namespace
- **New feature**: `Tests > Run tests` runs the test suites in the installed Chrome/Chromium/Edge, headless, through the Chrome DevTools Protocol (no browser download), with pages in parallel (`ui5-tools.test.parallel`), a timeout per page (`ui5-tools.test.timeout`) and the development server started when needed. Failures are mapped to the TypeScript source lines; results of the last run of each project are saved in `.ui5-tools/` (`test-results.json`, `test-results.md`, `junit.xml`) and shown in the status bar
- **New feature**: VS Code Testing panel for the UI5 tests: tree of projects, test pages, QUnit modules and tests discovered statically (each test linked to its line), run any level (a module or test runs alone with QUnit `moduleId`/`testId`), failures inline with expected/actual diff, continuous run on save; runs from the command, status bar or other tools are shown there too
- **New feature**: test coverage (Testing panel, *Run with coverage*): line coverage of the application code from the browser precise coverage (no instrumentation), mapped to TypeScript, shown in the editor and saved as totals in the results
- **New feature**: debug the tests (Testing panel, *Debug*): visible browser with the VS Code debugger attached, breakpoints in the TypeScript of the tests and the app; the on-the-fly transpiled TypeScript source maps point to the absolute source files
- **New feature**: `Tests > Configure AI agents`: script to run the UI5 tests from a terminal with meaningful exit codes, Claude Code Stop hook that makes Claude fix the tests it breaks (at most 3 attempts per turn, skipped when nothing changed since the last green run) and instructions in `CLAUDE.md`/`AGENTS.md`. They use a local API of the extension (127.0.0.1, random token in `.ui5-tools/api.json`, browser requests rejected)
- **New feature**: visual regression in the tests: `await assert.screenshot(name, element, options)` compares an element with a baseline committed in `test/screenshots/` in two layers, layout and computed styles (platform independent, readable differences) and pixels (pixelmatch, anti-aliasing ignored, threshold of different pixels), with the capture and a diff image in `.ui5-tools/screenshots/`. Deterministic rendering (fixed viewport, software rasterization, web fonts loaded, no animations or caret) and a warning for text rendered with system fonts. Baselines are created when missing and replaced only by a person (`Tests > Update screenshots`, *Run and update screenshots* in the Testing panel, `--update-screenshots`), never by the Claude Code hook. Types in `test/ui5-tools.d.ts`
- **New feature**: viewports and devices in the tests: `await assert.viewport('phone' | { width, height })` resizes the page inside a test (UI5 resize handlers checked before it resolves; the next test starts with the page viewport again), and `ui5tools: { devices: ['desktop', 'phone'] }` in a test of the suite runs that page once per device with its user agent, mobile mode, touch and viewport, so `sap.ui.Device` detects it (results as `unit/unitTests [phone]`). Presets `desktop`, `tablet`, `phone` and `ui5-tools.test.viewports`; screenshots get the device and viewport in their name (`name@phone`)
- **New feature**: OData metadata and TypeScript types. `OData > Add services` picks services from the Gateway catalog of the OData proxy system and saves them in the `odata` section of `ui5-tools.json`; `OData > Update metadata and types` downloads each `metadata.xml` and generates a `.d.ts` with a global namespace per service, typed as the UI5 OData models deliver the data (V2 dates as `Date`, `{ results }` navigations...), with `<Entity>Id`, `Editable<Entity>`, `<FunctionImport>Params`, `EntitySets` and `FunctionImports`. Types are regenerated when a `metadata.xml` changes; the metadata folder is excluded from the build
- Credentials rejected (401) by a SAP system are never sent again in the session by any feature (deployer and OData downloads share the same protection)
- CDN resources proxy uses the current SAP domains (`ui5.sap.com`, `sdk.openui5.org`) instead of `*.hana.ondemand.com`, which redirect some files (e.g. the QUnit test runner) to them
- Test pages run in their own browser window (a background tab gets no rendering), with a fixed viewport and `#qunit-fixture` taking the viewport (instead of 1000 px off screen, so container queries follow `assert.viewport`); they do not load livereload, and a reload during the run discards the previous results instead of adding them up; `test/screenshots` and `.ui5-tools` files no longer reload the browser or start continuous runs; screenshots wait for the CSS of the theme (the Test Starter runs the tests before it is applied); uncaught promise rejections show their reason and location; Stop always ends a run and a dead or hung browser no longer blocks it
- Fixed live-transpiled TypeScript not being served when the URL has query parameters (e.g. `Component.js?v=1`)

## 4.0.0 (01/12/2026)

- **Breaking**: requires VS Code 1.110 or newer
- **New feature**: the preload, the minified files and the `-dbg` files are now generated with the UI5 CLI tools (`@ui5/builder` bundler and minifier, as `ui5 build`) instead of `openui5-preload` and terser
  - For UI5 1.54 or newer (and 2.x), UI5 modules (`sap.ui.define`) are bundled as code with `sap.ui.predefine` (the same format as the UI5 CLI and SAP's own libraries) instead of strings run with `eval` by the UI5 loader: works with a Content Security Policy without `unsafe-eval`, no `executing ... (using eval)` warnings, faster, supports source maps and UI5 2.x (which does not allow string modules). Non-JavaScript resources stay in `sap.ui.require.preload`
  - UI5 older than 1.54 keeps the previous formats (`jQuery.sap.registerPreloadedModules`, and `library-preload.json` for libraries older than 1.40). The format follows `ui5-tools.ui5Version`, so it must match the UI5 version of the target system
  - `-dbg` files are never added to the preload, whatever `preloadSrc` contains (as `ui5 build`)
  - Fixed the debug file names of JS views, fragments, designtime and support modules: `Main.view.js` produced `Main.view-dbg.js`, but UI5 requests `Main-dbg.view.js` in debug mode (404, falling back to the minified file)
- **New feature**: optional source maps (`ui5-tools.builder.sourceMaps`, disabled by default), from the minified, `-dbg` and preload files back to the TypeScript sources
- **New feature**: while the development server is running, `@ui5/ts-interface-generator` runs in watch mode and generates the `*.gen.d.ts` files of TypeScript controls (`ui5-tools.server.generateTsInterfaces`, enabled by default). It is bundled with the extension and uses the TypeScript installed in the workspace (a generator installed in the workspace takes precedence)
- **New feature**: deploy to current systems with the OData service `/UI5/ABAP_REPOSITORY_SRV` (whole app in one zip, ui5-nwabap-deployer-core 2.x), keeping the ADT Team Provider API (1.0.23) for legacy systems. `ui5-tools.deployer.method` (`Auto` by default) checks once per system which one to use; it can be forced per project with `deployer.method` in ui5-tools.json
- **New feature**: with `ui5-tools.verbose` enabled, every build logs the time spent in each step
- Live less (`ui5-tools.builder.buildLess`) improvements:
  - Saving a less file imported by other projects (e.g. shared variables of a library) recompiles every project that uses it
  - Only the css files that actually change are written and refreshed, live and without reloading the page (also when there are several css files or `*.css` is excluded in the settings); before, some changes reloaded the whole page or refreshed twice
  - The less of every project is compiled when the development server starts, so the css served is never older than its less
  - Faster: 100ms debounce instead of 500ms
  - Less syntax errors are logged instead of being lost
- Livereload sends the URL of the changed file, so the right stylesheet is reloaded; changes in `*.d.ts` files no longer reload the browser
- Livereload browser client updated from livereload-js 3.3.2 (vendored file) to 4.0.3, now taken from the npm dependency and bundled (32 KB instead of 145 KB)
- File watching now uses the VS Code file watcher instead of one `chokidar` watcher per project: less memory, no duplicated watchers on Linux/WSL, honours `files.watcherExclude` and watches every folder of a multi-root workspace
- The ui5 projects are refreshed automatically (restarting the server if it was running) when workspace folders are added/removed or `ui5-tools.appFolder`, `libraryFolder`, `distFolder` or `deployer.deployFolder` change; changes in `files.exclude`/`search.exclude` are applied to the watcher. Before, "Refresh projects" or reloading VS Code was needed
- Cachebuster (`ui5-tools.server.cacheBuster`): `sap-ui-cachebuster-info.json` is cached per project and refreshed when its files change, instead of listing every file of the project on every request. When `x.less`/`x.css` or `x.ts`/`x.js` share the served path, the latest date is used
- Deployer: credentials are checked once per system before any deploy/transport request. If SAP rejects them (401) they are not sent again to that system in the session, so a wrong password (e.g. in a multiple deploy) causes a single failed logon instead of one per project, avoiding locking the SAP user
- Deployer/Importer certificates: systems with `useStrictSSL: false` (and `ui5-tools.deployer.rejectUnauthorized` disabled) skip the certificate validation for that system only. Before, the validation was disabled for the whole extension host during a deploy and restored at the end, so parallel deploys to self-signed systems failed when the first one finished
- The transport list, the importer and the credentials check use the same connection settings as the deploy (VS Code proxy and system certificates); before, the transport list could fail silently on self-signed systems and ask for the transport number
- The browser is opened with the VS Code API, so it also works in remote sessions
- TypeScript declaration files (`*.d.ts`) are no longer copied to the build/deploy
- Fixed the build compression (`ui5-tools.builder.uglifySources`) changing the content of JSON and CSS strings: e.g. `"{i18n>title} | {i18n>appTitle}"` in a manifest became `"{i18n>title}|{i18n>appTitle}"`, and spaces in CSS strings and `url()` were collapsed. JSON is now minified with `JSON.stringify` and CSS with less (license comments `/*! */` are kept); XML keeps the same minifier as the UI5 CLI
- Fixed an empty or malformed XML view/fragment breaking the preload: it is added as plain text and a warning is logged
- Fixed live-transpiled TypeScript not being served as `application/javascript`
- Fixed the importer corrupting binary files (images, fonts...)
- Fixed per-target OData credentials with the `Other` proxy (`UI5TOOLS_ODATA_USER_2` / `_N`): since 3.1.5 every target received the first credentials
- Fixed the "UI5 version not available at the CDN" warning, which was never shown
- Fixed removing/re-adding a project while the server is running (Express 5): the project was still served, or was not added again when its manifest changed
- Fixed the livereload server throwing an error on every page load (and never answering other URLs)
- Fixed stopping/restarting the server: hung requests kept the previous server alive; they are now closed
- Removed dependencies no longer needed, replaced by Node.js/VS Code APIs or the UI5 CLI tools (`open`, `livereload`, `portfinder`, `http-terminator`, `express-timeout-handler`, `dotenv`, `openui5-preload`, `chokidar`, `undici`...)
- Default UI5 version (`ui5-tools.ui5Version`) 1.71.82
- Updated sandbox.js files
- Packaging: `@vscode/vsce` as a dev dependency (`pnpm vsce:package`, `pnpm vsce:publish`), and production builds (`webpack --mode production`) never include source maps
- Dependencies upgrade: fixes all `pnpm audit` advisories of the production dependencies (adm-zip CVE-2026-39244 among them)

## 3.2.6 (29/09/2026)

- fix: keep -dbg.controller.js files unminified and out of the preload. Thanks to [duszaspc](https://github.com/duszaspc)
- Dependencies upgrade

## 3.2.5 (28/05/2026)

- Dependencies upgrade
- Changed from npm to pnpm

## 3.2.4 (17/10/2025)

- Use of custom cert in https mode `cert/server.pem` and `cert/server.key`. No default certs are provided now
- Fixed dbg file names in controllers
- Updated sandbox.js files
- Dependencies upgrade

## 3.2.3 (17/09/2025)

- Fixed runtime donwload
- Dependencies upgrade

## 3.2.2 (21/10/2024)

- Added odata4 path to gateway proxy. Thanks [sergio-gracia](https://github.com/sergio-gracia)!
- Updated sandbox.js files
- Dependencies upgrade

## 3.2.1 (10/10/2024)

- Fix importing bps
- Fix error handling in Deployer: listing gateway transports
- Updated sandbox.js files
- Dependencies upgrade

## 3.2.0 (04/10/2024)

- Changed `node-fetch` with native fetch
- Updated sandbox.js files
- Dependencies upgrade

## 3.1.5 (20/06/2024)

- Changed cachebuster behaviour: formatted token/timestamp like GW Systems
- Upgraded `http-proxy-middleware`
- Updated sandbox.js files
- Dependencies upgrade

## 3.1.4 (12/06/2024)

- **New feature**: when deploying an application to the Gateway, in the `update existing transport` option, the system will attempt to read the transport orders and list them below. If there are no orders or the service is not activated, it will ask for the transport number as it does currently.
- Updated sandbox.js files
- Dependencies upgrade

## 3.1.3 (29/05/2024)

- Fixed a bug with download SAPUI5 runtime.
- Updated sandbox.js files
- Dependencies upgrade

## 3.1.2 (06/04/2024)

- Fixed a bug with `rejectUnauthorized`. Thanks to [Santi517](https://github.com/Santi517)!!
- Updated default `ui5-tools.ui5Version` from 1.71.64 to 1.71.63
- Updated contributors and readme
- Updated sandbox.js files
- Dependencies upgrade

## 3.1.1 (15/03/2024)

- Added new configuration property `ui5-tools.server.host` wich defaults to `localhost`.
- Added `/sap/bc/` path to Gateway proxy
- Updated default `ui5-tools.ui5Version` from 1.71.62 to 1.71.64
- Updated sandbox.js files
- Dependencies upgrade

## 3.1.0 (16/02/2024)

- Projects of type `sap.app.type="component"` and `sap.flp.type:"plugin"` now loads like a plugin in local launchpad automatically.
- Username configured in `.env` file is forced in launchpad (actually is DEFAULT_USER).
- Updated default `ui5-tools.ui5Version` from 1.71.69 to 1.71.62
- Updated sandbox.js files
- Dependencies upgrade

## 3.0.6 (16/11/2023)

- Sorted projects in homescreen
- Updated default `ui5-tools.ui5Version` from 1.71.59 to 1.71.60
- Updated sandbox.js files
- Dependencies upgrade

## 3.0.5 (11/10/2023)

- Builder: added new step in order to clean components preloads when `cleanFolder` is `false`
- Updated default `ui5-tools.ui5Version` from 1.71.46 to 1.71.59
- Updated sandbox.js files
- Dependencies upgrade

## 3.0.4 (15/09/2023)

- Added `/sap/bc/lrep/flex/` path to Gateway proxy
- Updated sandbox.js files
- Dependencies upgrade

## 3.0.3 (18/07/2023)

- Cleaned dependencies
- Fixed Cachebuster simulation `ui5-tools.server.cacheBuster`
- Improved sandbox file selection
- Fixed build and deploy commands

## 3.0.2 (13/07/2023)

- Fixed typescript sourceMaps

## 3.0.1 (13/07/2023)

- Fixed extension release version number from 2.2.3 to 3.0.1

## 3.0.0 (12/07/2023) - 2.2.3

- Updated default `ui5-tools.ui5Version` from 1.71.46 to 1.71.56
- Typescript support: changed from old behaviour with dual combination of folders (`src --> webapp` and `src --> src-gen`) to new behaviour with simpler folders (`webapp` and `src`).
- It is possible to migrate to typescript file by file, there is no need to change all javascript files at once. At local server mode, javascript files has priority over typescript files when the has the same filename.
- ❌ **Breaking changes** related to typescript support:
  - Removed command `ui5-tools.builder.generate`
  - Removed configuration properties `ui5-tools.appSrcFolder` and `ui5-tools.librarySrcFolder`
  - Restored default value for property `ui5-tools.libraryFolder` to `src`
- Due to Internet Explorer end of life, babel support has been dropped. For me, it only has sense in older computers with older sap gui versions and HTML Viewer inside. Consider upgrading and using new HTML Viewer (Edge), the only problem now is with sapevent + https, but it is going to be solved soon.
- ❌ **Babel is now unsuported** (a.k.a. internet explorer 10 support)! **Breaking changes**:
  - Removed configuration properties `ui5-tools.server.babelSourcesLive` and `ui5-tools.builder.babelSourcesExclude`
- Updated sandbox.js files
- Dependencies upgrade

## 2.2.2 (08/05/2023)

- Exclude files from chokidar watcher with `search.exclude` and `files.exclude` vscode config.
- Updated default `ui5-tools.ui5Version` from 1.71.55 to 1.71.56
- Updated sandbox.js files
- Dependencies upgrade

## 2.2.1 (04/04/2023)

- Updated default `ui5-tools.ui5Version` from 1.71.46 to 1.71.55
- Updated sandbox.js files
- Dependencies upgrade

## 2.2.0 (02/03/2023)

- Changed Other Proxy behaviour, now respects the entire path configured without doing replacements
- Added new commands `ui5-tools.deployer.deployOnly` (alt+d alt+o), `ui5-tools.menu.deployer.deployOnly`
- Added new configuration property `ui5-tools.verbose`
- Updated sandbox.js files
- Dependencies upgrade

## 2.1.6 (07/02/2023)

- Fixed gateway proxy. Changed from `/sap/opu/odata/sap` to `/sap/opu/odata/`. Thanks to [sergioogra](https://github.com/sergioogra)!!
- Updated sandbox.js files
- Dependencies upgrade

## 2.1.5 (02/01/2023)

- Updated sandbox.js files
- Dependencies upgrade

## 2.1.4 (22/11/2022)

- Updated sandbox.js files
- Dependencies upgrade

## 2.1.3 (20/10/2022)

- Setting up github actions
- Dependencies upgrade

## 2.1.2 (18/10/2022)

- Fixed `babelSourcesLive` with typescript (no sourcemaps support)
- Fixed `Runtime` when the url has 2+ resources paths (ex. viz charts templates)
- Fixed deployment errors
- Extension published to Open VSX
- Dependencies upgrade

## 2.1.1 (05/10/2022)

- Fixed Progress Notifications for `ui5-tools.menu.importer.import`
- Dependencies upgrade

## 2.1.0 (19/09/2022)

- New command `ui5-tools.menu.importer.import` (`alt+i alt+i`). Now it is possible to import BSPs from Gateway systems. Thanks to [dperezbr](https://github.com/dperezbr)!!
- Dependencies upgrade

## 2.0.5 (05/08/2022)

- Fixed Gateway resources proxy with odata proxy

## 2.0.4 (03/08/2022)

- Fixed MS Windows watcher fsPaths
- Fixed replace strings in ts files
- Dependencies upgrade

## 2.0.3 (29/07/2022)

- Some ui5 projects discovery performance improvements
- Fixed deploy with `Project Folder`

## 2.0.2 (28/07/2022)

- Command `ui5-tools.deployer.deployAll` replaced by `ui5-tools.deployer.deployMultiple`
- Now generate at server launch only generates projects that have different `appFolder/libraryFolder` and `appSrcFolder/librarySrcFolder`

## 2.0.1 (25/07/2022)

- Added more sandbox.js files for newer sapui5 versions | Launchpad
- Fixed fioriSandboxConfig issues | Launchpad
- Status bar bugs fixed
- Hot reload bugs fixed
- Changed urls to CDN: [more info here](https://blogs.sap.com/2022/07/20/short-and-powerful-convenient-urls-for-sapui5-openui5-cdn/)
- Dependencies upgrade

## 2.0.0 (22/07/2022)

- Full Typescript support
- Deprecated configuration property `ui5-tools.srcFolder`. Splitted in two configuration properties:
- New configuration properties `ui5-tools.appFolder` and `ui5-tools.libraryFolder`. The actual folder of normal ui5 apps writed in javascript (same as old configuration property `ui5-tools.srcFolder`, but with defaults to `webapp/src-gen`)
- New configuration properties `ui5-tools.appSrcFolder` and `ui5-tools.librarySrcFolder` (defaults `src/src`). The new working folder for typescript projects. It will be transpiled into `appFolder/libraryFolder` at server launch.
- New command `ui5-tools.general.refreshProjects` (`alt+g alt+r`). Search for UI5 projects.
- New command `ui5-tools.builder.generate` (`alt+b alt+g`). Generate `appFolder/libraryFolder` from a project
- Show output keybinding changed to `alt+g alt+o`
- New option in the project menu: `Generate UI5 Project`
- Removed apicache / server side resources cache
- New repo with [workspace examples](https://github.com/CarlosOrozco88/ui5-tools-examples)
- Changed default `ui5-tools.server.resourcesProxy` from `Runtime` to `OpenUI5`
- Updated default `ui5-tools.ui5Version` from 1.71.42 to 1.71.46
- Dependencies upgrade

## 1.2.0 (21/06/2022)

- New! First typescript (ESM) support, both server and builder
- Dependencies upgrade

## 1.1.20 (17/06/2022)

- Upgraded default `ui5-tools.ui5Version` from `1.71.44` to `1.71.48`
- New configuration property `ui5-tools.server.proxyDestinations`
- Dependencies upgrade

## 1.1.18 & 1.1.19 (08/06/2022)

- New Configurator menu: `Configurator --> Uninstall SAPUI5 Runtime` (shortcut `alt+c alt+d`)
- Dependencies upgrade

## 1.1.17 (29/03/2022)

- Dependencies upgrade

## 1.1.16 (09/02/2022)

- Fixed: css hot reload
- Dependencies upgrade

## 1.1.12-15 (20/01/2022)

- Changed runtime download from `~/.vscode/extensions/carlosorozcojimenez.ui5-tools-support/runtime/` to file system path provide by VSCode. Now using `globalStorageUri` from `ExtensionContext`.
- Improved livereload and manifest CRUD detection
- Dependencies upgrade
- Hotfixes

## 1.1.11 (12/01/2022)

- Fixed: autorefresh
- Dependencies upgrade

## 1.1.10 (11/01/2022)

- Fixed: configuration property `ui5-tools.deployer.rejectUnauthorized` / SSL certs error when deploying

## 1.1.9 (10/01/2022)

- Fixed: autorefresh when `distFolder === srcFolder`
- Fixed: showing EULA when downloading SAPUI5 Runtime

## 1.1.8 (09/01/2022)

- Changed runtime download from `~/.vscode/extensions/carlosorozcojimenez.ui5-tools-${version}/runtime/` to `~/.vscode/extensions/carlosorozcojimenez.ui5-tools-support/runtime/`

## 1.1.7 (09/01/2022)

- Updated default value for `ui5-tools.ui5Version` to 1.71.44
- Updated default value for `ui5-tools.server.resourcesProxy` to `Runtime`
- File `sandbox.js` is included in the extension bundle. Now it is possible to launch the launchpad in enclosed networks
- Dependencies upgrade

## 1.1.6 (04/01/2022)

- New `ui5-tools.server.resourcesProxy` option `Runtime`. Download from tools.hana.ondemand.com the Runtime selected. The runtime is downloaded and unzipped in ui5-tools/runtime extension folder.
- Wizard for `Configurator -> Ui5Provider` updated with `Runtime` options
- Server start: when using new `Runtime` option, server startup checks if ui5 version is downloaded and download it automatically.
- Dependencies upgrade

## 1.1.5 (18/11/2021)

- Dependencies upgrade

## 1.1.4 (03/11/2021)

- Fixed: detection of projects without webapp/src/Webcontent folders and deployment without build
- Dependencies upgrade

## 1.1.3 (29/10/2021)

- Fixed: `ui5-tools.server.babelSourcesLive` fixed in windows systems
- Changed: computed date replaced changed due to speed improvements. Check [readme file](README.md)
- Dependencies upgrade

## 1.1.2 (22/10/2021)

- New configuration property `ui5-tools.server.babelSourcesLive`. Live transpile js.
- AppcacheBuster is changed default value: `None`.

## 1.1.1 (19/10/2021)

- Babelify bug solved
- Dependencies upgrade

## 1.1.0 (18/10/2021)

- Extension migrated to typescript
- Removed font generator: check new extension [Icon Font Bundler](https://marketplace.visualstudio.com/items?itemName=carlosorozcojimenez.icon-font-bundler)
- Some bugs solved
- Updated default UI5 to version from 1.71.35 to 1.71.42

## 1.0.4 (28-07-2021)

- Delete dist folder bug solved

## 1.0.3 (28-07-2021)

- Chokidar bug solved

## 1.0.2 (27-07-2021)

- Deploy bug solved
- Log extracted in a single file
- Refactoring

## 1.0.1 (26-07-2021)

- AppcacheBuster is now enabled by default in PROD mode only, new configuration property `ui5-tools.server.cacheBuster`
- Restored no-cache flag for resources proxy

## 1.0.0 (23-07-2021)

- Dependencies upgrade
- AppCachebuster simulator in localhost server with timestamps for every file served. Timestamp from
  last modification/creaton of every file.
- It is now possible to debug with F12 without `Disable cache` option checked in `Network` tab if you are using AppCacheBuster.
- Other improvements, server index, extension messages, builder code, live server/live builder, live server production...
- Server index changes: Sponsors section, About and Changelog section, modified Info section

## 0.6.13 (20-07-2021)

- Dependencies upgrade
- Markdown docs improvements

## 0.6.12 (06-07-2021)

- Dependencies upgrade
- Async preload creation thanks to [openui5-preload](https://github.com/r-murphy/openui5-preload) - [Ryan Murphy](https://github.com/r-murphy)

## 0.6.11 (05-07-2021)

- Dependencies upgrade
- Readme bug solved
- New option `ui5-tools.deployer.rejectUnauthorized`

## 0.6.10 (04-06-2021)

- Library preload bundle bug solved

## 0.6.9 (04-06-2021)

- Dependencies upgrade
- New deploy commands `ui5-tools.deployer.deployAll`
- New comands: `ui5-tools.fonts.generate` and `ui5-tools.fonts.generateAll`. Compatible with a folder containing svg files and importing font awesome from github
- New option: `ui5-tools.builder.babelSourcesExclude`
- Look for all \*.md files in workspace to show in `localhost/ui5tools/#/docs` route
- Can build app without Component.js

## 0.6.8 (26-04-2021)

- New options: `ui5-tools.builder.buildPreload` and `ui5-tools.deployer.deployFolder`
- Dependencies upgrade
- Corrected bugs

## 0.6.4 to 0.6.7 (19-03-2021 / 23-03-2021)

- Windows systems build/menu bug solved

## 0.6.3 (18-03-2021)

- Livereload bug solved

## 0.6.2 (17-03-2021)

- Output ui5-tools extension log: bug corrected
- Updated default UI5 to version from 1.71.20 to 1.71.35

## 0.6.1 (17-03-2021)

- Readme updated
- Credits section updated
- .env file changes does not require restart vscode or extension now

## 0.6.0 (16-03-2021)

- New deployer! Gateway deployments
- Right click in project folder in order to build or deploy ui5 project
- Strings replaced updated with new format options (Date)
- readme: updated credits section

## 0.5.0 (18-02-2021)

- New builder options: `ui5-tools.builder.uglifyPreload`, `ui5-tools.builder.uglifySourcesExclude`, `ui5-tools.builder.preloadSrc`
- readme: +credits section
- Upgrade dependencies

## 0.4.8 (13-02-2021)

- Upgrade dependencies

## 0.4.7 (01-02-2021)

- Upgrade dependencies
- Corrected manifest.json discover function

## 0.4.6 (14-12-2020)

- Server startup vars changed
- New <% ISODATE %> key (Replacestrings)
- Upgrade dependencies version

## 0.4.3 (19-11-2020)

- Server autostart bug solved
- Gateway version fetching bug solved

## 0.4.2 (15-11-2020)

- New options `ui5-tools.server.odataSecure` and `ui5-tools.server.resourcesSecure`
- Updated dependencies
- New output container ui5-tools. All relevant messages are printed there

## 0.4.1 (06-11-2020)

- Builder: now it is possible to auto-build themes (library.source.less) and styles (styles.less/projectNameFolder.less) on library and components both.
- Configurator: auto detects ui5 version for gateway proxy (ui5 provider)
- Server: now can serve root folder by setting `srcFolder` = '', if build folder is equal to `srcFolder`', Builder only generates css and Component-preload.
- Updated default UI5 to version from 1.71.20 to 1.71.27
- Corrected resources server cache
- Infinite starting server bug solved related to manifest.json errors

## 0.4.0 (03-08-2020)

- Babelify files for ie11 compatibility (only for builder)
- Configurable server timeout (default: 60000ms)

## 0.3.1 (18-06-2020)

- Livereload bug solved

## 0.3.0 (17-06-2020)

- SSL proxy verification default to false
- Replace strings in builder
- New configurator command: replace strings
- Auto theme less builder
- Bug/resource cache solved while restarting server (.env, manifest.json)
- New keymaps support
- Major refactor
- Implemented port finder
- PDF corrupted error solved

## 0.2.0 (09-06-2020)

- Authentication with `.env` file for Other proxies
- Less autobuild to css
- Breaking changes! new option `resourcesUri` to separate from `odataUri` for gateway users

## 0.1.8 (03-06-2020)

- Multiple odataUri and odataMountPath for `Other` odataProxy
- Bug correction in `Other` odataProxy
- Example in `workspaceExample` width multiple `Other` odataUri/odataMountPath pointing to northwind

## 0.1.7 (03-06-2020)

- Added "Other" destination to odataProxy and odataMountPath
- MD files bugs solved (docs folder)
- Default UI5 proxy switched from OpenUI5 to SAPUI5
- Autorestart server after changing configuration

## 0.1.6 (29-05-2020)

- Breaking changes! options gatewayProxy/gatewayUri -> odataProxy/odataUri

## 0.1.5 (29-05-2020)

- New server index + readme + docs + links + info

## 0.1.4 (28-05-2020)

- Fix? vscode endless loop instalation

## 0.1.3 (28-05-2020)

- Bug correction for windows users

## 0.1.2 (28-05-2020)

- Server: launchpad file sandbox.js fetched from sapui5 cdn
- Server: bug correction for cache cleaning at startup
- Server: url launchpad added last slash /flp/

## 0.1.1 (27-05-2020)

- Server: launchpad theme for older versions

## 0.1.0 (27-05-2020)

- Server: new sandbox launchpad for sapui5 framework. Customizable with firiSandboxConfig.json in workspaceroot
- Server: new server index with ui5, includes readme.md and docs folders (\*.md). When SAPUI5 framework, shows link to the sandbox launchpad
- Server: new server-side caching for resources, cache cleaning at server startup
- Server: proxy for gateway asks user for username and password before server initialization
- Configurator: now you can select ui5 versions fetched from CDN, manual option is fallback

## 0.0.5 (23-05-2020)

- Server: correction for windows users

## 0.0.4 (20-05-2020)

- Server: auto-serve index with workspace apps

## 0.0.2 to 0.0.3 (19-05-2020)

- Webpack bundle: livereload correction bug

## 0.0.1 (18-05-2020)

- Initial version of the ui5-tools extension with server and builder
