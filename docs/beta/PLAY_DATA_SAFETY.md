# Google Play: Data safety and listing cheat sheet (draft)

This sheet is written from what the app actually does today. **Check every answer against the current Play Console form before submitting, and have the client confirm.** Play's questions change over time, and Google holds the operator responsible for the answers.

## Required before the closed test can start
- A public privacy policy URL: `https://nomad-eight-eta.vercel.app/privacy.html` (after deploy). Fill in the operator name and contact email in `mobile/public/privacy.html` first, and move it to the client's own domain when there is one.
- Data safety form completed (below).
- Content rating questionnaire completed.
- App access: tell reviewers how to get in. The wallet needs no account, so explain the create-wallet flow, or supply a test wallet.
- Play App Signing enabled (default for new apps).
- Closed test: current Play rules for new personal developer accounts (number of testers and number of days) must be read on Google's help pages at the time. They have changed before.

## Data safety answers (as the app behaves now)
| Question | Answer | Why |
|---|---|---|
| Does the app collect or share required data types? | Yes, limited | Network requests reach third-party services |
| Is all data encrypted in transit? | Yes | Every request uses https (checked in the release gate for the Bitcoin and update URLs) |
| Can users request data deletion? | No account data is held; uninstall removes local data | No server-side user records |
| Personal info (name, email, phone) | Not collected | No accounts |
| Financial info | Not collected by us | Keys and balances stay on the phone. Public addresses go to blockchain data providers (Bitcoin API, Sepolia node, Blockscout history) to read balances and history |
| Location | Not collected | No location permission |
| Photos, files, contacts, audio | Not collected | Permissions are blocked in app.json |
| App activity / analytics | Not collected | No analytics library |
| Crash logs / diagnostics | Collected only if the user taps Share and sends it; not automatic | Decide with the client whether to declare this as optional diagnostics |
| Device or other IDs | Not collected | No advertising ID use |
| Biometrics | Not collected | Handled by the phone's system, never received by the app |

**Open question for the client:** third-party services (the Bitcoin data provider, the Sepolia node, Reqrium) see the phone's network address and the public address being checked. Decide with a lawyer whether that must be declared as "shared". Be cautious: answering "not collected" when it is arguable is the riskier mistake.

## Permissions the app declares
Blocked in `app.json`: SYSTEM_ALERT_WINDOW, RECORD_AUDIO, READ/WRITE_EXTERNAL_STORAGE. The fingerprint prompt uses the standard biometric permission added by `expo-local-authentication`. Re-check the built manifest before release.

## Financial-app policy
Play has specific rules for apps that handle cryptocurrency and for wallets. Read the current "Financial services" and "Crypto" policy pages before the production release. This build is testnet-only, so say so clearly in the listing and reviewer notes. Real-funds mode must stay off until the legal and audit items in `PRODUCTION_BLOCKERS.md` are closed.

## Listing text rules
- Do not promise returns, anonymity or "untraceable" use.
- Say "test network" wherever the build uses test coins.
- Do not use the Zonycs, Reqrium or Google logos without permission.
