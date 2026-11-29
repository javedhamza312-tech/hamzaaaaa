# HISABPRO GLOBAL — Non-Destructive Multi-Business Data Migration Plan

## Core Guarantee
**Zero Deletion / Zero Balance Alteration:** All existing single-user workspaces stored at `/businesses/{uid}` remain immediately readable, writable, and intact. No existing ledger balances, vouchers, customers, products, journal entries, or stock movements are overwritten, reset, or deleted.

## Step-by-Step Safe Migration Procedure

1. **Step 1 — Dry-Run Inspection (Staging Verification)**
   - Run `analyzeMigrationStatus(user, businessId)` from **More → Businesses & Security → Backup & Migration**.
   - Reports exact counts of existing records across 18 collections (`accounts`, `customers`, `vouchers`, `products`, `journalEntries`, `stockMovements`, etc.) and lists any missing multi-business/RBAC metadata (`businessId`, `ownerId`, `members/{uid}`, `businessMemberships`, `migrationVersion`).
   - Makes zero writes during analysis.

2. **Step 2 — Pre-Migration Full JSON Backup & Manifest**
   - Click **Download Full JSON Backup** (`exportFullBusinessBackupJson`).
   - Captures every collection document and business setting into a local JSON archive AND saves an immutable backup manifest record under `/businesses/{businessId}/backups/{backupId}`.
   - Backup manifests cannot be modified or deleted by client rules (`allow update, delete: if false`).

3. **Step 3 — Idempotent Non-Destructive Upgrade**
   - Click **Run Safe Non-Destructive Migration** (`runNonDestructiveMigration`, calling Cloud Function `migrateLegacyBusiness` or falling back to verified owner-only chunked batches):
     - Ensures `/users/{uid}` profile exists (`uid`, `displayName`, `email`, `phone`, `profileImage`, `accountStatus`, `activeBusinessId`).
     - Tags `/businesses/{uid}` with `businessId: uid`, `ownerId: uid`, and `migrationVersion: 2`.
     - Provisions `/businesses/{uid}/members/{uid}` as `Owner` with full RBAC permissions.
     - Provisions `/users/{uid}/businessMemberships/{uid}` so the business appears in the Multi-Business Switcher.
     - Backfills `businessId: uid` in chunks of up to 350 operations onto legacy subcollection documents that lack `businessId`.
     - Logs an immutable audit entry (`MIGRATE_LEGACY_BUSINESS`) in `auditLogs`.

4. **Step 4 — Backward Compatibility for Un-Migrated Workspaces**
   - `firestore.rules` explicitly authorizes `request.auth.uid == businessId` (and legacy `resource.data.userId == request.auth.uid`) even before a user runs Step 3.
   - `BookContext` automatically selects `where('userId', '==', user.uid)` on un-migrated workspaces (`business.migrationVersion < 2`) and switches to `where('businessId', '==', activeBusinessId)` once migrated or when operating inside multi-business workspaces (`biz_*`).

5. **Step 5 — Multi-Business Creation & Team RBAC Onboarding**
   - Additional businesses are created under `/businesses/biz_{id}` with their own isolated subcollections, chart of accounts, default Main Warehouse, and `Owner` membership.
   - Team members join via verified email invitations (`/businessInvites/{inviteId}`) and only receive the permissions defined in their assigned RBAC role (`Admin`, `Accountant`, `Salesperson`, `Cashier`, `Inventory Manager`, or `Custom Role`).

6. **Rollback / Recovery**
   - If a client rollback is ever needed, revert application queries or use the timestamped JSON backup downloaded in Step 2. Because migration only *adds* `businessId`, `ownerId`, and RBAC membership metadata without changing accounting numbers, zero historical data is lost.
