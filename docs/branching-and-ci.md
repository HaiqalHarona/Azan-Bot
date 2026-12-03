# Branching Strategy & CI Pipeline

[← Back to README](../README.md)

## 2-Tier GitHub Flow (Isolating `main`)

`main` is reserved strictly for reviewed, CI-verified code. Never push commits directly to `main`.

| Branch | Purpose | Merge Target |
| :--- | :--- | :--- |
| `main` | Protected production branch | — |
| `feat/<name>` | New bot features | `main` via Pull Request |
| `fix/<name>` | Bug fixes | `main` via Pull Request |
| `docs/<name>` / `chore/<name>` | Documentation or CI updates | `main` via Pull Request |

### Standard Developer Workflow

```bash
git checkout main
git pull origin main
git checkout -b feat/your-feature
# make changes, commit, and push
git push -u origin feat/your-feature
```

Every `git push` automatically runs the CI pipeline in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).

---

## CI Pipeline Checks

1. **ESLint Confidence Gate (`npm run lint:ci`)**
   - Uses [scripts/lint-gate.js](../scripts/lint-gate.js) across `src/`, `tests/`, and `scripts/`.
   - **Scoring**: Starts at `100%`, deducts `5%` per ESLint error and `1%` per warning.
   - **Passing Requirement**: Confidence must be **>= 70%** with **0 fatal syntax/parse errors**.
2. **Unit & Structure Tests (`npm test`)**
   - Runs `node --test tests/**/*.test.js` validating all 9 slash commands, gateway events, voice audio helpers, and the lint gate calculation.

---

## Enabling Remote Protection on `main` (One-Time GitHub Setup)

After pushing the CI workflow to GitHub:

1. Open your repository on GitHub -> **Settings** -> **Rules** -> **Rulesets** (or **Branches** -> **Add branch protection rule**).
2. Target branch: `main`.
3. Enable **Require a pull request before merging**.
4. Enable **Require status checks to pass before merging** and select **`Lint (>=70% Confidence) & Unit Tests`**.
5. Block direct pushes and force pushes to `main`.
