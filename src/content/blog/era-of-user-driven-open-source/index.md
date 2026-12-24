---
title: "era of user-driven open source"
description: "when coding agents can diagnose, test, and triage a repo end to end, whats stopping an everyday user from fixing a bug themselves and giving the fix back?"
read_time_minutes: "10"
tags: ["open source", "AI", "github", "agents", "opinion"]
date: { "year": "2026", "month": "12", "day": "25" }
---

# era of user-driven open source

> [!NOTE]
> this post is just about a workflow that worked for me as a regular user of open source software, and why, looking at how much changed for me in less than a year, i think were going to see a lot more of it.

when is the last time you wrote code without the help of AI? i have to admit, i certainly havent in a long time, and i think that goes for a lot of people now. this article is not here to criticize anyone who writes code manually, i completely understand that plenty of fields require that level of hands-on control.

this is more about a simple question: if a modern coding agent can read an open source repo, understand its contribution guidelines, inspect open issues and PRs, and test a fix locally, **whats stopping an everyday user who hits a bug from fixing it and contributing it back**, instead of opening an issue and hoping a maintainer finds time to pick it up?

to explain what i mean, let me walk through how this looked for me almost a year ago versus what just happened today.

## how it used to feel: my chonkie experience

back in january 2026, i wanted to contribute to [chonkie](https://github.com/feyninc/chonkie), an open source python library for RAG chunking. there was an open feature request ([issue #377](https://github.com/feyninc/chonkie/issues/377)) to add async support across the librarys pipeline and components, and i figured id take a shot at it.

even with AI helping write code back then, stepping into a mature open source repo felt pretty intimidating. there were strict style rules, a lot of existing base classes (`BaseChunker`, `BaseEmbeddings`, `BaseGenie`, `Pipeline`), open issues and PRs to read through, and a large test suite you couldnt afford to break.

more importantly, agent orchestration just wasnt where it is today. i couldnt really hand off the full loop:

- tests had to be run and verified manually (the full suite was nearly a thousand tests: `980 passed, 55 skipped`, taking almost three minutes per run)
- linting and formatting checks had to be re-run and fixed commit after commit
- review feedback from maintainers and bots had to be walked through by hand, along with repeated merges from `main`

just getting the initial PR ([PR #437](https://github.com/feyninc/chonkie/pull/437)) into shape took me a solid day or two of active work, and in the end it spanned **17 files (+592 / -31 lines)** and **23 commits** across review rounds before it finally merged in march 2026.

![chonkie merged implement async support PR #437](./assets/chonkie_merged_implement_async_support.png)

dont get me wrong, getting a real feature merged into a library like that felt awesome, and it taught me a lot. but it definitely didnt feel casual. it wasnt the kind of thing a regular user does on a random evening just because something broke on their machine.

## what changed: a real example with ComfyUI-MMAudio

fast forward to december 2026. this time, i wasnt setting out to be an open source contributor at all. i was literally just a user trying to run [ComfyUI-MMAudio](https://github.com/kijai/ComfyUI-MMAudio) inside ComfyUI Desktop on windows (python 3.13.12).

as soon as i tried loading the node, it crashed with this:

```text
TypeError: BigVGAN._from_pretrained() missing 2 required keyword-only arguments: 'proxies' and 'resume_download'
```

if you asked me on the spot to explain the internals of why that happened, id honestly say i didnt know, and i didnt really want to spend my evening digging through python tracebacks and `huggingface_hub` changelogs either. i just wanted the node to work.

here is the exact workflow i ended up using, step by step.

![user-driven open source workflow for ComfyUI-MMAudio](./assets/user-driven-oss-flow.png)

### 1. turning a messy error into a clean prompt

instead of manually poking around my local python environment, i dropped the error and my setup details into gemini and asked it to write a clear, structured prompt for antigravity, including where my ComfyUI Desktop venv lives (`C:`), where my shared models live (`D:`), and a basic guardrail to check package versions first and keep any fix minimal and reversible.

<details>
<summary>the prompt i gave antigravity</summary>

```text
Fix ComfyUI-MMAudio v1.0.3 in ComfyUI Desktop (Windows, Python 3.13.12 venv).
Error: TypeError: BigVGAN._from_pretrained() missing 2 required keyword-only arguments: 'proxies' and 'resume_download'
Occurs in: custom_nodes/comfyui-mmaudio/nodes.py -> loadmodel() -> BigVGANv2.from_pretrained(nvidia_bigvgan_vocoder_path)
Paths:
- ComfyUI Desktop install & venv (C:): C:\Users\aryan\AppData\Local\Comfy-Desktop\ComfyUI-Installs\ComfyUI\ComfyUI\.venv\Scripts\python.exe
- Node pack (C:): C:\Users\aryan\AppData\Local\Comfy-Desktop\ComfyUI-Installs\ComfyUI\ComfyUI\custom_nodes\comfyui-mmaudio
- Shared models folder (D:): D:\ComfyUI\models
- Local vocoder already downloaded at (D:): D:\ComfyUI\models\mmaudio\nvidia\bigvgan_v2_44khz_128band_512x
Goal: Make MMAudioFeatureUtilsLoader load the local BigVGAN vocoder without hitting the TypeError.
Check the huggingface_hub version vs bigvgan_v2's from_pretrained/_from_pretrained signature first.
Prefer a minimal, reversible fix (only touch code if needed, keep changes minimal).
```

</details><br>

### 2. local diagnosis, minimal patch, and real verification

antigravity inspected the venv and immediately found the root cause:

- the venv had `huggingface_hub==2.2.0` (required by `transformers==5.20.2`, so downgrading `huggingface_hub` wasnt an option)
- in `huggingface_hub 2.x`, `PyTorchModelHubMixin.from_pretrained` and `hf_hub_download` dropped the `proxies` and `resume_download` parameters, while `BigVGAN._from_pretrained` in `bigvgan.py` still required them as keyword-only arguments with no defaults

so it touched only `bigvgan.py`, adding safe defaults (`proxies=None`, `resume_download=False`) so it stays compatible with both old and new versions, and removing those two kwargs from the `hf_hub_download` fallback calls.

then, without me having to run anything by hand, it verified the patch inside the actual ComfyUI Desktop python 3.13.12 venv: loading the local 122M-parameter BigVGAN vocoder and running a dummy forward pass (`[1, 128, 4]` mel -> `(1, 1, 2048)` output) to prove it actually worked.

it also left a small side note at the end: it left `nodes.py` untouched to keep the patch minimal, but noticed line 247 still passed `local_dir_use_symlinks=False` to `snapshot_download()`, which could cause trouble on `huggingface_hub 2.2.0` if someone did a fresh download.

_(would you even think of checking internals for a bug like this and do it as efficiently as the agent?)_

### 3. the two-sentence open source handoff

normally, this is where a user restarts ComfyUI, sees that it works, and moves on with their life. instead, i typed one short follow-up:

> "is this a known issue in open source? check, if its not an issue, open an issue and supply the patch in a pr closing that issue, u have access to git and all. if its a hyperspecific issue that may break other stuff, dont do anything. work as a software engineer."

what does this prompt illustrate? **minimal instructions**. i didnt tell it how to search issues, which upstream repos to inspect, or how to avoid duplicate PRs. i just set a clear boundary ("if its hyperspecific or might break other stuff, dont do anything") and let it investigate.

### 4. triage, restraint, and finding what was actually missing

this is the part that honestly impressed me the most, not the code edit itself, but the judgment and triage around it.

instead of blindly opening a PR with my local patch, antigravity checked `kijai/ComfyUI-MMAudio` and upstream `hkchengrex/MMAudio`, and came back with a full picture:

- **no duplicate PR opened:** the `BigVGAN` bug was _already_ fixed on `main` in [PR #61](https://github.com/kijai/ComfyUI-MMAudio/pull/61) (merged back in february 2026) and already tracked across issues [#53](https://github.com/kijai/ComfyUI-MMAudio/issues/53), [#60](https://github.com/kijai/ComfyUI-MMAudio/issues/60), and [#63](https://github.com/kijai/ComfyUI-MMAudio/issues/63). so it correctly did _not_ spam a duplicate PR.
- **solved why desktop users were still stuck:** it noticed `pyproject.toml` on `main` was still at `version = "1.0.3"`, meaning the repos GitHub Actions publish workflow had never published a post-PR-#61 build to the Comfy Registry. that explained why ComfyUI Desktop users (including the person behind still-open [issue #63](https://github.com/kijai/ComfyUI-MMAudio/issues/63)) kept hitting a bug the maintainer couldnt reproduce on `main`, and pointed to the already-open version-bump [PR #59](https://github.com/kijai/ComfyUI-MMAudio/pull/59).
- **checked the second bug it spotted earlier:** `local_dir_use_symlinks=False` in `nodes.py` had **0 open issues and 0 PRs**. even better, before filing anything, it tested `snapshot_download(..., local_dir_use_symlinks=False)` live on `huggingface_hub==2.2.0` and discovered `@validate_hf_hub_args` currently catches and strips it with a `UserWarning` rather than crashing immediately, so it framed it accurately as a deprecation / future-breakage cleanup instead of exaggerating it.

and then it stopped and asked me if i wanted it to:

1. open a clean issue + backwards-compatible PR for the unfiled `local_dir_use_symlinks` warning in `nodes.py`
2. leave a short technical comment on [issue #63](https://github.com/kijai/ComfyUI-MMAudio/issues/63) explaining why Comfy Registry `1.0.3` users were still hitting the already-fixed PR #61 error

### 5. one approval, real upstream contributions

all i replied was:

> "yeah go ahead on those 2 things"

a moment later, it had forked the repo, created a clean branch, verified `nodes.py` compiled cleanly with zero warnings on `huggingface_hub==2.2.0`, opened [issue #71](https://github.com/kijai/ComfyUI-MMAudio/issues/71), submitted [PR #72](https://github.com/kijai/ComfyUI-MMAudio/pull/72) closing it, and posted a concise technical [comment on issue #63](https://github.com/kijai/ComfyUI-MMAudio/issues/63#issuecomment-8046816035) connecting the dots for the maintainer and other users.

![created pr with linked issue with only 1 line change that is necessary](./assets/comfy_ui_mmaudio_pr.png)

## then vs. now

of course, a 1-line cleanup PR isnt the same scope as a 600-line async feature across 17 files, and i want to be fair about that comparison. what actually shifted isnt just how fast code gets written; its how much of the **surrounding friction** disappeared.

|                            | chonkie (jan 2026)                                                                                   | ComfyUI-MMAudio (dec 2026)                                                                                                                                                                         |
| :------------------------- | :--------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **starting point**         | set out to implement an open feature request ([#377](https://github.com/feyninc/chonkie/issues/377)) | regular user whose local node broke                                                                                                                                                                |
| **scope**                  | full async pipeline across 17 files ([PR #437](https://github.com/feyninc/chonkie/pull/437))         | local fix + upstream triage + 1-line PR ([#72](https://github.com/kijai/ComfyUI-MMAudio/pull/72)) & issue note ([#63](https://github.com/kijai/ComfyUI-MMAudio/issues/63#issuecomment-8046816035)) |
| **triage & research**      | mostly manual reading of issues, PRs, and guidelines                                                 | agent checked upstream repos, git history, CI release config, and open PRs                                                                                                                         |
| **testing & verification** | manual test runs (`pytest`, `ruff`) and repeated back-and-forth                                      | agent reproduced & verified directly inside the real python 3.13 venv                                                                                                                              |
| **my role**                | hands-on contributor grinding through setup, linting, and tests                                      | user describing the issue, setting guardrails, and approving the final actions                                                                                                                     |

looking back at [chonkie](https://github.com/feyninc/chonkie/pull/437), getting that initial PR up took me a day or two. if i were to tackle a feature like that today with end-to-end agents handling the exploration, test runs, linting, and issue checks? it would honestly probably take under 30 minutes to get a clean, tested first PR ready for review.

## what "user-driven open source" means (and the catch)

open source has always had a huge gap between **users** and **contributors**.

thousands of people run these tools every day on different operating systems, python versions, and dependency combos, hitting real-world edge cases that maintainers might never see on their own machines. yet only a tiny fraction of those users ever open a PR, not because they dont care, but because sifting through hundreds of issues, checking for conflicting PRs, following repo conventions, setting up a dev environment, and verifying a minimal fix is genuinely tedious work.

when an agent can handle that tedious layer end to end, even a non-hardcore user with just a basic understanding of git and open source can go from _"this broke on my machine"_ to _"heres a verified fix (or root-cause note) for everyone else."_ thats what i mean by **user-driven open source**: if a user can identify a bug, they are now much closer to being able to help fix it.

> [!IMPORTANT]
> there is an obvious catch here, and its worth saying out loud: **nobody wants open source repos flooded with unverified AI slop.**

maintainers already deal with enough noise as it is. if people just tell an agent "open a PR" without checking existing issues, reproducing the bug, or keeping changes minimal, this workflow does more harm than good.

thats actually why the ComfyUI-MMAudio example stuck with me so much. the most impressive part wasnt that it opened [PR #72](https://github.com/kijai/ComfyUI-MMAudio/pull/72), it was that it **refused** to open a duplicate PR for the `BigVGAN` error once it saw [PR #61](https://github.com/kijai/ComfyUI-MMAudio/pull/61) was already merged, accurately downgraded the severity of the `nodes.py` issue after testing it live, and paused for human approval before posting anything publicly.

good user-driven open source isnt about letting agents fire off PRs blindly. its about lowering the barrier to doing the careful, boring triage and verification work that makes a contribution actually useful to a maintainer.

## bonus: embracing the "user-driven" mindset in your open source repo

speaking of AI slop, getting AI-assisted PRs is pretty much inevitable at this point. maintainers cant really stop users from bringing agents into their repos, so the better question is: how do you steer those contributions so theyre actually useful instead of noisy?

a couple of simple things go a long way:

- **for quick, one-off fixes:** clear, structured contribution guidelines (`CONTRIBUTING.md` or `AGENTS.md`) that an agent can read and follow right away, spelling out how to check for duplicates, run tests, format code, and keep diffs minimal.
- **for repeat, long-term contributors:** shipping a dedicated agent skill for the repo that covers the exact workflow maintainers expect, from reproducing issues and running the right checks to formatting PR descriptions. that way, anyone who wants to keep contributing can just hand the skill to their agent and follow the projects standards out of the box.

instead of fighting the wave of agent-assisted PRs, giving agents clear guardrails turns everyday users into much better contributors.

## final thoughts

im still just one person sharing what worked for me, and none of this replaces maintainers or deep engineering judgment. maintainers are still the ones deciding what belongs in a project and keeping the long-term architecture healthy.

but when the barrier to contributing drops from "spend your weekend setting up the repo, reading 50 issues, and running test suites manually" down to "reproduce it locally, let the agent check upstream and verify a minimal patch, review it, and approve," a lot more everyday users can give back instead of leaving a "+1 same error" comment and walking away.

open source has always grown through community effort. it really feels like were entering a phase where being a user and being a contributor are no longer two completely separate worlds.

want more proof that you dont need to be technical to develop software with modern AI agents? take a look at [this xQc clip](https://www.youtube.com/watch?v=sOTJA_XfWUA).

## references

- [kijai/ComfyUI-MMAudio](https://github.com/kijai/ComfyUI-MMAudio)
- [ComfyUI-MMAudio issue #71 - remove deprecated local_dir_use_symlinks](https://github.com/kijai/ComfyUI-MMAudio/issues/71)
- [ComfyUI-MMAudio PR #72 - fix(nodes): remove deprecated local_dir_use_symlinks](https://github.com/kijai/ComfyUI-MMAudio/pull/72)
- [ComfyUI-MMAudio issue #63 - BigVGAN error & comment on 1.0.3 Comfy Registry mismatch](https://github.com/kijai/ComfyUI-MMAudio/issues/63#issuecomment-8046816035)
- [ComfyUI-MMAudio PR #61 - Fix BigVGAN compatibility with huggingface_hub 1.0+](https://github.com/kijai/ComfyUI-MMAudio/pull/61)
- [ComfyUI-MMAudio PR #59 - version bump](https://github.com/kijai/ComfyUI-MMAudio/pull/59)
- [feyninc/chonkie](https://github.com/feyninc/chonkie)
- [chonkie PR #437 - Implement Async Support](https://github.com/feyninc/chonkie/pull/437)
- [chonkie issue #377 - Feat: Async Support](https://github.com/feyninc/chonkie/issues/377)
