## What

<!-- A short description of the change. -->

## Why

<!-- The problem it solves. Link the issue: Closes #123 -->

## How it was tested

<!-- Steps, and the model/provider you tested with if relevant. -->

## Screenshots

<!-- For UI changes. Attach the `npm run walkthrough` screenshots for the steps you touched. -->

## Checklist

- [ ] `npm run check` passes (typecheck, lint, format)
- [ ] `npm run build` passes
- [ ] A new user-facing feature adds its own walkthrough step in this PR, and `npm run build && npm run walkthrough` exits 0 (macOS)
- [ ] Migration added and committed if `db/schema.ts` changed
- [ ] Docs updated if behaviour or configuration changed
- [ ] No secrets, telemetry or new hosted services introduced
