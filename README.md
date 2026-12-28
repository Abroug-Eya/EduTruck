# EduTruck

EduTruck is a university academic management platform built with a **Service-Oriented Architecture (SOA)** using **Node.js + SOAP** microservices, **PostgreSQL + Sequelize**, and a **React + Vite** frontend.

## Architecture

| Component | Folder | Default Port | Database |
| --- | --- | --- | --- |
| Authentication Service | `backend/authentication-service` | `3002` | `authentication_db` |
| Matière Service | `backend/matiere_service` | `3004` | `matiere_db` |
| Notes Service | `backend/notes-service` | `3005` | `notes_db` |
| Étudiants Service | `backend/etudiants-service` | `3006` | `student_db` |
| Frontend (React + Vite) | `frontend/soa` | `5173` | — |

- All backend microservices communicate over **SOAP / WSDL** (`/soap/auth`, `/soap/matiere`, `/soap/notes`, `/soap/etudiants`).
- `authentication-service` issues and validates JWTs; the other backend services delegate authentication and role checks to it via SOAP.
- The Vite dev server proxies `/soap/*` requests directly to each microservice (see `frontend/soa/vite.config.js`).

## Repository Structure

```text
EduTruck-news/
├── backend/
│   ├── authentication-service/   # Users, auth, password resets, profile pictures, private lists
│   ├── etudiants-service/        # Student academic profiles, group assignment, messaging
│   ├── matiere_service/          # Subjects, teacher specialties, teacher-subject assignments
│   ├── notes-service/            # Evaluations, grades, submissions, validation workflow, stats
│   └── seed-demo.js              # End-to-end demo dataset seeder
├── Database/                     # Standalone Sequelize migrations & seeders per database
├── frontend/
│   └── soa/                      # React 19 + Vite frontend (Admin, Teacher, Student portals)
├── test-harness/                 # Sandbox-only integration and service verification scripts
└── start.bat                     # Windows quick-start launcher for all services & frontend
```

## Prerequisites

- **Node.js** 18+ and **npm**
- **PostgreSQL** 13+ running locally on port `5432`

## Setup

### 1. Create the PostgreSQL databases

```sql
CREATE DATABASE authentication_db;
CREATE DATABASE student_db;
CREATE DATABASE matiere_db;
CREATE DATABASE notes_db;
```

### 2. Configure environment variables

Each backend service includes a `.env.example` template. Copy it to `.env` and fill in your local credentials:

```powershell
Copy-Item backend/authentication-service/.env.example backend/authentication-service/.env
Copy-Item backend/etudiants-service/.env.example backend/etudiants-service/.env
Copy-Item backend/matiere_service/.env.example backend/matiere_service/.env
Copy-Item backend/notes-service/.env.example backend/notes-service/.env
```

> **Note:** Never commit `.env` files. Only `.env.example` templates are tracked in Git.

### 3. Install dependencies

Install dependencies in each service and in `frontend/soa`:

```powershell
cd backend/authentication-service && npm install && cd ../..
cd backend/etudiants-service && npm install && cd ../..
cd backend/matiere_service && npm install && cd ../..
cd backend/notes-service && npm install && cd ../..
cd frontend/soa && npm install && cd ../..
```

### 4. Run database migrations and seeders

See [Database/README.md](Database/README.md) for the full standalone migration and seeder guide for all four databases, or run migrations from `Database/` or each service directory.

To populate a quick demo dataset (admin, teacher, two students, subjects, and sample messages) after migrations:

```powershell
node backend/seed-demo.js
```

## Running the Application

### Windows (all services + frontend)

```bat
start.bat
```

`start.bat` checks PostgreSQL on port `5432`, creates missing `.env` files from `.env.example`, installs missing dependencies, starts all four backend services and the Vite dev server, and opens `http://localhost:5173`.

### Manual startup

Run each in its own terminal:

```powershell
cd backend/authentication-service && npm run dev
cd backend/matiere_service && npm run dev
cd backend/notes-service && npm run dev
cd backend/etudiants-service && npm run dev
cd frontend/soa && npm run dev
```

## Testing & Verification

- **Frontend lint & production build:**
  ```powershell
  cd frontend/soa
  npm run lint
  npm run build
  ```
- **Auth controller unit test (mocked):**
  ```powershell
  cd backend/authentication-service
  node --test src/controllers/verifierEtudiant.test.js
  ```
- **Étudiants service unit tests:**
  ```powershell
  cd backend/etudiants-service
  npm test
  ```
- **Sandbox integration scripts:** See [test-harness/README.txt](test-harness/README.txt) (sandbox databases only — never point at production databases).
