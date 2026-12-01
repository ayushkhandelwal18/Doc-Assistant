# InfraDocs — Infrastructure Document Intelligence

InfraDocs is being built as a separate React/Vite frontend and Node.js API. This
phase sets up the API foundation, PostgreSQL, and Qdrant; it does not yet include
document processing or retrieval features.

## Requirements

- Node.js 20 or newer
- npm
- Docker Desktop with Docker Compose

## First-time setup

From the project root in PowerShell, create your local environment file:

```powershell
Copy-Item .\server\.env.example .\server\.env
Copy-Item .\server\.env.compose.example .\server\.env.compose
```

Open `server\.env` and replace the example PostgreSQL password and JWT secret
with local values. Set `GEMINI_API_KEY` only when you choose to configure Gemini;
do not put API keys in the frontend or commit `server\.env`. Set the same
PostgreSQL user, database, and password in `server\.env.compose`; this separate
file keeps unrelated application secrets out of the database container.

Install the backend dependencies:

```powershell
Set-Location .\server
npm install
npm run prisma:generate
npm run prisma:validate
```

Return to the project root and start PostgreSQL and Qdrant:

```powershell
Set-Location ..
docker compose up -d
docker compose ps
```

Start the API in a second PowerShell window:

```powershell
Set-Location .\server
npm run dev
```

The API listens on `http://localhost:3000`. Its liveness endpoint is
`http://localhost:3000/api/health`. PostgreSQL is available on port `5432`,
Qdrant's HTTP API on port `6333`, and Qdrant gRPC on port `6334`. The database
and vector data persist in Docker-managed volumes.

## Useful commands

Run the API without watch mode:

```powershell
npm start
```

Stop the infrastructure containers while keeping their data:

```powershell
docker compose down
```

To delete the local database and Qdrant data as well, run
`docker compose down --volumes`. This permanently removes those stored volumes.

## Project layout

```text
client/                 React + Vite frontend
server/
  prisma/               Prisma schema
  services/             Backend service modules
  src/
    config/             Environment configuration
    controllers/        Request handlers
    middleware/         Express middleware
    routes/             API routes
  utils/                Shared backend utilities
compose.yaml            PostgreSQL and Qdrant services
```
