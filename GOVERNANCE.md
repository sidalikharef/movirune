# Governance

Sid-Ali Kharef (@sidalikharef) is the founding project lead and initial maintainer. Maintainers oversee architecture, releases, security and community moderation. Technical decisions should be documented publicly; substantial changes require a proposal and community feedback. The project lead resolves unresolved disputes and may appoint maintainers based on sustained, constructive contributions. Conflicts of interest should be disclosed.

All ordinary changes enter `develop` through pull requests. During solo maintenance, develop requires passing checks and resolved conversations with zero mandatory independent approvals. Require one independent approval once another trusted maintainer joins. No one may bypass protections.

Only Sid-Ali Kharef (@sidalikharef) can approve a release decision and personally perform the final develop-to-main merge. Independent code review is separate from release authorization. The main branch requires a code-owner review. An unavailable reviewer blocks release. Agents, automation and community contributors must never merge into main. This applies even when using the founder’s credentials.

See the [development workflow](docs/development/workflow.md) for the release gates. Security fixes may be coordinated privately before disclosure. Maintainer privileges are revocable for abuse or inactivity; decisions should be recorded with reasons where privacy permits.
