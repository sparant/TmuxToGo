# TmuxToGo privacy policy

Effective 10 December 2026. This policy covers the TmuxToGo iPhone app and the TmuxToGo server
and launcher in this repository.

## The short version

TmuxToGo collects no data. There is no account to create, no analytics, no advertising, no
tracking and no crash reporting. Nothing you type, see or store in TmuxToGo is sent to the
developer.

## What stays on your iPhone

- **Your servers:** the host names, ports and user names you enter, and your settings.
- **Your iPhone's SSH key:** made on the phone and kept in the iOS Keychain. Only its public half
  ever leaves the phone, when you copy it to put on your server.
- **Saved passwords:** if you choose to save one, it is kept in the iOS Keychain.
- **Your tips:** a record of which tips you have given, kept so the app can say thank you. If you
  use iCloud, iOS syncs this record between your own devices through your iCloud account.

Deleting the app deletes all of this from the phone.

## Who the app talks to

- **Your own servers.** The app connects straight from your iPhone to the servers you add, over
  SSH. Your terminal sessions travel only between your phone and your server.
- **GitHub, to fetch the TmuxToGo server.** When a server needs TmuxToGo installed or updated, the
  app downloads the published release from github.com and copies it to your server. GitHub sees
  that request like any download; see the
  [GitHub privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).
- **Apple, for tips.** Tips are In-App Purchases handled entirely by Apple. The developer receives
  no payment details, and sees only the totals Apple reports to every developer. See
  [Apple's privacy policy](https://www.apple.com/legal/privacy/).

## Children

TmuxToGo is a tool for people who run their own servers. It is not directed at children and
collects no data from anyone.

## Changes

If this policy changes, the new version will be published at this address with a new effective
date. The history of every change is in this repository's commit log.

## Contact

Questions about this policy: open an issue at
[github.com/sparant/TmuxToGo/issues](https://github.com/sparant/TmuxToGo/issues).
