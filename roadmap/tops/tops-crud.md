# Tops — Auditoría, persistencia y CRUD administrativo

**Estado TOP-B01: COMPLETADA.** Aprobada por producto el 2026-12-14.

**Estado TOP-B02: COMPLETADA.** Implementación, migración e integración PostgreSQL aislada aprobadas el 2026-12-14.

**Estado TOP-B03: COMPLETADA.** Aprobada funcionalmente al iniciar TOP-B04; la integración PostgreSQL pendiente se ejecutó y aprobó en TOP-B06.

**Estado TOP-B04: COMPLETADA.** Aprobada funcionalmente al iniciar TOP-B05; las verificaciones PostgreSQL de CRUD y ciclo de vida/concurrencia se ejecutaron y aprobaron en TOP-B06.

**Estado TOP-B05: COMPLETADA.** Aprobada funcionalmente por producto al iniciar TOP-B06 el 2026-12-14.

**Estado TOP-B06: COMPLETADA.** Aprobada funcionalmente y cierre del bloque backend aprobado por el usuario el 2026-12-14; los fallos E2E ajenos a Tops se reprodujeron en `origin/main` (`cbe200a`).

**Fecha de auditoría:** 2026-12-14

**Repositorio:** `riffvalley-app-back`

**Rama de trabajo:** `feat/tops-crud`, creada desde `origin/main` (`cbe200a`).

**Alcance inicial TOP-B01:** inspección estática del backend y documentación de planificación.
**Alcance TOP-B02:** entidad, módulo y migración aditiva; pruebas unitarias/de metadatos e integración PostgreSQL aislada si el entorno seguro está disponible. Sin ejecución de migraciones en bases compartidas, beta o producción.

## 1. Estado inicial del repositorio y rama

Al iniciar, el checkout estaba limpio en `feat/ver-versions-management` (`0d16568`), 14 commits por delante de `origin/main`; la rama local `main` estaba 15 commits por detrás. Esa rama preexistente se conservó intacta. La iniciativa se separó en `feat/tops-crud` desde `origin/main` (`cbe200a`), que es también el `HEAD` de la rama nueva. No se actualizaron referencias remotas.

## 2. Hallazgos de arquitectura

El backend es NestJS con TypeORM y PostgreSQL. `src/app.module.ts` compone los dominios y `src/main.ts` configura el prefijo `/api`, validación global con `whitelist`, `forbidNonWhitelisted` y `transform`, y CORS. El módulo Tops encaja como módulo editorial autónomo en `src/editorial/tops/`, agregado a `AppModule`; el catálogo se consume por entidades/repositorios TypeORM, sin que Tops necesite importar ni depender de `DiscModule`.

La estructura modular vigente permite controladores, módulo y servicio en la raíz; entidades, DTO y auxiliares en subcarpetas coherentes. Los specs deben vivir en `__tests__/`. No hace falta introducir capas DDD, repositorios genéricos ni una clase por endpoint. La responsabilidad inicial puede quedarse en un módulo Nest con un servicio de persistencia/consultas y controladores administrativos y público si la separación de acceso lo aconseja.

Referencias editoriales verificadas:

- `src/editorial/national-releases/`: entidad, módulo, controller, servicio, DTO, relación opcional con Disc, endpoints públicos/administrativos, validación de parámetros y tests de rutas en `__tests__/`.
- `src/editorial/articles/`: entidad Article, DTO, CRUD y controller protegido por `@Auth(ValidRoles.riffvalley)`.
- `src/editorial/contents/`: separación en servicios de consulta, creación y ciclo de vida; es una referencia de separación cuando aparezcan responsabilidades reales, no una arquitectura que deba replicarse por anticipado.

Las dependencias previstas son TypeORM (`Top`, `Disc`), `AuthorizationModule` para escrituras y el módulo R2 solo para la etapa de imágenes. No se identificó un componente de permisos granulares que Tops pueda consumir.

## 3. Auditoría del catálogo de discos

La entidad es `src/catalog/discs/entities/disc.entity.ts`. `Disc.id` es UUID y `Disc.image` contiene la imagen existente del disco. La portada del disco debe consultarse desde esa relación; no copiar `Disc.image` en la fila Top.

`NationalRelease` en `src/editorial/national-releases/entities/national-release.entity.ts` es un precedente directo: declara `discId` nullable UUID, `ManyToOne` a `Disc` y `JoinColumn`. Tops requiere una FK obligatoria y, por tanto, un `discId` no nulo. Se recomienda declarar la FK desde Tops, con relación unidireccional y `onDelete: 'NO ACTION'` explícito, sin añadir una colección inversa a `Disc`. Esto evita dependencia circular entre módulos y conserva la integridad histórica: no se puede borrar un disco vinculado mientras exista un Top.

La portada pública del disco se proyectará de `top.disc.image`; si el catálogo no contiene imagen, el valor de `discCoverUrl` será `null`. No se encontró una regla general de borrado uniforme para todas las relaciones editoriales: el precedente de NationalRelease usa `NO ACTION`, que es el comportamiento recomendado aquí.

## 4. Auditoría de permisos

El sistema inspeccionado en `src/identity/authorization/` implementa autenticación JWT y autorización por jerarquía de roles:

- `interfaces/valid-roles.ts` define `user`, `collaborator`, `riffvalley` y `superadmin` y la comparación de nivel.
- `decorators/auth.decorator.ts` aplica `AuthGuard()` y `UserRoleGuard`.
- `guards/user-role/user-role.guard.ts` resuelve la identidad activa y aplica el rol mínimo.
- `AuthorizationModule` exporta ese guard, la estrategia JWT y dependencias de usuarios.
- `User.role` está almacenado en `src/identity/auth/entities/user.entity.ts` como un único rol.

No se encontraron tablas de permisos, asignaciones individuales, decoradores de permiso ni un guard de permisos. Los controladores editoriales actuales suelen proteger operaciones con `@Auth(ValidRoles.riffvalley)`. TOP-B03 aplica ese mecanismo en todos los endpoints administrativos, sin crear roles. Esto permite el acceso a quienes ya cumplen el nivel mínimo por jerarquía (incluidos superadmins); no es posible asignar acceso granular por persona con el sistema actual. No se requiere migración ni seed de permisos.

**Decisión aprobada:** proteger la gestión futura de Tops con `@Auth(ValidRoles.riffvalley)`. No introducir permisos individuales ni roles nuevos. La autorización del backend se mantiene en su jerarquía existente.

## 5. Auditoría de almacenamiento de imágenes

El adaptador existente está en `src/integrations/cloudflare-r2-integration/`:

- `cloudflare-r2.service.ts` usa `@aws-sdk/client-s3`, el bucket existente `spammusic-app` y endpoint de Cloudflare R2. `uploadObject(key, buffer, contentType)` sube un objeto y devuelve su URL pública bajo el dominio `r2.dev` configurado.
- `cloudflare-r2-integration.module.ts` exporta el servicio. No aparece importado por módulos de la aplicación ni con consumidor productivo en el código inspeccionado; sus usos hallados están en pruebas. TOP-B04 podrá importarlo directamente sin crear bucket ni cliente adicional.
- No se encontraron operaciones de borrado, URL firmada ni lectura de objetos en el servicio. La URL pública se construye dentro del adaptador; el adaptador no expone una operación independiente para resolver una key guardada.

Las rutas de imagen observadas están en `src/editorial/playlists/spotify-playlists/genre-playlists.controller.ts` y `festival-playlists.controller.ts`. Usan `FileInterceptor`, límite de 256 KiB y filtro por `mimetype === 'image/jpeg'`; comprueban que el archivo exista antes de delegar. No se verifican dimensiones ni contenido binario real, y no se encontró una política común centralizada. Esos handlers suben imágenes a la API de Spotify, no a R2, por lo que sirven como ejemplo de recepción/validación multipart, no de ciclo de vida R2.

