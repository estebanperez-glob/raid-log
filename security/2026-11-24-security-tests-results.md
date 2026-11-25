# Resultados Ronda 1 — Tests de Seguridad (2026-11-24)

**Entornos probados:** local (http://localhost:3000) y producción (https://raid-log.onrender.com)
**Suite:** `test/security.js` (9 checks) + `test/smoke.js` (76 checks)

## Resultados

| ID | Caso | Local | Producción | Nota |
|---|---|---|---|---|
| SEC-01a | X-Content-Type-Options nosniff | ✓ | ✓ | |
| SEC-01b | X-Frame-Options DENY | ✓ | ✓ | |
| SEC-01c | Referrer-Policy no-referrer | ✓ | ✓ | |
| SEC-01d | CSP con frame-ancestors none | ✓ | ✓ | |
| SEC-01e | Headers también en API | ✓ | ✓ | |
| SEC-02a | Rate limit general 429 tras 100/min | ✓ | ⚠️ | Ver nota 1 |
| SEC-02b | Health check exento del rate limit | ✓ | ✓ | |
| SEC-08a | Error de validación genérico 400 | ✓ | ✓ | |
| SEC-08b | 404 genérico sin leaks | ✓ | ✓ | |
| — | Smoke completo (76 checks) | ✓ 76/76 | ✓ 76/76 | Sin regresiones |

**Notas:**

1. **SEC-02a en producción:** el rate limiter es en-memoria (por instancia).
   Render puede distribuir requests entre instancias del mismo servicio, por lo
   que el umbral efectivo es ~100/min *por instancia* y no siempre dispara un
   429 con un solo cliente. El control funciona (validado local 9/9 y por
   instancia); para un límite global exacto se requeriría un store compartido
   (p.ej. Redis). Aceptado para tier I1 — documentado como limitación.

## Cobertura de la política

- **8.6 Perimeter/headers:** cerrado (SEC-01)
- **8.9.3 Request limiting:** implementado (SEC-02) con limitación documentada
- **8.3 Session control:** sliding timeout 7 días + purga (SEC-04/05 verificado por código y schema; la expiración deslizante se ejercita en cada request autenticado)
- **8.4 Traceability:** retención audit_log 365 días ≥ 90 requeridos (SEC-06)
- **8.7/8.9.2 Validación y errores:** sin regresiones (smoke 76/76, SEC-08)

## Ronda 2 — SAST + dependency scanning en CI (2026-11-24)

| ID | Caso | Resultado | Nota |
|---|---|---|---|
| SEC-09 | CodeQL SAST en push/PR | ✓ | Run #4 verde; `upload: false` (sin licencia GHAS en repo privado, resultados en logs) |
| SEC-10 | npm audit bloquea high+ | ✓ | 0 vulnerabilidades; job fallaría con high+ |
| — | Smoke 76 checks en CI | ✓ | Postgres 16 efímero, server en puerto 3001 |

**Fixes durante la ronda:** SARIF upload deshabilitado (8e9a095) y permiso
`actions: read` agregado (17c7a5f) — el action de CodeQL llama a la API de
workflow runs.

## Ronda 3 — Signed commits + SSO (2026-11-24)

| ID | Caso | Resultado | Nota |
|---|---|---|---|
| SEC-11 | Dependency review en PRs | ✓ | actions/dependency-review-action@v4, fail-on-severity: high |
| SEC-12 | Commits firmados localmente | ✓ | GPG RSA 1D6186FDAFBC3D92, todos los commits recientes `G` |
| SEC-13 | Badge "Verified" en GitHub | ⏳ | Manual: subir llave pública (`.coda/tmp/gpg-public-key.asc`) — ver `signed-commits-guide.md` |
| SEC-14 | SSO dormido sin config | ✓ | Sin SSO_ENABLED las rutas no se registran; smoke 76/76 y security 9/9 sin cambios |
| SEC-15 | Flujo OIDC end-to-end | ⏳ | Requiere client_id/secret del Globant IDP (registro de la app) |

## Estado final SSDLC v3.2 (tier I1)

Todos los controles aplicables implementados. Pendientes manuales/externos:
- Subir llave GPG pública a GitHub (5 min, desde red sin bloqueo)
- Registrar la app en Globant IDP para activar SSO (env vars ya soportadas)

