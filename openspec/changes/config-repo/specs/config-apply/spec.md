# Spec Delta

## ADDED Requirements

### Requirement: Plan and apply without local state
With `--base FILE`, `sg plan` and `sg apply` SHALL go on only when the server's config equals that file or the config to be applied, and SHALL then use the server's latest revision as the base. Otherwise they SHALL exit with 3, change nothing, and say how to bring the server's config home.

#### Scenario: The server has the config of before
- **WHEN** the server's config equals the base file
- **THEN** the change is planned or applied on top of the server's latest revision

#### Scenario: Applied already
- **WHEN** the same apply is run again
- **THEN** it says "no changes", stores nothing and exits with 0

#### Scenario: Changed in the app
- **WHEN** the server's config is neither the one before nor the new one, or stops being so before the apply is stored
- **THEN** nothing is stored and the exit code is 3

### Requirement: Apply asks before every change
`sg apply` without `--yes` SHALL ask whenever the text differs from the server's, also when nothing on the map changes. When nobody can answer, it SHALL change nothing, say so and exit non-zero.

#### Scenario: Only auth changes
- **WHEN** a config that only changes `auth:` is applied
- **THEN** the change is named and asked about before it is stored

### Requirement: Plan says what will not go through
`sg plan` SHALL exit non-zero when applying would be refused for the token that asks, and SHALL say why. It SHALL warn when a config changes who may sign in.

#### Scenario: Other plugins with a generated token
- **WHEN** a config with a changed `plugins:` is planned with a generated token
- **THEN** the output says that applying it will be refused and what to do instead, and the exit code is 1

#### Scenario: Sign-in would be off
- **WHEN** the server's own token plans a config without `auth:` for a server that has it on
- **THEN** the plan says that everyone who can reach the server could do everything