Decisión aprobada para las fases correspondientes: reutilizar `CloudflareR2IntegrationModule` y el bucket existente; `coverKey` guarda solo la key. No añadir presigned URLs mientras la carga pase por el backend. Las llamadas a la API pública desde WordPress serán server-to-server. El endpoint público futuro será `GET /api/tops/public?year=YYYY`, sin caché adicional en el backend.

**Decisiones ratificadas e implementadas en TOP-B04:** aceptar JPEG, PNG y WebP hasta 2 MiB; recomendar proporción 9:16 sin hacerla obligatoria; borrar objetos sustituidos y asociados a Tops eliminados; definir compensación y respuestas ante fallos PostgreSQL/R2. Sin cambios de esquema.

Hallazgo de la auditoría TOP-B01: en ese momento la subida y persistencia no eran atómicas y el adaptador no ofrecía borrado. TOP-B04 añade compensación y limpieza best-effort; los fallos posteriores a PostgreSQL pueden dejar objetos huérfanos identificables bajo el prefijo exclusivo de Tops.

## 6. Auditoría de API pública

`src/main.ts` prefija rutas con `/api`. No hay guard de autenticación global; los endpoints protegidos usan `@Auth`, de modo que un GET sin ese decorador es público. `NationalReleasesController` y su servicio muestran la separación entre listado público y administrativo; `findAllPublic` reduce el resultado a un DTO por proyección, en lugar de exponer la entidad y sus relaciones completas.

`ThrottlerModule` está configurado en `src/app.module.ts` a 300 solicitudes por minuto, pero no se encontró `APP_GUARD` global ni activación global en `main.ts`; las rutas aplican `ThrottlerGuard` explícitamente donde corresponde. No se encontró una estrategia común de caché HTTP para GET JSON; los encabezados `no-cache, no-transform` hallados pertenecen al transporte SSE. CORS usa allowlist de orígenes en `src/identity/auth/session-http/session-http-cors.ts`; WordPress server-to-server no depende de CORS del navegador. Si un navegador consume la API desde un origen nuevo, habría que decidir si ese origen debe añadirse.

Decisión inicial de TOP-B05, sustituida por la aclaración definitiva de publicación: un único endpoint público de lectura `GET /api/tops/public?year=YYYY`; WordPress lo consumirá server-to-server; no se añade caché en backend. El año se expresa como rango `[YYYY-01-01, (YYYY+1)-01-01)` y la ordenación es `date ASC, id ASC`.

El contrato público definitivo está documentado en la sección TOP-B05: añade `status` derivado por fecha, enmascara datos futuros y nunca expone `isPublished`, `discId`, key R2, timestamps ni relaciones completas.

No se recomienda introducir caché, Redis ni paginación para este contrato acotado sin medidas de carga. El límite/rate limit específico de esta ruta queda por decidir al implementarla: puede usar el guard existente si hay necesidad operativa; la configuración del módulo por sí sola no protege una ruta.

## 7. Propuesta de persistencia

Tabla propuesta: `tops`.

| Columna        | PostgreSQL                 | Nulable | Decisión                                                                     |
| -------------- | -------------------------- | ------: | ---------------------------------------------------------------------------- |
| `id`           | `uuid`                     |      No | PK, `uuid_generate_v4()` siguiendo TypeORM `PrimaryGeneratedColumn('uuid')`. |
| `title`        | `text`                     |      No | Texto libre, sin catálogo ni relación a redactores.                          |
| `discId`       | `uuid`                     |      No | FK a `disc(id)`, sin duplicar título ni portada del disco.                   |
| `articleUrl`   | `varchar(500)`             |      Sí | Longitud consistente con `Article.link`; validación de URL en DTO.           |
| `date`         | `date`                     |      No | Fecha del top; el año se deriva de este campo.                               |
| `instagramUrl` | `varchar(500)`             |      Sí | URL independiente y opcional; validación en DTO.                             |
| `coverKey`     | `varchar(1024)`            |      Sí | Key R2 del reel, nunca URL pública completa.                                 |
| `isPublished`  | `boolean`                  |      No | `DEFAULT false`; confirmación editorial interna, independiente del estado público. |
| `createdAt`    | `timestamp with time zone` |      No | `CreateDateColumn`, default de base de datos.                                |
| `updatedAt`    | `timestamp with time zone` |      No | `UpdateDateColumn`, default de base de datos.                                |

La PK crea su índice. No se añade ningún otro índice en TOP-B02. El candidato para la consulta pública anual se evaluará en TOP-B05 con consulta y datos representativos. No hay un filtro previsto por disco en el contrato público.

Restricciones: PK; `NOT NULL` en campos obligatorios; `DEFAULT false` para la confirmación interna; FK `discId → disc.id ON DELETE NO ACTION ON UPDATE NO ACTION`. No hay unicidad por año, disco, título ni redactores, porque no forma parte del modelo aprobado. No hay `sortOrder`, año derivado, ni copia de la imagen del disco. Una eliminación directa de Disc referenciado debe rechazarse por la FK; la baja de un Top no borra el disco ni implica por sí sola retirar su imagen R2.

La migración se añadirá bajo `src/migrations/` con timestamp TypeORM y método reversible `up/down`. `src/config/typeorm-options.ts` establece PostgreSQL, `autoLoadEntities`, `synchronize: false` y `migrationsRun: false`; la migración no se ejecuta automáticamente al arrancar. La entidad se incorpora mediante `TypeOrmModule.forFeature` del módulo y `AppModule`.

## 8. Convenciones de validación, errores y pruebas

`src/main.ts` impone la validación global; los DTO editoriales usan `class-validator` (por ejemplo `src/editorial/national-releases/dto/create-national-release-from-disc.dto.ts`). Se recomienda validar UUID, fecha ISO, booleanos, URLs opcionales y longitudes en DTO, usar `ParseUUIDPipe` en rutas con ID y rango numérico explícito para `year`. Seguir excepciones Nest existentes (`BadRequestException`, `NotFoundException`) para 400/404; no inventar un envelope paralelo.

Los patrones de pruebas están en `src/editorial/national-releases/__tests__/`, `src/editorial/contents/__tests__/` y `src/migrations/__tests__/`. TOP-B02 probó metadatos/relación, defaults, migración reversible y comportamiento FK con PostgreSQL aislado. TOP-B03 cubre DTOs, CRUD, autorización HTTP real y errores con dobles locales. TOP-B04 probó multipart, validaciones y ciclo R2 con mocks; no sube archivos a servicios reales. TOP-B05 cubre contrato HTTP, validación de año, enmascaramiento por fecha, independencia de `isPublished`, límites del año y orden estable. E2E PostgreSQL solo en esquema aislado, nunca contra una base real por defecto.

## 9. Contract finding — autorización de Tops

**Current behavior:** los endpoints editoriales de escritura usan autenticación JWT y un rol mínimo mediante `@Auth(ValidRoles.riffvalley)`; no hay permisos individuales en la base ni en los guards inspeccionados.

**Problem:** el producto puede pedir conceder la gestión de Tops a individuos concretos sin elevar su rol general, pero la autorización actual no expresa esa asignación.

**Impact:** backend-only para habilitar granularidad; la asignación administrativa de usuarios requeriría su propio diseño.

**Options:** reutilizar el rol mínimo existente; ampliar el sistema de autorización de forma transversal en una iniciativa separada; crear una excepción dentro de Tops (no recomendada porque duplica autorización).

