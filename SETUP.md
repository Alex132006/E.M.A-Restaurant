# Mise en service des commandes et notifications E.M.A

## Prérequis

- Node.js 18 ou supérieur et npm.
- MySQL 8.0 ou supérieur.
- Un compte WhatsApp Business Platform configuré dans Meta.
- Un compte SMTP et ses identifiants d'application.

## Installation

Depuis la racine du dépôt, dans PowerShell :

```powershell
npm install
Copy-Item .env.example .env
```

Créer le schéma MySQL :

```powershell
Get-Content .\backend\schema.sql | mysql -u root -p
```

Ce schéma crée les nouvelles tables et inclut les liens aux comptes clients pour une base neuve. Pour une base déjà utilisée avant l'ajout des comptes clients, exécuter une seule fois la migration après avoir créé les nouvelles tables :

```powershell
Get-Content .\backend\migrations\001_customer_and_admin_data.sql | mysql -u root -p ema_restaurant
```

Modifier `.env` avec l'URL publique HTTPS du site dans `APP_BASE_URL` en production, les identifiants MySQL, un jeton `ADMIN_DASHBOARD_TOKEN` long et aléatoire, `AUTH_HASH_SECRET` (au moins 32 caractères aléatoires), les paramètres WhatsApp et SMTP. Générer le secret avec `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"` et ne jamais publier `.env`.

## Fondations des comptes employés (phase 2)

Avant toute modification de base, réaliser un dump MySQL et une sauvegarde du projet. La sauvegarde de base n'a pas pu être réalisée dans l'environnement de développement de cette phase ; ne pas appliquer la migration sur une base de production avant d'avoir créé et vérifié son propre dump.

Après les créations de schéma ci-dessus et, si nécessaire, la migration `001`, appliquer l'ajout non destructif des comptes, rôles, permissions, sessions et journaux :

```powershell
Get-Content .\backend\migrations\002_staff_roles_and_security.sql | mysql -u root -p ema_restaurant
```

Créer le premier administrateur uniquement après cette migration. Fournir les variables ci-dessous dans l'environnement de la commande, sans les inscrire dans le dépôt :

```powershell
$env:FIRST_ADMIN_EMAIL = "admin@example.com"
$securePassword = Read-Host "Mot de passe administrateur initial" -AsSecureString
$env:FIRST_ADMIN_PASSWORD = (New-Object System.Net.NetworkCredential("", $securePassword)).Password
$env:FIRST_ADMIN_FIRST_NAME = "Prénom"
$env:FIRST_ADMIN_LAST_NAME = "Nom"
node .\backend\scripts\create-admin.js
$securePassword.Dispose()
Remove-Item Env:FIRST_ADMIN_EMAIL, Env:FIRST_ADMIN_PASSWORD, Env:FIRST_ADMIN_FIRST_NAME, Env:FIRST_ADMIN_LAST_NAME
```

Le script refuse de créer un deuxième administrateur actif. Les employés se connectent au tableau de bord avec leur adresse e-mail et leur mot de passe ; leurs sessions sont conservées côté serveur sous forme de hash, expirent après huit heures et sont révoquées à la désactivation ou à la réinitialisation du mot de passe. Cinq tentatives par adresse/IP déclenchent un blocage de quinze minutes.

Les rôles ADMIN, MANAGER, KITCHEN, WAITER, DELIVERY, CASHIER, STOCK_MANAGER et CLIENT sont ajoutés. Les permissions sont vérifiées côté API. Seul ADMIN reçoit par défaut la permission de gérer les comptes employés ou la configuration des rôles ; un administrateur peut déléguer certaines permissions en modifiant un rôle. Les routes historiques restent accessibles temporairement avec `ADMIN_DASHBOARD_TOKEN` ; retirer ce jeton après validation de la connexion employé sur toutes les pages d'administration.

Permissions initiales : ADMIN possède l'ensemble du catalogue ; MANAGER gère commandes, réservations, produits, messages, notifications et tables ; KITCHEN consulte et met à jour les commandes de cuisine ; WAITER a les permissions de service, de tables et de lecture des réservations ; DELIVERY gère uniquement les permissions de livraison ; CASHIER consulte les commandes et a les permissions de paiements/caisse ; STOCK_MANAGER gère les stocks et consulte les produits ; CLIENT a les permissions prévues pour son profil et ses commandes. Les permissions fines sont enregistrées dans `permissions` et `role_permissions`. Une délégation de `employees.manage` ne peut pas attribuer à un compte des permissions supérieures à celles de son propre acteur. Les permissions des futurs modules sans route existante sont préparées en base, sans créer ici les tableaux de bord de la phase 3.

`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` et `GOOGLE_CALLBACK_URL` sont réservées à une intégration Google OAuth ultérieure : aucun flux OAuth n'est activé par cette phase. Le login client existant reste inchangé. `ADMIN_EMAIL` conserve toute valeur déjà définie dans `.env`; sa valeur d'exemple et son défaut applicatif sont désormais `essongapea.a.b@gmail.com`. WhatsApp utilise `+79303348996`.

