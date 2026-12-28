# EduTruck

Plateforme universitaire de gestion académique basée sur une **architecture orientée services (SOA)** avec des microservices **Node.js + SOAP**, **PostgreSQL + Sequelize** et un frontend **React + Vite**.

## Architecture

| Composant | Dossier | Port par défaut | Base de données |
| --- | --- | --- | --- |
| Service d'authentification | `backend/authentication-service` | `3002` | `authentication_db` |
| Service Matières | `backend/matiere_service` | `3004` | `matiere_db` |
| Service Notes | `backend/notes-service` | `3005` | `notes_db` |
| Service Étudiants | `backend/etudiants-service` | `3006` | `student_db` |
| Frontend (React + Vite) | `frontend/soa` | `5173` | — |

- Tous les microservices backend communiquent via **SOAP / WSDL** (`/soap/auth`, `/soap/matiere`, `/soap/notes`, `/soap/etudiants`).
- `authentication-service` génère et valide les jetons JWT ; les autres services backend lui délèguent l'authentification et la vérification des rôles via SOAP.
- Le serveur de développement Vite redirige les requêtes `/soap/*` vers chaque microservice (voir `frontend/soa/vite.config.js`).

## Structure du dépôt

```text
EduTruck/
├── backend/
│   ├── authentication-service/   # Utilisateurs, authentification, réinitialisation MDP, photos de profil, listes privées
│   ├── etudiants-service/        # Profils académiques étudiants, affectation aux groupes, messagerie
│   ├── matiere_service/          # Matières, spécialités enseignants, affectations enseignant-matière
│   ├── notes-service/            # Évaluations, notes, soumissions, workflow de validation, statistiques
│   └── seed-demo.js              # Script de seed de démonstration bout en bout
├── Database/                     # Migrations et seeders Sequelize autonomes pour chaque base
├── frontend/
│   └── soa/                      # Frontend React 19 + Vite (portails Administrateur, Enseignant, Étudiant)
├── test-harness/                 # Scripts de tests d'intégration et de vérification (sandbox uniquement)
└── start.bat                     # Lanceur Windows pour démarrer tous les services et le frontend
```

## Prérequis

- **Node.js** 18+ et **npm**
- **PostgreSQL** 13+ en cours d'exécution localement sur le port `5432`

## Installation

### 1. Créer les bases de données PostgreSQL

```sql
CREATE DATABASE authentication_db;
CREATE DATABASE student_db;
CREATE DATABASE matiere_db;
CREATE DATABASE notes_db;
```

### 2. Configurer les variables d'environnement

Chaque microservice backend fournit un modèle `.env.example`. Copiez-le vers `.env` et renseignez vos identifiants locaux :

```powershell
Copy-Item backend/authentication-service/.env.example backend/authentication-service/.env
Copy-Item backend/etudiants-service/.env.example backend/etudiants-service/.env
Copy-Item backend/matiere_service/.env.example backend/matiere_service/.env
Copy-Item backend/notes-service/.env.example backend/notes-service/.env
```

> **Remarque :** Ne publiez jamais vos fichiers `.env`. Seuls les modèles `.env.example` sont suivis par Git.

### 3. Installer les dépendances

Installez les dépendances dans chaque microservice backend ainsi que dans `frontend/soa` :

```powershell
cd backend/authentication-service && npm install && cd ../..
cd backend/etudiants-service && npm install && cd ../..
cd backend/matiere_service && npm install && cd ../..
cd backend/notes-service && npm install && cd ../..
cd frontend/soa && npm install && cd ../..
```

### 4. Exécuter les migrations et les seeders

Consultez [Database/README.md](Database/README.md) pour le guide complet des migrations et seeders autonomes des quatre bases, ou exécutez les migrations depuis `Database/` ou chaque service.

Pour initialiser rapidement un jeu de données de démonstration (administrateur, enseignant, deux étudiants, matières et messages d'exemple) après les migrations :

```powershell
node backend/seed-demo.js
```

## Démarrage de l'application

### Sous Windows (tous les services + frontend)

```bat
start.bat
```

`start.bat` vérifie PostgreSQL sur le port `5432`, crée les fichiers `.env` manquants à partir de `.env.example`, installe les dépendances manquantes, démarre les quatre services backend ainsi que Vite, puis ouvre `http://localhost:5173`.

### Démarrage manuel

Exécutez chaque commande dans un terminal dédié :

```powershell
cd backend/authentication-service && npm run dev
cd backend/matiere_service && npm run dev
cd backend/notes-service && npm run dev
cd backend/etudiants-service && npm run dev
cd frontend/soa && npm run dev
```

## Tests et vérification

- **Lint et build de production du frontend :**
  ```powershell
  cd frontend/soa
  npm run lint
  npm run build
  ```
- **Test unitaire du contrôleur d'authentification (mocké) :**
  ```powershell
  cd backend/authentication-service
  node --test src/controllers/verifierEtudiant.test.js
  ```
- **Tests unitaires du service étudiants :**
  ```powershell
  cd backend/etudiants-service
  npm test
  ```
- **Scripts d'intégration sandbox :** Voir [test-harness/README.txt](test-harness/README.txt) (à utiliser uniquement sur des bases de test dédiées).
