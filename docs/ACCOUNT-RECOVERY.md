# Recovery with a named custodian

Use an unused recovery code if available. A normal password reset leaves the authenticator in place.

When both the authenticator and codes are lost, another named custodian can approve recovery for an enrolled account with a verified email address. In **Offices and access**, assign `account.recover` directly to an individual with a board or administrator role. The assignment alone does not grant document access. The custodian also needs `documents.correct` as a board member or administrator, to add and open the evidence. Keep this authority separate from the accounts that may need help.

1. Verify the requester under the association’s policy. Preserve the evidence in a document kept by **Every office that manages documents**, uploaded while acting as yourself. Those offices can open it. Do not put passwords, authenticator secrets or recovery codes in the evidence.
2. Acting as yourself, open **Account security → Recover another account**. Choose the account and exact document version. Confirm your review. Approval immediately signs out existing devices and invalidates earlier links.
3. The requester receives a single-use message at the existing verified address. Open it within 30 minutes, set a new password, sign in and confirm a fresh authenticator. Save the new recovery codes privately. Social sign-in still requires a confirmed factor.
4. Use **Cancel link** to withdraw an unused approval. A new approval replaces the previous one. An ordinary password reset also cancels pending recovery.

The application records approval, cancellation, failed delivery and completion. Recovery checks the same custodian grant, document access, verified address and enrolled factor again before making changes. Without access to the verified address, this procedure cannot be completed.
