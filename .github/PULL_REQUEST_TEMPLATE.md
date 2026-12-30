## What changed

<!-- One fix or feature per pull request. Link the issue if there is one: Fixes #123 -->

## How you tested it

<!-- Steps you ran, and on what (local `pnpm selfhost dev`, a deployed instance, SES region). -->

## Checklist

- [ ] `pnpm typecheck` and `pnpm build` pass
- [ ] A migration is committed if `packages/db/src/schema.ts` changed (`pnpm db:generate`)
- [ ] Docs are updated if behaviour or settings changed
- [ ] No API keys, AWS account ids or real email addresses in code, tests or screenshots
