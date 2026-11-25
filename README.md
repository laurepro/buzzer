# Buzzer

> Buzzer Simple pour Blind-test et quizz

## Fonctions
- Buzzer compatible smartphone et PC
- Tableau de bord avec QRCode de connexion, liste des scores et buzzers activés 
- Tableau de contrôle pour valider les réponses

## Utilisation
1. Installer les dépendances `socket.io` et `qrcode`:
  ```
  npm install
  ```
2. Démarrer le serveur buzzer (le port par défaut est 4000):
  ```
  node index.js
  ```
3. Ouvrir le tableau de bord sur un grand écran (TV, PC, tablette)
  ```
  http://<server-ip>:4000
  ```
4. Scanner le QRCode de contrôle pour le maître du jeu, ou le QRCode de joueur pour rejoindre le jeu

## Installation comme application (PWA)
Les pages `/board`, `/user` et `/host` peuvent être installées séparément depuis le navigateur. Ouvrez la page voulue, puis choisissez « Installer l'application » ou « Ajouter à l'écran d'accueil » dans le menu du navigateur.

L'installation et le cache hors ligne nécessitent une connexion sécurisée en HTTPS (ou `localhost`). Hors ligne, les pages et ressources déjà mises en cache s'ouvrent, mais les fonctions de buzzer nécessitent toujours une connexion au serveur.

## Utilisation avec Docker Compose
```
docker compose up -d --build
```

## License
[MIT](LICENSE)
