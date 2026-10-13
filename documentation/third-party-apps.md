# Third-party applications

> **⚠️ Draft: the plugin system is experimental.** The extension points
> described here are a proposal under review. They can change, break or
> disappear in any release of Docs, with no deprecation period and no
> migration path. Do not build anything you cannot afford to rework or
> abandon. The risks:
>
> - **No stable API.** The `AppConfig` attributes (`api_permission_classes`), `User.grant_access` may change at any time.
> - **No isolation on the backend.** A plugin is Django code running in the
>   process of Docs, with its rights on the database. Nothing stops it from
>   importing internals of `core`, which change without notice and are not
>   part of any contract.
> - **Its data lives in the database of Docs.** The models and migrations of
>   a plugin share the schema and the migration history of Docs: a Docs
>   migration can conflict with them, and removing or renaming an application
>   leaves its tables behind.
> - **It may not ship as it is.** The feature can be redesigned or dropped
>   before it reaches a release.
>
> Pin the version of Docs you build against, run your own end-to-end tests on
> every upgrade, and expect to rework your plugin.

Docs can install applications built on it, which live in repositories of
their own, without changing its code. This page describes the extension points Docs offers
them.

## Backend hooks

| Hook | Use |
| --- | --- |
| `api_permission_classes` attribute of the `AppConfig` | Dotted paths to DRF permission classes the API viewsets check on top of their own. They can only refuse a request: an application confines some sessions with them. |
| `User.grant_access(document, role)` | Grants the user of a request a role on a document and its descendants, for that request only, without a document access: roles, abilities, readable documents and the document tree honour it, and `/api/v1.0/users/me/` returns it (`granted_access`). |
