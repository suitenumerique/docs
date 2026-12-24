{{/*
Expand the name of the chart.
*/}}
{{- define "impress.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
We truncate at 63 chars because some Kubernetes name fields are limited to this (by the DNS naming spec).
If release name contains chart name it will be used as a full name.
*/}}
{{- define "impress.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Create chart name and version as used by the chart label.
*/}}
{{- define "impress.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
impress.labels
*/}}
{{- define "impress.labels" -}}
helm.sh/chart: {{ include "impress.chart" . }}
{{ include "impress.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
Selector labels
*/}}
{{- define "impress.selectorLabels" -}}
app.kubernetes.io/name: {{ include "impress.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
transform dictionary of environment variables
Usage : {{ include "impress.env.transformDict" .Values.envVars }}

Example:
envVars:
  # Using simple strings as env vars
  ENV_VAR_NAME: "envVar value"
  # Using a value from a configMap
  ENV_VAR_FROM_CM:
    configMapKeyRef:
      name: cm-name
      key: "key_in_cm"
  # Using a value from a secret
  ENV_VAR_FROM_SECRET:
    secretKeyRef:
      name: secret-name
      key: "key_in_secret"
*/}}
{{- define "impress.env.transformDict" -}}
{{- range $key, $value := . }}
- name: {{ $key | quote }}
{{- if $value | kindIs "map" }}
  valueFrom: {{ $value | toYaml | nindent 4 }}
{{- else }}
  value: {{ $value | quote }}
{{- end }}
{{- end }}
{{- end }}


{{/*
impress env vars
*/}}
{{- define "impress.common.env" -}}
{{- $topLevelScope := index . 0 -}}
{{- $workerScope := index . 1 -}}
{{- include "impress.env.transformDict" $workerScope.envVars -}}
{{- end }}

{{/*
impress backend django env vars - combines common backend.envVars with backend.django.envVars
*/}}
{{- define "impress.backend.django.env" -}}
{{- $topLevelScope := index . 0 -}}
{{- $workerScope := index . 1 -}}
{{- include "impress.env.transformDict" $workerScope.envVars -}}
{{- include "impress.env.transformDict" (($workerScope.django | default dict).envVars | default dict) -}}
{{- end }}

{{/*
impress celery env vars - combines common backend.envVars with the envVars of
one celery worker: backend.celery or one entry of backend.celeryWorkers

Requires array with top level scope, backend scope and the celery worker
*/}}
{{- define "impress.backend.celery.env" -}}
{{- $topLevelScope := index . 0 -}}
{{- $workerScope := index . 1 -}}
{{- $celeryWorker := index . 2 -}}
{{- include "impress.env.transformDict" $workerScope.envVars -}}
{{- include "impress.env.transformDict" ($celeryWorker.envVars | default dict) -}}
{{- end }}

{{/*
Common labels

Requires array with top level scope and component name
*/}}
{{- define "impress.common.labels" -}}
{{- $topLevelScope := index . 0 -}}
{{- $component := index . 1 -}}
{{- include "impress.labels" $topLevelScope }}
app.kubernetes.io/component: {{ $component }}
{{- end }}

{{/*
Common selector labels

Requires array with top level scope and component name
*/}}
{{- define "impress.common.selectorLabels" -}}
{{- $topLevelScope := index . 0 -}}
{{- $component := index . 1 -}}
{{- include "impress.selectorLabels" $topLevelScope }}
app.kubernetes.io/component: {{ $component }}
{{- end }}

{{- define "impress.probes.abstract" -}}
{{- if .exec -}}
exec:
{{- toYaml .exec | nindent 2 }}
{{- else if .tcpSocket -}}
tcpSocket:
{{- toYaml .tcpSocket | nindent 2 }}
{{- else -}}
httpGet:
  path: {{ .path }}
  port: {{ .targetPort }}
{{- end }}
initialDelaySeconds: {{ .initialDelaySeconds | eq nil | ternary 0 .initialDelaySeconds }}
timeoutSeconds: {{ .timeoutSeconds | eq nil | ternary 1 .timeoutSeconds }}
{{- if not (eq .periodSeconds nil) }}
periodSeconds: {{ .periodSeconds }}
{{- end }}
{{- if not (eq .failureThreshold nil) }}
failureThreshold: {{ .failureThreshold }}
{{- end }}
{{- end }}

