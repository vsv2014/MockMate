# ANG re-index request — prepared, NOT submitted

**Status:** prepared locally on 2027-01-01; updated 2027-01-02 (IST).
**NOT SUBMITTED** via the ANG correction form. A separate earlier re-index
email (2027-01-01 22:11 UTC) is in the existing publisher conversation;
no subsequent response was found. No new external communication has been
performed in this follow-up. This draft does not authorize external communication.

## Target

- Existing entry: https://angskills.com/k/mockmate-vsv2014
- Requested action: re-index or update the existing entry using MockMate's
  publisher registry and live discovery index.
- Avoid creating a duplicate entry unless ANG determines that is necessary.

## Message

Hello ANG skills team,

Please re-index or update the existing MockMate entry at
https://angskills.com/k/mockmate-vsv2014 using MockMate's publisher metadata.

The publisher registry and Agent Skills Discovery index are now on `main`:

- https://github.com/vsv2014/MockMate/blob/main/skills/registry.json
- https://mock-mate-theta-nine.vercel.app/.well-known/agent-skills/index.json

The live discovery index returned nine unique MockMate skill entries when
checked on 2027-01-02 (IST). All nine live ZIP URLs returned HTTP 200, and the
SHA-256 digest of each downloaded ZIP matched its index entry. The registry
includes exact ready commands for the nine public MIT skills. For example:

```bash
npx skills add https://github.com/vsv2014/MockMate --skill mockmate-design-rehearsal -a claude-code
```

Please verify the publisher metadata and generated ready command, then update
the existing entry's install section. The current page still says "No ready
command for this entry."

This request is for re-indexing only. I am not requesting a Power score,
ranking, marketplace approval, or paid listing.

Thanks,
MockMate publisher

## Submission checklist

- [x] Repository owner authorized this correction request on 2027-01-02 (IST).
- [ ] Use ANG's authenticated **Request a correction** flow or another verified
      publisher channel; do not invent an endpoint.
- [ ] Submit the message above without adding unsupported ranking, usage, or
      revenue claims.
- [ ] Record the actual response and listing URL in
      `docs/DISTRIBUTION_REGISTRY.md` when ANG responds.

Manual route: sign in at https://angskills.com/login with the repository-owner
account, open https://angskills.com/k/mockmate-vsv2014, and select **Request a
correction** if it is available in the authenticated view. Paste the Message
section and submit only with owner authorization. The public view on
2027-01-02 did not expose this control. If absent after sign-in, consult
https://angskills.com/contact for the official ownership claim or support
route; do not invent an endpoint or send a duplicate request without approval.
