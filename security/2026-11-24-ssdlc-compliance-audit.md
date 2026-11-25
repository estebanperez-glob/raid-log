# Auditoría SSDLC — RAID Log vs. Secure Software Development Lifecycle Policy v3.2

**Fecha:** 2026-11-24 · **Clasificación de la Solution:** I1 (Internet-exposed, internal info, low impact)
**Alcance:** código en `src/`, `public/`, `test/`, CI (GitHub Actions), deploy (Render + Neon).

---

## 1. Resumen ejecutivo

RAID Log cumple razonablemente los controles de nivel I1 en autenticación,
autorización (RBAC), trazabilidad, validación de inputs, rate limiting de auth y
error handling. Los gaps principales son: **security headers ausentes**,
**timeout de sesión por inactividad** (solo expiración absoluta de 30 días),
**retención de logs no definida** (audit_log crece sin purga, sesiones viejas sin
purga automática), **SAST/dependency scanning no integrado en CI**, y
**autenticación contra Globant IDP (SSO) pendiente** (objetivo I1 de la política).

## 2. Matriz de cumplimiento (Sección 8)

| # | Requisito (política v3.2) | Nivel I1 | Estado | Evidencia / Gap |
|---|---|---|---|---|
| 8.1 | **Authentication** — Basic auth; SSO contra Globant IDP (Resource Owner Password flow) | I1: Basic auth | 🟡 Parcial | Login propio con scrypt + sesiones Bearer. No hay SSO contra Globant IDP. MFA no requerido para I1. |
| 8.2 | **Authorization Control** — RBAC | I1: RBAC | 🟢 Cumple | Roles owner/editor/viewer/org-viewer por proyecto + user/admin/master global (`src/helpers.js` requireProjectAccess/requireRole). Least privilege verificado en smoke. |
| 8.3 | **Session Control** — cookies seguras + timeout/inactividad | I1: básico | 🟡 Parcial | Token Bearer en header (no localStorage para sesión de API). Frontend guarda token en localStorage (gap conocido de la arquitectura SPA). No hay timeout por inactividad (solo expiración absoluta 30 días). |
| 8.4 | **Traceability** — logs inmutables ≥90 días | I1: logging | 🟢 Cumple | `audit_log` (DB table, solo app escribe), export CSV, actividad por proyecto. Gap: sin retención/purga definida; sin logs de eventos de login fallido. |
| 8.5 | **Encryption at Rest** — AES-256 + KMS | I1: requerido | 🟢 Cumple (delegado) | Neon Postgres cifra at-rest por defecto (AES-256, claves gestionadas por Neon). No hay claves en código. |
| 8.5 | **Encryption in Transit** — TLS | I1: TLS | 🟢 Cumple | Render termina TLS (HTTPS). Neon usa sslmode=require. |
| 8.6 | **Perimeter Control** — firewall; WAF OWASP Top 10 | I1: firewall | 🟢 Cumple (delegado) | Render provee edge network; puertos limitados (443). WAF no requerido para I1. |
| 8.7 | **Input/Output Validation** — regex, límites, sanitización | I1: requerido | 🟢 Cumple | Validación server-side en todas las rutas (tipos, longitudes, enums, email regex, ids enteros). Frontend escapa con escapeHtml. |
| 8.8 | **Backups** | I1: por backup policy | 🟢 Cumple (delegado) | Neon PITR incluido. |
| 8.9 | **Environment Segregation** — 2+ entornos | I1: 2 entornos | 🟡 Parcial | Producción (Render+Neon branch production) + local dev con Neon branch dev. No hay staging separado. |
| 8.9.1 | **Credential Management** — sin hardcoding, rotación 60 días | I1: requerido | 🟢 Cumple | DATABASE_URL via env vars (Render env / .env.local gitignored). API tokens hasheados SHA-256, revocables, con expiración. Gap: rotación de DATABASE_URL no programada. |
| 8.9.2 | **Error Handling / Fail-Safe** | I1: requerido | 🟢 Cumple | Error handler central no expone stack; 404 genérico; errores de auth genéricos. |
| 8.9.3 | **Request Limiting by Origin** — rate limiting | I1: requerido | 🟡 Parcial | Rate limit en auth (10/min/IP) y API tokens (120/min/token). Falta rate limit general para el resto de la API. |
| 8.9.3 | **Bot Control** | I1: básico | 🟡 Parcial | Rate limiting actúa como control básico; no hay identificación de bots. Aceptable para I1 con rate limiting. |
| 8.9.4 | **Code in Internal Repos** — GitHub, least privilege, signed commits | I1: requerido | 🟡 Parcial | Repo privado en GitHub org de Globant (estebanperez-glob). Gap: commits sin firmar (signed commits). |
| 8.10 | **AI/LLM/MCP** | — | 🟢 N/A | La Solution no integra AI/LLM/MCP en runtime. (El desarrollo asistido por AI no cambia la clasificación.) |
| 10 | **Vulnerability Assessment** — SAST continuo, DAST anual | I1: requerido | 🔴 Falta | No hay SAST ni dependency scanning en CI. Plan: CodeQL + npm audit en GitHub Actions. |
| 11 | **Incident Management** | I1: seguir plan corporativo | 🟢 Cumple (proceso) | Se sigue el Security Incident Response Plan corporativo; no requiere código. |

## 3. Gaps y plan de desarrollo

| # | Gap | Prioridad | Acción |
|---|---|---|---|
| 1 | Security headers ausentes (CSP, X-Frame-Options, HSTS, X-Content-Type-Options, Referrer-Policy) | Alta | Middleware de headers en server.js (sin dependencias nuevas) |
| 2 | Sin SAST / dependency scanning en CI | Alta | GitHub Actions: CodeQL + `npm audit --omit=dev` |
| 3 | Rate limiting general en API | Media | Extender el rate limiter existente a /api/* (excluye health) |
| 4 | Timeout de sesión por inactividad | Media | Expiración deslizante de sesiones (touch last_used) o timeout 7 días |
| 5 | Purga de sesiones viejas y retención de audit_log | Media | Job de purga al arranque + cada 24h (patrón Retro Board) |
| 6 | Signed commits | Media | Activar signing en GitHub (usuario) |
| 7 | Rotación de credenciales (DATABASE_URL) cada 60 días | Media | Recordatorio/procedimiento documentado |
| 8 | Staging environment | Baja | Neon branch + Render service adicional si se requiere |
| 9 | SSO contra Globant IDP | Futuro | Requiere registro de app en Globant IDP; fuera de alcance inmediato |

## 4. Próximos pasos

1. Implementar gaps 1-3 (código) — ver `2026-11-24-test-plan.md`
2. Correr tests de seguridad + smoke 76 checks
3. Deploy y verificación en producción
4. Incrementar el test plan con resultados por fecha