{{/*
Full name for the backend

Requires top level scope
*/}}
{{- define "impress.backend.fullname" -}}
{{ include "impress.fullname" . }}-backend
{{- end }}

{{/*
Full name for the frontend

Requires top level scope
*/}}
{{- define "impress.frontend.fullname" -}}
{{ include "impress.fullname" . }}-frontend
{{- end }}

{{/*
Full name for the Posthog

Requires top level scope
*/}}
{{- define "impress.posthog.fullname" -}}
{{ include "impress.fullname" . }}-posthog
{{- end }}

{{/*
Full name for the yProvider

Requires top level scope
*/}}
{{- define "impress.yProvider.fullname" -}}
{{ include "impress.fullname" . }}-y-provider
{{- end }}

{{/*
Full name for the docSpec

Requires top level scope
*/}}
{{- define "impress.docSpec.fullname" -}}
{{ include "impress.fullname" . }}-docspec
{{- end }}

{{/*
Full name for the yhub collaboration server

Requires top level scope
*/}}
{{- define "impress.yhub.fullname" -}}
{{ include "impress.fullname" . }}-yhub
{{- end }}

{{/*
Full name for the yhub worker, when it is deployed apart from the server

Requires top level scope
*/}}
{{- define "impress.yhub.worker.fullname" -}}
{{ include "impress.yhub.fullname" . }}-worker
{{- end }}

{{/*
yhub worker env vars - combines common yhub.envVars with yhub.worker.envVars

Merged rather than appended: a variable the worker sets differently from the
server (YHUB_TASK_CONCURRENCY, typically) is meant to replace it, and emitting
both would leave the value to kubernetes' last-one-wins rule and show the
variable twice in the pod. deepCopy because merge writes into its first
argument, which is a live values map.
*/}}
{{- define "impress.yhub.worker.env" -}}
{{- $topLevelScope := index . 0 -}}
{{- $workerScope := index . 1 -}}
{{- $workerEnvVars := ($workerScope.worker | default dict).envVars | default dict -}}
{{- include "impress.env.transformDict" (merge (deepCopy $workerEnvVars) $workerScope.envVars) -}}
{{- end }}

{{/*
The role a yhub pod runs, as an environment variable. Only when the worker is
deployed apart: a single deployment runs both halves, which is what yhub does
when the variable is absent. Skipped when the deployment names the role itself,
in either env map — an explicit value wins, as everywhere else here.

Usage: {{ include "impress.yhub.roleEnv" (dict "root" $ "role" "server") }}
*/}}
{{- define "impress.yhub.roleEnv" -}}
{{- $root := .root -}}
{{- $named := merge (dict) (($root.Values.yhub.worker | default dict).envVars | default dict) ($root.Values.yhub.envVars | default dict) -}}
{{- if and $root.Values.yhub.worker.enabled (not (hasKey $named "YHUB_ROLE")) }}
- name: "YHUB_ROLE"
  value: {{ .role | quote }}
{{- end }}
{{- end }}

{{/*
JWT signing keys — the RSA keys the services sign the calls they make to each
other with. The jwt-keys job generates them once into a secret every service
mounts read-only, so no key is ever templated into a manifest, written in a
values file, or kept anywhere the services themselves can write.

Requires top level scope
*/}}
{{- define "impress.jwtKeys.secretName" -}}
{{- .Values.jwtKeys.existingSecret | default (printf "%s-jwt-keys" (include "impress.fullname" .)) -}}
{{- end }}

{{- define "impress.jwtKeys.serviceAccountName" -}}
{{- .Values.jwtKeys.job.serviceAccountName | default (printf "%s-jwt-keys" (include "impress.fullname" .)) -}}
{{- end }}

{{- define "impress.jwtKeys.backendPath" -}}
{{ .Values.jwtKeys.mountPath }}/{{ .Values.jwtKeys.backendKeyFilename }}
{{- end }}

