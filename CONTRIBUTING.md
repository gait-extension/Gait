# Contributing to Gait

Thanks for your interest in Gait, a High Level Assembler interpreter for VS Code.

## Building

```bash
npm install        # installs the extension and the ui/ sub-project
npm run build      # compiles the extension (tsc) and bundles the UI (Parcel)
```

To run it, open the repo in VS Code and press F5 to start the Extension Development Host. To rebuild UI changes automatically, run `npm run watch-ui` in a separate terminal first.

To produce an installable package:

```bash
vsce package --no-dependencies
```

## Project layout

- `src/` - the extension and interpreter (parsers, instruction set, executor)
- `ui/` - the React webview shown in the side panel
- `demo/` and `demotests/` - sample assembly modules
- `supported_instructions.md` - reference for every supported instruction

If you add or change an instruction, update `src/suppportedInstructions.ts`, `src/execute.ts` and `supported_instructions.md` together.

## Reporting bugs

Use the in-extension "Report a Bug / Request a Feature" screen, or include the assembly module that reproduces the problem along with what you expected to happen.

## Sign off your commits (DCO)

Gait uses the Developer Certificate of Origin (DCO) instead of a contributor license agreement. The full text is in the `DCO` file in the root of the repository. By signing off a commit, you certify that you wrote the contribution or otherwise have the right to submit it under the project's license.

Every commit needs a `Signed-off-by` line with your real name and email address. Git adds it for you with the `-s` flag:

```bash
git commit -s -m "Describe your change"
```

That produces a line like this at the end of the commit message:

```
Signed-off-by: Your Name <you@example.com>
```

The name and email come from your Git configuration (`user.name` and `user.email`), so check that they are set the way you want them to appear.

If you forgot to sign off:

- For your most recent commit, run `git commit --amend -s --no-edit`.
- For several commits, run `git rebase --signoff <base>`, where `<base>` is the commit before your first one.

Commits without a sign-off may be sent back to be amended before they are merged.

## License

Gait is licensed under the Apache License 2.0. By contributing, you agree that your contributions are licensed under the same terms (see section 5 of the license).
