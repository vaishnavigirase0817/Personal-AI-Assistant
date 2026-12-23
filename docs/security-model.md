# Personal AI Assistant — Security Model

## Four-Category Risk-Based Permission Policy

1. **Category A — Normal Actions (`normal`, automatic when enabled):**
   - Opening ordinary allowlisted apps (`notepad`, `calculator`, `explorer`, `paint`, `chrome`, `edge`, `vscode`).
   - Opening known folders (`downloads`, `documents`, `desktop`, `pictures`, `music`, `videos`) and listing contents.
   - Creating folders/new files, writing code, reading workspace files, verifying saved files, and opening workspaces/files in VS Code inside authorized user roots (`documents`, `desktop`, `downloads`).
   - Opening normal non-financial, non-authentication `http:`/`https:` URLs and web searches.
2. **Category B — Financial Applications (`financial`, always confirm):**
   - Opening or interacting with recognized UPI, banking, payment, or investment applications/services (`phonepe`, `googlepay`, `paytm`, `bhim`, `paypal`, `zerodha`, `groww`, `hdfc`, `icici`, `sbi`, `kotak`, and recognized financial URLs).
3. **Category C — Authentication & Login (`authentication`, always confirm):**
   - Starting a login workflow, opening account security settings, or opening recognized sign-in endpoints.
   - Passwords, PINs, CVVs, OTPs, and API secrets are never collected, stored, logged, or accepted in action parameters; inline secrets in user text are redacted before storage. Users enter credentials directly in the trusted application.
   - Confirming one authentication step never authorizes unrelated account actions.
4. **Category D — High-Impact Actions (`high_impact`, always confirm):**
   - Initiating payments or transfers (always requires a separate explicit confirmation even if the financial app is already open).
   - Deleting files (`delete_file`) and overwriting existing files (`write_file` when target file exists).
   - Sending emails/messages, installing software, and modifying sensitive OS settings remain blocked/gated.

## Centralized Main-Process Enforcement

- `shared/actions.cjs` (`classifyActionRisk`) classifies every validated request by action type and target purpose (hostname + URL path + parameters), ignoring any planner-supplied risk downgrade.
- `apps/desktop/electron/main.cjs` tracks single-use `requestId` values for confirmation-gated actions so an earlier confirmation can never be replayed for future transactions, and records sanitized status logs without storing secrets.
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, CSP headers, `will-navigate` lock, and default-deny `setPermissionRequestHandler` remain enforced.
