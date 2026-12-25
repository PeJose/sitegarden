# Spec Delta

## ADDED Requirements

### Requirement: Command palette
The command bar SHALL find nodes, estates, links and actions while somebody types, regardless of accents, case and the order of words, with those used last first among equals. It SHALL be there in both views and on phones, and SHALL be usable by keyboard and with a screen reader.

#### Scenario: A deploy
- **WHEN** a deploy is chosen outside the demo
- **THEN** the details open with the question, and nothing is started

#### Scenario: Not possible now
- **WHEN** the server is in read-only mode or cannot be reached
- **THEN** the actions this rules out say why and do nothing
