# B58 - A development workflow engine for coding agents

[한국어](README.md) | **English**

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/inline6-dark.svg">
    <img src="docs/images/inline6-light.svg" width="440" alt="Line drawing of a cutaway inline-six engine firing one cylinder every 120° in the order 1-5-3-6-2-4">
  </picture>
</p>

B58 gives a coding agent one development stage at a time, decides whether a stage is finished from the results of checks it runs itself, and keeps the state of each work in files outside the agent. The engine is a single command-line program that runs on macOS and Linux. The files that connect it to Claude Code are built into the engine.

[![Release](https://github.com/YongGyun-Kim/B58/actions/workflows/release.yml/badge.svg)](https://github.com/YongGyun-Kim/B58/actions/workflows/release.yml)

This page summarizes the Korean [README.md](README.md) and was last synced with it on 2026-12-29. The details are only in the Korean README: [진행 상황 보기](README.md#진행-상황-보기) (progress views), [Claude Code 연결부](README.md#claude-code-연결부) (hooks and approvals), [설계 단계](README.md#설계-단계) (design stage), [컨벤션 문서](README.md#컨벤션-문서) (conventions document), [기능 지도](README.md#기능-지도) (feature maps), [검증 CLI](README.md#검증-cli) (verification CLI), and [문제 해결](README.md#문제-해결) (troubleshooting).

## Why B58

When a coding agent is asked to plan, build, and verify through prompts alone, or through a separate model for each stage, the agent itself decides whether it followed the stages and whether it is done. B58 moves the order of stages, the decision that a stage is done, and the state of the work out of the agent and into a command-line program. Each item below pairs something that can go wrong in a harness that relies only on the LLM with the mechanism B58 uses to prevent it. Only the requirements item has a measurement; the others are design reasons.

- Completion: An agent can report that the tests passed, and nothing checks that claim. In B58, `b58 report` runs the check commands itself and decides from their exit codes. The agent that wrote the code has no way to report "passed" on its own.
- State: If the current stage and the decisions so far live only in the conversation, they are lost when the context is compacted or the session changes. B58 recomputes the state of each work from a single event log, `events.jsonl`. There is no separate state file, so the record and the state cannot drift apart.
- Approval: An agent can move to the next stage without the user's confirmation, and a document changed after approval goes unnoticed. B58 binds each approval to the SHA-256 of the documents. A hook checks that `b58 approve` ran in a turn the user started, and a document changed after approval does not pass.
- Separate verification: The agent that wrote the code verifies its own result. In B58, a verification agent that did not write the code, `b58-verifier`, runs the product and judges each criterion, and the engine reads the verdict directly from that agent's answer.
- Requirements: Requirements written in free prose are read differently by different models. When 12 questions were put to Claude Haiku, Sonnet, and Opus, once per model, the three models' answers failed to converge on 9 questions for a free-prose document and on 0 questions for a document written with the sentence rules ([experiment 1 results](experiments/01-interpretation-check/results.md), in Korean). The questions were drawn from points the rule-based document covers, so the comparison favors that document. B58 checks the format and sentence rules of requirements documents with a format check.
- Memory between works: The agent on the next work does not know what earlier works built or what they confirmed by running the product. When a work ends, B58 records how to reach the feature and the criteria confirmed by running it in a feature map, and the verification agent of a later work runs those criteria again.

The engine also saves the command, exit code, and output of every check as files under `.b58/work/<work-id>/evidence/`. `b58 next` prints only the current stage's instruction and checks, so the agent does not need to remember the whole procedure. When a work ends, the engine shows, for each criterion, whether a test confirmed it, the verification agent confirmed it by running the product, or the user still has to check it.

> [!IMPORTANT]
> B58 is still a skeleton. Every work goes through the requirements stage, and there is no way to skip it for small works. The engine compares only part of the "what changes" section with the actual changes. Record protection, user approval, and verification verdicts work only with the Claude Code connector, which has [its own limits](README.md#연결부의-한계).

## How it works

The agent creates a work with `b58 start`, follows the instruction printed by `b58 next`, and reports with `b58 report`. There are five stages, run in order. The design stage runs only when the "what changes" (바뀌는 곳) section of the requirements document meets one of [the conditions](README.md#설계-단계를-여는-조건). Otherwise the engine skips it.

| Stage        | What the agent does                                                                                                                                                                                                                                                                                | When the stage passes                                                                                                                                                                                                                                                                          |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Requirements | Restates the request in its own words, asks only what the user can answer, and writes a requirements document under `docs/work/<work-id>/`. Medium-sized works also get a stories document. If the project has code but no [conventions document](README.md#컨벤션-문서), the agent writes one too | The documents pass the format check and the user approves them                                                                                                                                                                                                                                 |
| Design       | Writes a design document under `docs/work/<work-id>/`. Also writes a contract document when the shape of data changes, two or more existing entry points change, or there is a new API                                                                                                             | The documents pass the format check and the user approves them. The engine skips this stage when "what changes" meets no condition                                                                                                                                                             |
| Develop      | Implements by following the conventions and design documents. Writes a test named with the ID of each criterion whose method is automated test                                                                                                                                                     | The documents are unchanged since approval. The actual changes match "what changes". The changes follow the [comment rule](README.md#주석-규칙) the user chose. Lint, type check, and tests pass, and each automated-test criterion has a test with its ID in lines this work added or changed |
| Verify       | Hands the criteria whose method is run check to a verification agent that did not write the code                                                                                                                                                                                                   | The develop stage's conditions hold, and the verification agent gives a pass verdict. If there are no run-check criteria, the stage passes without a verdict                                                                                                                                   |
| Feature map  | Writes or updates the [feature maps](README.md#기능-지도) in `docs/features/` for the entry points this work created or changed. Does not change product code                                                                                                                                      | The documents are unchanged since approval. The maps follow the format, every changed product file is reached by a map that lists this work, and each criterion this work passed by running the product is in a map                                                                            |

In the requirements and design stages, the agent shows what it decided, asks for approval, and stops. If the project has never chosen a [comment rule](README.md#주석-규칙), the agent asks for it together with the approval of the requirements. When you approve in the chat, the agent runs `b58 approve` and moves to the next stage. When you ask for changes, the agent edits the documents and asks again, showing what changed first.

B58 consists of 5 stages, 12 checks, 12 commands, and 1 Claude Code connector.

> [!NOTE]
> B58 works in Korean. The stage instructions, the requirements document format, and the text in command output are in Korean, and the requirements format check looks for Korean sentence patterns. The agent writes the requirements and design documents of each work in Korean.

## Quick start

These steps install the [latest release](https://github.com/YongGyun-Kim/B58/releases/latest).

### 1. Install B58

macOS and Linux:

```sh
curl -fsSL https://github.com/YongGyun-Kim/B58/releases/latest/download/install.sh | sh
```

The install script downloads the binary for your machine, verifies its checksum, and puts it at `~/.local/bin/b58`. The runtime is inside the binary, so you do not need Bun or Node. If `b58` is not found, add `~/.local/bin` to your PATH as the script tells you. Windows is not supported.

### 2. Check your project's check commands

When the develop and verify stages end, B58 runs three check commands that it finds in your project.

| Check       | Where the command comes from                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------- |
| `lint`      | `node tools/lint.mjs --json` if `tools/lint.mjs` exists, otherwise `scripts.lint` in `package.json` |
| `typecheck` | `scripts.typecheck` in `package.json`                                                               |
| `test`      | `scripts.test` in `package.json`                                                                    |

A check whose command is not found is skipped and recorded as passed. `test` is the exception: it fails when a criterion's method is automated test and there is no test command. To use other commands, see [검사 명령 바꾸기](README.md#검사-명령-바꾸기).

### 3. Connect to Claude Code

Run this once in the project folder.

```sh
b58 init
```

`b58 init` writes one skill, two agents (a verification agent and an advisor agent), and four hook registrations into the project's `.claude/` folder. It keeps the existing settings and other hooks in `.claude/settings.json`. In web projects it also installs the [verification CLI](README.md#검증-cli).

### 4. Start a work

Start Claude Code in the project's top folder, then type what you want to do in a new session.

```text
/b58 add a login screen
```

The agent goes through the stages in [How it works](#how-it-works). If the session changed or you lost track, type `/b58` alone or run `b58 next`. The current stage's instruction and the location of the last failure's evidence are printed again.

## Commands

| Command                               | What it does                                                                                                                                                                                                                                                      |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `b58 start <work-id> --title <title>` | Starts a work and prints the first stage's instruction                                                                                                                                                                                                            |
| `b58 next`                            | Prints the current stage's instruction                                                                                                                                                                                                                            |
| `b58 report`                          | Runs the current stage's checks. Moves to the next stage when all of them pass                                                                                                                                                                                    |
| `b58 approve`                         | Records that the user approved the documents. Records only calls the hook confirmed                                                                                                                                                                               |
| `b58 cancel --reason <reason>`        | Records an open work as cancelled and closes it. Records only calls the hook confirmed. Does not revert changed files and lists them in the output                                                                                                                |
| `b58 comments <off, new, or all>`     | Saves the project's [comment rule](README.md#주석-규칙): `off` allows comments, `new` forbids comments that a work adds, and `all` also forbids existing comments in the files a work changes. It is saved only when Claude Code runs it in a turn that you typed |
| `b58 brief`                           | Prints what the verification agent reads: the purpose, criteria, out-of-scope items, assumptions, problems from earlier verdicts, changed files, and the feature maps they reach. Does not change the record                                                      |
| `b58 status`                          | Prints the state of works as JSON. `--text` prints a table for people                                                                                                                                                                                             |
| `b58 dashboard`                       | Writes one HTML file from the records of all works to `.b58/local/dashboard.html` and opens it in the browser. `--no-open` only writes the file. Does not change the record                                                                                       |
| `b58 init`                            | Writes the Claude Code connector into the project. Also installs the verification CLI in web projects                                                                                                                                                             |
| `b58 hook <name>`                     | A hook that the harness runs. Not for people to run                                                                                                                                                                                                               |
| `b58 update`                          | Updates the engine to the latest release. `--check` only checks                                                                                                                                                                                                   |

- Output is JSON. Only `b58 status --text` prints text for people. Errors go to standard error with `code`, `message`, and `next`.
- If more than one work is open, choose one with `--work <work-id>`.

## License

B58 is released under the [MIT License](LICENSE).
