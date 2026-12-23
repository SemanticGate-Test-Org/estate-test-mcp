# estate-test-mcp

`estate-test-mcp-dev` is the `proof-mcp` Worker for the fleet-owned TEST estate.
Its one read-only tool, `estate_stamp`, reports the estate, project, tier, build
commit and row count from the `DB` binding. The initial migration seeds one row.
Wrangler takes the source SHA from the checkout's Git HEAD when it builds.

Packet 000762 checkpoint K6 deploys this Worker. K6 replaces
`K6_ESTATE_TEST_MCP_DB_ID` in the deployment configuration with the TEST ID of
`estate-test-mcp-db`. Wrangler uses the placeholder for local D1.

Install with `npm ci`. The pinned `@semanticgate/mcp-kit` comes from GitHub
Packages. The fleet build supplies its existing package-read credential via npm
configuration for `npm.pkg.github.com`. The repository contains no credential.

An anonymous `tools/list` at `/mcp` returns the tool descriptor. Tool calls
require a verified OAuth grant, and this server has no sign-in, so no one can
obtain one. `/authorize` returns HTTP 503 with `mail_binding_absent`.

Sign-in needs a code sent by mail through an `EMAIL` binding. Cloudflare sends
only from a domain set up in the sending account, and the free test account has
no domain. The binding cannot be supplied here. A proof that needs a signed-in
person uses the test Spine door, `estate-test-spine-dev.semanticgate.ai`
(`SemanticGate/mcp-estate-test-spine`), in the company account.
