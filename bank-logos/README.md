# Visuels du catalogue bancaire

Les PNG de ce dossier sont des repères neutres créés localement avec un pictogramme bancaire générique et les initiales de chaque établissement. Ils ne sont pas les logos officiels des banques.

Les sources officielles n’ont pas pu être consultées depuis l’environnement de travail : la résolution DNS des domaines bancaires échoue. Les marques suivantes utilisent donc ces repères neutres :

- Maroc : Attijariwafa bank, BANK OF AFRICA
- Cameroun : Afriland First Bank, BICEC
- France : BNP Paribas, Société Générale
- Émirats arabes unis : Emirates NBD, First Abu Dhabi Bank
- Canada : Royal Bank of Canada (RBC), Bank of Montreal (BMO)
- États-Unis : JPMorgan Chase, Bank of America
- Israël : Bank Leumi, Bank Hapoalim
- Royaume-Uni : HSBC UK, Barclays
- Îles Caïmans : Cayman National Bank, Butterfield Bank (Cayman)
- Arabie saoudite : Saudi National Bank, Al Rajhi Bank
- Qatar : Qatar National Bank (QNB), Commercial Bank of Qatar

Les fichiers sont référencés par nom de banque dans `server.js` et `admin.html`. Le serveur les intègre directement au PDF et les expose sous `/bank-logos/` pour le navigateur.
