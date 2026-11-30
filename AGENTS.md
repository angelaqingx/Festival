# Subagent Delegation Principles

## Core Principle
- **Use subagents for all tasks**: Break development work into small, bounded, single-purpose tasks and dispatch dedicated subagents for each step.
- **Small and bounded**: Every subagent invocation must have a well-defined, tightly scoped objective (e.g., stage specific files, inspect diff, write a targeted unit test, verify build).
- **Always invoke for repeated tasks**:
  - **Git / GitHub Operations**: Branching, staging in-scope files only, conventional commits, status checks, pre-push verification.
  - **Code Review & Diff Inspection**: Checking diff footprint, verifying absence of debug logging or credentials, catching scope creep.
  - **Scoped Implementation**: Executing single-objective code modifications on targeted files.
  - **Verification & Testing**: Running toolchain checks, format checks, builds, and automated tests.
  - **Goal & Scope Tracking**: Validating progress against documented criteria and preventing drift.

## macOS / Bash 4 Execution Standards
- **Shell**: Use `/opt/homebrew/bin/bash` for terminal commands and write them for Bash 4.0 compatibility. Check the installed version with `/opt/homebrew/bin/bash --version`.
- **Scripts**: Run Bash scripts locally with `/opt/homebrew/bin/bash script.sh` and write them for Bash 4.0 compatibility. Use `#!/usr/bin/env bash` for new scripts so direct execution uses Bash from `PATH`.
- **Environment Variables**: Use `export PROJECT_VAR="value"` and quote expansions such as `"$PROJECT_VAR"`.
- **Paths and Quoting**: Use forward slashes and quote paths and path variables, such as `"/path with spaces/file"` and `"$project_dir"`.
- **macOS Utilities**: Use flags supported by the macOS system utilities. When a command requires GNU-specific flags, explicitly select the GNU utility and verify that it is installed.
