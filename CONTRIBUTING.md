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

## License

Gait is licensed under the Apache License 2.0. By contributing, you agree that your contributions are licensed under the same terms (see section 5 of the license).
