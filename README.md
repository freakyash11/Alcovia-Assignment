# Alcovia Sync

An offline-first mobile app and backend system built to handle intermittent connectivity gracefully. The app uses a CRDT-inspired operation log (append-only event log) with Lamport clocks to ensure that user progress, focus sessions, and rewards sync deterministically and idempotently across multiple devices, even when offline for long periods.

## How to Run

1. `cd backend && npm install && npm run dev`
2. `cd app && npm install && npx expo start --web`
3. Open Tab 1: http://localhost:8081?clientId=device_A
4. Open Tab 2 (Incognito): http://localhost:8081?clientId=device_B

## How to Import n8n Workflow

1. Open your n8n instance.
2. Click **Add Workflow** > **Import from File** or **Import from URL** (if you have the JSON file locally).
3. Activate the workflow.
4. Copy the resulting Webhook URL and paste it into `backend/.env` under `N8N_WEBHOOK_URL`.
5. Restart the backend to load the new `.env`.

## Conflict Cases Handled

- **Same task updated on both devices (concurrent edits):** Higher Lamport clock wins (last logical write, not last wall-clock write).
- **Task edited on one device, deleted on the other:** Delete always wins (recorded as a tombstone).
- **Same op arriving twice during sync:** Deduplicate by op ID (safely ignores duplicates on retries or cross-device collisions).

## What's Left Out

- **No Auth**: Users are mocked and there is no login flow.
- **No Efficient Delta Sync**: The client performs a full state refresh after pushing its ops. It does not perform an efficient "exchange only what changed" pull for the global state.
- **No Real WhatsApp**: The n8n workflow currently uses a mock sink instead of the actual WhatsApp Business API.

## How to Demo the Two-Device Scenario

1. Open Tab 1 (Device A) and navigate to the **Dev Panel**.
2. Click **[Go Offline]**.
3. Use the **SCENARIOS** buttons to simulate offline activity (e.g., *Complete Focus Session (offline)* or *Mark random task Done (offline)*). Note how the local state updates instantly and ops queue up.
4. Open Tab 2 (Device B), leave it online, and make different changes.
5. Go back to Tab 1, click **[Go Online]**. 
6. Watch the **OP QUEUE** flush its pending operations and the **STUDENT STATE** cleanly converge to reflect both devices' actions deterministically.
