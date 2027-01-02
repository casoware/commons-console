# Voting

Each contest has one of two kinds of ballot, chosen in its draft.

| Ballots | Where they are cast and counted | What the application holds |
|---|---|---|
| Recorded | Here: online, on paper entered by the registrar, or in person | Every ballot with its choices. It can be traced to the home in the database. Screens, receipts, live hints and result PDFs leave individual choices out. |
| Secret | Outside the application, by tellers | Who was given a ballot, who returned one, and the tellers' certificate with the totals. No choice, and no field for one. |

The application does not cast secret ballots itself. Never use a recorded contest for a secret vote. A [pilot with a separate election server](guide/secret-ballot-pilot.md) is documented for invented elections only.

## Roles

Assign only the actions each person needs, through an office or a board term where applicable. An officer or director past the expected end of their term still votes and acts until somebody [ends the term](guide/offices.md#decisions-due). Give the rights to count and to certify for one vote only, with a day on which they stop.

| Action | Use |
|---|---|
| `voting.manage` | Draft questions and replace drafts before opening. The linked meeting must be visible on the organizer's calendar. |
| `voting.register` | Freeze the register, resolve eligibility, set the votes a home carries, verify proxies, check in voters, record paper proxies and paper or in-person ballots, and void a mis-entered one. For a secret ballot, mark what was issued and returned. |
| `voting.approve` | Review the register, approve the schedule, close the contest or void it with a reason. |
| `voting.cast` | Exercise a membership entitlement online as a currently approved owner or representative for a specific home. |
| `voting.proxy` | Volunteer for another property as an eligible member with a current home approval and this property grant. |
| `voting.board` | Include a named board voter in the board register. |
| `voting.observe` | Follow turnout and quorum, without the individual register. |
| `voting.count` | Count or recount locked ballots. For a secret ballot, enter the tellers' certificate. |
| `voting.certify` | Certify the outcome of binding business, confirm a certificate somebody else entered, and record how the chair decided a tie. |

## Before opening

Create one contest per question. Enter nominations and biographies for an election. Set the number of seats, selection limit, cutoff, channels, dates, quorum count and method, abstention treatment, approval needed, tie rule and proxy policy. A binding vote requires the adopted rule reference and approval. The application cannot verify the legal sufficiency of the referenced rule. Use nonbinding polls for advisory questions.

Approval is an exact fraction: a majority (more than 1/2), two thirds (at least 2/3), three quarters (at least 3/4), no minimum, or a custom fraction with "at least" or "more than". Choose what it is a share of: all eligible entitlements, all ballots cast, or ballots cast without abstentions. The comparison uses whole numbers and never rounds. 66 of 99 meets two thirds, 66 of 100 does not, and 50 of 100 is not a majority. Votes saved earlier with a percentage keep it as "at least" that many hundredths.

### Values that come from your adopted rules

The application suggests none of these and checks none of them against a law or a declaration. A binding contest cannot open until they are entered.

- who votes: properties or named board seats, the cutoff date, representatives and joint owners
- the votes each home carries. One, unless the registrar sets another number before the contest opens
- how many votes a ballot has: one for each nominee chosen, or cumulative
- quorum, approval needed, abstentions, and who decides a tie
- proxies, channels, and the opening and closing times
- whether a past-due balance matters

**Homes with a past-due balance** vote like every other home unless the contest says otherwise. Hold them only if an adopted rule makes voting depend on standing. The homes with an installment due before the cutoff and still unpaid then start as contested, and the registrar decides each one. The application never excludes a home by itself. A registrar without accounting rights has to ask the treasurer why a home is held.

### Cumulative voting

An election can let each home spread its votes freely. A home has as many votes as there are open seats, times the votes it carries. With three seats it can give one nominee three votes, or two and one, or one each. The ballot shows how many votes are left. The server and the database refuse a ballot with more. Unused votes are allowed, and the voter sees them before confirming.

The seats go to the nominees with the most votes, without a minimum share. If nominees tie for the last seats, the result names them and leaves the seats open. Somebody with `voting.certify` records whom the chair chose, how and under which rule. The application never breaks a tie itself. The recorded decision applies as long as the same nominees are tied. It cannot be edited. A later decision about the same tie takes its place, and both stay on record.

Cumulative voting is off unless the contest sets it. It works for recorded and secret ballots.

### Quorum and the register

Quorum is a whole number of entitlements. If the adopted rule is a share of the homes, work out the count from the register and round up as the rule requires.

The membership register uses active properties with ownership covering the cutoff date. It includes permitted representatives of those owners. Co-owners share one exercise per property. Joint authorities requiring designation start contested. Board questions use separately dated named board voting grants and their own quorum. Neither an email address nor meeting attendance gives someone an entitlement.

The register records each owner's or representative's relationship to the property, not their account. Somebody on the register whose account is approved later can still vote online for that home. Ownership or representation recorded after the register was frozen adds nobody.

The registrar must review and document exceptions before approval. The application rechecks the dated register on approval. Correct the source record and replace the draft to generate a fresh revision when needed. After opening, review transfers and disputes explicitly. Online voting requires current authority. A frozen paper authority still requires registrar verification. Void and retain a contest if the rules or register need replacement.

From approval until the contest is locked, the meeting's date, time, type and audience cannot change and the meeting cannot be cancelled. Other [meeting edits](MEETINGS.md#calendar-and-annual-work) do not stop voting. A contest that is still a draft or in review must be replaced after such a change.

## During and after voting

- A proxy volunteer shares their code for the contest, such as `PROXY-K7Q42`, directly with the grantor. The grantor appoints the volunteer, who accepts. The registrar verifies the evidence. A verified proxy replaces direct authority for that entitlement. The grantor can revoke or, when permitted, substitute before check-in or voting. A substitute must accept and pass verification again.
- For a proxy received on paper, the registrar records who signed it, the holder named on it, when it arrived and where the paper is filed, with a scan if available. Neither person needs an account. Choose a volunteer's account only if the holder should vote online. Verification by the registrar takes the place of online acceptance. A registrar can also record a revocation received outside the portal, with a reason.
- Check in each property once on meeting day. The check-in adds the person to the meeting attendance and counts for every open question of that meeting, including one opened later that day. It does not reach a question where that person holds no current authority, such as a proxy given for another question only. Somebody who already voted can still be checked in. An in-person ballot needs the check-in. Review the displayed property or board seat and selections before confirming. Keep evidence references free of ballot selections. Online, paper and in-person recordings share one transactional check. Receipts confirm participation only.
- Monitoring uses private server-sent refresh hints and rechecks permissions on each read. The deadline stops online voting. Until the contest is locked, the registrar can still enter paper and in-person ballots that arrived before the deadline, with the time each was received. Close all channels to lock the contest.
- Before locking, a registrar can void a mis-entered paper or in-person ballot with a reason and enter it again. The voided entry and its reason are retained. Online votes cannot be voided, and nothing changes after locking.
- Resolve remaining contested authority before counting. Quorum may use voting participation, check-in or either. An abstention can count as participation under the saved rule. Excluded interests are omitted.
- The approval needed applies to the configured share. Qualifying choices with positive support rank by votes up to the seat limit. A tie at the boundary leaves those positions unresolved. Follow the recorded treatment and create a separate runoff when required. A missing quorum yields no winners.
- In a secret contest, returning a ballot counts as voting for the quorum, blank or not. The application cannot know which home left its ballot blank.
- Review results before certification. Certification records the outcome including exceptions, ties or failure to reach quorum. Polls remain nonbinding and cannot be certified. Recounts use the same terms and preserve previous results. The PDF is an aggregate report.

If the required procedure differs from these options, keep the binding contest closed.

## Secret ballots counted outside

Set **Ballots** to **Secret, cast and counted outside the application** in the draft. The register, the proxies, the quorum and the meeting check-in work as for a recorded contest.

### The ballot register

1. Before the contest opens, set the votes of each home that carries more than one.
2. Once it is open, select the homes that get a ballot and mark them issued: an online credential, a paper ballot, or a paper ballot at the meeting. Select with a click, **Shift** and a click, **Shift** and the arrow keys, or paste a list of addresses or identifiers.
3. When a ballot comes back, mark it returned with the day it arrived. Return the envelope to the tellers unopened.
4. Lock the contest when every ballot received on time is marked. The register cannot change afterwards.

A home has one live ballot across online, proxy and paper. If a verified proxy is on file, the ballot goes to the proxy holder and the home gets no other. A lost or spoiled ballot is replaced: the old one is void with a reason, and the new one refers to it. A returned ballot is in the box and cannot be exchanged or taken out. Only a mark made by mistake can be voided.

The register keeps the day a ballot returned, not the time, so that the order of arrival is not on record. Where a recorded contest asks for a note about one home, this one offers a fixed list of reasons. Nobody can write down how a home voted.

### The certificate

The tellers count and sign a certificate. It needs the votes for each option, the ballots issued, returned, spoiled and blank, the tellers' names and roles, how and when they counted.

1. Somebody with `voting.count` enters the figures and adds the signed file.
2. Somebody else with `voting.certify` opens the file, compares it and confirms. The person who entered it cannot confirm it, whatever rights they hold.
3. The confirmed result is published to the members of the contest and appears on the meeting record. It cannot be changed.

The application refuses figures that do not add up:

- more ballots issued than homes are entitled, more returned than issued, or more spoiled and blank ones than returned
- more votes than the ballots that count can carry, or more for one option than a ballot allows

If the certificate and the register disagree about the ballots issued or returned, the entry needs an explanation. Spoiled ballots count for the quorum and not for the share that an option needs.

To correct a confirmed certificate, enter a new one that says why. It names the one it replaces, goes through the same two people, and both stay on record.

If homes carry different numbers of votes, a certificate does not say how many votes the returned ballots had together. Such a contest opens only if the approval is a share of all eligible votes or has no minimum.

### What a secret ballot still shows

- The registrar sees who returned a ballot. Each member sees it for their own home only.
- Totals can give a choice away. That happens if very few ballots return, if all of them agree, or if one home carries a number of votes no other home has. Decide before opening whether the contest is large enough.
- Ballots must carry no address, number or mark. Keep outer envelopes with names apart from the ballots, and have the tellers separate them before they open any.
- The signed file is open to people with `voting.count` or `voting.certify`. Leave homes and single ballots out of it. The application refuses an address in the text fields, but it cannot read the file.

### What goes into a records package

The scope **Votes, registers and certificates** in [Export](MIGRATION-PREVIEWS.md#export) needs `custody.export` and `voting.certify`. It has the contests drafted in the period with their rules, register, participation, issued ballots, results, certificates, tie decisions, history and signed files. It says which homes took part and leaves the choices out, also for recorded ballots.