{{- define "impress.jwtKeys.yhubPath" -}}
{{ .Values.jwtKeys.mountPath }}/{{ .Values.jwtKeys.yhubKeyFilename }}
{{- end }}

{{/*
The volume holding the keys. A pod referencing a secret that does not exist yet
stays in ContainerCreating and mounts it as soon as the job creates it, so
nothing else is needed to order the two.

Requires top level scope
*/}}
{{- define "impress.jwtKeys.volume" -}}
- name: jwt-keys
  secret:
    secretName: {{ include "impress.jwtKeys.secretName" . }}
    # read-only for everyone, as the files the job generates are
    defaultMode: 0444
{{- end }}

{{- define "impress.jwtKeys.volumeMount" -}}
- name: jwt-keys
  mountPath: {{ .Values.jwtKeys.mountPath }}
  readOnly: true
{{- end }}

{{/*
`*_FILE` environment variables pointing at the keys, added only when the
deployment did not set them by hand — configuring a key of your own stays
possible, and wins.

Requires top level scope
*/}}
{{- define "impress.jwtKeys.backendEnv" -}}
{{- if not (hasKey (.Values.backend.envVars | default dict) "JWT_PRIVATE_KEY_FILE") }}
- name: "JWT_PRIVATE_KEY_FILE"
  value: {{ include "impress.jwtKeys.backendPath" . | quote }}
{{- end }}
{{- end }}

{{- define "impress.jwtKeys.yhubEnv" -}}
{{- if not (hasKey (.Values.yhub.envVars | default dict) "YHUB_JWT_PRIVATE_KEY_FILE") }}
- name: "YHUB_JWT_PRIVATE_KEY_FILE"
  value: {{ include "impress.jwtKeys.yhubPath" . | quote }}
{{- end }}
{{- end }}


{{/*
Full name for the Celery Worker of backend.celery, and prefix of the name of
each worker of backend.celeryWorkers

Requires top level scope
*/}}


{{- define "impress.celery.worker.fullname" -}}
{{ include "impress.fullname" . }}-celery-worker
{{- end }}

{{/*
Usage : {{ include "impress.secret.dockerconfigjson.name" (dict "fullname" (include "impress.fullname" .) "imageCredentials" .Values.path.to.the.image1) }}
*/}}
{{- define "impress.secret.dockerconfigjson.name" }}
{{- if (default (dict) .imageCredentials).name }}{{ .imageCredentials.name }}{{ else }}{{ .fullname | trunc 63 | trimSuffix "-" }}-dockerconfig{{ end -}}
{{- end }}

{{/*
Usage : {{ include "impress.secret.dockerconfigjson" (dict "fullname" (include "impress.fullname" .) "imageCredentials" .Values.path.to.the.image1) }}
*/}}
{{- define "impress.secret.dockerconfigjson" }}
{{- if .imageCredentials -}}
apiVersion: v1
kind: Secret
metadata:
  name: {{ template "impress.secret.dockerconfigjson.name" (dict "fullname" .fullname "imageCredentials" .imageCredentials) }}
  annotations:
    "helm.sh/hook": pre-install,pre-upgrade
    "helm.sh/hook-weight": "-5"
    "helm.sh/hook-delete-policy": before-hook-creation
type: kubernetes.io/dockerconfigjson
data:
  .dockerconfigjson: {{ template "impress.secret.dockerconfigjson.data" .imageCredentials }}
{{- end -}}
{{- end }}

{{/*
Environment serving the prometheus metrics of a yhub pod on a port of its own.
The bearer token (PROMETHEUS_API_KEY) is not set here: it is a secret, given
through `yhub.envVars`, which the worker inherits.

Requires a dict with "root" (top level scope) and "path" (where to serve them)
*/}}
{{- define "impress.yhub.metrics.env" -}}
{{- if .root.Values.yhub.metrics.enabled }}
- name: PROMETHEUS_METRICS_ENABLED
  value: "true"
- name: PROMETHEUS_METRICS_PORT
  value: {{ .root.Values.yhub.metrics.port | quote }}
