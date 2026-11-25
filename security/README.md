# RAID Log — Security & SSDLC Compliance

Carpeta de trabajo de seguridad del proyecto RAID Log, alineada con la
**Secure Software Development Lifecycle Policy v3.2 (GIST, L1, expira Aug 2027)**.

## Clasificación de la Solution

- **Tipo:** I1 — Internet-exposed, internal information, low impact
- **Justificación:** app interna de Globant (seguimiento de postulaciones RAID),
  expuesta en Render, maneja información interna (no confidencial ni restringida).
- **Requisitos aplicables (Sección 8):** Basic auth (Resource Owner Password flow
  contra Globant IDP es el objetivo a futuro; hoy login propio), RBAC, session
  cookies/timeout, trazabilidad ≥90 días, TLS, validación de inputs, rate limiting,
  error handling fail-safe, 2+ entornos.

## Contenido

| Archivo | Descripción |
|---|---|
| `2026-11-24-ssdlc-compliance-audit.md` | Auditoría completa contra la política v3.2: qué cumple, qué falta, plan |
| `2026-11-24-test-plan.md` | Test plan de seguridad (se incrementa por fecha con cada ronda de pruebas) |

## Convención

- Un archivo por fecha de ejecución: `YYYY-MM-DD-<tema>.md`
- El test plan maestro (`YYYY-MM-DD-test-plan.md`) se crea una vez y se
  incrementa con secciones nuevas por fecha; los resultados detallados de cada
  ronda van en archivos independientes por fecha.
