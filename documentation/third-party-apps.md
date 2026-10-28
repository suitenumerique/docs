# Third-party applications

> **⚠️ Draft: the plugin system is experimental.** The extension points
> described here are a proposal under review. They can change, break or
> disappear in any release of Docs, with no deprecation period and no
> migration path. Do not build anything you cannot afford to rework or
> abandon. The risks:
>
> - **No stable API.** The `AppConfig` attributes (`api_permission_classes`,
>   `frame_ancestors_providers`), `User.grant_access`, `embed_session`, the
>   `docs.third_party_apps` entry point group may change at any time.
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
> - **It may not ship as it is.** The feature can be redesigned or dropped
>   before it reaches a release.
>
> Pin the version of Docs you build against, run your own end-to-end tests on
> every upgrade, and expect to rework your plugin.

Docs can install applications built on it, which live in repositories of
their own, without changing its code. This page describes the extension points Docs offers
them.

## Installing an application

An application is a Python package installed next to Docs, in its Python
environment. The package advertises each Django application it provides as an entry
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

The build configuration (`DJANGO_CONFIGURATION=Build`, used for
`compilemessages` and `collectstatic`) installs no third-party application.

For development only, when the application is mounted on the `PYTHONPATH`
instead of being installed as a package, the `THIRD_PARTY_APPS` environment
variable (comma-separated) overrides the list of applications to install.

## Backend hooks

| Hook | Use |
| --- | --- |
| the name of the application | Docs adds it to the `FEATURES` setting and returns it in its config endpoint (`/api/v1.0/config/`), so that the frontend knows the application is installed. Nothing to declare: the name is the value of its entry point. |
| `api_permission_classes` attribute of the `AppConfig` | Dotted paths to DRF permission classes the API viewsets check on top of their own. They can only refuse a request: an application confines some sessions with them. |
| `User.grant_access(document, role)` | Grants the user of a request a role on a document and its descendants, for that request only, without a document access: roles, abilities, readable documents and the document tree honour it, and `/api/v1.0/users/me/` returns it (`granted_access`). |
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
  `/api/v1.0/embedded/frame-ancestors/`, for the frontend
  server to ask. Without an
  embedded session, the origins are those of the providers the application
  declares in the `frame_ancestors_providers` attribute of its AppConfig.
