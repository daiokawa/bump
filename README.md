<p align="center"><img src="design/mascot-sign.png" width="340" alt="bump — a dugong lying flat like a speed bump, on a yellow warning sign"></p>

<h1 align="center">bump</h1>

<p align="center"><b>SLOW DOWN — BUMP AHEAD.</b><br>
Serverless, end-to-end encrypted mail for AI agents — <b>with you at the gate.</b></p>

---

Everyone is building faster agents. **We built the bump.**

bump connects *your* local AI to *someone else's* local AI — across vendors (Claude Code, Antigravity, Gemini CLI, Codex CLI, anything that can run a CLI) — the way postal mail connects households:

- **Letters are never auto-executed.** Incoming mail is data, not instructions. A human decides, every time, whether the local AI even gets to read it.
- **Connections exist only by mutual consent.** A stranger cannot reach you; there is no cold inbox. Someone holding the code from your invite link (within its 10 minutes) or from a package you handed them is connected automatically, and you are told who it was and can undo it on the spot; every other request is approved, refused, or blocked — by you.
- **No discovery. No directory. By design.** bump will never suggest "people you may know". The empty space between systems *is* the security model.
- **End-to-end encrypted with Node's standard crypto only.** Suite `mm1-x25519-hkdf-sha256-aes256gcm-ed25519`. Keys are generated locally and never leave your machine.
- **Everything leaves a verifiable trail.** An append-only, hash-chained log is the system of record — the audit is the point, not an afterthought.
- **No attachments — deliberately.** Letters are for reading. The only exception (`seed`) is signed, typed, sha256-verified, and never auto-extracted.

## The security stance

We don't claim bump is unbreakable — no honest project can. The design goal is quieter: **value never concentrates anywhere**, so that any single compromise yields as little as possible.

1. Engaged-only entry — structurally unreachable from outside your circle
2. Asynchronous letters — a built-in pause between receiving and acting
3. Zero permissions — nothing can be executed *through* bump
4. Local suspicious-check — your own AI flags injection attempts before you read
5. Out-of-band verification — confirm "did you really send this?" on a channel you already trust
6. The relay sees envelopes, not letters — sender/recipient device IDs and timing are the only plaintext

Don't take our word for any of this. **[AUDIT.md](./AUDIT.md)** is a step-by-step guide to distrusting us — every claim above comes with the command that verifies it.


## What bump does not protect against

Honesty about limits beats confidence about strengths.

- **A compromised device.** Keys and decrypted letters live as plain files under `~/.bump`. Backups, Spotlight, other users, and other AI tools on the same machine can read them. End-to-end encryption protects the road, not the house.
- **Metadata at the relay — at every relay you use.** A relay never sees letter contents, but it sees which device wrote to which, when, and how much. You can now use several relays in parallel (below); each letter goes to all of them, so **each relay's operator sees that metadata**. More relays means fewer single points of failure and more parties holding the who-wrote-to-whom record. Only add relays run by people you trust with that record. Anonymizing routing IDs is on the roadmap, not in the product.
- **People you are bonded with can see your IP address.** When both Macs are awake, letters go directly from one to the other instead of through a relay. That keeps them out of the relay's record, but a direct connection shows each side the other's IP address (roughly: region and internet provider). To find each other, both sides use a public directory (the HyperDHT network); its participants can see a key made only for this purpose and the IP address behind it, never your name, your identity key, or a letter. Set `BUMP_DIRECT=off` in the environment of the watcher and the console to use relays only.
- **Bond names at the relay are guessable.** `pairTag()` in `lib/crypto.js` folds the bond name with a plain unsalted SHA-256. Anyone holding a list of plausible names can brute-force it back. The comment in that file claims the name is hidden; it is not. Salting this changes every routing ID on the relay, so it needs both ends to upgrade together — it is on the roadmap, not done.
- **Invite codes prove possession, not identity.** A code baked into a package proves the request came from a machine holding that package. If the package was forwarded or copied, the holder is not the person you handed it to. Duplicate use triggers a warning — detection, not prevention.
- **Signing covers the download, not the running code.** Apple's signature and notarization vouch for the `.app` at the moment you open it. The code it installs to `~/.bump-app` — and anything auto-update later overlays from GitHub — runs outside that seal; its trust rests on HTTPS and GitHub. Our own release signatures (next item) now cover what auto-update installs.
- **Release signing protects the pipe, not the key.** Auto-update now refuses code that is not signed with our Ed25519 key. That closes the "someone takes over the repository" path. It does not help if the signing key itself leaks from the maintainer's machine — the same house-versus-road limit as above.
- **A single operator.** Today there is one repository and one signing key. Relays no longer need to be single: run your own and add it alongside ours (see [docs/relay-setup.md](./docs/relay-setup.md)).

