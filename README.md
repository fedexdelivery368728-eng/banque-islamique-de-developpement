# Banque Islamique de Développement — PROTOTYPE

Application virtuelle de présentation bancaire.

## Fonctions

- création de comptes de test
- connexion / déconnexion
- solde virtuel en dollars américains (USD)
- crédit de test de 1 000 USD
- virements internes de test
- bénéficiaires
- historique avec solde après opération
- français / English / العربية
- SQLite avec dossier de données configurable
- endpoint `/health` pour le déploiement
- configuration Render incluse dans `render.yaml`

## Lancer localement

```bash
npm install
npm start

Le fichier `render.yaml` configure un service Node avec un disque persistant monté sur `/var/data` et une clé de session générée automatiquement.

Environnement de démonstration : les comptes, soldes et opérations affichés ne représentent pas des fonds ou services bancaires réels. N’utilisez aucune véritable donnée bancaire.
