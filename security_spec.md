# Security Specification — RekapToll UNS Cloud Firestore

## 1. Data Invariants
1. **Guest/Admin Isolation**: Unauthenticated visitors and non-admin signed-in users may ONLY read `monthlySummaries` and `publicTransactions`. They can never read or write `transactions`, `cards`, `masterDrivers`, `masterVehicles`, `depositHistory`, `spjProfiles`, `telegramEvents`, or `admins`.
2. **No Sensitive Leakage in Public Collections**: `publicTransactions` strictly enforces `hasOnly` with sanitized fields (`maskedCard`, `invoiceMasked`, `driverLabel`, etc.) — `etollNumber`, `gdriveUrl`, `invoiceNumber`, and NIP fields are rejected at the rule layer.
3. **Verified Admin Identity**: Admin access requires `request.auth != null && request.auth.token.email_verified == true` and either the bootstrapped owner email (`andamasnoffice@gmail.com`) or existence of `/admins/$(request.auth.uid)`.
4. **No Base64 Blobs in Firestore**: URL fields (`gdriveUrl`, `proofUrl`) are bounded to 600 characters and must be empty or begin with `https://`.
5. **Immutable Creation Timestamps & Server Time**: `createdAt` is required to equal `request.time` on `create` and remain unchanged on `update`. `updatedAt` must equal `request.time` on both `create` and `update`.
6. **ID Poisoning & Shadow Field Defense**: All single-document operations enforce `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, `<= 128` chars), and every entity validator enforces strict `hasAll` and `hasOnly` plus `.size()` limits on strings and lists.

## 2. The "Dirty Dozen" Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Guest reads full transactions**: Unauthenticated `GET /transactions/tx_1` -> DENIED.
2. **Guest lists cards**: Unauthenticated `LIST /cards` -> DENIED.
3. **Non-admin reads SPJ NIP profile**: Signed-in non-admin `GET /spjProfiles/default` -> DENIED.
4. **Email spoof attack**: Signed-in user with `email: "andamasnoffice@gmail.com"` and `email_verified: false` writing `/cards/card_1` -> DENIED.
5. **Privilege self-escalation**: Non-admin user creating `/admins/<ownUid>` -> DENIED.
6. **Shadow field injection on publicTransactions**: Admin writing `publicTransactions/tx_1` with extra key `gdriveUrl: "https://drive.google.com/secret"` -> DENIED (`hasOnly`).
7. **Base64 blob poisoning**: Admin writing `transactions/tx_1` with `gdriveUrl: "data:image/jpeg;base64,..."` -> DENIED (`^https://`).
8. **ID poisoning attack**: Admin creating `cards/<1.5KB string>` -> DENIED (`isValidId`).
9. **Client timestamp spoofing**: Admin creating `transactions/tx_1` with forged `createdAt` != `request.time` -> DENIED.
10. **Immutable field tampering**: Admin updating `transactions/tx_1` changing `createdAt` -> DENIED.
11. **Oversized list poisoning**: Admin writing `monthlySummaries/2026-09` with `driverSummaries.size() == 150` -> DENIED (`<= 100`).
12. **Type poisoning on update**: Admin updating `depositHistory/dep_1` setting `amount: "five million"` -> DENIED (`is number`).
