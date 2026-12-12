# Database SQL

`schema.sql` (desired schema, applied by psqldef) and `compatibility.sql` (transitions for
existing databases) are generated. Edit the per-domain fragments in `schema.d/` and
`compatibility.d/`, then run:

```bash
task db:bundle
```

Fragments are concatenated in file-name order, so a number prefix states what a fragment may
depend on. If two branches conflict in a generated file, keep both fragment changes and bundle again.
