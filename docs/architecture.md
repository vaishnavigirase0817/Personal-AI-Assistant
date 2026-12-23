# Personal AI Assistant — Architecture

## Overview

Personal AI Assistant is a multi-user AI device-control platform designed to run across Windows and Android (future). The system strictly separates **task planning**, **permission/authorization**, and **local device execution** so no planner output or frontend input can execute unvalidated system operations.

## Core Layers

```text
+---------------------------------------------------------------+
|  Client UI (apps/desktop React + Vite, Permanent Light Theme) |
|  - Natural-language task planner (taskPlanner.js)             |
|  - Code synthesis module (codeGenerator.js)                   |
|  - Dependency-ordered plan runner & TaskPlanCard UI           |
+------------------------------+--------------------------------+
                               | contextBridge (window.desktopAPI)
                               v
+---------------------------------------------------------------+
|  Electron Main Process (apps/desktop/electron/main.cjs)       |
|  - BrowserWindow security boundary (sandbox, CSP, nav lock)   |
|  - Authoritative permission policy (safeActions/workspace)    |
|  - Validates IPC sender, payload, and risk-based approval     |
+------------------------------+--------------------------------+
                               | Validated Action Request
                               v
+---------------------------------------------------------------+
|  Local Windows Device Agent (electron/deviceAgent.cjs)        |
|  - Re-validates against shared/actions.cjs contracts          |
|  - Enforces strict allowlists & workspace root containment    |
|  - Executes safe OS primitives (never arbitrary shell strings) |
+---------------------------------------------------------------+
```

## Multi-Step Task Execution Flow

1. User submits a compound instruction (e.g., *"Open VS Code and write a Java program to check whether a number is prime"*).
2. `taskPlanner.js` decomposes the instruction into dependency-linked steps (`create_folder` → `write_file` → `verify_file` → `open_in_vscode`).
3. `App.jsx` executes steps sequentially, respecting `dependsOn` links and risk-based permissions:
   - Safe/ordinary steps run directly when enabled in Settings.
   - Destructive or overwrite steps pause at `awaiting_approval` until the user clicks **Approve & Continue** or **Deny**.
   - If any prerequisite fails or is denied, dependent steps are marked `blocked` and the assistant reports the exact failure.
4. For VS Code tasks, files are created, written, and verified on disk inside an authorized user root (`Documents`, `Desktop`, or `Downloads`), then opened cleanly in Visual Studio Code via `Code.exe` arguments with `shell: false`.