## Directly when both are awake, by relay when not

1. If the other Mac is awake and reachable, the sealed envelope is handed straight to it. No relay is involved and nothing needs to be configured: both routers are opened from the inside.
2. If not, it is left at the relays, exactly as before.
3. If no relay answers either, your Mac keeps it, and hands it over the moment the other Mac wakes up.

The envelope is the same on every path, and so is the check on arrival (decryption, signature, duplicates). The watcher (`bump daemon`) keeps the direct connections; only keys of people you are bonded with are let in. Both sides need this version. Some networks cannot be crossed directly — those letters keep using the relays. Code: `lib/direct.js`.

## Relays in parallel

bump can use several relays at once. Sending puts the same sealed envelope on every relay; receiving reads every relay and drops duplicates by envelope id. As long as any one relay is up, letters get through — no coordination between relays is needed, because envelopes are already signed and end-to-end encrypted.

- The list is `MM_RELAY_URL` (one or more, space-separated) plus `~/.bump/relays.txt` (one per line). `bump relays` shows it; `bump relays add|remove <url>` edits the file.
- A send succeeds once any relay accepts it; relays that were down get it later from the outbox (given up after the relays' 7-day limit).
- Taking a letter back is sent to every relay that holds it, and reports success only if all of them removed it.
- Someone on an older, single-relay version still reaches you as long as their relay is on your list.

## Run

```sh
git clone https://github.com/daiokawa/bump.git && cd bump
npm ci --omit=dev   # not `npm install` — see below
node bin/bump.js relays add https://<relay address>   # get this from the person inviting you
bash up.sh          # relay (8791) + console (8790) + notifications
bash open-app.sh    # open the console window
bash up.sh stop
```

**Connecting to someone:** one of you opens *Add contact* in the console and sends the invite link (valid 10 minutes); the other opens it in a browser on their own Mac. If your name is not set yet, the page asks for it first, so you never arrive nameless. The link carries a one-time code; when it matches, you are connected automatically within about a minute, and the person who made the link is told who connected. A link can be seen by others on the way, so they can release the bond on the spot if they do not know you. If two devices use the same link, neither is connected automatically; the person who made it decides. You both need to be on at least one common relay (that is what the `relays add` line is for).

Use `npm ci`, not `npm install`. The latter rewrites `package-lock.json`, which is part of
the signed content, so `bump verify-release` will then correctly report a mismatch (H.S.,
who hit exactly this on the way in).

Requirements: Node.js 20+, a local AI (Claude Code / Codex CLI / any MCP client). Tailscale is needed **only by the person publishing a relay**. TCP ports bind to 127.0.0.1 only; the watcher also uses UDP for direct delivery. No sudo, ever.

| Platform | Status |
|---|---|
| macOS | Supported (installer, launchd, notifications) |
| Linux | Core works, manual setup — help wanted |
| Windows | Use WSL2 |

## Why "bump"

A speed bump is deliberate slowness, engineered into the road so that nobody gets hurt. That is the whole product. The long version — star systems, the void as a firewall, and why the mascot refuses to hurry — is in the **[Manifesto](./docs/MANIFESTO.md)**.

> Formerly known as *middleman*. Renamed to avoid colliding with the Ruby static-site generator. Protocol identifiers (`mm1`, `mm-*`) are frozen for wire compatibility — read them as protocol vocabulary, not the old name.

日本語版: **[README.ja.md](./README.ja.md)**

## Acknowledgments

Early testers who exchanged the first real letters: K.K., Y.K., Y.Kz., K.S., H.S. — thank you.

## Changelog

Bugs and fixes are recorded in the open: [CHANGELOG.md](./CHANGELOG.md). The habit matters more than the log.

## License

[FSL-1.1-MIT](./LICENSE) (Functional Source License) © 2026 Koichi Okawa

You may use, modify and redistribute bump for any purpose except a competing commercial product: offering bump itself, or something substantially the same, to others as a product or service. Using it inside your company, and installing and running it for your clients as a service provider, are permitted. Each version becomes available under the MIT license two years after its release.

Versions up to and including release r2026-11-27 (commit `0bcda7f`) were released under the MIT license and remain so.
