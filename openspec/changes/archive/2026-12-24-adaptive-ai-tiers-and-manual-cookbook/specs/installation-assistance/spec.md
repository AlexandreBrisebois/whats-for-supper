## ADDED Requirements

### Requirement: Allow optional GEMINI_API_KEY in installation templates and setup

`release-template/synology/compose.yaml`, `setup.sh`, and `.env.example` SHALL allow `GEMINI_API_KEY` to be blank or omitted during both interactive and `--non-interactive` setup so No-AI households can install and start the stack cleanly.

#### Scenario: Non-interactive setup runs without GEMINI_API_KEY

- **WHEN** `setup.sh --non-interactive` runs with a blank `GEMINI_API_KEY`
- **THEN** it writes `.env` with `GEMINI_API_KEY=` and exits `0`

### Requirement: Document AI tiers, limit recovery, and later AI activation

`docs/user-guide.md`, `docs/install/*`, `release-template/synology/README.md`, and `README.md` SHALL document With-AI vs. Without-AI features, activating AI, recovering from paused limits via Settings `Check again`, starting without AI and adding it later, and manual Compose reconciliation on upgrade.

#### Scenario: Helper reads Family Guide and install docs

- **WHEN** a household or server helper consults `docs/user-guide.md` or `docs/install/quick-start.md`
- **THEN** clear instructions explain running without AI, adding a key later without surprise billing, and recovering from paused reading
