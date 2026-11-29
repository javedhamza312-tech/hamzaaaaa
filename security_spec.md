# HISABPRO GLOBAL — Multi-Business & RBAC Security Specification

## 1. Architecture & Tenant Isolation Invariants
1. **Multi-Business Root Isolation**:
   - Personal / legacy business workspaces live at `/businesses/{uid}` and remain 100% preserved and accessible to their owner without destructive changes.
   - Multi-business workspaces created by users live at `/businesses/{biz_*}` with immutable `ownerId`, `userId`, and `businessId`.
   - Cross-tenant reads and writes across different `{businessId}` roots are unconditionally denied unless the caller is the owner or an `active` member in `/businesses/{businessId}/members/{request.auth.uid}`.
2. **User Profiles & Membership Index**:
   - `/users/{uid}` is strictly readable and writable only by `request.auth.uid == uid` (verified email required for writes).
   - `/users/{uid}/businessMemberships/{businessId}` allows fast workspace switching and requires atomic/verified synchronization with `/businesses/{businessId}/members/{uid}`.
3. **7-Role RBAC Enforcement (Frontend + Firestore Rules + Storage Rules + Cloud Functions)**:
   - Roles: `Owner`, `Admin`, `Accountant`, `Salesperson`, `Cashier`, `Inventory Manager`, `Custom Role`.
   - 18 granular permission flags (`manageBusiness`, `manageTeam`, `viewAccounts`, `manageAccounts`, `manageCustomers`, `manageSuppliers`, `viewInventory`, `manageInventory`, `viewInvoices`, `createInvoices`, `approveInvoices`, `deleteInvoices`, `recordPayments`, `manageExpenses`, `postJournals`, `viewReports`, `viewAuditLogs`, `exportBackup`).
   - Suspended members (`status != 'active'`) lose all read/write access immediately in Firestore and Storage rules.
4. **Privilege Escalation Prevention**:
   - Team members **cannot** update or delete their own `/members/{uid}` document (`request.auth.uid != memberUid`).
   - No invitation or member update can assign or revoke the `Owner` role.
   - Only `isDirectBusinessOwner(businessId)` can invite or modify `Admin` members.
   - Verified email-matched invite acceptance checks `request.auth.token.email.lower() == invite.inviteeEmail` and forces member `role` and `permissions` to match the pending `businessInvites/{inviteId}` document verbatim.
5. **Immutable Audit Logs, Backups, Journal Entries & Payment Records**:
   - `auditLogs` and `backups` can never be modified or deleted (`allow delete: if false` on auditLogs; `allow update, delete: if false` on backups).
   - `journalEntries`, `invoiceItems`, `invoiceTaxes`, and `stockMovements` only allow legacy owner `businessId` backfill when `!('businessId' in existing())`, preserving financial immutability.
6. **Firebase Storage Tenant Isolation (`storage.rules`)**:
   - User avatars (`/users/{uid}/avatar/*`): owner-only write, PNG/JPG/WebP, max 5 MB.
   - Business logos (`/businesses/{businessId}/logos/*`): `Owner`/`Admin`/`manageBusiness`, PNG/JPG/WebP, max 5 MB.
   - Invoice PDFs, Customer/Supplier attachments, Expense receipts: tenant member with matching role/permission, PDF/PNG/JPG/WebP only, max 10 MB.
7. **App Check & Cloud Functions**:
   - Optional reCAPTCHA v3 App Check initializes cleanly when `VITE_FIREBASE_APP_CHECK_SITE_KEY` is configured.
   - Cloud Functions v2 (`createBusiness`, `inviteBusinessMember`, `acceptBusinessInvitation`, `updateMemberRole`, `approveVoucher`, `migrateLegacyBusiness`) enforce server-side authentication, verified email checks, and RBAC authorization.

## 2. Adversarial Security Test Matrix
1. **Cross-Tenant Read**: User B attempts `get` on `/businesses/{bizA}/accounts/acc1` -> DENIED.
2. **Cross-Tenant List**: User B attempts `list` on `/businesses/{bizA}/vouchers` -> DENIED.
3. **Self-Role Escalation**: Cashier updates own `/businesses/{bizA}/members/{cashierUid}` to `Admin` -> DENIED (`request.auth.uid != memberUid`).
4. **Owner Spoofing via Invite**: Admin invites email with `role: 'Owner'` -> DENIED (`role != 'Owner'`).
5. **Unverified Invite Hijack**: User C with mismatched or unverified email accepts invite for User B -> DENIED (`email_verified == true` and lowercase email match).
6. **Suspended Member Access**: Member with `status == 'suspended'` reads `/businesses/{bizA}/vouchers` -> DENIED (`isActiveMember` requires `status == 'active'`).
7. **Cashier Unauthorized Journal / Delete**: Cashier deletes `/businesses/{bizA}/vouchers/v1` or posts `journal` -> DENIED (`hasPerm('deleteInvoices')`, `hasPerm('postJournals')`).
8. **Shadow Field Injection**: Member writes `Account` with extra `isAdmin: true` -> DENIED (`hasOnly` schema check).
9. **Oversized String / Array Bomb**: Creating `Voucher` with > 50 items or > 128 char ID -> DENIED.
10. **Negative Debit / Credit / Amount Manipulation**: Creating `JournalEntry` or `Expense` with negative numbers -> DENIED.
11. **Audit Log & Backup Tampering**: Any user attempts `delete` on `auditLogs` or `update`/`delete` on `backups` -> DENIED.
12. **Storage MIME / Cross-Tenant Upload**: Uploading `.html`/`.exe` or uploading to another business's folder -> DENIED.
