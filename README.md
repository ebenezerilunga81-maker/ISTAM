# ISTAM

Site institutionnel et panneau de gestion des actualités de l’ISTAM.

## Architecture

- **GitHub** : code source et historique des versions.
- **Render** : application Node qui sert le site public et l’API sur la même origine.
- **Neon** : base PostgreSQL des administrateurs, publications, sessions et références de pièces jointes ; bucket privé Neon Object Storage pour les fichiers.

L’aperçu Render gratuit est préparé, mais n’est pas encore déployé. Il sera protégé par authentification HTTP et ne remplacera pas le site public. Sa création attend la configuration des secrets nécessaires dans Render. Render met en veille les services gratuits inactifs et les déconseille en production. Une éventuelle mise en production payante devra être autorisée séparément.

Les identifiants PostgreSQL et Object Storage sont lus par le serveur depuis l’environnement Render. Le navigateur n’accède qu’aux routes de l’API. Les brouillons et fichiers qui ne sont pas associés à une publication publiée ne sont pas accessibles au public.

## Lancer le service

1. Copier `.env.example` vers `.env` et renseigner les identifiants d’un projet ISTAM dédié.
2. Appliquer une fois `migrations/001_initial.sql` à cette base.
3. Créer le bucket privé `istam-media` et fournir au serveur une credential de stockage avec les seuls accès `storage:read` et `storage:write`.
4. Définir un `SESSION_SECRET` aléatoire d’au moins 32 caractères, une clé temporaire `INITIAL_ADMIN_SETUP_KEY` et, pour l’aperçu gratuit, un `PREVIEW_ACCESS_KEY` différent.
5. Installer les dépendances puis lancer `npm start`.
6. Ouvrir `/admin` et créer le premier compte avec la clé temporaire. Après la création, retirer `INITIAL_ADMIN_SETUP_KEY` de l’environnement Render.

Ne jamais ajouter `.env`, une URL de base de données, une clé de session, une clé de configuration ou une credential de stockage au dépôt.

## Pièces jointes

Les fichiers acceptés sont JPEG, PNG, WebP et PDF, avec une limite de 10 Mo par fichier. Le serveur vérifie le type réel du fichier et le stocke dans le bucket privé. PostgreSQL ne contient que son nom, son type, sa taille, sa clé de stockage et sa publication associée.