- name: PROMETHEUS_METRICS_PATH
  value: {{ .path | quote }}
{{- end }}
{{- end }}

{{/*
One exact path of the metrics ingress.

Requires a dict with "root", "path", "service" and "port"
*/}}
{{- define "impress.ingressMetrics.path" -}}
- path: {{ .path | quote }}
  {{- if semverCompare ">=1.18-0" .root.Capabilities.KubeVersion.GitVersion }}
  pathType: Exact
  {{- end }}
  backend:
    {{- if semverCompare ">=1.19-0" .root.Capabilities.KubeVersion.GitVersion }}
    service:
      name: {{ .service }}
      port:
        number: {{ .port }}
    {{- else }}
    serviceName: {{ .service }}
    servicePort: {{ .port }}
    {{- end }}
{{- end }}

{{/*
Every path of the metrics ingress: the backend, and the two halves of yhub when
their metrics are enabled. Distinct exact paths on one host, so that one ingress
and one address filter cover them all without rewriting anything — each service
is told to serve its metrics on the path it is published at.
*/}}
{{- define "impress.ingressMetrics.paths" -}}
{{ include "impress.ingressMetrics.path" (dict "root" . "path" .Values.ingressMetrics.path "service" (include "impress.backend.fullname" .) "port" .Values.backend.service.port) }}
{{- if and .Values.yhub.enabled .Values.yhub.metrics.enabled }}
{{ include "impress.ingressMetrics.path" (dict "root" . "path" .Values.yhub.metrics.path "service" (include "impress.yhub.fullname" .) "port" .Values.yhub.metrics.port) }}
{{- if .Values.yhub.worker.enabled }}
{{ include "impress.ingressMetrics.path" (dict "root" . "path" .Values.yhub.metrics.workerPath "service" (printf "%s-metrics" (include "impress.yhub.worker.fullname" .)) "port" .Values.yhub.metrics.port) }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Environment enabling the prometheus metrics of the backend on the django
container, and on it only: the celery worker serves no request, so its metrics
would never be read. A pod is only ever scraped over plain http — TLS ends at
the ingress, and a Prometheus of the cluster calls the pods themselves — so the
path is also taken out of the redirect to https. Each variable is skipped when
the deployment sets it by hand, in either env map — an explicit value wins, as
everywhere else here. The bearer token (PROMETHEUS_API_KEY) is not set here: it
is a secret, given through `backend.envVars`.

Requires top level scope
*/}}
{{- define "impress.backend.metrics.env" -}}
{{- if .Values.backend.metrics.enabled -}}
{{- $named := merge (dict) ((.Values.backend.django | default dict).envVars | default dict) (.Values.backend.envVars | default dict) -}}
{{- range $variable := list "PROMETHEUS_METRICS_ENABLED" "PROMETHEUS_METRICS_SSL_REDIRECT_EXEMPT" -}}
{{- if not (hasKey $named $variable) }}
- name: {{ $variable | quote }}
  value: "True"
{{- end }}
{{- end }}
{{- end }}
{{- end }}

{{/*
The Secret a monitor reads the bearer token of a scrape from: the one named in
`<component>.metrics.apiKeySecret`, or else the one PROMETHEUS_API_KEY is taken
from in the env of the scraped process. A token that comes from nowhere the
Prometheus Operator can read is refused at render time, rather than left to
fail at scrape time with a 401.

Requires a dict with "name" (of the monitor, for the message), "metrics" (the
`<component>.metrics` values) and "envVars" (the env map of the scraped process)
*/}}
{{- define "impress.metrics.apiKeySecret" -}}
{{- $ref := .metrics.apiKeySecret | default dict -}}
{{- if not $ref.name -}}
{{- $fromEnv := index (.envVars | default dict) "PROMETHEUS_API_KEY" -}}
{{- $ref = (kindIs "map" $fromEnv) | ternary $fromEnv dict -}}
{{- $ref = $ref.secretKeyRef | default dict -}}
{{- end -}}
{{- if not (and $ref.name $ref.key) -}}
{{- fail (printf "%s: a monitor scrapes with the bearer token of PROMETHEUS_API_KEY, which has to come from a Secret. Give it as a secretKeyRef in the envVars of the component, or name the Secret in its metrics.apiKeySecret" .name) -}}
{{- end -}}
name: {{ $ref.name | quote }}
key: {{ $ref.key | quote }}
{{- end }}

