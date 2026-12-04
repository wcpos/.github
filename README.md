# .github

## Calling a shared workflow

- Pin by commit SHA with the release as a comment: `uses: wcpos/.github/.github/workflows/<file>@<40-hex sha> # vX.Y.Z`.
- The SHA must be reachable from a release tag; a branch SHA stops resolving once the branch is deleted.
- Dependabot (`github-actions` ecosystem) bumps the pin, and `dependabot-auto-merge` merges minor and patch bumps.
- Removing or renaming an input is a major release, so a person moves those pins.

### `extension-conformance.yml`

Runs Pro's provider conformance suite under wp-env, with Pro `main` as a sibling plugin. Callers: the terminal extensions (windcave, payarc, mollie, mercadopago, sumup, stripe, square) and `terminal-extension-template`.

- Inputs: `slug` (default: repository name), `php-versions` (JSON array, default `["7.4", "8.3"]`), `phpunit-config` (default `phpunit.conformance.xml.dist`), `phpunit-filter` (default none), `phpunit-binary` (default `vendor/bin/phpunit`), `composer-no-dev` (default `false`).
- Secret: `WCPOS_BOT_PRIVATE_KEY`, passed explicitly; never `secrets: inherit`.
