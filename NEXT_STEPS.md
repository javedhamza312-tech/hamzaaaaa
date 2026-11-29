# Next Steps

## For the owner (needs your action)
1. Merge PR #3 (`fix/recover-hidden-system-accounts`) and the PR for `feat/audit-and-hardening`. Vercel redeploys `main`.
2. Sign in as the business owner, open **Accounts → Repair Chart of Accounts**, and confirm the "Missing system ledger accounts" banner is gone. If it isn't, send the banner's "Last repair —" line.
3. Redeploy rules after merging: `firebase deploy --only firestore:rules --project quantum-sublime-hflln` (role list changed for Manager).
4. Redeploy Cloud Functions if you use them (`functions/`): Viewer and Manager roles were added to `VALID_ROLES`.
5. Add your Vercel domain under Firebase Auth → Authorized domains (if not done).

## For development
Work through the "Open" list in `IMPLEMENTATION_PLAN.md`, top first. After any `firestore.rules` change run:
```
cd tests/firestore-rules && npm install && npm test   # needs Java
```
and the unit suites:
```
npx tsx tests/chartOfAccountsPosting.test.ts
npx tsx tests/multiTenantSecurity.test.ts
```
