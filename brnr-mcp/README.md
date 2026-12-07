# brnr-mcp

An MCP server that lets a coding agent ask you for a secret, or hand one to you, through
[BRNR](https://brnr.ashwinsathian.com) links. The secret goes between your browser and a file on
disk, end-to-end encrypted. It never appears in a tool result, so it never enters the model's
context or its logs.

## Tools

- `request_secret({ label, save_to, env_var?, ttl? })` makes a one-time link that asks for
  `label`. You open it and paste the secret.
- `check_secret({ id, wait_seconds?, save_to?, env_var? })` waits for your answer, decrypts it
  locally and writes it to `save_to`, either as the whole file or as an `env_var=value` line in a
  dotenv file. The file gets mode 600. The result says where it went and warns when git would
  commit that file. If the write fails, the answer stays on BRNR: call again with another
  `save_to` to write it there.
- `send_secret({ from_file, env_var?, ttl? })` reads a file, or one name from a dotenv file, and
  makes a note link that shows the value once.

If your MCP client supports URL elicitation, links go to you through the client and the model
never sees them. If you decline, the link is closed. Otherwise the agent gets the link to show you.

`save_to` and `from_file` must be inside the server's working directory and outside `.git`. A
whole-file answer only creates a new file. With `env_var`, only that line changes, single-quoted
so no loader or shell expands it; a value holding `'` or a line break is refused. Links expire after
`ttl`: `10m` (default), `1h` or `24h`.

## Setup

```sh
claude mcp add brnr -- npx -y brnr-mcp
```

Any MCP client that runs stdio servers can run `npx -y brnr-mcp`; it needs Node 22.12 or later.
From a checkout instead: `npm -w brnr-mcp run build`, then run `node brnr-mcp/dist/brnr-mcp.mjs`.

`BRNR_ORIGIN` points the server at another BRNR deployment. Open requests are kept in
`$XDG_STATE_HOME/brnr-mcp` (default `~/.local/state/brnr-mcp`, or `BRNR_MCP_STATE`), one file
each, mode 600, holding the key that opens the answer. A file is deleted once its answer is
written, or after its link expires.

## Limits

- A request is checked from the directory it was made in.
- Without URL elicitation, a note link from `send_secret` passes through the model's context. It
  opens the secret once, so treat it like the secret until it is read.
- A request link only proves that someone with the link answered. Use it with people you are
  already talking to.

Protocol and threat model: [docs/plans/drops/PLAN.md](../docs/plans/drops/PLAN.md) and
[SECURITY.md](../SECURITY.md).
