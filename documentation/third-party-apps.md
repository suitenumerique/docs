# Third-party applications

> **⚠️ Draft: the plugin system is experimental.** The extension points
> described here are a proposal under review. They can change, break or
> disappear in any release of Docs, with no deprecation period and no
> migration path. Do not build anything you cannot afford to rework or
> abandon. The risks:
>
> - **No stable API.** The SDK (`@docs/plugin-sdk`, `@docs/plugin-sdk/testing`),
>   `DocsPlugin`, the `AppConfig` attributes (`api_permission_classes`,
>   `frame_ancestors_providers`), `User.grant_access`, `embed_session`, the
>   `docs.third_party_apps` entry point group, the build arguments and the
>   format of the translation files may change at any time.
> - **Coupled to the dependencies of Docs.** A plugin shares one copy of
>   React, Next.js, `react-i18next`, `styled-components` and the La Suite UI
>   kit with Docs, at the versions Docs pins. Any upgrade of these in Docs
>   (a Next.js or BlockNote bump is enough) can break a plugin that builds
>   today.
> - **No isolation on the backend.** A plugin is Django code running in the
>   process of Docs, with its rights on the database. Nothing stops it from
>   importing internals of `core`, which change without notice and are not
>   part of any contract.
> - **Its data lives in the database of Docs.** The models and migrations of
>   a plugin share the schema and the migration history of Docs: a Docs
>   migration can conflict with them, and removing or renaming an application
>   leaves its tables behind.
> - **Security-sensitive parts can still change.** Embedding Docs in another
>   application (framing, partitioned cookies, hand-off codes), the access
>   granted for a request and the confinement of sessions are security
>   mechanisms still under review. They can be tightened, which can break a
>   plugin that relies on today's behavior.
> - **You maintain every build.** Docs builds its images only from published
>   packages, so each upgrade of Docs means rebuilding and retesting each
>   plugin. There is no compatibility matrix and no support commitment.
> - **It may not ship as it is.** The feature can be redesigned or dropped
>   before it reaches a release.
>
> Pin the version of Docs you build against, run your own end-to-end tests on
> every upgrade, and expect to rework your plugin.

Docs can install applications built on it, which live in repositories of
their own, without changing its code. This page describes the extension points Docs offers
them.

To write a plugin, follow the guide of the
[hello template](https://github.com/idiwo/docs-plugin-hello).

## Installing an application

An application is a Python package built into the backend image of Docs
with `DOCS_BACKEND_PLUGINS`, a build argument of the root `Dockerfile`: a
list of pip requirement specifiers, one per line and empty by default.
A single pinned version (`<name>==1.0.0`) needs no separator, and commas
within a requirement (`<name>[extra1,extra2]>=1,<2`) are preserved. Docs
installs them with `uv pip install` after `uv sync`, leaving its lock file
untouched.

A package that is not published can be given as a file: pass the folder that
holds it as the build context `plugins` (`docker build --build-context
plugins=<dir>`) and name the file `/plugins/<file>` in the list, next to
published packages. The context is empty when not given.

The package advertises each Django application it provides as an entry
point in the `docs.third_party_apps` group, with the application name as the
value (`[project.entry-points."docs.third_party_apps"]` in its
`pyproject.toml`). For each of them, at startup, Docs:

- adds it to `INSTALLED_APPS` (its models, migrations, admin and templates);
- calls the `configure(configuration)` function of its `conf` module, if it
  has one, with the Docs configuration class. It stays for what Django must
  know before it starts: the application's own settings (read from the
  environment), its middlewares and its throttle rates. The runtime hooks
  (`api_permission_classes`, `frame_ancestors_providers`) are declared in
  the AppConfig, not here;
- mounts its `urls` module, if it has one, under the API prefix, at
  `/api/v1.0/<app>/` (`/api/v1.0/my_app/` for `my_app`), with the name of the
  application as namespace. The API prefix is the only one the ingress
  routes to the backend, so an application needs no route of its own.

The image runs `collectstatic` with `DJANGO_CONFIGURATION=CollectStatic`,
which adds apps advertised by installed packages to `INSTALLED_APPS` so
Django can find their static assets. It does not call plugin `conf.configure()`
hooks. App imports and `AppConfig.ready()` must work without runtime
configuration. The `Build` configuration used for `compilemessages` omits
third-party apps.

For development only, when the application is mounted on the `PYTHONPATH`
instead of being installed as a package, the `THIRD_PARTY_APPS` environment
variable (comma-separated) overrides the list of applications to install.

## Backend hooks

| Hook | Use |
| --- | --- |
| the name of the application | Docs adds it to the `FEATURES` setting and returns it in its config endpoint (`/api/v1.0/config/`), so that the frontend knows the application is installed. Nothing to declare: the name is the value of its entry point. |
| `api_permission_classes` attribute of the `AppConfig` | Dotted paths to DRF permission classes the API viewsets check on top of their own. They can only refuse a request: an application confines some sessions with them. |
| `User.grant_access(document, role)` | Grants the user of a request a role on a document and its descendants, for that request only, without a document access: roles, abilities, readable documents and the document tree honour it. Version history still requires a stored access. The `/api/v1.0/users/me/` endpoint returns the grant (`granted_access`). The frontend then knows the session is confined to that document and shows it without the navigation of Docs, framed or not (in a new tab), since the abilities of the document do not tell a confined editor from any other. |
| `frame_ancestors_providers` attribute of the `AppConfig` | Dotted paths to functions returning the origins that may frame a page without an embedded session (see below). |

## Embedding Docs in another application

