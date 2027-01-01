# Security

ContextFence is a reference implementation. It has had no external security audit and no production deployment.

## Reporting a problem

Please use **Report a vulnerability** under the repository's Security tab instead of a public issue. If that button is missing, open an
issue that asks for a private contact and leave out the details.

## What is enforced

- Every API route except health and API documentation needs a bearer token. Writes need the admin token. A read token can be limited to
  named workspaces, and other workspaces look like they do not exist.
- The service does not start without a configured token. Tokens are compared in constant time.
- Request bodies are capped before they are parsed. Payload, recipe, fan-in, workspace and processor output sizes are limited too.
- Logs and traces carry IDs and outcomes, not content or tokens. Internal error messages are not returned.
- The browser never receives a token. The console forwards a fixed list of read-only routes.
- The demo route of the console is off by default, answers only same-site requests to a loopback host name, and accepts only a fixed list of steps.
- The MCP server offers no tool that writes, and no tool accepts a token or workspace.

## Before exposing it to anyone else

- Set your own values for everything in [.env.example](.env.example). The defaults are public knowledge.
- Remove the worker's `demo` profile, and `CONTEXTFENCE_DEMO_CONTROLS` and `CONTEXTFENCE_ADMIN_TOKEN` from the console.
- Put TLS and rate limiting in front. The service has neither.
- The two roles are static tokens, not user accounts. The console has no login, so whoever can reach it can read what its token can read.
- Treat stored text as untrusted when you pass it to a model. Freshness says nothing about prompt injection.
