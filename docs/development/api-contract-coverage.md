# API contract coverage

## Problem

The native desktop account bridge has a strict route allowlist. New backend
endpoints previously failed locally before reaching the Go API when that
allowlist was not updated. OpenAPI and client path drift could repeat the same
class of regression.

## Contract

- `contracts/api-routes.json` is the reviewed route inventory shared by tests.
- `tests/api-contract.test.ts` fails when Go route registrations, OpenAPI
  operations, or the manifest diverge; it also scans literal API path fragments
  in the TypeScript desktop client, Android phone client, and Android TV client
  against documented routes.
- `account::contract_manifest_routes_match_native_allowlist` in the Rust desktop
  crate validates every manifest route marked `native` against `valid_route`
  and locks excluded routes (health/readiness, web TV pairing pages, device
  authorization, and internal refresh rotation) outside the exposed allowlist.
- Missing OpenAPI operations for public discovery, people search/person,
  profile person, and parental PIN verification were documented.

## Security boundaries

- The native allowlist remains an explicit method/path-pattern allowlist with
  UUID, numeric, query, and body-size validation.
- No broad URL allowlisting or shell execution was introduced.
- This coverage prevents silent client/API drift but does not replace the
  existing backend authorization, rate-limit, and transport tests.
