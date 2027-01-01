# ANG re-index request — prepared, NOT submitted

**Status:** prepared locally on 2027-01-01. No ANG account, form, email, or
other external channel has been used. This draft does not authorize or perform
external communication.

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

The live discovery index returned nine MockMate skill entries when checked on
2027-01-01. The registry includes exact ready commands for the nine public
skills. For example:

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

- [ ] Confirm the request is authorized by the repository owner.
- [ ] Use ANG's authenticated **Request a correction** flow or another verified
      publisher channel; do not invent an endpoint.
- [ ] Submit the message above without adding unsupported ranking, usage, or
      revenue claims.
- [ ] Record the actual response and listing URL in
      `docs/DISTRIBUTION_REGISTRY.md` only after ANG responds.
