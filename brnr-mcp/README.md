# brnr-mcp

An MCP server that lets a coding agent ask you for a secret, or hand one to you, through
[BRNR](https://brnr.ashwinsathian.com) links. The secret goes between your browser and a file on
disk, end-to-end encrypted. It never appears in a tool result, so it never enters the model's
context or its logs.

## Tools

- `request_secret({ label, save_to, env_var?, ttl? })` makes a one-time link that asks for
  `label`. The agent shows you the link; you open it and paste the secret.
- `check_secret({ id, wait_seconds? })` waits for your answer, decrypts it locally and writes it
  to `save_to`, either as the whole file or as an `env_var=value` line in a dotenv file. The file
  gets mode 600. The result says where it went and warns when git would commit that file.
- `send_secret({ from_file, env_var?, ttl? })` reads a file, or one name from a dotenv file, and
  makes a note link that shows the value once.

`save_to` and `from_file` must be inside the server's working directory and outside `.git`. A
whole-file answer only creates a new file. With `env_var`, only that line changes, single-quoted
so no loader or shell expands it; a value holding `'` or a line break is refused. Links expire after
`ttl`: `10m` (default), `1h` or `24h`.

## Setup

```sh
npm -w brnr-mcp run build
claude mcp add brnr -- node /path/to/brnr/brnr-mcp/dist/brnr-mcp.mjs
```

`BRNR_ORIGIN` points the server at another BRNR deployment.

## Limits

- Open requests live in the server's memory. Restart it and their answers are lost.
- A note link from `send_secret` opens the secret once. It passes through the model's context,
  so treat it like the secret until it is read.
- A request link only proves that someone with the link answered. Use it with people you are
  already talking to.

Protocol and threat model: [docs/plans/drops/PLAN.md](../docs/plans/drops/PLAN.md) and
[SECURITY.md](../SECURITY.md).
