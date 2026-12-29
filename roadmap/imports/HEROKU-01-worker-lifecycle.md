# HEROKU-01 — Integración Heroku y ciclo de vida del worker

**Rama:** `chore/imp-01-async-jobs` · **Fecha:** 2026-12-29 · **Sin commits**

## 1. Diagnóstico previo

- `Procfile` solo declaraba `web: pnpm run start:prod`. **No existía proceso
  `worker`**: `AsyncJobsWorker` arranca por `onModuleInit` dentro del propio
  dyno web (activado por defecto con `ASYNC_JOBS_WORKER_ENABLED=true`).
- Precedente reutilizado: `InstagramTokenStorageService` ya llama a
  `https://api.heroku.com` con `fetch`, cabecera
  `Accept: application/vnd.heroku+json; version=3` y `Bearer`, con saneado de
  secretos en logs. HEROKU-01 sigue el mismo patrón, sin dependencias nuevas
  (el build `postbuild` lo confirma: `check-runtime-dependencies` en verde).
- PostgreSQL ya es la fuente de verdad del trabajo pendiente (jobs/items con
  `SKIP LOCKED`, leases y reaper de IMP-01/IMP-05); Heroku solo refleja esa
  realidad en la formación de dynos.

## 2. Arquitectura

```
start/retry/resume/prepareGeo (controller V2)
  → ImportWorkerScaler.ensureWorkerRunning(reason)   [best-effort, nunca lanza]
      → HerokuApiClient.getFormation / setFormationQuantity(worker, 1)
      → PostgreSQL sigue siendo la cola; el worker la consume al arrancar

ImportWorkerAutoscaler (tick en web, DYNO≠worker, configurable, mín. 10 s)
  → ImportWorkerScaler.maybeStopWhenIdle()
      → sin trabajo V2 pendiente → setFormationQuantity(worker, 0)
      → con trabajo → no toca nada (ni siquiera sobre `MAX_UPTIME_HOURS`)

Procfile:  web: pnpm run start:prod
           worker: DISABLE_SCHEDULED_TASKS=true node dist/worker/import-worker
```

- `src/worker/import-worker.ts` levanta el `AppModule` completo con
  `createApplicationContext` (precedente `src/standalone.ts`): así el worker
  dispone de todas las entidades (`autoLoadEntities`) y handlers registrados,
  sin servidor HTTP. No arranca `listen`; `enableShutdownHooks` + `onModuleDestroy`
  drenan el poll ante el SIGTERM de Heroku. `ASYNC_JOBS_WORKER_ENABLED` se
  fuerza a `true` salvo override explícito.
- Integración **específica de V2**: el scaler solo conoce los kinds
  `catalog-import` y `catalog-import-geo`; no es un controlador genérico de
  AsyncJobs. Los hooks viven en el controlador V2 (start, retry con job,
  resume, prepareGeo con job); las fases IMP no se modifican.
- Carrera apagado vs. nueva importación: el apagado solo ocurre sin trabajo
  pendiente; si una importación entra después, su propio hook vuelve a escalar
  a 1. Peor caso: un ciclo 0→1 innecesario, nunca pérdida de trabajo.

## 3. Proceso worker

- Entrypoint `src/worker/import-worker.ts` (carpeta propia: la raíz de `src/`
  es raíz del módulo `app` y el gate estructural no admite archivos nuevos
  allí — ver §8).
- El dyno worker ejecuta todos los workers in-process (V2 + password-reset);
  en web se recomienda `ASYNC_JOBS_WORKER_ENABLED=false` cuando el dyno
  dedicado esté validado, manteniendo el worker en web como fallback si la
  API de Heroku cae (las importaciones siguen funcionando, solo sin dyno
  dedicado).
- El autoscaler **no** corre en el dyno worker (`DYNO=worker.*` → skip con
  log), evitando llamadas duplicadas cuando haya varios dynos web.

## 4. API de Heroku utilizada

Cliente mínimo en `heroku-api-client.service.ts` (Platform API v3):

- `GET /apps/{app}/formation` → cantidades por tipo.
- `PATCH /apps/{app}/formation` con `{ updates: [{ type, quantity }] }`.
- `GET /apps/{app}/dynos` → antigüedad del dyno (alerta de uptime).
- Timeouts con `AbortSignal.timeout` (10 s por defecto), errores tipados
  (`disabled|auth|not-found|timeout|unreachable|http`) sin token en mensajes;
  `204`/cuerpos inválidos controlados. El token solo viaja en `Authorization`.

## 5. Arranque y apagado

