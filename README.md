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

## Utilisation avec Docker Compose
```
docker compose up -d --build
```

## License
[MIT](LICENSE)
