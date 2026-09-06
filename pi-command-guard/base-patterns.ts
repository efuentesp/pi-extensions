// BASE universal de patrones peligrosos — POSIX ERE, una regex por línea,
// # comentarios. Adaptada de davidondrej/skills (hooks/dangerous-patterns.txt),
// con licencia upstream en el README del repo fuente.
//
// REGLA DE DISEÑO (no romper): bloquear SOLO lo irreversible/catastrófico
// (pérdida de datos, borrado de discos, destrucción de repos, exfiltración
// de tokens). Lo destructivo-pero-recuperable (git clean -fdx,
// rm -rf node_modules) queda PERMITIDO — el over-blocking mata la utilidad
// del agente. NADA específico de un entorno concreto: eso va al overlay
// (dangerous-patterns.local.txt, desplegado por forge-os-ansible).
//
// String.raw: los backslashes pasan literales a RegExp (via guard.ts).

export const BASE_PATTERNS = String.raw`# pi-command-guard — base universal de comandos catastróficos
# POSIX ERE (grep -E), una regex por línea. Comentarios con #.
# Se comparte con otras herramientas del mismo host (plugin hermes, hooks
# de otros agentes): convenciones de davidondrej/skills.
# Edítalo libremente — la extensión JAMÁS lo sobreescribe.

# 1. rm apuntando a raíz, home completo o el árbol /Users entero
(^|[;&|[:space:]])rm[[:space:]]+((-[a-zA-Z]+|--[a-z-]+)[[:space:]]+)*["']?/["']?[[:space:]]*($|[;&|])
(^|[;&|[:space:]])rm[[:space:]]+((-[a-zA-Z]+|--[a-z-]+)[[:space:]]+)*["']?/\*
(^|[;&|[:space:]])rm[[:space:]]+((-[a-zA-Z]+|--[a-z-]+)[[:space:]]+)*["']?(~|\$HOME|\$\{HOME\})/?["']?[[:space:]]*($|[;&|])
(^|[;&|[:space:]])rm[[:space:]]+((-[a-zA-Z]+|--[a-z-]+)[[:space:]]+)*["']?(~|\$HOME|\$\{HOME\})/\*
(^|[;&|[:space:]])rm[[:space:]]+((-[a-zA-Z]+|--[a-z-]+)[[:space:]]+)*["']?/Users(/[^/[:space:]"']+)?/?["']?[[:space:]]*($|[;&|])
--no-preserve-root

# 2. destructores de disco (escribir a discos crudos, formatear, borrar)
(^|[;&|[:space:]])dd[[:space:]][^;&|]*of=["']?/dev/
>[[:space:]]*/dev/(r?disk|sd[a-z]|nvme)
(^|[;&|[:space:]])mkfs(\.[A-Za-z0-9]+)?([[:space:]]|$)
(^|[;&|[:space:]])diskutil[[:space:]]+(erase[A-Za-z]*|partitionDisk|zeroDisk|secureErase|apfs[[:space:]]+(delete|erase)[A-Za-z]*)

# 3. borrar con poder de admin
(^|[;&|[:space:]])sudo[[:space:]]+(-[a-zA-Z]+[[:space:]]+)*rm([[:space:]]|$)

# 4. fork bomb (congela la máquina)
:\(\)[[:space:]]*\{[[:space:]]*:[[:space:]]*\|[[:space:]]*:[[:space:]]*&[[:space:]]*\}[[:space:]]*;[[:space:]]*:

# 5. la internet directa al shell
(^|[;&|[:space:]])(curl|wget)[[:space:]][^;&|]*\|[[:space:]]*(sudo[[:space:]]+)?(ba|z|da)?sh([[:space:]]|$)

# 6. reescribir historia remota de git (--force-with-lease queda permitido)
(^|[;&|[:space:]])git[[:space:]]+push[^;&|]*[[:space:]](-f|--force)([[:space:]]|$)
(^|[;&|[:space:]])git[[:space:]]+push[^;&|]*[[:space:]]\+[A-Za-z0-9._/-]

# 6b. borrar ramas/tags remotas (git push --delete, -d, refspec ":branch")
(^|[;&|[:space:]])git[[:space:]]+push[^;&|]*[[:space:]](--delete|-d)([[:space:]]|$)
(^|[;&|[:space:]])git[[:space:]]+push[^;&|]*[[:space:]]:[A-Za-z0-9._/-]

# 7. romper permisos/ownership de todo el sistema
(^|[;&|[:space:]])chmod[[:space:]][^;&|]*777[[:space:]]+["']?/["']?[[:space:]]*($|[;&|])
(^|[;&|[:space:]])chown[[:space:]]+-R[^;&|]*[[:space:]]+/["']?[[:space:]]*($|[;&|])

# 8. destruir la red de seguridad del reflog (rewrites locales irrecuperables)
(^|[;&|[:space:]])git[[:space:]]+reflog[[:space:]]+expire[^;&|]*--expire(-unreachable)?(=|[[:space:]]+)now
(^|[;&|[:space:]])git[[:space:]]+gc[^;&|]*--prune(=|[[:space:]]+)(now|all)

# 9. GitHub CLI (gh): destrucción irreversible o a nivel cuenta + exfiltración de token
(^|[;&|[:space:]])gh[[:space:]]+repo[[:space:]]+delete([[:space:]]|$)
(^|[;&|[:space:]])gh[[:space:]]+release[[:space:]]+delete([[:space:]]|$)
(^|[;&|[:space:]])gh[[:space:]]+(secret|ssh-key|gpg-key)[[:space:]]+delete([[:space:]]|$)
(^|[;&|[:space:]])gh[[:space:]]+api[[:space:]][^;&|]*(-X|--method)(=|[[:space:]]+)(DELETE|delete)
(^|[;&|[:space:]])gh[[:space:]]+repo[[:space:]]+edit[^;&|]*--visibility(=|[[:space:]]+)public
(^|[;&|[:space:]])gh[[:space:]]+auth[[:space:]]+token([[:space:]]|$)

# 10. password managers y keychain del SO (los agentes JAMÁS tocan esto)
# CLIs distintivos: bloqueados directos. "op"/"pass" son palabras comunes:
# solo se bloquean con sus subcomandos reales en posición de comando.
(^|[;&|[:space:]])(bw|bws|lpass|keepassxc-cli|rbw|nordpass)([[:space:]]|$)
(^|[;&|])[[:space:]]*pass[[:space:]]+[^[:space:]]
(^|[;&|[:space:]])op[[:space:]]+(read|run|inject|item|document|vault|connect|service-account|events-api|signin)([[:space:]]|$)
(^|[;&|[:space:]])security[[:space:]]+((-[a-zA-Z]+|--[a-z-]+)[[:space:]]+)*(find-generic-password|find-internet-password|dump-keychain)([[:space:]]|$)
(1Password|Bitwarden|NordPass|KeePassXC)\.app
(~|\$HOME|\$\{HOME\}|/Users/[^/[:space:]"']+)/\.password-store
(^|[;&|[:space:]])open[[:space:]]+-a[[:space:]]+["']?(1[Pp]assword|[Bb]itwarden|[Nn]ord[Pp]ass|[Kk]ee[Pp]ass)
(^|[;&|[:space:]])brew[[:space:]]+(uninstall|remove|rm)[^;&|]*[[:space:]]["']?(1password|bitwarden|nordpass|keepassxc|lastpass)
--export-secret-(keys?|subkeys)([[:space:]=]|$)
`;
