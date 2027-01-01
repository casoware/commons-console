# Recorded voting

Only recorded ballots are supported. A recorded ballot is attributable in the database. Screens, receipts, live hints and result PDFs omit individual selections. Never use this workflow for a secret vote. There is no secret flag, credential issuer or secret ballot export.

## Roles

Assign only the actions each person needs, with dated office or board terms where applicable.

| Action | Use |
|---|---|
| `voting.manage` | Draft questions and replace drafts before opening. The linked meeting must be visible on the organizer's calendar. |
| `voting.register` | Freeze the register, resolve eligibility, verify proxies, check in voters, record paper proxies and paper or in-person ballots, and void a mis-entered one. |
| `voting.approve` | Review the register, approve the schedule, close the contest or void it with a reason. |
| `voting.cast` | Exercise a membership entitlement online as a currently approved owner or representative for a specific home. |
| `voting.proxy` | Volunteer for another property as an eligible member with a current home approval and this property grant. |
| `voting.board` | Include a named board voter in the board register. |
| `voting.observe` | Follow turnout and quorum, without the individual register. |
| `voting.count` and `voting.certify` | Count or recount locked ballots and certify the outcome of binding business, respectively. |

## Before opening

Create one contest per question. Enter nominations and biographies for an election. Set the number of seats, selection limit, cutoff, channels, dates, quorum count and method, abstention treatment, approval needed, tie rule and proxy policy. A binding vote requires the adopted rule reference and approval. The application cannot verify the legal sufficiency of the referenced rule. Use nonbinding polls for advisory questions.

Approval is an exact fraction: a majority (more than 1/2), two thirds (at least 2/3), three quarters (at least 3/4), no minimum, or a custom fraction with "at least" or "more than". Choose what it is a share of: all eligible entitlements, all ballots cast, or ballots cast without abstentions. The comparison uses whole numbers and never rounds. 66 of 99 meets two thirds, 66 of 100 does not, and 50 of 100 is not a majority. Votes saved earlier with a percentage keep it as "at least" that many hundredths.

Quorum is a whole number of entitlements. If the adopted rule is a share of the homes, work out the count from the register and round up as the rule requires.

The membership register uses active properties with ownership covering the cutoff date. It includes permitted representatives of those owners. Co-owners share one exercise per property. Joint authorities requiring designation start contested. Board questions use separately dated named board voting grants and their own quorum. Neither an email address nor meeting attendance gives someone an entitlement.

The register records each owner's or representative's relationship to the property, not their account. Somebody on the register whose account is approved later can still vote online for that home. Ownership or representation recorded after the register was frozen adds nobody.

The registrar must review and document exceptions before approval. The application rechecks the dated register on approval. Correct the source record and replace the draft to generate a fresh revision when needed. After opening, review transfers and disputes explicitly. Online voting requires current authority. A frozen paper authority still requires registrar verification. Void and retain a contest if the rules or register need replacement.

From approval until the contest is locked, the meeting's date, time, type and audience cannot change and the meeting cannot be cancelled. Other [meeting edits](MEETINGS.md#calendar-and-annual-work) do not stop voting. A contest that is still a draft or in review must be replaced after such a change.

## During and after voting

- A proxy volunteer shares their contest code directly with the grantor. The grantor appoints the volunteer, who accepts. The registrar verifies the evidence. A verified proxy replaces direct authority for that entitlement. The grantor can revoke or, when permitted, substitute before check-in or voting. A substitute must accept and pass verification again.
- For a proxy received on paper, the registrar records who signed it, the holder named on it, when it arrived and where the paper is filed, with a scan if available. Neither person needs an account. Choose a volunteer's account only if the holder should vote online. Verification by the registrar takes the place of online acceptance. A registrar can also record a revocation received outside the portal, with a reason.
- Check in each property once on meeting day. The check-in adds the person to the meeting attendance and counts for every open question of that meeting, including one opened later that day. It does not reach a question where that person holds no current authority, such as a proxy given for another question only. Somebody who already voted can still be checked in. An in-person ballot needs the check-in. Review the displayed property or board seat and selections before confirming. Keep evidence references free of ballot selections. Online, paper and in-person recordings share one transactional check. Receipts confirm participation only.
- Monitoring uses private server-sent refresh hints and rechecks permissions on each read. The deadline stops online voting. Until the contest is locked, the registrar can still enter paper and in-person ballots that arrived before the deadline, with the time each was received. Close all channels to lock the contest.
- Before locking, a registrar can void a mis-entered paper or in-person ballot with a reason and enter it again. The voided entry and its reason are retained. Online votes cannot be voided, and nothing changes after locking.
- Resolve remaining contested authority before counting. Quorum may use voting participation, check-in or either. An abstention can count as participation under the saved rule. Excluded interests are omitted.
- The approval needed applies to the configured share. Qualifying choices with positive support rank by votes up to the seat limit. A tie at the boundary leaves those positions unresolved. Follow the recorded treatment and create a separate runoff when required. A missing quorum yields no winners.
- Review results before certification. Certification records the outcome including exceptions, ties or failure to reach quorum. Polls remain nonbinding and cannot be certified. Recounts use the same terms and preserve previous results. The PDF is an aggregate report.

If the required procedure differs from these options, keep the binding contest closed. Independent review of the precise voting implementation, identity separation, trustees, all voting channels, logs, backup and recovery procedures must precede any future secret workflow.
