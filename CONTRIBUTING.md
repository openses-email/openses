# Contributing to OpenSES

Thanks for helping. Bug reports, fixes and small improvements are all welcome.

## Before you start

- For anything larger than a bug fix, open an issue first so we can agree on the approach.
- Security problems do not go in issues. See `SECURITY.md`.

## Setup

Follow "Development" in the README. You need Node 22, pnpm 10, Docker and an AWS account with SES.

## Making a change

1. Fork the repository and create a branch.
2. Keep the change focused: one fix or feature per pull request.
3. Run `pnpm typecheck` and `pnpm build`; both must pass.
4. After editing `packages/db/src/schema.ts`, run `pnpm db:generate` and commit the migration.
5. Open a pull request that says what changed and how you tested it.

## Code style

- TypeScript everywhere, validated at the edges with Zod.
- Small modules with a short comment on anything that is not obvious.
- The dashboard only shows real data. No placeholder numbers or buttons that do nothing.

## How pull requests are merged

This repository is published from a private one that also holds the maintainers' own deployment.
An accepted pull request is applied there with you as the author and appears here with the next
publish, so it may show as closed, not merged.

## License

By contributing you agree that your contribution is licensed under AGPL-3.0-only, the license of
this project.