- **Arranque**: `ensureWorkerRunning` comprueba la formación y solo escala si
  `quantity === 0`; llamadas concurrentes comparten una única promesa en
  vuelo. Nunca lanza: devuelve `started|already-running|disabled|degraded`.
- **Apagado**: `maybeStopWhenIdle` escala a 0 solo si no hay importaciones en
  `queued|running|cancelling` ni jobs/items V2 en `queued|leased`. Si la BD
  falla, se asume trabajo pendiente (fail-safe: no apagar). Devuelve
  `stopped|active|already-stopped|disabled|degraded`.
- **Costes**: apagado por inactividad en cada tick (60 s por defecto);
  `IMPORT_WORKER_MAX_UPTIME_HOURS` (12 h) no mata trabajo activo: si hay
  trabajo pendiente y se supera, registra `error` para investigación y mantiene
  el dyno. Toda la decisión se relee de PostgreSQL en cada tick: un reinicio
  del web simplemente reanuda el ciclo. Con la integración desactivada (defecto)
  el worker puede permanecer apagado días sin efecto.

## 6. Configuración (`.env.template`)

`IMPORT_WORKER_HEROKU_ENABLED=false` (defecto seguro),
`IMPORT_WORKER_HEROKU_API_TOKEN`, `IMPORT_WORKER_HEROKU_APP`,
`IMPORT_WORKER_PROCESS_TYPE=worker`, `IMPORT_WORKER_CHECK_INTERVAL_MS=60000`
(mín. 10000), `IMPORT_WORKER_HEROKU_REQUEST_TIMEOUT_MS=10000` (1–60 s),
`IMPORT_WORKER_MAX_UPTIME_HOURS=12`. Sin token/app el backend arranca normal:
el scaler responde `disabled` y el cliente rechaza con `disabled` sin llamar a
la red. No hay valores de producción inventados.

## 7. Pruebas

- Unitarias con Heroku mockeado (19 tests): `heroku-api-client.spec`
  (cabeceras versionadas, PATCH, mapeo auth/timeout/unreachable, rechazo de
  payloads inválidos, sin llamadas cuando está desactivado, token nunca en
  mensajes), `import-worker-scaler.spec` (arranque a 0, no-duplicación y
  promesa compartida en concurrencia, parada en inactividad, conservación con
  trabajo en imports/jobs/items, fail-safe ante caída de BD, degradación ante
  fallo de Heroku, `already-stopped` sin escrituras),
  `import-worker-autoscaler.spec` (skip en dyno worker, tick por intervalo y
  limpieza, tolerancia a fallos) + hooks en `catalog-imports-v2.controller.spec`
  (start/resume/retry/prepareGeo escalan; prepareGeo y retry sin job no llaman).
- Script operativo `scripts/heroku-worker-lifecycle.check.js` (con
  `heroku-worker-lifecycle.check.test.js`, `node --test` en verde): pasos
  `auth → formation → up → verify-up → down → verify-down` con salida JSON;
  `up`/`down` exigen `--confirm` explícito (sin él, dry-run con exit 2).
  Requiere `HEROKU_API_TOKEN` y `HEROKU_APP` en entorno.

## 8. Decisiones y alternativas

- Entrypoint a `AppModule` completo en vez de módulo mínimo: evita duplicar el
  registro de entidades/repositorios que el handler usa (`getRepository`);
  coste: el dyno carga todos los providers (aceptado en Basic, documentado).
- Hooks en controlador en vez de servicios: cero cambios en las fases IMP;
  contrapartida: quien use los servicios directamente no escala (documentado).
- `src/worker/` en vez de `src/import-worker.ts`: el gate estructural marca
  `module-root-file` nuevo en la raíz de `src/` (verificado: 1 new → 0 new
  tras mover); no se añadió excepción al baseline.
- Sin Redis/BullMQ: se reutiliza el polling PostgreSQL existente.

## 9. Riesgos y validación pendiente

- **No validado contra Heroku real**: sin red en este entorno; ejecutar el
  script §7 contra la app real (auth, formation, ciclo up/verify/down).
- Multi-dyno web: ticks duplicados → GETs duplicados y PATCH idempotentes;
  inofensivo pero observable en logs de Heroku.
- Si el web mantiene su worker activo y el dedicado también, ambos consumen de
  la misma cola (seguro por leases, pero doble cómputo hasta completar el
  rollout del §3).
- `PATCH` acepta 200/201/202 con cuerpo de formación; si Heroku cambiara el
  formato se mapea a `http` y el scaler degrada sin romper importaciones.
