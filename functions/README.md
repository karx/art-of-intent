# Art of Intent — Cloud Functions

See [Cloud Functions](../docs/areas/FIREBASE_FUNCTIONS_ARCHITECTURE.md) for the function list and [Contributing](../docs/CONTRIBUTING.md) for tests and deploy order.

```bash
npm install
npm test                 # pure logic
npm run test:rules       # Firestore rules (emulator)
firebase deploy --only functions
```

Configuration lives in `.env` (copy `.env.example`).
