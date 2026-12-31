# Recorded voting

Only recorded ballots are supported. A recorded ballot is attributable in the database. Screens, receipts, live hints and result PDFs omit individual selections. Never use this workflow for a secret vote. There is no secret flag, credential issuer or secret ballot export.

## Roles

Assign only the actions each person needs, with dated office or board terms where applicable.

| Action | Use |
|---|---|
| `voting.manage` | Draft questions and replace drafts before opening. The linked meeting must be visible on the organizer's calendar. |
| `voting.register` | Freeze the register, resolve eligibility, verify proxies, check in voters and record paper or in-person ballots. |
| `voting.approve` | Review the register, approve the schedule, close the contest or void it with a reason. |
| `voting.cast` | Exercise a membership entitlement online as a currently approved owner or representative for a specific home. |
| `voting.proxy` | Volunteer for another property as an eligible member with a current home approval and this property grant. |
| `voting.board` | Include a named board voter in the board register. |
| `voting.observe` | Follow turnout and quorum, without the individual register. |
| `voting.count` and `voting.certify` | Count or recount locked ballots and certify the outcome of binding business, respectively. |

## Before opening

Create one contest per question. Enter nominations and biographies for an election. Set the number of seats, selection limit, cutoff, channels, dates, quorum method, abstention treatment, threshold, tie rule and proxy policy. A binding vote requires the adopted rule reference and approval. The application cannot verify the legal sufficiency of the referenced rule. Use nonbinding polls for advisory questions.

The membership register uses active properties with ownership covering the cutoff date. It includes permitted representatives of those owners. Co-owners share one exercise per property. Joint authorities requiring designation start contested. Board questions use separately dated named board voting grants and their own quorum. Neither an email address nor meeting attendance gives someone an entitlement.

The registrar must review and document exceptions before approval. The application rechecks the dated register on approval. Correct the source record and replace the draft to generate a fresh revision when needed. After opening, review transfers and disputes explicitly. Online voting requires current authority. A frozen paper authority still requires registrar verification. Void and retain a contest if the rules or register need replacement.

## During and after voting

- A proxy volunteer shares their contest code directly with the grantor. The grantor appoints the volunteer, who accepts. The registrar verifies the evidence. A verified proxy replaces direct authority for that entitlement. The grantor can revoke or, when permitted, substitute before check-in or voting. A substitute must accept and pass verification again.
- Check in the authorized voter on meeting day for an in-person ballot. Review the displayed property or board seat and selections before confirming. Keep evidence references free of ballot selections. Online, paper and in-person recordings share one transactional check. Receipts confirm participation only.
- Monitoring uses private server-sent refresh hints and rechecks permissions on each read. The deadline stops new recordings. Close all channels to lock the contest. Resolve remaining contested authority before counting. Quorum may use voting participation, check-in or either. An abstention can count as participation under the saved rule. Excluded interests are omitted.
- The minimum percentage applies to the configured base. Qualifying choices with positive support rank by votes up to the seat limit. A tie at the boundary leaves those positions unresolved. Follow the recorded treatment and create a separate runoff when required. A missing quorum yields no winners.
- Review results before certification. Certification records the outcome including exceptions, ties or failure to reach quorum. Polls remain nonbinding and cannot be certified. Recounts use the same terms and preserve previous results. The PDF is an aggregate report.

If the required procedure differs from these options, keep the binding contest closed. Independent review of the precise voting implementation, identity separation, trustees, all voting channels, logs, backup and recovery procedures must precede any future secret workflow.
