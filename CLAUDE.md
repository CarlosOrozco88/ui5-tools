# ui5-tools

VS Code extension (public, Marketplace and Open VSX) to develop SAPUI5/OpenUI5 projects: development server with OData/resources proxies, build, deploy to SAP, OData types and UI5 tests. User documentation is in `README.md`.

## Commands

Use pnpm (version in `packageManager`), never npm or yarn: the only lockfile is `pnpm-lock.yaml`.

- `pnpm exec tsc --noEmit -p .`: type-check
- `pnpm test`: tests of the extension (`UI5_TOOLS_TEST_LOG=1` also shows its log); `pnpm exec tsc --noEmit -p test` type-checks them
- `pnpm lint`: ESLint + Prettier (`pnpm lint --fix` to format)
- `pnpm webpack-prod`: production bundle in `out/`
- `pnpm generate`: updates `static/scripts/sandbox.json` from the network; also part of `vscode:prepublish`
- `pnpm exec vsce ls --no-dependencies`: files that would be packaged. New root files must be excluded in `.vscodeignore`

The tests of the extension are in `test/` (`node:test`): **`src/Tests` is the UI5 testing feature for users**, not tests of the extension. They run without VS Code: `test/support/vscode.ts` replaces the `vscode` module (real files, defaults of `package.json`) and `openWorkspace` creates a temporary workspace. Add or update tests with every fix or feature that can run there.

Before finishing a change, run type-check, lint, tests and webpack, and say what was not tested in a real VS Code (F5, "Run Extension").

## Architecture

- `src/extension.ts`: activation and commands. Settings and commands are declared in `package.json`
- `src/Project`: `Finder` discovers the projects (`manifest.json`), `Ui5Project` is a project, `BuildSteps/` the build pipeline
- `src/Builder/Watcher.ts`: the only workspace file watcher, dispatches the events to the projects
- `src/Server`: express server, live reload, proxies (`Proxy/`) and home page (`Index/`, whose UI5 app is in `static/index`)
- `src/Deployer`, `src/Importer`: SAP deploy (ADT for legacy systems, `ABAP_REPOSITORY_SRV` for SAP_UI >= 753) and BSP import
- `src/OData`: Gateway catalog, metadata and own TypeScript types generator
- `src/Tests`: headless runner over CDP, Testing panel, screenshots, local API and AI agents integration
- `src/Utils`: settings, log, network and SAP credentials

## Rules

- SAP requests go through `Fetch.request` (`src/Utils/Fetch.ts`), not undici or custom agents: VS Code replaces per-request agents, so certificates are handled per host there
- Never send credentials rejected with 401 again (`src/Utils/SapCredentials.ts`): it locks SAP users. Never send them to another host
- The servers listen on `127.0.0.1` unless `ui5-tools.server.allowRemoteAccess` is enabled: the OData proxy adds the user's SAP credentials
- UI5 1.71 is still supported: check that generated code and templates work there

## Dependencies

Versions are exact. Do not upgrade without checking the reason:

- `ui5-nwabap-deployer-core` stays at 1.0.23 (legacy SAP systems); 2.x is the separate alias `ui5-nwabap-deployer-core-v2`
- `@types/vscode` and `@types/node` follow `engines.vscode` (1.110, Node 22.22); runtime dependencies must support that Node
- Babel 8: breaks `babel-preset-transform-ui5` 7.x (`super` calls)
- TypeScript 7 and ts-loader 10: wait for typescript-eslint to support TypeScript 7

## Changes and releases

- Commits: `type(scope): description` in English
- User-visible changes go in `CHANGELOG.md`; new settings also in `README.md`
- Release: version in `package.json`, date in `CHANGELOG.md`, merge to `main`. Publishing a GitHub release runs `.github/workflows/publish.yml`, which runs the CI checks (`ci.yml`, also on every push) and publishes to both marketplaces: only when the user asks
