# B58

[한국어](README.md) | **English**

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/inline6-dark.svg">
    <img src="docs/images/inline6-light.svg" width="440" alt="Line drawing of a cutaway inline-six engine firing one cylinder every 120° in the order 1-5-3-6-2-4">
  </picture>
</p>

B58 is a command-line program that gives a coding agent one development stage at a time, runs the checks itself, and decides whether the stage is finished. You use it from Claude Code.

[![Release](https://github.com/YongGyun-Kim/B58/actions/workflows/release.yml/badge.svg)](https://github.com/YongGyun-Kim/B58/actions/workflows/release.yml)

> [!NOTE]
> B58 works in Korean. Its instructions, command output, and the documents the agent writes are in Korean. The linked [reference](docs/reference.md) is also in Korean.

## Why B58

| What can go wrong with an agent alone        | With B58                                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| The agent decides for itself that it is done | The engine runs the checks and decides from their exit codes                                           |
| Progress is lost when the chat is compacted  | The engine records progress in files                                                                   |
| The agent moves on without your approval     | A stage passes only while the documents are the ones you approved                                      |
| The agent that wrote the code verifies it    | An agent that did not write the code runs the product and verifies it                                  |
| The next work does not know what was built   | Confirmed criteria stay in a feature map, and the next work that changes the feature checks them again |

## Quick start

Install on macOS or Linux. Windows is not supported.

```sh
curl -fsSL https://github.com/YongGyun-Kim/B58/releases/latest/download/install.sh | sh
```

Connect your project folder to Claude Code.

```sh
b58 init
```

Open a new Claude Code session in that folder and type what you want to do.

```text
/b58 add a login screen
```

- If `b58` is not found, add `~/.local/bin` to your PATH.
- The checks use the `lint`, `typecheck`, and `test` scripts in `package.json`. A missing `lint` or `typecheck` is skipped. A work with criteria that need automated tests fails if there is no `test` script. [Use other commands](docs/reference.md#검사-명령-바꾸기)
- In a new session, type `/b58` alone to continue where you stopped.

## How it works

You approve the documents. The agent does the rest.

```mermaid
flowchart TD
    req["<b>1. Requirements</b><br/>Write what to build"]
    req -->|"approval (structural)"| design["<b>2. Design</b><br/>Write how to build it"]
    req -->|"approval (otherwise)"| dev["<b>3. Develop</b><br/>Write code and tests"]
    design -->|"approval"| dev
    dev --> verify["<b>4. Verify</b><br/>Another agent runs it"]
    verify --> map["<b>5. Feature map</b><br/>Record what was confirmed"]
```

- "Structural" means the work adds a screen or an API, changes the shape of data, adds a dependency, or changes two or more existing screens and APIs in total. [Exact conditions](docs/reference.md#설계-단계를-여는-조건)
- A stage ends only when all of its checks pass. Otherwise the agent fixes the problem and reports again.
- In the develop and verify stages, another agent diagnoses the cause when the same check fails 3 times. If it fails 2 more times after the diagnosis, the work stops and asks you.

The agent asks the engine and reports to it. It does not edit the record.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/architecture-en-dark.svg">
    <img src="docs/images/architecture-en-light.svg" width="975" alt="B58 architecture. The main agent reports to the engine and gets instructions and verdicts. Hooks read your input and the commands to confirm approvals and guard the record. The engine runs the checks and writes the work record. The verification agent gets criteria from the engine, operates the product, and sends its verdict to the engine. Criteria in the feature map are passed on to the next work.">
  </picture>
</p>

## Commands

These are the commands for people. Claude Code runs the others. [All commands](docs/reference.md#명령)

| Command             | What it does                                                   |
| ------------------- | -------------------------------------------------------------- |
| `b58 init`          | Connects the project to Claude Code                            |
| `b58 status --text` | Shows the stage of each work in a table                        |
| `b58 dashboard`     | Writes a kanban board of all works and opens it in the browser |
| `b58 update`        | Updates to the latest version. Run `b58 init` again afterwards |

To approve, cancel, or change the [comment rule](docs/reference.md#주석-규칙) that forbids code comments, say so in the Claude Code chat, not in the terminal.

## Limits

- Only Claude Code can run a work to the end. Other agents cannot record an approval, so they stop at the requirements stage.
- Small works also go through the requirements stage.
- The engine checks only that you answered. The agent interprets whether your answer is an approval.
- B58 protects the record by reading the text of the commands that the agent runs. It cannot stop an agent that edits the record through a script file or fakes your answer. [Other limits](docs/reference.md#연결부의-한계)

## License

[MIT](LICENSE)