**Recommendation:** reutilizar `@Auth(ValidRoles.riffvalley)` si el nivel jerárquico existente es suficiente. Si se exige granularidad individual, detener TOP-B03 y acordar una extensión transversal sin crear roles nuevos.

**Blocks the current task:** No; bloquea la elección de autorización granular en TOP-B03 solo si esa necesidad se confirma.

## 10. Riesgos y decisiones pendientes

1. **TOP-B04 — carga:** resuelto; JPEG/PNG/WebP, 2 MiB y 9:16 no obligatorio.
2. **TOP-B04 — ciclo de vida R2:** resuelto con compensación, cleanup best-effort y registro de huérfanos posibles.
3. **TOP-B04 — URL:** resuelto; se reutiliza el host público existente `r2.dev`, centralizado en el adaptador y sin exponer la key.
4. **TOP-B05 — índice:** consulta implementada sin índice adicional. Evaluación `(date,id)` con EXPLAIN ANALYZE en PostgreSQL aislado completada en TOP-B06; el beneficio local no justificó el índice.
5. **TOP-B05 — fechas con consultas SQL crudas:** PostgreSQL `DATE` consultado mediante `QueryRunner` llega como `Date` de JavaScript y refleja zona local al serializarse. El repositorio TypeORM hidrata la propiedad `date: string` como `YYYY-MM-DD`; las lecturas futuras deben conservar esa hidratación o formatear el valor SQL de forma explícita.

## 11. Roadmap de implementación

TOP-B01, TOP-B02, TOP-B03, TOP-B04, TOP-B05 y TOP-B06 están **COMPLETADAS**. La aprobación funcional de TOP-B06 acepta los fallos E2E preexistentes reproducidos en la base.

### TOP-B01 — Auditoría y planificación

- **Estado:** COMPLETADA (aprobada el 2026-12-14).
- **Alcance:** auditoría estática de arquitectura, catálogo, autorización, almacenamiento, API, persistencia y secuencia; documentar decisiones y pruebas previstas.
- **Criterios de aceptación:** evidencia basada en rutas existentes; alcance solo documental; roadmap con dependencias/estado; revisión explícita antes de iniciar TOP-B02.
- **Pruebas previstas:** ninguna para esta fase; no se ejecutan pruebas, migraciones ni consultas externas.
- **Dependencias:** ninguna.

### TOP-B02 — Entidad, migración y persistencia

- **Estado:** COMPLETADA (aprobada el 2026-12-14).
- **Alcance:** entidad `Top`, relación obligatoria a `Disc`, migración reversible, persistencia TypeORM y composición de módulo. Sin endpoints, usuarios, lógica S3 ni datos derivados.
- **Criterios de aceptación:** tabla y columnas según el modelo aprobado; `date` como fecha de calendario sin hora; `isPublished=false` por defecto como confirmación interna; relación unidireccional obligatoria y FK `NO ACTION`; sin cascadas, índices adicionales, `sortOrder`, año persistido, relación de usuario ni duplicación de `Disc.image`; rollback elimina solo la tabla nueva.
- **Pruebas previstas:** metadatos de entidad, composición Nest, definición de migración y prueba PostgreSQL aislada para inserción, defaults, fechas, FK, rollback y reaplicación.
- **Dependencias:** TOP-B01 aprobada.
- **Avance:** entidad `Top` y módulo registrados; migración `1797224206234-CreateTops` crea únicamente `tops`, sin índices adicionales; `AppModule` incluye `TopsModule`.
- **Verificación:** 4 pruebas focalizadas aprobadas; la suite PostgreSQL protegida por variable de entorno se omitió en la ejecución habitual y pasó por separado contra un contenedor PostgreSQL 17 efímero. Typecheck 0 errores. ESLint de archivos modificados sin diagnósticos. Type-safety: 0 nuevas (5 históricas). Gate estructural: 0 nuevas (9 históricas). `git diff --check` limpio.
- **Limitación del entorno:** el checkout usa Node `v26.13.0`, mientras el proyecto requiere Node `24.x`; los comandos de typecheck y gates avisaron de la diferencia, pero terminaron correctamente. La ejecución aislada PostgreSQL pasó.

### TOP-B03 — CRUD, validaciones y permisos

- **Estado:** COMPLETADA (aprobada funcionalmente al iniciar TOP-B04).
- **Alcance:** endpoints administrativos de crear, listar/leer, editar la confirmación interna `isPublished` y borrar; DTO, filtros mínimos y protección con `AuthorizationModule`.
- **Criterios de aceptación:** entradas validadas; URLs independientes y opcionales; título libre; fecha obligatoria; `isPublished` falso por defecto; acceso conforme a la jerarquía existente; respuestas 400/404 coherentes; ningún rol nuevo ni permisos paralelos.
- **Pruebas:** DTO y reglas de validación, servicio CRUD y rutas HTTP con JWT/guards reales; matriz completa de roles y errores 400/404/409. Pruebas focalizadas aprobadas.
- **Pendiente histórico:** la integración PostgreSQL específica de CRUD no se había ejecutado en esta fase por falta de URL local y acceso al socket Docker; quedó resuelta en TOP-B06 (ver resultados al final).
- **Dependencias:** TOP-B02. Si se requiere asignación individual de Tops, decisión de autorización transversal antes de implementar protección.

### TOP-B04 — Integración con S3 y ciclo de vida de imágenes

- **Estado:** COMPLETADA (aprobada funcionalmente al iniciar TOP-B05).
- **Alcance:** subida/reemplazo/eliminación de portada vertical del reel en el R2 existente; guardar solo `coverKey`; resolver URL pública sin duplicar configuración del host.
- **Criterios de aceptación:** reutiliza el módulo Cloudflare R2 y bucket actual; acepta JPEG/PNG/WebP hasta 2 MiB; comprueba firma binaria; genera keys backend únicas; define compensación y limpieza tras persistencia; protege concurrencia con actualizaciones condicionales; incluye URL pública derivada sin exponer la key.
- **Pruebas:** adaptador, validación de formatos, ciclo de vida, compensaciones, autorización HTTP y carreras con R2 simulado; sin conexión real a R2.
- **Dependencias:** TOP-B02 y TOP-B03 completadas.

### TOP-B05 — API pública de lectura

- **Estado:** COMPLETADA (aprobada funcionalmente al iniciar TOP-B06).
- **Alcance:** un único GET público `GET /api/tops/public?year=YYYY`, recuperando todos los tops del año y proyectando el contrato para los dos plugins.
- **Criterios de aceptación:** año obligatorio y validado; rango anual por límites de fecha; estado derivado solo de la fecha en `Europe/Madrid`; enmascaramiento de títulos y URLs futuras; respuesta (`id`, `title`, `date`, `status`, `discCoverUrl`, `articleUrl`, `instagramUrl`, `reelCoverUrl`); orden `date ASC, id ASC`; lista vacía si no hay resultados; sin caché/infraestructura adicional.
- **Pruebas:** DTO/query, servicio y HTTP; límites del año y filtros SQL, respuesta pública exacta, campos opcionales, ruta estática y acceso anónimo.
- **Dependencias:** TOP-B02 y resolución local de URLs de R2 disponible desde TOP-B04.

### TOP-B06 — Auditoría final, integración y preparación para frontend

