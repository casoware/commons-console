# Secret ballot pilot

How to rehearse an online secret ballot on a separate election server, [Belenios](https://www.belenios.org/), with an invented election.

!!! warning "Invented elections only"
    Nobody independent has reviewed this pilot. Do not use it for a real vote until the [checks below](#before-a-real-vote) are done and a person who did not build or run it has accepted them. Commons Console does not cast secret ballots, does not talk to Belenios and does not include any of it.

The steps and limits here were checked against Belenios 3.4.0. Check them again for the release you run.

## Who does what

Give each part to a different person. One person with two of them can learn or change votes.

| Person | Holds |
|---|---|
| Registrar | The register in Commons Console and the key that says which home each identifier stands for |
| Election administrator | The election on the Belenios server |
| Credential authority | The private voting credentials, sent without the administrator seeing them |
| Trustees, at least two, and not the server's operator | The parts of the key that opens the count |
| Tellers | The paper count and the certificate |

With the default setup the server holds the credentials and the decryption key itself. Whoever runs it could then find out who voted for whom. Use a separate credential authority and outside trustees in the rehearsal too, because that is the setup you want to test.

## What leaves the application

**Voter list for a Belenios pilot** appears in an open secret contest once homes are marked as holding an online credential. The list has one line for each of those homes: an address for sign-in codes if you gave a mail domain, a name for the voter, and the votes the home carries. It never has a person, a lot number, a phone number or a private email address.

| Homes appear as | The line | Use |
|---|---|---|
| Opaque identifiers, without a domain | `,v-4f1c02ab97,1` | The default. No address leaves. The server needs another way to sign voters in, such as a CAS service. |
| Opaque identifiers, with a domain | `v-4f1c02ab97@ballots.example.org,v-4f1c02ab97,1` | The server mails its sign-in codes to aliases on the association's own mail, which passes them on. |
| Street addresses | `,12-Alder-Lane,1` | Only if the association decided that the operator of the server may know which homes vote. You have to confirm it. |

The **key for the registrar** lists the identifier, the home, who received the ballot and its votes. Keep it in the association. Whoever has the key and the server's records can tell who voted, and when. Each export is logged with its form and the number of homes.

With aliases, somebody who can read the association's mail could take both the sign-in code and the credential, and vote for a home. Send the credentials another way, for example on paper.

## One credential for one home

- The identifier belongs to one issued ballot, and a home has one live ballot across online, proxy and paper.
- A home with a verified proxy gets one credential, which goes to the proxy holder. Belenios knows nothing about proxies.
- Replacing a ballot makes a new identifier. Belenios cannot change its voter list after the election opens. After that, a home that lost its credential has to get it from the credential authority again. Otherwise replace it with paper, after the online vote closed without it.
- Belenios lets a voter vote again, and the last ballot counts. That is still one ballot for one home.

## Rehearse it

The invented election in `src/features/voting/pilot.fixture.ts` has twelve homes, four nominees and three seats with cumulative votes. Seven homes vote online and five on paper. One online voter never votes, one online ballot is blank and one paper ballot has too many votes. Its tests check the whole path from the list to the meeting record, without a Belenios server.

1. Make a test installation with invented homes. Create the election with **Ballots** set to **Secret**, freeze the register and open it.
2. Mark the online homes as issued and export the voter list. Do this before you issue paper.
3. Create the election in Belenios with that list, the credential authority and the trustees.
4. For cumulative votes, enter each nominee as many times as there are seats: "Ann Alder, vote 1", "Ann Alder, vote 2", "Ann Alder, vote 3". Let a voter choose from zero to as many answers as there are seats. Belenios has no other way to give one nominee several votes and still keep each ballot closed. Leave out question types that reveal ballots one by one.
5. Close the online vote first. Belenios publishes the names that voted. Paste them into **Select from a list** in the ballot register and mark them returned.
6. If a home that did not vote online asks for paper, void its online ballot with the reason "not used before online voting closed" and issue a paper one. In the invented election nobody asks.
7. Mark the paper ballots issued and returned, then lock the contest.
8. The trustees open the online count. The tellers count the paper, add up the rows of each nominee, and add both counts together.
9. Enter and confirm the certificate as for [any secret vote](../VOTING.md#the-certificate).

## What the tellers certify

One certificate covers both channels together. It has no separate totals for online and paper, because a small channel would show how its few homes voted.

- the votes for each nominee, with the rows of a nominee added up
- the ballots issued, returned, spoiled and blank in both channels
- the version of Belenios, the fingerprint of the election and the result of `belenios-tool election verify`
- that nobody is on both the online list of voters and the paper register
- who held the trustee keys, and that two people counted the paper

Keep the public election files from Belenios with the signed certificate.

## Before a real vote

The pilot has to show each of these. Write down how, and who checked.

- [ ] Every home has the weight the adopted rules give it. Count a test election by hand with homes that carry different numbers of votes.
- [ ] No home can have two ballots counted across online, proxy and paper. Try it, with a replaced credential and with a proxy granted late.
- [ ] A recount gives the same result. Somebody who ran nothing verifies the election files with `belenios-tool` on their own computer, and two other people count the paper again.
- [ ] No single person can learn a vote: not the registrar, the server's operator, the credential authority or a trustee.
- [ ] Losing a trustee, a credential or the server during the vote has a tested answer.
- [ ] Voters with a screen reader, a phone or no computer can vote.
- [ ] The adopted rules and the law that applies to the association allow online secret ballots, the deadlines and the way ballots are delivered. A lawyer answers this, not the software.
- [ ] An independent person reviewed the setup, the separation of duties, all channels, the logs and the backups.

## Known limits

- A weight multiplies a whole online ballot. A home with two votes for each of three seats can move its six votes only in steps of two online, while on paper it can split them freely. If homes carry different weights and votes are cumulative, use paper only, or accept the difference in your rules.
- An online ballot cannot be spoiled. The server refuses too many marks.
- Belenios shows which identifiers voted to everybody with the link. With street addresses in the list, that is public participation by address.
- If few ballots come back, the totals alone can show how a home voted.
