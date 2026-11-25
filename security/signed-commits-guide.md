# Signed Commits — Guía para RAID Log (y cualquier repo de Esteban)

**Fecha:** 2026-11-24 · **Política:** SSDLC v3.2 §8.5 (integrity of code changes)

## Estado actual

✅ **El signing local ya está activo** — todos los commits recientes tienen
firma GPG válida (`git log --pretty="%h %G?"` muestra `G` = Good signature,
llave RSA `1D6186FDAFBC3D92`).

## Lo único pendiente: subir la llave pública a GitHub

Sin la llave en tu cuenta, GitHub muestra los commits como firmados pero sin
el badge **"Verified"**. Pasos (5 min):

1. Copia el contenido de `.coda/tmp/gpg-public-key.asc` (la llave pública —
   nunca la privada).
2. Ve a **GitHub → Settings → SSH and GPG keys → New GPG key**.
   (GitHub web está bloqueado en la red corporativa — hazlo desde casa o VPN,
   o solicita acceso al service desk.)
3. Pega el bloque completo `-----BEGIN PGP PUBLIC KEY BLOCK-----` ... `-----END PGP PUBLIC KEY BLOCK-----`
   y guarda.
4. Verifica que el email de la llave (`esteban.perez@globant.com`) esté verificado en GitHub (Settings → Emails).
5. A partir del siguiente push, los commits nuevos mostrarán el badge **Verified**.

## Verificación después de subir la llave

```bash
# Local: firma válida
git log --pretty="%h %G? %s" -3        # debe mostrar "G"

# En GitHub: los commits nuevos en main deben mostrar el badge "Verified"
```

## Notas

- La llave privada **nunca** sale de tu máquina — solo se sube la pública.
- Si GitHub no verifica la firma: confirma que el email del commit
  (`esteban.perez@globant.com`) coincida con un email verificado de tu cuenta.
- Para firmar también los tags: `git config --global tag.gpgsign true`.
- Si cambias de máquina: exporta la llave privada (`gpg --export-secret-keys`)
  de forma segura, o genera una nueva y sube la pública nueva.

## Referencia de configuración local (ya activa)

```
user.name           = Esteban Perez Sierra
user.email          = esteban.perez@globant.com
user.signingkey     = 1D6186FDAFBC3D92
commit.gpgsign      = true
```

