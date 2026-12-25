# Install the engine

IntentumDiff's semantic engine runs **on your machine**. It is a Python package,
`intentumdiff-python`, and it is a pre-release, so pip needs `--pre`:

```
pip install --pre intentumdiff-python
```

Run it in any terminal with Python 3.12 or newer: your system Python, a virtual
environment, or the project's own `.venv` (IntentumDiff finds a workspace `.venv` by
itself in a trusted workspace).

Then run **IntentumDiff: Restart LiveServer**. If the engine is still not found, restart
VS Code so it sees the new `PATH`, or set `intentumdiff.executable` to the installed
`intentumdiff` (for example `~/.venv/bin/intentumdiff`).

Nothing is uploaded: the engine reads your repository locally.
