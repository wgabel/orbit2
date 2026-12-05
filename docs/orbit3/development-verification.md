# Orbit 3 development verification

The architecture contract requires candidate verification before publishing or updating a PR. PRs #311–313 repeatedly failed on formatting, lint and an ownership error because changes were submitted directly without compiler access. CI is the final integration gate, not the first opportunity to check basic Rust correctness.

## Local development

Use the repository's `orbit3/rust-toolchain.toml` (Rust 1.100.1, the version observed in successful December 5 CI). Run from the Orbit 3 directory:

```sh
cargo fmt --all
python3 scripts/verify-rust.py
```

On Windows use `py -3 scripts/verify-rust.py` if needed. The script runs the same workspace checks as PR CI: formatter check, Clippy for all targets with warnings denied, tests, build and CLI smoke check. It reports formatting and compiler/lint failures independently rather than stopping at the first formatting failure. It does not modify source. Repeat until successful; commit the exact checked content. For editor changes run npm ci and npm run build from orbit3/editor using Node 22; run affected browser tests when available. Run affected native/feature checks locally where available. Do not claim unrun checks. The pin must be changed deliberately with verification, not by using a moving stable override. Rust dependencies are not fully locked by this change.

## Hosted candidate verification

When the local toolchain or checkout is unavailable:

1. Create a candidate branch from the current orbit3-beta commit (or the current PR head when fixing an existing PR). Use the prefix `orbit3/preflight/` and push the proposed commit there. No pull request on this branch.
2. Locate the **Orbit 3 candidate preflight** workflow for the exact proposed commit SHA. It runs only for candidate pushes containing relevant files and does not deploy, build platform packages or open a PR. Rust uses the shared workspace check script; editor changes get a type check and production build. The candidate must include the intended beta base. Update it if the base changed before promotion.
3. Correct failures on the candidate branch; verify the new SHA. A missing, failed, cancelled, pending or skipped required job is not success. Do not publish a feature PR merely to run the check. If the hosted route is unavailable, report the blocker.
4. Only after success create or advance the ordinary feature branch (for example `orbit3/playback-controls`) to the identical verified SHA. Open/update its PR against orbit3-beta. Record the preflight run link and SHA in the PR description or comment. Do not create a new unverified commit during promotion.
5. The normal PR workflows verify the synthetic merge, platform and feature builds, and full editor tests where relevant. Merge only after required checks pass. Candidate verification is not a substitute for these checks.

Candidate verification consumes one short Linux workflow rather than repeating native and browser jobs for every basic fix. Successful changes still undergo normal CI, so the first green attempt has an extra check; shared Cargo caching can reduce the cost. No new tests or benchmarks are required simply for this workflow. The candidate workflow uses read-only repository permissions and never publishes to Pages. Docs-only changes do not require runtime preflight. Initial candidate setup is a bootstrap and must verify its own workflow before ordinary feature work resumes.

Physical audio and editor measurements still require representative devices. A successful build is not proof of real-time performance.

Windows adapter candidates additionally run pinned Rust formatting and cross-target Clippy (including test compilation) for x86_64-pc-windows-gnu when Windows or shared native source changes. The Windows PR workflow still performs native tests and build. A cross-target compile is not a hardware test.

Android adapter candidates additionally verify the independent Rust bridge with pinned formatting, Clippy and host tests. JNI/Java/C++ compilation, Android target linking and APK packaging remain in the full Android PR workflow.