{{/*
The components whose metrics are enabled, as the monitors see them: one entry
per pod kind to scrape, with the labels selecting it (its Service and its pods
carry the same ones), the name of the port — the same on the Service and on the
container — and the path the process serves on.

Requires top level scope
*/}}
{{- define "impress.metrics.targets" -}}
{{- $targets := list -}}
{{- if .Values.backend.metrics.enabled -}}
{{- $envVars := merge (dict) ((.Values.backend.django | default dict).envVars | default dict) (.Values.backend.envVars | default dict) -}}
{{- $targets = append $targets (dict "name" (include "impress.backend.fullname" .) "component" "backend" "port" "http" "path" "/metrics" "metrics" .Values.backend.metrics "envVars" $envVars) -}}
{{- end -}}
{{- if and .Values.yhub.enabled .Values.yhub.metrics.enabled -}}
{{- $targets = append $targets (dict "name" (include "impress.yhub.fullname" .) "component" "yhub" "port" "metrics" "path" .Values.yhub.metrics.path "metrics" .Values.yhub.metrics "envVars" (.Values.yhub.envVars | default dict)) -}}
{{- if .Values.yhub.worker.enabled -}}
{{- $envVars := merge (dict) ((.Values.yhub.worker | default dict).envVars | default dict) (.Values.yhub.envVars | default dict) -}}
{{- $targets = append $targets (dict "name" (include "impress.yhub.worker.fullname" .) "component" "yhub-worker" "port" "metrics" "path" .Values.yhub.metrics.workerPath "metrics" .Values.yhub.metrics "envVars" $envVars) -}}
{{- end -}}
{{- end -}}
{{- toJson $targets -}}
{{- end }}

{{/*
Environment ConfigMaps and Secrets, the `envConfigMaps` and `envSecrets`
values: named groups of environment variables the chart either creates as a
ConfigMap or a Secret, or points at when `existingConfigMap` /
`existingSecret` names one the cluster provides already (managed outside the
release, or made by hand). The deployments read them through
`envFrom`, so their content stays out of the deployment manifests.

Each entry lists the `components` that consume it: backend, celery, frontend,
yProvider, yhub, yhubWorker, docSpec, or "*" for all of them. A ConfigMap
entry without the list reaches them all; a Secret entry must list them, so a
forgotten list cannot spread a secret to every workload. The celery worker
also takes what targets the backend, the yhub worker what targets yhub, and
the jobs what targets their server (backend: migrate, createsuperuser, job,
cronjobs; yhub: init-db), the same reach their own `envFrom` values have.
*/}}

{{/*
Is an entry consumed by one of these components?
Refuses an entry that is not a map, a components list that is not a list or
names a component that does not exist, and a Secret entry without components.
An entry that is null (dropped in a values override layer) matches nothing.

Usage: {{ if eq (include "impress.envConfig.consumedBy" (dict "entry" $entry "components" (list "backend") "name" "envSecrets.app")) "true" }}
*/}}
{{- define "impress.envConfig.consumedBy" -}}
{{- $known := list "backend" "celery" "frontend" "yProvider" "yhub" "yhubWorker" "docSpec" -}}
{{- $name := .name | default "entry" -}}
{{- $entry := .entry -}}
{{- $components := list -}}
{{- if $entry }}
{{- if not (kindIs "map" $entry) }}
{{- fail (printf "%s: an entry is a map of settings, or null to drop it" $name) }}
{{- end }}
{{- if hasKey $entry "components" }}
{{- if not (kindIs "slice" $entry.components) }}
{{- fail (printf "%s: components is a list of component names" $name) }}
{{- end }}
{{- end }}
{{- $components = $entry.components | default list }}
{{- if and (not $components) (hasPrefix "envSecrets." $name) }}
{{- fail (printf "%s: list the components that must receive this Secret, or the wildcard \"*\" for all of them; a Secret naming none would reach every workload" $name) }}
{{- end }}
{{- range $components }}
{{- if and (ne (printf "%v" .) "*") (not (has . $known)) }}
{{- fail (printf "%s: %q is not a component, pick among %s or \"*\"" $name (printf "%v" .) (join ", " $known)) }}
{{- end }}
{{- end }}
{{- end }}
{{- if not $entry -}}
{{- false -}}
{{- else if not $components -}}
{{- true -}}
{{- else if has "*" $components -}}
{{- true -}}
{{- else -}}
{{- $match := false -}}
{{- range $wanted := $.components -}}
{{- if has $wanted $components -}}
{{- $match = true -}}
{{- end -}}
{{- end -}}
{{- $match -}}
{{- end -}}
{{- end }}

