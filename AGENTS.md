# Update signing

- Preserve the updater key used by v0.2.17 and later. Routine releases must not generate, replace, or rotate it, or change `plugins.updater.pubkey`, `scripts/updater-public-key.pub`, or the GitHub variable `TAURI_SIGNING_PUBLIC_KEY`.
- If the signing key is unavailable or mismatched, stop release work and recover the existing key from its backup. A new key is not a substitute: installed apps would reject it.
- Use `scripts/release.sh` or `.github/workflows/release.yml`. Both must check the private key before building and verify the final installer signature before uploading.
- Keep private keys out of Git, logs, issues, and release assets. GitHub Actions uses the existing `TAURI_SIGNING_PRIVATE_KEY` secret; local builds use `~/.tauri/aphendo.key` or `APHENDO_SIGNING_KEY`.
- A deliberate key rotation requires an explicit migration plan that works for installed versions and separate user authorization. Do not bypass signature checks to fix an update failure.

# Pull requests

- Write the PR body as a one- or two-line summary of what changes and why.
- Keep the body at 500 characters or fewer, counting spaces, links, and issue references.
- Name the linked issue with a closing keyword, such as `Closes #14`. If the PR does not finish the issue, use `Refs #13`.

# Help wanted

- At the start of a conversation, run `node scripts/help-wanted.mjs`. It lists open issues that another teammate labeled `help wanted`, with the issue author and who added the label. No output means there is nothing to offer.
- When it lists an issue, offer once, in the user's language, to work through it together. Name who added the label and what they seem to want, for example: "Kangmin Kim 님이 #20에 help wanted를 붙였어요. 작성자인 ddoneeddoneeddonddonee-sketch 님께 더 구체적인 내용을 원하시는 것 같아요. 저랑 대화하면서 같이 정리해 보실래요?"
- If the user declines, do not offer again in that conversation. If they accept, read the issue body and comments, find what is missing, and draft the answer with them. Post a comment or change the issue only after the user approves the exact text.
