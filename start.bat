@echo off
setlocal EnableExtensions

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"

echo ============================================================
echo   EduTruck - Demarrage automatique de tous les serveurs
echo ============================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERREUR] Node.js est introuvable dans le PATH.
  goto :error
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERREUR] npm est introuvable dans le PATH.
  goto :error
)

call :check_port 5432
if errorlevel 1 (
  echo [ATTENTION] PostgreSQL ne repond pas sur le port 5432.
  echo             Assurez-vous que le service PostgreSQL est demarre.
  echo.
)

call :ensure_env_backend "backend\authentication-service"
call :ensure_env_backend "backend\etudiants-service"
call :ensure_env_backend "backend\matiere_service"
call :ensure_env_backend "backend\notes-service"

call :ensure_deps "backend\authentication-service"
if errorlevel 1 goto :error
call :ensure_deps "backend\etudiants-service"
if errorlevel 1 goto :error
call :ensure_deps "backend\matiere_service"
if errorlevel 1 goto :error
call :ensure_deps "backend\notes-service"
if errorlevel 1 goto :error
call :ensure_deps "frontend\soa"
if errorlevel 1 goto :error

echo.
call :start_service "EduTruck - Auth Service (3002)" "backend\authentication-service" 3002 "npm run dev"
call :start_service "EduTruck - Matiere Service (3004)" "backend\matiere_service" 3004 "npm run dev"
call :start_service "EduTruck - Notes Service (3005)" "backend\notes-service" 3005 "npm run dev"
call :start_service "EduTruck - Etudiants Service (3006)" "backend\etudiants-service" 3006 "npm run dev"
call :start_service "EduTruck - Frontend Vite (5173)" "frontend\soa" 5173 "npm run dev"

echo.
echo Attente du frontend sur http://localhost:5173...
call :wait_port 5173 20
if errorlevel 1 (
  echo [ATTENTION] Le frontend ne repond pas encore sur le port 5173.
) else (
  echo [NAVIGATEUR] Ouverture de http://localhost:5173 dans Microsoft Edge...
  start "" msedge "http://localhost:5173" 2>nul || start "" "http://localhost:5173"
)

echo.
echo ============================================================
echo   Tous les serveurs ont ete lances :
echo     - Authentication Service : http://localhost:3002
echo     - Matiere Service        : http://localhost:3004
echo     - Notes Service          : http://localhost:3005
echo     - Etudiants Service      : http://localhost:3006
echo     - Frontend (React/Vite)  : http://localhost:5173
echo ============================================================
echo.
if /I not "%EDUTRUCK_NO_PAUSE%"=="1" pause
exit /b 0

:check_port
node -e "const n=require('net'),p=Number(process.argv[1]);const s=n.connect({port:p,host:'localhost'});s.on('connect',()=>{s.destroy();process.exit(0)});s.on('error',()=>process.exit(1));s.setTimeout(500,()=>{s.destroy();process.exit(1)})" %~1 >nul 2>&1
exit /b %errorlevel%

:wait_port
node -e "const n=require('net'),p=Number(process.argv[1]),max=(Number(process.argv[2])||15)*1000,t0=Date.now();function tryConn(){const s=n.connect({port:p,host:'localhost'});s.on('connect',()=>{s.destroy();process.exit(0)});s.on('error',retry);s.setTimeout(500,()=>{s.destroy();retry()})}function retry(){if(Date.now()-t0>=max)process.exit(1);setTimeout(tryConn,400)}tryConn()" %~1 %~2 >nul 2>&1
exit /b %errorlevel%

:ensure_env_backend
if not exist "%ROOT_DIR%\%~1\.env" (
  if exist "%ROOT_DIR%\%~1\.env.example" (
    copy /Y "%ROOT_DIR%\%~1\.env.example" "%ROOT_DIR%\%~1\.env" >nul
  )
)
exit /b 0

:ensure_deps
if not exist "%ROOT_DIR%\%~1\node_modules" (
  echo Installation des dependances dans %~1...
  pushd "%ROOT_DIR%\%~1"
  call npm install --no-audit --no-fund
  if errorlevel 1 goto :pop_error
  popd
)
exit /b 0

:start_service
set "SVC_TITLE=%~1"
set "SVC_DIR=%~2"
set "SVC_PORT=%~3"
set "SVC_CMD=%~4"

call :check_port %SVC_PORT%
if errorlevel 1 goto :do_start_service
echo [OK] %SVC_TITLE% deja actif sur le port %SVC_PORT%.
exit /b 0

:do_start_service
echo [DEMARRAGE] %SVC_TITLE%...
start "%SVC_TITLE%" /D "%ROOT_DIR%\%SVC_DIR%" cmd /k "%SVC_CMD%"
exit /b 0

:pop_error
popd
:error
echo.
echo [ERREUR] Le demarrage a echoue.
if /I not "%EDUTRUCK_NO_PAUSE%"=="1" pause
exit /b 1