{{/*
The name of the ConfigMap of an entry: the existing one when named, the
`<fullname>-env-<key>` the chart creates otherwise. The "-env-" segment keeps
generated names clear of the Secrets the chart creates itself (jwt-keys,
dockerconfig). The fullname is truncated first so the key always survives,
whatever the length of the fullname; the key itself is limited to 57
characters, below which two of them could share the whole name, and to the
characters a Kubernetes resource name may hold, so the API server cannot
refuse what the template happily rendered.

Usage: {{ include "impress.envConfigMap.name" (dict "root" $ "key" $key "entry" $entry) }}
*/}}
{{- define "impress.envConfigMap.name" -}}
{{- $existing := .entry.existingConfigMap | default "" -}}
{{- if $existing -}}
{{- $existing -}}
{{- else -}}
{{- $key := printf "%v" .key -}}
{{- if not (regexMatch "^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$" $key) -}}
{{- fail (printf "envConfigMaps.%s: entry names must be lower-case alphanumeric characters, '-' or '.', and start and end with a letter or digit" $key) -}}
{{- end -}}
{{- if gt (len $key) 57 -}}
{{- fail (printf "envConfigMaps.%s: entry names are limited to 57 characters, the Kubernetes resource names being limited to 63" $key) -}}
{{- end -}}
{{- $max := int (max 1 (sub 58 (len $key))) -}}
{{- printf "%s-env-%s" (include "impress.fullname" .root | trunc $max | trimSuffix "-") $key -}}
{{- end -}}
{{- end }}

{{/*
The name of the Secret of an entry, same rules as "impress.envConfigMap.name".

Usage: {{ include "impress.envSecret.name" (dict "root" $ "key" $key "entry" $entry) }}
*/}}
{{- define "impress.envSecret.name" -}}
{{- $existing := .entry.existingSecret | default "" -}}
{{- if $existing -}}
{{- $existing -}}
{{- else -}}
{{- $key := printf "%v" .key -}}
{{- if not (regexMatch "^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$" $key) -}}
{{- fail (printf "envSecrets.%s: entry names must be lower-case alphanumeric characters, '-' or '.', and start and end with a letter or digit" $key) -}}
{{- end -}}
{{- if gt (len $key) 57 -}}
{{- fail (printf "envSecrets.%s: entry names are limited to 57 characters, the Kubernetes resource names being limited to 63" $key) -}}
{{- end -}}
{{- $max := int (max 1 (sub 58 (len $key))) -}}
{{- printf "%s-env-%s" (include "impress.fullname" .root | trunc $max | trimSuffix "-") $key -}}
{{- end -}}
{{- end }}