- **Estado:** COMPLETADA (aprobada funcionalmente y cierre backend aprobado el 2026-12-14).
- **Alcance:** revisar consistencia del módulo, migración, permisos, S3, contrato público, documentación y pruebas aisladas; preparar notas de integración para frontend/WordPress sin modificar esos repositorios.
- **Criterios de aceptación:** calidad backend conforme a gates del repositorio; pruebas unitarias y de integración aislada aprobadas; migración revisada pero no aplicada a entornos; contrato público documentado; riesgos/dependencias externos señalados.
- **Pruebas ejecutadas:** `pnpm run verify`, suites focalizadas y suites PostgreSQL aisladas; E2E se intentó y falló por las dos condiciones externas registradas al final.
- **Integraciones obligatorias:** CRUD TOP-B03, ciclo R2/concurrencia TOP-B04 y EXPLAIN ANALYZE TOP-B05 quedaron ejecutados en PostgreSQL efímero; no se añade el índice candidato.
- **Dependencias:** TOP-B02, TOP-B03, TOP-B04 y TOP-B05.

### Posible subdivisión

No se introducen subdivisiones ni infraestructura adicional. TOP-B04 conserva la validación y el ciclo de vida en el módulo Tops y reutiliza el adaptador común R2.

## 12. Archivos creados y modificados

- Actualizado: `roadmap/tops/tops-crud.md` (decisiones aprobadas y estado de TOP-B01 a TOP-B04).
- TOP-B02: `src/editorial/tops/tops.module.ts`, `src/editorial/tops/entities/top.entity.ts`, pruebas de módulo y metadatos bajo `src/editorial/tops/**/__tests__/`, migración `src/migrations/1797224206234-CreateTops.ts` y pruebas de migración bajo `src/migrations/__tests__/`.
- `src/app.module.ts` registra `TopsModule`.

## 13. TOP-B03 — Contrato administrativo y decisiones

### Endpoints y respuestas

Todos los endpoints requieren `@Auth(ValidRoles.riffvalley)` y JWT válido. La jerarquía existente también permite `superadmin`.

| Método y ruta          | Respuesta de éxito | Comportamiento                                                   |
| ---------------------- | -----------------: | ---------------------------------------------------------------- | -------------------------------------- |
| `GET /api/tops`        |       200, arreglo | Incluye todos los registros; filtros opcionales `year` (edición), `isPublished=true | false`, `q`; orden `date ASC, id ASC`. |
| `GET /api/tops/:id`    |        200, objeto | UUID con `ParseUUIDPipe`; 404 si no existe.                      |
| `POST /api/tops`       |        201, objeto | Requiere `title`, `discId`, `editionYear` y `date`; crea siempre con `isPublished: false`. |
| `PATCH /api/tops/:id`  |        200, objeto | Cambia campos enviados, incluida la confirmación interna `isPublished`; 404 si no existe. |
| `DELETE /api/tops/:id` |    204, sin cuerpo | 404 si no existe; elimina el registro y solicita limpieza de su portada en R2. |

El objeto administrativo contiene `id`, `title`, `date` (`YYYY-MM-DD`), `editionYear`, `status` (derivado de la fecha editorial), `discId`, `disc` (`id`, `name`, `artistName`, `image`), `articleUrl`, `instagramUrl`, `isPublished` (confirmación editorial interna), `createdAt` y `updatedAt`. No contiene `coverKey`, relaciones completas del catálogo ni datos internos del disco/artista. `disc.image` es la portada del disco existente y puede ser `null`.

### DTO y validación

- Creación exige `title` no vacío tras trim, `discId` UUID, `editionYear` entero entre 2020 y el año actual de Madrid, y `date` calendario estricto `YYYY-MM-DD`; la existencia del disco se comprueba en el servicio. No se convierte la fecha a timestamp ni se deriva el año de edición de ella.
- `articleUrl` e `instagramUrl` son independientes, opcionales, admiten `null` y se normalizan con trim; cadena vacía o espacios se convierten en `null`.
- El artículo debe ser URL absoluta HTTP/HTTPS con host `riffvalley.es` o subdominio. Instagram requiere URL absoluta HTTP/HTTPS con host `instagram.com` o subdominio. No se consulta ni recupera el recurso externo.
- Enlaces de más de 500 caracteres se rechazan. El DTO global usa whitelist estricta: campos desconocidos, incluido `coverKey`, `id` y timestamps, producen 400.
- PATCH valida las propiedades presentes. La omisión conserva el valor actual; `editionYear` puede cambiarse explícitamente; los enlaces permiten `null` para borrarlos; `title`, `discId`, `editionYear` y `date` no admiten `null`; `isPublished` requiere booleano real, sin conversión de texto.
- El cambio de confirmación interna no exige artículo ni enlace de Instagram y no modifica la publicación pública automática.

### Consultas, borrado y arquitectura

El filtro `year` compara el entero `editionYear`. `isPublished` solo acepta literales `true` y `false`; `q` busca en título con `ILIKE`. No se añade paginación: el volumen de Tops previsto no demuestra necesidad y el contrato permanece simple. La consulta usa joins y selección explícita de disco y artista, evitando las colecciones eager de `Disc` y evitando N+1.

En TOP-B03 el borrado físico de un Top con coverKey no nulo devolvía 409 como salvaguarda temporal. TOP-B04 sustituye esa protección por eliminación condicional del registro y limpieza posterior de R2. La historia de contratos de TOP-B03 se conserva en esta sección; el ciclo nuevo se documenta más abajo.

Se mantienen Controller, DTO, servicio y repositorios TypeORM existentes. `TopsModule` importa `AuthorizationModule` y registra `Top`/`Disc`; no se añaden repositorios genéricos, dependencias ni endpoint público.

### Pruebas y verificaciones TOP-B03

- Jest focalizado: validación DTO, CRUD del servicio, matriz HTTP para las cinco rutas y pruebas de entidad/módulo/migración de TOP-B02. Resultado: 34 tests aprobados.
- La prueba HTTP inicia Nest en `127.0.0.1` y usa JWT, `JwtStrategy` y `UserRoleGuard` reales: sin token 401; `user` y `collaborator` 403; `riffvalley` y `superadmin` pasan las cinco rutas.
- Typecheck: 0 errores. ESLint sin autocorrección sobre todos los archivos TypeScript nuevos/modificados: sin diagnósticos. Type-safety: 5 hallazgos históricos, 0 nuevos. Gate estructural: 9 hallazgos históricos, 0 nuevos. `git diff --check`: limpio.
- Node usado en TOP-B03: `v24.22.1`, conforme al requisito. `corepack pnpm` usó `11.28.7`. El `node` global del entorno sigue apuntando a `v26.13.0`, por eso los comandos se invocaron con PATH explícito a Node 24. No se ejecutó una integración PostgreSQL específica de CRUD: `TOPS_B02_PG_INTEGRATION_TEST_URL` no está configurada para la sesión y el usuario actual del proceso no tiene acceso al socket Docker. La integración PostgreSQL aislada de TOP-B02 ya aprobada cubre migración, persistencia de fecha y FK; TOP-B03 verifica operaciones y consultas con repositorios TypeORM simulados.
- No se ejecutó una base compartida ni servicio externo. TOP-B04 reemplazó la protección temporal de `coverKey` por limpieza del ciclo de vida R2.

### Archivos TOP-B03

- Modificados: `src/editorial/tops/tops.module.ts`; `roadmap/tops/tops-crud.md`.
- Nuevos: `src/editorial/tops/tops.controller.ts`, `tops.service.ts`; DTO `create-top.dto.ts`, `update-top.dto.ts`, `find-tops-query.dto.ts`; validadores `is-calendar-date.ts`, `top-url.validators.ts`; pruebas `dto/__tests__/top-dtos.spec.ts`, `__tests__/tops.service.spec.ts` y `__tests__/tops.authorization.http.spec.ts`.
- Se conserva la integración de `TopsModule` en `src/app.module.ts` y todos los archivos de TOP-B01/TOP-B02.

