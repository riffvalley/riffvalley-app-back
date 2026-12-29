# IMP-01 — Infraestructura genérica de trabajos asíncronos

Módulo compartido `src/async-jobs/` sobre PostgreSQL. Sin Redis, BullMQ ni dependencias nuevas. El primer consumidor previsto es el futuro importador de conciertos (ARC-01), pero el módulo no depende de Events, Catalog ni Authentication.

## Auditoría del sistema existente (password-reset)

El outbox de password-reset implementa el patrón completo en `src/identity/auth/password-reset/`:

- `password-reset.service.ts`: `claimPendingDeliveries` con CTE `candidates ... FOR UPDATE OF outbox SKIP LOCKED` + `UPDATE ... RETURNING`; `getClaimedDelivery` re-verifica `status='leased' AND locked_until=<valor> AND locked_by` antes del efecto; `retryPendingDelivery` reprograma con `available_at` o falla si `attempt_count >= maxAttempts`; `failExhaustedDeliveries`, `cleanupTerminalRequests` y transiciones condicionadas a la propiedad del lease.
- `password-reset-outbox.worker.ts`: `setInterval` con guarda `running`, mantenimiento cada 60 s, `processBatch` (cleanup, fail-exhausted, claim, deliver), backoff `min(max, base * 2^(attempt-1))`, validación estricta de configuración y opt-out con `AUTH_PASSWORD_RESET_WORKER_ENABLED=false`.
- Garantías reutilizadas: claim atómico, doble verificación antes del efecto externo, lease + heartbeat, reaper, reintentos con backoff y límite, terminales con retención y limpieza por lotes.
- No reutilizable tal cual: tablas y servicio están acoplados al dominio (request/token/SMTP); por eso IMP-01 generaliza el mecanismo sin tocar su código ni su comportamiento.

## Modelo de datos

Migración `1798200000000-CreateAsyncJobs` (no destructiva; `down` se niega si hay filas):

- `async_jobs`: `id`, `kind`, `status` (`queued|leased|succeeded|partially_succeeded|failed|cancelled`), `priority`, `payload jsonb`, `idempotency_key` (UNIQUE parcial, NULLs libres), `attempt_count`, `max_attempts`, `available_at`, `locked_until`, `locked_by`, `heartbeat_at`, `last_error`, `created_at/updated_at/finished_at`. Índice `(status, available_at, priority)` para el claim.
- `async_job_items`: igual estructura + `job_id FK CASCADE`, `input_index`, `UNIQUE(job_id, input_index)`, `UNIQUE` parcial por `idempotency_key`, índice `(job_id, status, available_at)`.

Entidades TypeORM espejo en `src/async-jobs/entities/`. El DDL real lo gobierna la migración (`synchronize: false`).

## Componentes

- `async-jobs.module.ts` + `async-jobs.service.ts` (raíz del módulo): registro, claim, heartbeat, complete, retry, finalize, reaper y limpieza. SQL parametrizado, como el outbox.
- `handlers/async-job-handler.ts`: contrato `AsyncJobHandler { kind, handleItem(ctx) }`, `AsyncJobItemContext` y `AsyncJobTerminalError` (falla sin reintentar). Todo lo demás que lance el handler se considera reintentable.
- `registry/async-job-handler-registry.service.ts`: registro de handlers por `kind`; duplicado lanza error.
- `workers/async-jobs.worker.ts`: polling con guarda `running`, mantenimiento, claim de jobs, claim de items por job, despacho al handler, `finalizeJob` por agregación (`succeeded` / `partially_succeeded` / `failed`), reintento con backoff y cancelación cooperativa implícita (el worker solo toma `pending`; una fila en curso termina su transacción).
- Configuración por `ASYNC_JOBS_WORKER_*` (ver `.env.template`), con los mismos valores y cotas del outbox.

## Garantías de concurrencia y recuperación

- Claim con `FOR UPDATE ... SKIP LOCKED`: dos workers nunca reciben la misma fila.
- Toda transición exige `status='leased' AND locked_until=<valor> AND locked_by=<worker>`; antes del efecto externo se re-lee la fila (`getClaimedJob` / `getClaimedItem`).
- Lease con heartbeat; si el worker muere, `requeueExpiredLeases` devuelve la fila a `queued` con backoff. `failExhausted` marca `failed` al agotar intentos. `cleanupTerminalJobs` purga terminales antiguos por lotes.
- Ejecución e idempotencia de negocio separadas: el registro es idempotente por `idempotency_key` (`ON CONFLICT DO NOTHING` + replay); la re-ejecución de un handler debe seguir siendo segura por diseño del handler (documentado en el contrato).
- `finalizeJob` solo agrega cuando no quedan items abiertos; si pierde el lease devuelve `null` y el reaper lo recuperará.

## Contrato para nuevos handlers

```ts
registry.register({
  kind: 'import-concerts',
  handleItem: async ({ jobPayload, itemPayload }) => { /* ... */ },
});
```

Lanza `AsyncJobTerminalError` para fallos no reintentables. Mantén el handler más corto que el lease o renueva con `heartbeatJob`; un handler que exceda el lease puede ejecutarse dos veces.

## Pruebas

- `__tests__/async-jobs.service.spec.ts`: backoff, sanitización, registro (orden de items, replay idempotente), claim con `SKIP LOCKED`, propiedad de lease, reintento/agotamiento, agregación de `finalizeJob`, reaper y limpieza.
- `__tests__/async-job-handler-registry.spec.ts`: registro, orden y duplicados; clasificación terminal/reintentable.
- `__tests__/async-jobs.worker.spec.ts`: flujo completo, backoff acotado (120 s en intento 3), terminal sin reintento, kind desconocido, lease perdido, no concurrencia y config inválida.
- `__tests__/async-jobs.postgres.integration.spec.ts`: ciclo real, replay, recuperación de lease expirado y agregado parcial. Omitida por defecto; requiere `ASYNC_JOBS_PG_INTEGRATION=1` con PostgreSQL local y `DB_NAME` empezando por `i1_11b_` (mismo aislamiento que la integración de password-reset).

## Decisiones y límites

- Postgres frente a Redis/BullMQ: cero servicios nuevos, transacciones JOIN al dominio y `SKIP LOCKED` suficiente al volumen actual.
- Sin extracción compartida con password-reset: su contrato no cambia; la generalización vive en paralelo hasta una fase posterior.
- No incluye `catalog_imports`, endpoints, ni cambios en password-reset, tal como exige la tarea.