{{/*
The envFrom of a component: the ConfigMaps and Secrets it consumes, then the
extra refs of its own `envFrom` values: the last one wins in kubernetes, so an
explicit ref overrides a generated one on a colliding key. Renders nothing when
there is no ref at all.

Usage: {{ include "impress.envConfig.envFrom" (dict "root" $ "components" (list "backend") "extra" $extraRefs) }}
*/}}
{{- define "impress.envConfig.envFrom" -}}
{{- $root := .root -}}
{{- $components := .components -}}
{{- $refs := list -}}
{{- range $key, $entry := ($root.Values.envConfigMaps | default dict) }}
{{- if eq (include "impress.envConfig.consumedBy" (dict "name" (printf "envConfigMaps.%s" $key) "entry" $entry "components" $components)) "true" }}
{{- $refs = append $refs (dict "configMapRef" (dict "name" (include "impress.envConfigMap.name" (dict "root" $root "key" $key "entry" $entry)))) }}
{{- end }}
{{- end }}
{{- range $key, $entry := ($root.Values.envSecrets | default dict) }}
{{- if eq (include "impress.envConfig.consumedBy" (dict "name" (printf "envSecrets.%s" $key) "entry" $entry "components" $components)) "true" }}
{{- $refs = append $refs (dict "secretRef" (dict "name" (include "impress.envSecret.name" (dict "root" $root "key" $key "entry" $entry)))) }}
{{- end }}
{{- end }}
{{- $refs = concat $refs (.extra | default list) -}}
{{- if $refs -}}
{{- toYaml $refs -}}
{{- end -}}
{{- end }}

{{/*
Checksum of the environment sources a component consumes, to put in the
`checksum/environment` annotation of the pods reading them: `envFrom` is read
once at container start, so without this an upgrade changing the `data` or
`stringData` of a chart-created ConfigMap or Secret would update the object
without rolling the pods, which would keep the old values. Renders nothing
when the component consumes nothing the chart creates: the content of an
`existingConfigMap`/`existingSecret` is invisible from here, restarting its
consumers on change is outside of the release.

Usage: {{ with (include "impress.envConfig.checksum" (dict "root" $ "components" (list "backend"))) }}
*/}}
{{- define "impress.envConfig.checksum" -}}
{{- $root := .root -}}
{{- $components := .components -}}
{{- $sources := dict -}}
{{- range $key, $entry := ($root.Values.envConfigMaps | default dict) }}
{{- if eq (include "impress.envConfig.consumedBy" (dict "name" (printf "envConfigMaps.%s" $key) "entry" $entry "components" $components)) "true" }}
{{- if not ($entry.existingConfigMap | default "") }}
{{- $_ := set $sources (printf "configMaps/%s" $key) (dict "data" ($entry.data | default dict)) -}}
{{- end }}
{{- end }}
{{- end }}
{{- range $key, $entry := ($root.Values.envSecrets | default dict) }}
{{- if eq (include "impress.envConfig.consumedBy" (dict "name" (printf "envSecrets.%s" $key) "entry" $entry "components" $components)) "true" }}
{{- if not ($entry.existingSecret | default "") }}
{{- $_ := set $sources (printf "secrets/%s" $key) (dict "data" ($entry.data | default dict) "stringData" ($entry.stringData | default dict)) -}}
{{- end }}
{{- end }}
{{- end }}
{{- if $sources -}}
{{- toYaml $sources | sha256sum -}}
{{- end -}}
{{- end }}

{{/*
One endpoint of a ServiceMonitor or a PodMonitor: the port and path of a target,
the scrape settings of the monitor and the bearer token of the component.

Requires a dict with "target" (an entry of impress.metrics.targets) and
"monitor" (the serviceMonitor or podMonitor values)
*/}}
{{- define "impress.metrics.endpoint" -}}
- port: {{ .target.port }}
  path: {{ .target.path | quote }}
  scheme: http
  {{- with .monitor.interval }}
  interval: {{ . }}
  {{- end }}
  {{- with .monitor.scrapeTimeout }}
  scrapeTimeout: {{ . }}
  {{- end }}
  honorLabels: {{ .monitor.honorLabels }}
  authorization:
    type: Bearer
    credentials:
      {{- include "impress.metrics.apiKeySecret" (dict "name" .target.name "metrics" .target.metrics "envVars" .target.envVars) | nindent 6 }}
  {{- with .monitor.relabelings }}
  relabelings:
    {{- toYaml . | nindent 4 }}
  {{- end }}
  {{- with .monitor.metricRelabelings }}
  metricRelabelings:
    {{- toYaml . | nindent 4 }}
  {{- end }}
{{- end }}