## 14. TOP-B04 — Integración R2 y ciclo de vida

### Decisiones y contrato R2

- Se reutilizan bucket, cliente S3 y endpoint existentes de CloudflareR2IntegrationModule. uploadObject(key, body, contentType) mantiene su contrato histórico y devuelve la URL pública; se añaden deleteObject(key) y resolvePublicUrl(key).
- La construcción pública está centralizada en el adaptador. Codifica cada segmento del key con encodeURIComponent y mantiene los separadores /; espacios, # y ? no alteran la ruta ni los parámetros. DeleteObject de S3/R2 es idempotente para un objeto inexistente.
- El backend acepta image/jpeg, image/png y image/webp, con máximo de 2 MiB. Comprueba MIME declarado y firmas JPEG/PNG/WebP; no decodifica ni valida la estructura completa del archivo. SVG, GIF, vídeo y otros MIME se rechazan.
- Se recomienda relación 9:16 al futuro frontend, pero no se valida en backend. No hay resize, compresión, thumbnails ni procesamiento de vídeo. Sin dependencias nuevas.
- Key: tops/reels/{topId}/{uuid}.{jpg|png|webp}; UUID y extensión proceden del backend/formato validado. Nombre original y título no intervienen. PostgreSQL conserva únicamente coverKey.

### Endpoints e imagen en la proyección

| Método y ruta              |         Respuesta de éxito | Resultado                                             |
| -------------------------- | -------------------------: | ----------------------------------------------------- |
| PUT /api/tops/:id/cover    | 200, objeto administrativo | Multipart field file; sube o sustituye.               |
| DELETE /api/tops/:id/cover | 200, objeto administrativo | Retira portada; idempotente si ya era nula.           |
| DELETE /api/tops/:id       |            204, sin cuerpo | Elimina el Top y luego limpia su objeto, si lo tenía. |

Los dos endpoints nuevos usan @Auth(ValidRoles.riffvalley) y ParseUUIDPipe. El objeto administrativo de listado, detalle y mutaciones añade reelCoverUrl (URL pública o null); nunca serializa coverKey. La URL es síncrona y derivada localmente, sin petición por Top a R2.

### Orden, compensación y respuesta ante fallos

- **Subida inicial:** valida el archivo y existencia del Top antes de R2; sube key nueva; actualiza PostgreSQL con compare-and-swap. Si la subida falla, la fila no cambia. Si falla la escritura, intenta compensar borrando la nueva key solo si ya no está referenciada; propaga el error original.
- **Sustitución:** carga la key nueva antes de cambiar PostgreSQL; solo tras persistir la nueva referencia considera retirar la anterior. Fallo de escritura conserva la anterior y compensa la nueva. Fallo al limpiar la anterior se registra y la API devuelve 200 con la referencia nueva, válida.
- **Retirada:** quita primero coverKey en PostgreSQL; después comprueba que la key no tenga referencias y solicita su borrado. Fallo de limpieza se registra; no se restaura la referencia y la API devuelve 200 con reelCoverUrl: null.
- **Borrado de Top:** elimina PostgreSQL usando la key leída como condición; después limpia la portada si existe. Si la eliminación SQL falla, no se llama a R2. Si falla R2 tras el borrado, se registra el objeto pendiente y se conserva la respuesta 204, porque el Top ya fue eliminado.
- Las operaciones SQL son statements breves y condicionales; no hay transacción abierta durante red. Un cleanup consulta primero si cualquier Top aún referencia la key y no la borra si encuentra una referencia.

### Concurrencia y observabilidad

La sustitución usa una actualización condicional por id y coverKey leído (incluye IS NULL). La retirada usa el mismo compare-and-swap y el borrado del Top condiciona por la key observada. Si la fila cambia, se vuelve a leer y se intenta hasta cinco veces; el conflicto persistente devuelve 409 y queda en el log. El CRUD de metadatos actualiza únicamente sus columnas y nunca sobrescribe coverKey.

Estas reglas serializan reemplazos, retirada y borrado concurrentes por la fila de Top sin bloqueos distribuidos. Las keys nuevas son únicas y ninguna ruta puede volver a asociar una key antigua. La comprobación de referencia antes de borrar evita retirar una key todavía usada.

El servicio registra fallos de subida, escritura posterior a subida, compensación, cleanup y conflictos con topId/key/etapa; no registra credenciales ni bytes del archivo. No hay tabla de huérfanos ni reintentos persistentes. Para limpieza manual, listar objetos bajo tops/reels/, comparar keys contra los valores no nulos de tops.coverKey en PostgreSQL y retirar únicamente las keys sin referencia; conservar logs de los fallos que motivaron la revisión.

### Pruebas y estado de verificación

- Jest con R2 simulado cubre el adaptador/contrato anterior, URL escapada, MIME y firmas, JPEG/PNG/WebP, tamaño/archivo vacío, key segura, upload/replace, fallos y compensaciones, retirada/borrado y carreras de reemplazo, retirada y borrado del Top.
- HTTP verifica la matriz de roles sobre los siete endpoints administrativos y el multipart file; ninguna prueba se conecta al bucket real.
- Verificación focalizada TOP-B02/B03/B04 y adaptador: 10 suites aprobadas, 63 tests aprobados; una suite PostgreSQL protegida quedó omitida y un test omitido por falta de TOPS_B02_PG_INTEGRATION_TEST_URL.
- Pendientes históricos de CRUD y operaciones condicionales R2 resueltos en TOP-B06 contra PostgreSQL aislado; ver el registro final.
- Node 24.22.1 y pnpm 11.28.7. Typecheck: 0 errores. ESLint de solo lectura: sin diagnósticos. Type-safety: 5 históricos, 0 nuevos. Estructura: 9 históricos, 0 nuevos. git diff --check: limpio.

### Archivos TOP-B04

- Modificados: servicio/adaptador R2 y sus tests; controller, servicio y módulo Tops; pruebas de módulo, autorización y CRUD; roadmap.
- Nuevos: helper de validación y generación de keys; specs del helper y del ciclo de vida/compensaciones/concurrencia.
- Sin cambios en migraciones, esquema, bucket, permisos del bucket ni dependencias.

## 15. TOP-B05 — API pública anual y publicación automática

### Endpoint y validación

Se implementa un único GET anónimo: `GET /api/tops/public?year=YYYY`. Responde 200 con un arreglo JSON; año sin resultados produce `[]`. No hay rutas públicas de escritura, paginación ni parámetros para plugins. La ruta recupera todos los tops del año solicitado, sin filtrar por `isPublished`.

El DTO transforma únicamente una cadena de cuatro dígitos en año numérico y la valida entre 2020 y el año actual de Madrid. Se rechazan año ausente, vacío, corto/largo, decimal, negativo, fecha completa, no numérico, array y rango fuera del límite. El ValidationPipe global con whitelist estricta rechaza propiedades desconocidas.

La ruta GET /public se registra antes de GET /:id; la prueba HTTP confirma que no se interpreta como UUID ni requiere autenticación. Los endpoints administrativos conservan sus decoradores y roles.

### Consulta y contrato

La consulta selecciona Top.id/title/date/editionYear/articleUrl/instagramUrl/coverKey y Disc.id/image. Filtra por `editionYear = year` y ordena por `date ASC, id ASC`. Disc se carga con un único join; R2 resuelve cada URL de forma síncrona desde la key y no realiza llamadas de red. TypeORM conserva `date` como string `YYYY-MM-DD`.

