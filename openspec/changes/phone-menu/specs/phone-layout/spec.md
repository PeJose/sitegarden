# Spec Delta

## ADDED Requirements

### Requirement: Map first on phones
Below 760 px of width the map SHALL fill the screen, and the menu SHALL be a sheet at the bottom that shows only the headline until it is opened.

#### Scenario: Opening the menu
- **WHEN** the owner taps the closed sheet or swipes it up
- **THEN** it opens and its content becomes reachable for touch, keyboard and screen readers

#### Scenario: Closing the menu
- **WHEN** the owner swipes the sheet down, taps outside it, presses Esc, or picks an estate, a list or Settings
- **THEN** the sheet closes and the map is visible

#### Scenario: Short drag
- **WHEN** the owner drags the sheet by less than 40 px and lets go
- **THEN** it returns to where it was
