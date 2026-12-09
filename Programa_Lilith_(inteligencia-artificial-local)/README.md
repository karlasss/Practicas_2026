# LILITH

Asistente de IA **local, privado y ligero** para Windows. Electron + Node.js + PostgreSQL + Ollama.
Todo corre en tu equipo (127.0.0.1); no usa internet ni telemetría una vez instalado.

## Requisitos (se instalan una sola vez, con internet)
1. **Node.js 20+** (solo para desarrollo/ejecutar desde código).
2. **PostgreSQL** local en `127.0.0.1:5432`, con el servicio en inicio **Automático**.
3. **Ollama para Windows** (https://ollama.com) y el modelo: `ollama pull qwen2.5:0.5b`.

Después de esto Lilith funciona sin conexión a internet.

## Instalación desde código
```powershell
npm install
copy .env.example .env      # edita .env y pon tu PGPASSWORD
npm run db:init             # crea lilith_db y las tablas
npm start
```
Variables de `.env`: `PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD`, `OLLAMA_HOST`, `OLLAMA_MODEL`,
`LILITH_MAX_CONTEXT_MESSAGES` (10), `LILITH_OLLAMA_NUM_CTX` (2048), `LILITH_MAX_FILE_BYTES` (524288).
Solo se aceptan hosts locales. Reinicia Lilith tras editar `.env`.

## Instalación con el instalador (.exe)
1. Ejecuta `LILITH Setup x.y.z.exe` (elige carpeta, crea accesos directos).
2. Abre Lilith una vez: crea `%APPDATA%\LILITH\.env` desde la plantilla.
3. Edita ese `.env` y pon tu `PGPASSWORD`.
4. Crea la base (una sola vez), con el `database.sql` incluido en `resources` de la carpeta de instalación:
   ```powershell
   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -h 127.0.0.1 -c "CREATE DATABASE lilith_db;"
   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -h 127.0.0.1 -d lilith_db -f "<carpeta de instalación>\resources\database.sql"
   ```
5. Reinicia Lilith. La barra inferior debe mostrar IA **Activo** y base **Conectado**.

### Generar el instalador (desarrollador)
```powershell
npm install --save-dev electron-builder
npm run dist        # genera dist\LILITH Setup *.exe
npm run pack        # solo carpeta sin instalador, para probar rápido
```

## Verificación tras reiniciar el equipo
```powershell
Get-Service postgresql*                       # Status Running, StartType Automatic
Invoke-RestMethod http://127.0.0.1:11434/api/tags   # Ollama responde
```
Si Ollama no arranca solo: `ollama serve`, o activa su inicio automático. Si PostgreSQL no inicia:
`Set-Service <nombre> -StartupType Automatic` (PowerShell como administrador).

## Pruebas
`npm run db:test`, `npm run ollama:test`, `npm run phase5:test`, `npm run phase6:test`,
`npm run phase7:test` (integración + RAM), `npm run smoke` (Electron en modo prueba).

## Funcionalidades
- Chat con respuestas en streaming desde el modelo local, con botón de detener.
- Conversaciones guardadas en PostgreSQL: historial, abrir y eliminar, borrado total con confirmación.
- Memoria personal y preferencias: solo se guardan con autorización explícita; se pueden listar y borrar.
- Lectura de documentos `.txt` y `.md` elegidos por el usuario (máx. 512 KB; se envían hasta 9 000 caracteres, ajustados al contexto de Ollama). El documento se conserva durante toda la conversación y los demás formatos (PDF, DOCX, imágenes, etc.) se rechazan en frontend y backend. Prueba: `npm run docs:test`.
- Panel de privacidad: estado de Ollama/PostgreSQL, datos guardados, RAM, registro de eventos de seguridad.
- Seguridad: aislamiento de contexto, sandbox, CSP estricta, sin permisos del navegador, IPC validado, solo localhost.

## Limitaciones conocidas
- Requiere instalar PostgreSQL y Ollama (y descargar el modelo) por separado; el instalador no los incluye.
- Solo Windows x64 está configurado. Sin firma de código: SmartScreen puede mostrar una advertencia.
- Modelo pequeño (qwen2.5:0.5b): respuestas limitadas en razonamiento y precisión.
- Solo `.txt` y `.md`; documentos largos se truncan.
- Usuario único local; sin PIN ni cifrado de la base de datos.
- Categoría de memoria fuera de general/preferencia/proyecto/nota se guarda como "general".
- Si Ollama se cae a mitad de respuesta, el mensaje del usuario queda guardado sin respuesta.
- Sin icono propio de instalador (usa el de Electron).
