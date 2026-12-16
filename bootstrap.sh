#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
command -v gh >/dev/null || { echo 'Install GitHub CLI: sudo dnf install gh'; exit 1; }
command -v git >/dev/null
gh auth status
owner=$(gh api user --jq .login)
[[ "$owner" == sidalikharef ]] || { echo "Unexpected GitHub account: $owner"; exit 1; }
repo="$owner/movirune"
if gh repo view "$repo" >/dev/null 2>&1; then
  echo "Repository already exists; stopping to avoid overwriting it."; exit 1
fi
[[ ! -d .git ]] || { echo 'Existing local Git history; stopping.'; exit 1; }
git init -b main
git add .
git commit -s -m 'chore: establish Movirune open-source foundation'
gh repo create "$repo" --public --description 'Open-source Rust-powered media ecosystem for desktop, smart TVs and the web.' --source=. --remote=origin --push
gh api --method PATCH "repos/$repo" -F has_issues=true -F has_discussions=true -F has_wiki=false -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false -F delete_branch_on_merge=true
gh api --method PUT "repos/$repo/private-vulnerability-reporting" || echo 'Enable private vulnerability reporting manually in Settings.'
# Bootstrap rule: enforce PRs and CI but permit documented owner review exception.
# Apply to both branch names, including a future master branch; no master branch needed.
cat <<'JSON' | gh api --method POST "repos/$repo/rulesets" --input -
{"name":"Protect stable branches","target":"branch","enforcement":"active","bypass_actors":[{"actor_id":5,"actor_type":"RepositoryRole","bypass_mode":"pull_request"}],"conditions":{"ref_name":{"include":["refs/heads/main","refs/heads/master"],"exclude":[]}},"rules":[{"type":"deletion"},{"type":"non_fast_forward"},{"type":"pull_request","parameters":{"required_approving_review_count":1,"dismiss_stale_reviews_on_push":true,"require_code_owner_review":true,"require_last_push_approval":false,"required_review_thread_resolution":true,"allowed_merge_methods":["squash"]}},{"type":"required_status_checks","parameters":{"strict_required_status_checks_policy":true,"required_status_checks":[{"context":"documentation"}]}}]}
JSON
gh repo edit "$repo" --add-topic rust,open-source,media-player,streaming,vidaa,tauri
printf '\nVerify CI and ruleset: https://github.com/%s/settings/rules\n' "$repo"
