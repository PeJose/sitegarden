# Spec Delta

## ADDED Requirements

### Requirement: Map gestures are measured on a real phone
The repository SHALL contain a script that runs pan, pinch and button zoom on an Android phone connected over adb and reports the frame time p95, the frames drawn with blank tiles and the component renders per gesture. It SHALL fail when the p95 is over 20 ms or any frame has a blank tile.

#### Scenario: Before calling a map change done
- **WHEN** a contributor runs `pnpm phone` with a phone connected
- **THEN** every gesture gets a line of numbers, the run is appended to the results log, and the exit code says whether the budget held
