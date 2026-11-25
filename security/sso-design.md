# SSO con Globant IDP — Diseño e implementación

**Fecha:** 2026-11-24 · **Política:** SSDLC v3.2 §8.1 (authentication)

## Enfoque

OIDC Authorization Code flow, implementado a mano (sin nuevas dependencias —
el flujo es simple con fetch + crypto). El IDP de Globant es OIDC-compliant
(enfoque estándar de la industria).

## Configuración (env vars, todas opcionales)

| Variable | Descripción |
|---|---|
| `SSO_ENABLED` | `true` activa las rutas SSO (default: off) |
| `SSO_ISSUER` | URL del issuer OIDC (p.ej. `https://id.globant.com/oidc`) |
| `SSO_CLIENT_ID` | client_id registrado en el IDP |
| `SSO_CLIENT_SECRET` | client_secret (confidential client) |
| `SSO_REDIRECT_URI` | p.ej. `https://raid-log.onrender.com/api/auth/sso/callback` |
| `SSO_ALLOWED_DOMAIN` | dominio permitido (default `globant.com`) |

Sin `SSO_ENABLED=true`, las rutas SSO devuelven 404 y la app funciona igual
que siempre (username/password). **Cero riesgo para el deploy actual.**

## Flujo

1. `GET /api/auth/sso/login` → redirect al IDP con `state` + `nonce` (CSRF
   protection, state en tabla `sso_states` con TTL 10 min).
2. IDP autentica al usuario y vuelve a `/api/auth/sso/callback?code=...&state=...`.
3. Backend valida state, intercambia code por tokens en el token endpoint del
   IDP (POST server-to-server con client_secret).
4. Valida ID token (firma JWKS, iss, aud, exp, nonce).
5. Auto-provisiona el usuario (username = email del IDP, role user; admins se
   asignan manualmente por un master desde el panel admin).
6. Crea sesión normal (misma tabla sessions) y redirige a `/app.html#sso=1`
   con el token en fragment (#) — nunca en query string (no va a logs/servers).
