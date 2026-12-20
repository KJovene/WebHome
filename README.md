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

### En local

- `npm run dev` lance l'API sur le port **3001** (le 3000 est souvent pris) et la page sur
  <http://localhost:5173>. Autre port : `PORT=3002 npm run dev`.
- Mot de passe de dev : lance `npm run hash-password`, puis crée un fichier `.env` à la racine (ignoré
  par git) contenant `LOGIN_PASSWORD_HASH='<le hash>'` (entre apostrophes). Sans lui, toute connexion
  est refusée.
- `npm run seed` envoie de faux événements d'agents pour voir le panneau Agents.

Mise en ligne (Docker + Coolify), sauvegarde et hook Claude Code : voir [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md).
La conception est dans `docs/superpowers/specs/`.