`date` determina la publicación automática; `isPublished` conserva su valor persistido y es una confirmación editorial interna gestionada desde el CRUD. No condiciona la visibilidad pública. Para cada petición, el servicio calcula el día actual de calendario en `Europe/Madrid` y deriva `status` exclusivamente de `date`, sin persistirlo: una fecha posterior al día local equivale a `scheduled`; una fecha igual o anterior equivale a `published`. La publicación se hace efectiva desde las 00:00 de la fecha indicada en Madrid. Las fechas persistidas se comparan como strings de calendario; no se convierten a timestamps ni dependen de la zona horaria del proceso o PostgreSQL. Las cuatro combinaciones de fecha futura/alcanzada e `isPublished` true/false mantienen visibilidad y estado idénticos según la fecha.

El DTO público contiene `id`, `title`, `date`, `editionYear`, `status`, `discCoverUrl`, `articleUrl`, `instagramUrl` y `reelCoverUrl`. Para un top programado, `id`, `date`, `editionYear` y `status: scheduled` se conservan; `title` y todas las URLs son `null`, de modo que no se filtran disco, artista, redactor, enlaces ni portadas antes del lanzamiento. Para uno publicado se devuelven sus datos y los opcionales ausentes como `null`. El mapper no serializa entidades completas ni `coverKey`, `discId`, `isPublished` o timestamps. La consulta no exige enlaces ni portadas. Las respuestas administrativas mantienen `isPublished` y añaden el mismo `status` derivado exclusivamente de `date`; la confirmación interna y el calendario son indicadores independientes.

El día editorial se obtiene una vez al inicio de cada consulta mediante `Intl.DateTimeFormat` con la zona IANA `Europe/Madrid`. El reloj del proceso solo se usa como instante actual para calcular ese día; no se escribe el cambio de estado en PostgreSQL. Leer el endpoint después de la medianoche local devuelve automáticamente el estado actualizado. La actualización o deshabilitación desde el CRUD sigue usando sus campos persistidos y afecta inmediatamente a consultas posteriores.

