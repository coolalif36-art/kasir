# KasirNusa Security Specification (Phase 0: Payload-First Security TDD)

## 1. Data Invariants
1. **Master Gate (Store Isolation):** Every store subcollection (`staff`, `products`, `members`, `transactions`, `stockLogs`) derives access from the parent `/stores/{storeId}` document and active membership in `/stores/{storeId}/staff/{request.auth.uid}`. Revoking a staff member's `active` flag immediately revokes all access.
2. **PII Isolation:** User emails live strictly in `/users/{uid}/private/info` (readable only by `uid == request.auth.uid` or `isAdmin()`). Member phone/email/address live strictly in `/stores/{storeId}/members/{memberId}/private/contact` (readable only by the store owner or `isAdmin()`).
3. **RBAC Privilege Boundaries:**
   - Only verified users (`request.auth.token.email_verified == true`) may write.
   - Cashiers (`role == 'cashier'`) cannot alter product `costPrice`, `priceRetail`, `priceMember`, `priceGold`, `priceWholesale`, `sku`, or delete products; they may only update `stock` and `updatedAt` during sales checkout.
   - Cashiers cannot promote themselves to `owner` or `manager`, nor modify `stores/{storeId}` settings.
   - Only `owner` or `manager` (or `isAdmin()`) may void a completed transaction.
4. **Terminal State Locking:** Once a transaction reaches `status == 'voided'`, no further updates are permitted (except `isAdmin()`).
5. **Temporal & Structural Integrity:** All `createdAt` on create and `updatedAt` on update must equal `request.time`. All document IDs must match `^[a-zA-Z0-9_\-]+$` (length <= 128). Every string field enforces strict `.size()` bounds. No shadow fields allowed (`hasOnly`).
6. **Atomicity Guarantee:** Creating a `TransactionItem` requires `existsAfter` on its parent `Transaction`. Creating an owner `StaffMember` requires `existsAfter` on its parent `Store`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow Field Injection on Product Create:** Adding `isFeatured: true` to `/stores/{storeId}/products/{productId}`.
2. **Self-Assigned Admin/Owner Escalation:** Cashier attempting to update `/stores/{storeId}/staff/{cashierUid}` with `{ role: "owner", updatedAt: serverTimestamp() }`.
3. **Cashier Cost-Price Tampering:** Cashier attempting to update `costPrice` or `priceRetail` on `/stores/{storeId}/products/{productId}` instead of only `stock` and `updatedAt`.
4. **Unverified Email Spoofing:** User with `email: "coolalif36@gmail.com"` and `email_verified: false` attempting to read or write another user's store.
5. **PII Blanket Read on Member Contact:** Non-owner authenticated user (or cashier) calling `get` on `/stores/{storeId}/members/{memberId}/private/contact`.
6. **PII Blanket Read on User Private Info:** User B calling `get` on `/users/userA/private/info`.
7. **ID Poisoning Attack:** Creating a product with a 200-character or special-character document ID (`../../etc/passwd`).
8. **Client Timestamp Forgery:** Creating a transaction with a backdated client timestamp `createdAt: Timestamp.fromDate(new Date('2020-01-01'))` instead of `request.time`.
9. **Terminal State Violation (Un-Voiding):** Store manager attempting to change a `status: "voided"` transaction back to `status: "completed"`.
10. **Orphaned Transaction Item:** Creating `/stores/{storeId}/transactions/nonExistentTx/items/item1` when parent transaction does not exist.
11. **Identity Spoofing on Transaction:** Cashier A creating a transaction with `cashierId: "cashierB"`.
12. **Blanket Collection Scraping:** Authenticated User B executing an unscoped `list` query on `/stores/{storeA}/products` or `/stores`.