An application may show Docs pages in an iframe of its own pages. It logs
its user in, then marks the session as embedded with
`core.embedding.embed_session(session, origins)`, naming the origins allowed
to frame it. It may also pass `language` (one of Docs' language codes) so
that Docs shows its interface in that language without changing the language
of the user's profile. Docs then:

- sends the session and CSRF cookies of an embedded session with
  `SameSite=None; Secure; Partitioned`, the only cookies a browser keeps in
  the iframe of another site;
- lets only those origins frame its pages: the backend answers them at
  `/api/v1.0/embedded/frame-ancestors/`, which the frontend nginx asks for
  each page loaded in a frame (pages loaded top level get
  `frame-ancestors 'none'` without asking). Without an
  embedded session, the origins are those of the providers the application
  declares in the `frame_ancestors_providers` attribute of its AppConfig;
- offers a fallback for the browsers that drop the cookie in the iframe
  (Safari, for example). The application creates a single-use hand-off code
  with `core.embedding.create_handoff(user, session_data)` and sends the
  browser to
  the entry page, `/embedded/enter/#code=<code>&next=<page>`. In the iframe,
  the page checks the partitioned cookie (`/api/v1.0/embedded/cookie-probe/`)
  and opens `next`; when the cookie is dropped, it offers to open itself in a
  new tab, where it exchanges the code for a first-party session
  (`POST /api/v1.0/embedded/session/`) before opening `next`.

The hand-off opens a first-party session, which replaces the session the user
may have in Docs in that browser.

### Clickjacking protection

Another site may frame a page of Docs only when the backend names its origin
for the session of the request. For each page loaded in a frame, the frontend
nginx asks the backend and sends the answer as
`Content-Security-Policy: frame-ancestors`. The rest is closed:

- a page loaded top level (the browser says so with `Sec-Fetch-Dest: document`,
  which a page cannot forge) gets `frame-ancestors 'none'` without asking;
- the origins are those of the embedded session or, without one, those of the
  `frame_ancestors_providers`; when there are none, the answer is `'none'`;
- while the backend does not answer, a framed page gets a 500 and `'none'`:
  no site may frame it;
- the static files (`/_next/static/`), the 404 page and the pages that no
  application may embed keep `X-Frame-Options: DENY`;
- the session cookie of Docs is not sent in the frame of another site, unless
  the session is an embedded one (see above): a site that frames Docs without
  an embedded session shows the user logged out.

`X-Frame-Options: DENY` is also sent with the policy, for the browsers that do
not know `frame-ancestors` (Internet Explorer 11 and browsers before 2015).
They cannot tell which sites may frame a page, so they refuse every frame:
**embedding is not supported there**, and neither is it exposed to
clickjacking. The browsers that know `frame-ancestors` ignore
`X-Frame-Options` when both are present (Content Security Policy, level 2), so
DENY does not block the origins the backend allows. Check the browsers you
target (Safari in particular) when you set up an embedding: a browser that
applied both would refuse the frame.

The frontend nginx needs the environment variable `FRAME_ANCESTORS_URL`, the
URL of the endpoint of the backend: it does not start without it. It resolves
the host of the URL on each request, with the DNS servers of the container.
The Helm chart and the docker compose stack set it.

## Frontend plugins

An application may bring pages of its own to the frontend, as a frontend
plugin built into it: a package that declares its name in the `docsPlugin`
field of its `package.json` and default-exports a `DocsPlugin`
(`src/frontend/apps/impress/src/plugins/types.ts`):

```ts
import type { DocsPlugin } from '@docs/plugin-sdk';

const plugin: DocsPlugin = {
  pages: { picker: PickerPage },
};

export default plugin;
```

`DOCS_FRONTEND_PLUGINS` lists, comma-separated, the packages of the plugins to
build into the frontend (a build argument of the frontend image). Each entry
is an npm specifier — `name`, `name@1.2.0`, `@scope/name@^1` or
`@scope/name@<url>` — and every entry is installed with `yarn add` after the
workspace install. The registry uses the bare name, the version stripped. A package packed with
`npm pack` and not published is given the same way as for the backend: the
build context `plugins` holds the `.tgz` and the entry is
`@scope/name@/plugins/<file>.tgz`. Docs shows the page `<page>` of the plugin `<name>` at
`/apps/<name>/<page>/`, and loads the code of a plugin on its pages only. A
page 404s when the backend does not show the application, which it does by the
name of the plugin: the `docsPlugin.name` is the name of the Django
application (`my_app` for `/api/v1.0/my_app/`).

A plugin imports Docs only through `@docs/plugin-sdk`
(`src/frontend/apps/impress/src/plugins/sdk.ts`), the API Docs keeps for its
plugins: the calls to its API (`fetchAPI`, `APIError`, `baseApiUrl`,
`errorCauses`, `useAPIInfiniteQuery`, `APIList`), the config (`useConfig`), the
`Doc` type, and the embedding helpers (`isFramed`, `useFrameResize`). It
exports no component of Docs: a plugin builds its interface with the La Suite
UI kit (`@gouvfr-lasuite/ui-components`) and `styled-components`, which it
declares as peer dependencies. Its tests use `@docs/plugin-sdk/testing`.

Docs does not compile its plugins: a plugin package ships JavaScript, built
by the plugin from its TypeScript and JSX, as ES modules. It leaves
`@docs/plugin-sdk`, `react` (including `react/jsx-runtime`) and its peer
dependencies as imports rather than bundling them, so that the plugin shares
the instances Docs builds with, and the alias Docs gives `@docs/plugin-sdk`
resolves.

A plugin ships its translations as JSON files in a `locales/` folder of its
package, one per language: `locales/<language>.json`, whose keys are its
English strings and whose codes are those of Docs. Docs discovers the folders
at build time and loads only the file of the user's language, falling back to
the English keys when a language has no file. The plugin page's React
translation hooks use its own translation instance.
