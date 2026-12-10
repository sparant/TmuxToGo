# tmuxtogo

A web front end for **tmux**: every window in a browser tab, with the same panes and the same keys.

## Install

Run `go build ./...` in the repository, then start it with `./tmuxtogo --port 8090`.
**Note:** the server reads `~/.tmux.conf` like any other tmux client.

- Copy mode works as in tmux; `prefix [` enters it and `q` leaves it.
- Powers of two such as 2**8 and globs like *.md are left alone, and so is a ` spaced ` pair.

| Option | Default | Meaning |
|--------|---------|---------|
| `--port` | 8090 | the port to listen on |

```sh
tmuxtogo --port 8090 --enable-webgl
```
