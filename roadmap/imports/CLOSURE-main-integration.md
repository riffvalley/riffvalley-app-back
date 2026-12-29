# Cierre V2 — integración en main y despliegue Heroku

**Rama:** `chore/imp-01-async-jobs` → `main` · **Fecha:** 2026-12-29

## 1. Estado de la integración

- Commits en la rama: `b57d64d` (IMP-01–IMP-03) + cierre V2 (IMP-04–IMP-09,
  HEROKU-01). La rama parte de `origin/main` conocido en local, sin
  divergencia (0 commits por detrás).
- Procedimiento AGENTS.md (rama → push → PR → `gh pr merge`): **bloqueado por
  autenticación** — `gh auth status` informa token inválido para `Tottibero`;
  re-autenticar con `gh auth login -h github.com` y continuar:
  `git push -u origin chore/imp-01-async-jobs`, abrir PR a `main`, esperar CI
  (`pnpm run verify`), `gh pr merge --merge`.
- No se hizo merge local ni push directo, siguiendo AGENTS.md ante el bloqueo.
- Cambio ajeno preservado sin commitear: `roadmap/integrations/README.md`
  (sección WordPress, fuera del alcance del importador).

## 2. Contenido integrado (IMP-01–IMP-09, HEROKU-01)

Motor AsyncJobs en PostgreSQL, persistencia `catalog_imports`/`rows` con
máquinas de estados, API V2 de preparación/validación, ejecución asíncrona con
idempotencia por receipts, reconciliación, geocodificación separada con caché,
procedencia `event_sources`, gestión avanzada (pausa/reanudación/cancelación/
reintentos/resolución/descarte auditados), métricas `GET /:id/metrics`, logs
correlacionados y ciclo de vida del dyno worker en Heroku. Detalle por fase en
`roadmap/async-jobs/IMP-0*.md`, `roadmap/imports/IMP-0*.md` y
`roadmap/imports/HEROKU-01-worker-lifecycle.md`.

## 3. Validación ejecutada en la rama

- `tsc --noEmit`, `nest build`, gates estructural/tipos/ESLint: 0 nuevos.
- Units focalizadas y suite completa: verde salvo 3 suites SSE editoriales
  preexistentes (502 del harness, ajenas) — ver §5.
- PostgreSQL: **no ejecutado** (sin servidor en el entorno; suites gated en
  skip formal). Migraciones `17984–17987` sin aplicar en ningún PostgreSQL.

## 4. Procedimiento de despliegue Heroku (pendiente de ejecutar)

1. **Variables** (`heroku config:set` o dashboard): `DB_*`, `JWT_SECRET`,
   `STAGE=prod`, `PORT`, `DISABLE_SCHEDULED_TASKS` (solo worker la fuerza por
   Procfile), `ASYNC_JOBS_WORKER_ENABLED=false` en web tras validar el dyno
   (dejar `true` al principio como fallback), `IMPORT_WORKER_HEROKU_ENABLED=true`,
   `IMPORT_WORKER_HEROKU_API_TOKEN=<token>`,
   `IMPORT_WORKER_HEROKU_APP=<app>`,
   `IMPORT_WORKER_PROCESS_TYPE=worker`,
   `IMPORT_WORKER_CHECK_INTERVAL_MS=60000`,
   `IMPORT_WORKER_HEROKU_REQUEST_TIMEOUT_MS=10000`,
   `IMPORT_WORKER_MAX_UPTIME_HOURS=12`. El script operativo usa en cambio
   `HEROKU_API_TOKEN` + `HEROKU_APP` (mismo valor, distinto nombre).
2. **Migraciones** en orden: `1798200000000` (async-jobs) →
   `1798300000000` (catalog-imports) → `1798400000000` (geo) →
   `1798500000000` (event-sources) → `1798600000000` (advanced management) →
   `1798700000000` (reconcile action). No destructivas; `down` revierte el
   CHECK restaurando el anterior (borrando antes filas `reconcile`).
3. **Worker**: el `Procfile` ya declara el proceso; escalar inicial
   `heroku ps:scale worker=0` (el scaler lo levanta bajo demanda; para la
   prueba funcional, `worker=1` manual también vale).
4. **Logs**: `heroku logs --tail --dyno worker` debe mostrar
   `Import worker context ready...` y `async_job_worker_claim` al procesar;
   en web, `catalog_import_start` e `import_worker_scaled_up/down`.
5. **Conectividad**: `HEROKU_API_TOKEN=... HEROKU_APP=... node
   scripts/heroku-worker-lifecycle.check.js auth` → `{ ok: true, email }`.
6. **Arranque/apagado**: `formation` (worker 0) → `up --confirm` →
   `verify-up` → `down --confirm` → `verify-down`.
7. **Funcional**: crear importación pequeña por API, validar, `start`,
   comprobar `GET /:id/metrics` (`created = total`, `rowsPerSecond`) y que el
   worker vuelve a 0 solo tras el tick.

No desplegar ni migrar producción en esta tarea: solo queda documentado.

## 5. Riesgos y validaciones pendientes

- Suites PG IMP-01–IMP-08, cargas 1k/5k/10k y migraciones reales: pendientes
  de entorno con PostgreSQL (CI o máquina con loopback).
- Prueba real contra Heroku API: pendiente (script listo, §4 pasos 5–6).
- Tras el merge: re-ejecutar typecheck/build/suite/gates sobre `main` y
  confirmar árbol limpio (salvo el README ajeno, pendiente de su propia rama).
