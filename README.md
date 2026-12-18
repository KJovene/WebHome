# WebHome

Page de démarrage personnelle (`hub.kevinjovene.fr`) : activité en direct des agents Claude Code, état du
VPS et des sites, veille (badminton, web, cybersécurité) et liens rapides. Hono + React/Vite, SQLite.

```bash
npm install
npm run dev        # serveur (tsx watch) + Vite
npm test
npm run build && npm start
npm run hash-password   # hash argon2id pour LOGIN_PASSWORD_HASH
```

Mise en ligne (Docker + Coolify), sauvegarde et hook Claude Code : voir [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md).
La conception est dans `docs/superpowers/specs/`.