Ejemplo de respuesta:

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000001",
    "title": null,
    "date": "2026-03-14",
    "status": "scheduled",
    "discCoverUrl": null,
    "articleUrl": null,
    "instagramUrl": null,
    "reelCoverUrl": null
  },
  {
    "id": "00000000-0000-4000-8000-000000000002",
    "title": "Top de marzo",
    "date": "2026-03-15",
    "status": "published",
    "discCoverUrl": "https://cdn.example/discs/album.jpg",
    "articleUrl": "https://riffvalley.es/articulo",
    "instagramUrl": "https://www.instagram.com/reel/example",
    "reelCoverUrl": "https://cdn.example/tops/reels/cover.webp"
  }
]
```

Ambos plugins WordPress consumirán este endpoint. Los programados podrán representarse con una interrogación y la fecha prevista, sin enlaces clicables; los publicados mostrarán las portadas y enlaces disponibles. La caché futura en WordPress debe contemplar el cambio del día editorial y no retrasar la revelación tras medianoche en Madrid. Esta publicación automática solo revela el registro en los plugins; no publica artículos ni reels en sus plataformas mediante sus APIs. TOP-F deberá representar por separado la confirmación interna `isPublished` y el estado temporal `status` (Programado/Publicado); no debe interpretar `isPublished` como visibilidad pública.

### Seguridad, rate limiting e índice

La consulta pública filtra solo por límites del año; no usa `isPublished` ni acepta filtros de visibilidad. La ruta no tiene autenticación por diseño, no admite escritura y solo devuelve el DTO público enmascarado. WordPress consumirá server-to-server. No se modifican CORS ni los guards administrativos.

El módulo Throttler existe, pero no hay guard global; la lectura pública equivalente de NationalReleases no añade ThrottlerGuard. TOP-B05 sigue ese patrón y no añade una política de rate limiting distinta.

No se añade índice ni migración. El índice candidato histórico `(isPublished, date, id)` ya no se alinea con la consulta pública, que no filtra por `isPublished`; no se presume útil. En TOP-B05 quedó pendiente evaluar por PostgreSQL aislado un índice alineado con rango/orden por fecha; el resultado de TOP-B06 se registra al final.

### Pruebas y verificaciones TOP-B05

- DTO: año válido transformado y casos ausentes, arrays, decimales, negativos, fechas completas, no numéricos y límites.
- Servicio: ausencia de filtro por `isPublished`, cuatro combinaciones fecha/flag, límites inclusivo/exclusivo, orden date/id, proyección exacta, fecha string, resolución R2 síncrona, normalización a null, enmascaramiento de programados y respuesta completa de publicados aunque no sean representables por ninguno de los plugins. El reloj controlable verifica fechas pasadas/actuales/futuras, el paso automático programado→publicado sin escrituras, el día de Madrid frente a UTC, los cambios de día/año y las medianoches de invierno, verano y ambas transiciones DST. La consulta usa datos frescos en cada llamada: actualizar la fecha puede cambiar `status`; cambiar `isPublished` no cambia estado ni visibilidad pública. El CRUD administrativo conserva el flag y añade `status` derivado.
- HTTP: acceso anónimo, parámetros desconocidos, año inválido, respuesta vacía, proyección exacta con status, no colisión de `/public` con `/:id`, ausencia de autenticación en la ruta pública y protección de rutas administrativas.
- Verificación focalizada TOP-B02/B03/B04/B05 y adaptador R2: 10 suites aprobadas, 72 tests aprobados; una suite PostgreSQL protegida y su test quedaron omitidos por falta de `TOPS_B02_PG_INTEGRATION_TEST_URL`. La suite HTTP requirió ejecutarse con permisos de red local por la restricción del sandbox.
- PostgreSQL aislado y EXPLAIN ANALYZE no se ejecutaron durante TOP-B05 por falta de URL local y acceso al socket Docker. La pendiente se resolvió en TOP-B06 y se documenta al final.

### Archivos TOP-B05

- Modificados: tops.controller.ts, tops.service.ts, specs HTTP y de servicio, pruebas DTO y roadmap.
- Nuevo: dto/find-public-tops-query.dto.ts.
- Sin cambios en entidades, migraciones, esquema, rate limiting global, CORS ni adaptador R2.

## 16. TOP-B06 — Auditoría final y contratos consolidados

### Contrato administrativo definitivo para TOP-F

Todas las rutas administrativas requieren JWT y `@Auth(ValidRoles.riffvalley)`; la jerarquía actual también admite `superadmin`. `user` y `collaborator` reciben 403; sin token se recibe 401. El prefijo `/api` lo configura la aplicación.

| Método y ruta | Éxito | Uso |
| --- | --- | --- |
| `GET /api/tops?year=YYYY&isPublished=true&q=texto` | `200`, arreglo | Filtros opcionales: `year` (año de edición), `isPublished` (`true`/`false`) y `q`; orden `date ASC, id ASC`. TOP-F debe cargar por año de edición con este filtro. |
| `GET /api/tops/:id` | `200`, objeto | Detalle por UUID. |
| `POST /api/tops` | `201`, objeto | Crear con `title`, `discId`, `editionYear` y `date`; enlaces opcionales. Se crea `isPublished: false`. |
| `PATCH /api/tops/:id` | `200`, objeto | Actualización parcial: `title`, `discId`, `editionYear`, `date`, enlaces e `isPublished`. |
| `PUT /api/tops/:id/cover` | `200`, objeto | Subir o sustituir portada multipart en el campo `file`. |
| `DELETE /api/tops/:id/cover` | `200`, objeto | Retirar portada, idempotente si ya es nula. |
| `DELETE /api/tops/:id` | `204`, sin cuerpo | Eliminar Top; la limpieza R2 es best-effort. |

Ejemplo de creación:

```json
{
  "title": "Top de marzo",
  "discId": "00000000-0000-4000-8000-000000000001",
  "editionYear": 2025,
  "date": "2027-03-15",
  "articleUrl": null,
  "instagramUrl": null
}
```

`editionYear` es obligatorio al crear y admite enteros desde 2020 hasta el año actual en `Europe/Madrid`; PATCH permite cambiarlo explícitamente. No se deriva de `date`, y ambos años pueden ser distintos. `date` continúa siendo una fecha real de calendario `YYYY-MM-DD` y representa la fecha prevista/real de publicación. El filtro `year` de `GET /api/tops` ahora compara `editionYear`. Los enlaces pueden omitirse, ser `null` o ser cadenas vacías para limpiarlos; las cadenas vacías se normalizan a `null`. El PATCH permite cambiar el disco y la fecha, limpiar enlaces enviando `null`, y modificar el booleano `isPublished`. Este último es confirmación interna y solo se filtra en administración; no determina estado ni visibilidad pública. La respuesta administrativa incluye `editionYear`, `status` derivado por fecha, `disc: { id, name, artistName, image }`, `discId`, enlaces, `reelCoverUrl`, `isPublished` y timestamps. `disc.image` es la portada del disco y ambos campos de URL opcionales son `null` cuando faltan. Nunca se devuelve `coverKey`.

`coverKey` no forma parte de ningún DTO de entrada. `ValidationPipe` rechaza propiedades desconocidas, incluido `coverKey`. Las fechas deben ser fechas reales en formato `YYYY-MM-DD`; los IDs se validan como UUID. Los enlaces admiten HTTP/HTTPS solo para `riffvalley.es` y sus subdominios en `articleUrl`, e `instagram.com` y sus subdominios en `instagramUrl`. Multipart acepta JPEG, PNG o WebP hasta 2 MiB. La firma binaria se comprueba contra el MIME declarado, pero no se decodifica ni valida por completo la imagen.

Errores: `400` para validación, UUID o multipart inválido; `401` sin autenticación; `403` por rol insuficiente; `404` para Top o Disc inexistente; `409` ante contención reiterada de portada; y `413` cuando Multer aplica el límite multipart. Se conserva el formato estándar de `HttpException` de Nest (`statusCode`, `message`, `error`). Un fallo posterior de limpieza R2 no revierte la operación persistida ni cambia su respuesta exitosa; puede dejar objetos huérfanos excepcionales que se identifican mediante logs.

La respuesta típica incluye `status: "scheduled" | "published"`. Un registro no confirmado con fecha alcanzada ya es público; uno confirmado con fecha futura sigue programado. TOP-F debe mostrar `isPublished` como confirmación interna separada del estado temporal.

### Contrato WordPress definitivo para TOP-W

Endpoint anónimo: `GET /api/tops/public?year=YYYY`. `year` es obligatorio, representa el año de edición y acepta exactamente cuatro dígitos entre 2020 y el año actual en `Europe/Madrid`; un año válido sin registros devuelve `[]`. El endpoint filtra por `editionYear`. Parámetros desconocidos, ausentes o inválidos producen `400`. Los registros se ordenan por `date ASC, id ASC` y las fechas son cadenas `YYYY-MM-DD`, sin desplazamiento horario.

El selector puede consultar primero `GET /api/tops/public/years`, también anónimo y sin parámetros. Devuelve directamente un arreglo JSON de valores `editionYear` enteros, únicos y ordenados de mayor a menor, por ejemplo `[2026, 2025, 2023, 2020]`; si no hay Tops devuelve `[]`. Incluye cualquier fila registrada aunque esté programada o no confirmada (`isPublished=false`). Al usar el mismo campo que `GET /api/tops/public?year=YYYY`, cada opción corresponde a la edición consultada por el endpoint anual. Cambiar solo `date` no modifica las opciones; cambiar `editionYear` o eliminar el último Top de una edición sí. La lectura no incluye detalles editoriales, cuenta únicamente con una consulta SQL, no usa entidades completas ni relaciones y no requiere migración. Los plugins de WordPress usarán esta ruta para poblar opciones y el endpoint anual para cargar los Tops seleccionados; la caché, si se añade, pertenece a WordPress.

Cada objeto contiene `id`, `title`, `date`, `editionYear`, `status`, `discCoverUrl`, `articleUrl`, `instagramUrl` y `reelCoverUrl`. `editionYear` siempre identifica el año editorial solicitado, aunque el año de `date` sea distinto. Los valores opcionales ausentes se devuelven como `null`. Para `scheduled`, `id`, `date`, `editionYear` y `status` se conservan; `title` y todas las URLs quedan en `null`. Para `published`, título y enlaces disponibles se muestran, junto con la portada del disco y la portada del reel si existen. No se devuelven `discId`, `coverKey`, `isPublished` ni timestamps.

La fecha editorial se evalúa en `Europe/Madrid`: una fecha futura es `scheduled`; la fecha actual o pasada es `published` desde las 00:00 de ese día local. El endpoint no escribe para efectuar la transición y `isPublished` no participa en el filtro ni en el estado. Las cuatro combinaciones de fecha y confirmación interna se comportan solo según la fecha.

- Plugin de tops de redactores: `scheduled` muestra una interrogación y la fecha. `published` muestra `discCoverUrl` y enlaza a `articleUrl` cuando exista.
- Plugin de reels: `scheduled` muestra una interrogación y la fecha. `published` muestra `reelCoverUrl` y enlaza a `instagramUrl` cuando exista.
- Ambos plugins deben admitir los campos opcionales nulos y omitir enlaces/portadas ausentes.
- La caché WordPress futura, incluida la caché de página, debe vencer o revalidar al siguiente cambio de fecha editorial para no aplazar la transición de medianoche en Madrid.

### Resultado de integración y auditoría

- Se usó un contenedor efímero PostgreSQL 17 en `127.0.0.1:55432`, con base exclusiva `tops_b02_test`; las pruebas crean y eliminan esquemas aleatorios. No se usaron las bases locales ya existentes, producción, staging ni el bucket real. Node se ejecutó mediante `v24.22.1`; Corepack activó pnpm `11.28.7`.
- La integración de migración aplicó `up()`, comprobó tipos, nulabilidad, longitudes, defaults de UUID e `isPublished=false`, reglas `NO ACTION`, fecha de calendario, FK, rechazo al borrar Disc referenciado, supervivencia del Disc al eliminar Top, rollback y reaplicación.
- La integración PostgreSQL del servicio ejercitó creación/detalle, filtros por año, título y confirmación, orden fecha/ID, actualización parcial, cambio de Disc, limpieza de enlaces, cambio de fecha, confirmación interna, eliminación y FK. También consultó visibilidad pública por rango anual, fecha actual/futura, independencia de `isPublished`, respuesta enmascarada, portadas programadas sin resolver URL R2, año 9999 y ausencia de escrituras de transición.
- Con PostgreSQL real y R2 simulado, las pruebas reprodujeron sustitución concurrente, sustitución frente a retirada, sustitución frente a eliminación y actualización ordinaria de título/fecha/enlaces durante una subida. Ninguna eliminó la key referenciada por la fila vigente. Las pruebas de adaptador R2 siguen siendo mocks locales y no contactan con el bucket.
- `EXPLAIN (ANALYZE, BUFFERS)` se ejecutó con 50.000 tops sintéticos distribuidos en diez años (5.110 filas del año consultado) y un join con Disc. En dos ejecuciones, sin índice el `Seq Scan` + ordenación tardó 5,38–6,11 ms; con `(date,id)`, el `Index Scan` y join con `Memoize` tardó 3,16–4,11 ms. El candidato leyó 29 bloques además de los bloques en caché, frente a cero lecturas compartidas del plan secuencial. La mejora local no es suficiente para justificar un índice en este conjunto pequeño y caliente; no se añade índice. La consulta realiza un solo SELECT con join a Disc y no produce N+1. No se extrapola a producción.
- Corrección concreta: se amplió la validación del año público de `0001–9998` a `0001–9999`, porque el contrato de cuatro dígitos incluye 9999 y PostgreSQL permite construir el límite exclusivo `10000-01-01`.
- Se retiraron referencias de documentación y tests que llamaban borrador al registro con `isPublished=false`, ya que no es privado. La protección temporal de borrado por `coverKey` solo permanece como antecedente histórico; el comportamiento vigente es borrar Top y limpiar R2 después.
- Seguridad revisada: todas las mutaciones y lecturas administrativas llevan rol; el GET público no requiere autenticación y no colisiona con `/:id`; UUID, fecha, URLs, parámetros desconocidos y upload están validados; no hay rutas públicas adicionales del módulo; las firmas no equivalen a decodificación completa. El código no registra credenciales.
- No se añade índice, worker, cola, cron, caché backend, Redis, dependencia ni endpoint alternativo. No se cambia configuración CORS ni esquema fuera de la migración ya aprobada.

## 17. TOP-B07 — Endpoint público de años disponibles

**Estado TOP-B07: EN REVISIÓN.** Esta ampliación permite que los plugins de WordPress presenten un selector basado en los años que ya tienen Tops registrados, sin pedir el listado anual para cada año desde 2020. No reabre TOP-B01–TOP-B06 ni inicia el desarrollo de plugins.

La ruta añadida es `GET /api/tops/public/years`, sin autenticación ni parámetros, con respuesta `200` y un array JSON directo de números enteros. Durante la revisión se detectó que la primera implementación extraía el año de `date`, mientras el endpoint anual filtra por `editionYear`. Se corrigió para que ambos utilicen `editionYear`. El servicio usa QueryBuilder y una sola consulta, conceptualmente:

```sql
SELECT DISTINCT "editionYear"
FROM tops
ORDER BY "editionYear" DESC;
```

`editionYear` determina la edición anual del Top. `date` representa exclusivamente la fecha de publicación: puede pertenecer a otro año y determina el estado público programado/publicado. `isPublished` es una confirmación editorial interna; no filtra la lista pública ni sustituye al estado derivado de `date`. Cambiar solo `date` conserva el año disponible; cambiar `editionYear` lo actualiza; eliminar el último Top de una edición la retira. La lista no filtra por `isPublished`, estado ni integridad editorial; no devuelve metadatos ni datos de Tops. El endpoint anual conserva su comportamiento y filtra por `editionYear`, por lo que ambos contratos son coherentes. No requiere migraciones ni cambios de infraestructura.

Ejemplo de uso secuencial desde WordPress:

```http
GET /api/tops/public/years
GET /api/tops/public?year=2026
```

La primera ruta ofrece las opciones del selector; la segunda conserva el contrato anual público ya existente.

### Inventario breve de plugins WordPress existentes

- Directorio: `wordpress-plugin/`.
- `riffvalley-table/` contiene `riffvalley-table.php`, con shortcode `[releases_table]`; consume `/api/discs/weekly`. Usa ajustes de WordPress y la opción `rv_releases_api_url`, prefijo de funciones `rvt_` y recursos gráficos en `dividers/`.
- `riffvalley-releases/` contiene `riffvalley-releases.php`, con shortcodes `[national_releases]` y `[national_releases_form]`; consume `/api/national-releases` y configura la opción `rv_releases_api_url`, con prefijo de funciones `rv_releases_`.
- Ambos consultan la URL base guardada con `wp_remote_get` y timeout de 10 segundos; las lecturas mostradas no usan autenticación. No se encontraron transient ni otra caché explícita en esos archivos.
- El empaquetado observado son ZIP homónimos junto a las carpetas: `riffvalley-table.zip` y `riffvalley-releases.zip`.
- No se modificaron plugins ni archivos PHP. No se crearon plugins para Tops o Reels. No se detectaron decoradores Swagger en el módulo Tops; la documentación de su API se mantiene en este roadmap.

### Verificaciones TOP-B07

- Unit tests del servicio y HTTP de Tops: 22 aprobados con listener local autorizado. PostgreSQL 17 aislado en `127.0.0.1:55432`, base exclusiva `tops_b02_test`: 6 tests de integración aprobados. El caso nuevo ejecuta por HTTP real `GET /api/tops/public/years` y, para cada año recibido, `GET /api/tops/public?year=YYYY` contra la misma base de prueba. Comprueba `editionYear=2026` con `date=2027-01-05`, dos fechas de calendario para una edición, una edición 2025 publicada en 2026, la invariancia al cambiar `date`, la actualización al cambiar `editionYear`, la retirada tras eliminar el último Top, una fila programada sin datos sensibles y otra publicada. El contenedor temporal se detuvo al finalizar.
- `pnpm run verify`, con Node `24.22.1` y pnpm `11.28.7`: 295 suites y 2.868 tests aprobados, 35 suites y 189 tests omitidos por guards del proyecto; 2 snapshots aprobados. Los controles de estructura, tipado, ESLint, typecheck, fixtures del build, dependencias runtime y build completaron correctamente.
- Baseline observado: 832 diagnósticos ESLint, 5 de tipado seguro y 9 estructurales, todos históricos; los tres gates informaron 0 nuevos. Typecheck: 0 errores. ESLint focalizado de TOP-B07 pasó sin autocorrección. Build pasó.
- `git diff --check` pasó. No se ejecutó E2E; no forma parte de `verify`. No hay cambios en producción ni se ejecutaron migraciones.

### Verificaciones TOP-B06

La integración migración y el servicio PostgreSQL pasaron contra el contenedor aislado. La prueba de servicio incluye cinco escenarios y `EXPLAIN ANALYZE`; R2 continúa simulado. La ejecución inicial focalizada sin elevación falló solo en tres pruebas HTTP por `listen EPERM` del sandbox; se repitió con loopback aprobado y pasaron las 11 suites/77 tests focalizados. `pnpm run verify` pasó con Node 24.22.1 y pnpm 11.28.7: 296 suites aprobadas, 2.868 tests aprobados, 33 suites y 182 tests omitidos por otros guards de entorno; 2 snapshots aprobados. Typecheck 0 errores; build y gates completados. ESLint: 832 diagnósticos históricos, 0 nuevos; tipado seguro: 5 históricos, 0 nuevos; estructura: 9 históricos, 0 nuevos. Los tests del control, dependencias runtime y build fixtures también pasaron. `git diff --check` terminó limpio.

La ejecución E2E en la rama Tops y en un snapshot limpio generado con `git archive origin/main` produjo el mismo resultado: 2 suites y 7 tests fallidos, fuera de Tops. `test/excel.e2e-spec.ts` no proporciona el `DataSource` que requiere `CatalogImportService`; `test/app.e2e-spec.ts` no inicia porque `PasswordResetOutboxWorker` exige la configuración de recuperación de contraseña ausente en este entorno. Ambas ejecuciones usaron Node 24, las mismas variables de entorno de prueba y una base efímera; la base de origen era `cbe200a`, igual al merge-base de desarrollo. Ningún test E2E ni módulo asociado se modificó en la iniciativa; la suite unitaria estándar `verify` sí pasa.

El usuario acepta esta limitación tras revisar la evidencia base. No se corrigió deuda ajena a Tops y no se abrieron tareas nuevas.