`backend/catalog.js` fournit les produits et prix initiaux, copiés une seule fois dans la table `products`. Le menu et la validation des commandes utilisent les produits actifs de cette table. Après l'initialisation, gérez les changements dans le tableau administrateur, sans modifier le code. Les prix fournis par le navigateur ne sont jamais considérés comme fiables. La promotion « Tour de la Liberté » reste non commandable tant qu'un prix FCFA n'a pas été confirmé et sa fiche ajoutée au catalogue.

## WhatsApp Business Cloud API

1. Dans Meta for Developers, créer une application Business et y ajouter le produit WhatsApp.
2. Associer le compte WhatsApp Business du restaurant et enregistrer le numéro d'envoi.
3. Créer un jeton d'accès système durable avec l'autorisation `whatsapp_business_messaging`.
4. Renseigner dans `.env` le jeton, le `Phone Number ID`, le `WhatsApp Business Account ID`, et la version Graph API actuellement prise en charge par Meta.
5. Ajouter le numéro administrateur `+79303348996` comme destinataire autorisé dans l'environnement de test Meta, si nécessaire.
6. Pour les alertes initiées par le restaurant hors de la fenêtre de conversation WhatsApp de 24 heures, faire approuver un modèle en français dont le corps contient un unique paramètre `{{1}}`. Renseigner son nom dans `WHATSAPP_ADMIN_TEMPLATE_NAME` et son code de langue dans `WHATSAPP_ADMIN_TEMPLATE_LANGUAGE`. Le message complet est transmis dans ce paramètre (maximum 1 024 caractères).

Sans modèle configuré, le service envoie un message texte normal ; Meta peut le refuser si aucune fenêtre de conversation n'est ouverte. Ce refus est enregistré et retenté, sans être présenté comme un envoi réussi.

## SMTP

Renseigner `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` et `SMTP_PASSWORD`. Utiliser TLS implicite sur le port 465 (`SMTP_SECURE=true`) ou STARTTLS sur le port 587 (`SMTP_SECURE=false`). `SMTP_FROM` définit le nom et l'adresse d'expédition.

Pour Gmail, activer la validation en deux étapes du compte puis créer un mot de passe d'application. Ne pas utiliser le mot de passe principal du compte.

## Démarrage et administration

```powershell
npm start
```

- Site : `http://localhost:3000/`
- Espace client : `http://localhost:3000/front-end/html/espace-client.html`
- Tableau de bord administrateur : `http://localhost:3000/front-end/html/admin-dashboard.html`
- Journal des notifications : `http://localhost:3000/front-end/html/admin-notifications.html`
- Espace cuisine : `http://localhost:3000/front-end/html/kitchen-dashboard.html`
- Administration : connexion employé avec session sécurisée ; le jeton `ADMIN_DASHBOARD_TOKEN` reste temporairement accepté pour compatibilité.

Le tableau de bord permet de gérer le catalogue, les statuts des commandes et réservations et les messages du formulaire de contact. Le journal des notifications affiche les erreurs et dates confirmées par les prestataires et permet une relance. Les commandes et réservations ainsi que leurs notifications en attente sont enregistrées avant tout appel externe. Le statut `sent` signifie que l'API WhatsApp ou le serveur SMTP a accepté l'envoi ; sans webhook de réception configuré, il ne prouve pas la livraison finale sur le téléphone ni la lecture de l'e-mail.

L'espace cuisine est réservé aux employés authentifiés ayant `kitchen.orders.read`. Il affiche les commandes confirmées, en préparation ou prêtes sans exposer les coordonnées du client. Les employés possédant aussi `kitchen.orders.update` peuvent faire avancer une commande confirmée vers « En préparation », puis vers « Prête ». Ces transitions sont verrouillées dans une transaction MySQL et inscrites dans `audit_logs`. La file est actualisée automatiquement toutes les 15 secondes.

Les commandes et réservations apparaissent dans l'espace client si le client est connecté au moment de leur création. Leur association s'appuie sur la session authentifiée, jamais sur une adresse e-mail déclarée dans le formulaire.

## Vérifications

Tests locaux :

```powershell
npm test
```

Après application de la migration 002 et création du compte initial, vérifier les connexions client et employé, les permissions refusées, l'expiration/déconnexion de session et les anciennes routes. Un environnement MySQL réel est nécessaire pour ces vérifications d'intégration.

Pour valider les intégrations réelles, créer une commande et une réservation de test depuis le site, vérifier leur présence dans MySQL, puis vérifier les messages reçus et le statut `sent` dans le tableau de bord. Pour simuler les indisponibilités, utiliser des identifiants Meta ou SMTP volontairement invalides, confirmer que l'autre canal aboutit, que la notification en échec apparaît dans le journal, puis la relancer après rétablissement du service.
