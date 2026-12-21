# Public release security audit

## Scope and handling

The release uses a committed snapshot of the private development checkout. The manifest records 168 retained source paths, 176 excluded tracked paths and three new release documents. The 203 untracked paths and the unpublished edits to three tracked paths were outside the release. The frozen baseline and private development checkout were preserved.

The release excludes the academic submission documents, reports with enrollment identifiers, private research evidence, screenshots, local databases, environment settings, caches, build output and legacy serialized models. The public README replaces the private handoff links with portable instructions. The operating guide points to the public audit. The signup form uses a reserved example address. Valid test passwords are generated at run time in the affected test files. Intentional invalid inputs and fictitious example accounts remain in the tests.

The file scan checks for enrollment identifiers, names from the private records, non-example email addresses, personal local paths, private keys, access token patterns, credential URLs, and database or archive signatures. The manifest names the release files and records their hashes, except for its own checksum. Git starts from one parentless commit on main. The commit uses a GitHub no-reply identity and the tree is checked against the manifest. The original Git directory, refs and objects are excluded.

## Data, models and third-party materials

- The Taiwanese Bankruptcy Prediction CSV matches the payload of the retained official UCI archive. The UCI catalog states CC BY 4.0. The attribution and provenance files accompany the data. The original ZIP is excluded. [UCI dataset](https://archive.ics.uci.edu/dataset/572/taiwanese+bankruptcy+prediction)
- The demonstration data comes from the project’s synthetic generator. The two model families use saved project-generated native JSON artifacts. The research model and example records derive from the attributed UCI source. The tests check the demonstration dataset and model hashes, and both loaders and explainers were exercised.
- The dashboard JPEG matches the project’s original Blender render. Visual inspection shows a generic statement with blank amounts and a calculator. Its JFIF and Blender metadata were checked for personal information.
- The three Noto fonts and their license notices match the pinned Google Fonts files byte for byte. Their included SIL Open Font License notices stay with the fonts. The font identity tables identify the respective Noto families. [Font source and licenses](backend/assets/pdf-fonts/README.md)
- The Python and npm manifests declare externally installed dependencies. The audit checked installed direct Python package license metadata, npm lockfile license fields and the lockfile registry URLs. Dependency binaries, package caches and runtime fonts supplied by installed packages are excluded. No new license was assigned to project code.

## Verification

The isolated checkout used the existing matching Python dependencies and the exact frontend lockfile dependency tree. The backend non-training runner passed 124 tests. The frontend suite passed 28 tests. TypeScript and the production build passed with dependency-level directive warnings. The launcher scripts and browser test files passed syntax checks. FastAPI returned HTTP 200 for the application and both health endpoints. Both model and explainer pairs loaded. No model training ran. The five training-entry tests and the interactive browser suites were skipped. The checkout directory name in the README is required by the existing Future Insights database guard.

## Candidate update

The update starts from the public main snapshot `0b64bb6b1d4b869e2a12f06913374f6137422136`, preserving its model explorer and previous sanitizations. It incorporates fixes to financial analytics, authentication, navigation, accessibility, recommendations and report reconciliation. The new test fixture generates a password in memory. No new model or dataset files, binary assets, private documents or databases are included. The existing UCI attribution and font license materials remain with their unchanged assets.

The candidate was independently installed with Python 3.12 and Node 22, using the existing Python requirements and npm lockfile. All 129 non-training backend tests and 30 frontend tests passed. TypeScript and the production build passed. Both model/SHAP pairs loaded. Loopback HTTP and direct HTTPS application smoke tests passed, including origin rejection, Secure/HttpOnly cookies, signup, session access and logout. Five training entry tests were excluded. The GitHub Actions workflow passed actionlint 1.7.12 after moving the runner temporary directory setting to the backend test step. Hosted execution and public full-application hosting remain unverified. The candidate has no Git directory, private history, credentials, database files or runtime artifacts. Publication requires a separate review and authorization.
