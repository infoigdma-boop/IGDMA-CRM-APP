# IGDMA Agency CRM & iChat Security Specification

## 1. Data Invariants
1. **Verified Identity Gate**: Every authenticated read/write requires `request.auth != null && request.auth.token.email_verified == true`.
2. **Role Resolution Integrity**: Users cannot self-assign privileged roles on `crm_users/{uid}` creation unless their verified email equals the bootstrap owner (`info.igdma@gmail.com`) or matches a pre-assigned `email_roles/{emailLower}` record authored by Owner/Admin.
3. **Immutable Audit Trail**: `crm_audit_log/{logId}` is strictly append-only (`update` and `delete` always denied) and requires `actorUid == request.auth.uid`.
4. **Client Data Isolation**: Users with role `Client` may only access records whose `clientId` appears in their `crm_users/{uid}.clientIds` list, and may never access sales pipeline collections (`crm_companies`, `crm_contacts`, `crm_leads`, `crm_deals`), `crm_expenses`, `crm_time_logs`, or `crm_audit_log`.
5. **PII Separation**: Staff directory listings use `crm_staff_public/{uid}` (no email or phone). `crm_users/{uid}` reads are restricted to the owner of the record or verified staff.
6. **Master Gate on iChat Subcollections**: Read/write access to `ichat_rooms/{roomId}/messages/{messageId}` verifies live access to parent `ichat_rooms/{roomId}`.
7. **Strict Validation & Size Bounds**: Every create and update validates allowed keys, field types, enum values, string lengths, list sizes, and ID patterns to prevent shadow fields and resource exhaustion.
8. **Notification Scoping**: Users can only read, update, or delete their own `crm_notifications/{notifId}` where `recipientUid == request.auth.uid`.

## 2. Adversarial "Dirty Dozen" Payloads (All Must Return PERMISSION_DENIED)
1. **Self-Admin Signup**: Client user creates `crm_users/u1` with `{ role: "Owner", clientIds: [] }` when email is not bootstrap owner or pre-assigned.
2. **Unverified Bootstrap Email Spoof**: Token has `email: "info.igdma@gmail.com"` with `email_verified: false`.
3. **Role Escalation Update**: Staff member updates own `crm_users/u1` with `{ role: "Admin" }`.
4. **Shadow Field Injection**: Creating `crm_leads/l1` with extra field `{ isApproved: true }`.
5. **Cross-Client Invoice Read**: Client A (`clientIds: ["c1"]`) reads `crm_invoices/inv2` with `clientId: "c2"`.
6. **Expense Access by Manager or Client**: Manager or Client attempts to read or create `crm_expenses/e1`.
7. **Audit Log Tampering**: Owner attempts to `update` or `delete` `crm_audit_log/a1`.
8. **ID Poisoning**: Creating `crm_tasks/` with a 200-char ID or invalid characters (`../hack`).
9. **Sender Spoofing in iChat**: User `u1` creates message in `ichat_rooms/general/messages/m1` with `senderUid: "u2"`.
10. **Unauthorized `#finance` Channel Read**: `Team Member` or `Client` reads `ichat_rooms/finance`.
11. **Client Task Scope Creep**: Client updates `crm_tasks/t1` modifying `estimatedHours` instead of only `clientApprovalStatus`/`clientFeedback`/`status`/`updatedAt`.
12. **Oversized String Value Poisoning**: Creating `crm_leads/l2` with a 50KB `notes` field exceeding 2000 chars.
