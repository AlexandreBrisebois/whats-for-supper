# Spec Delta

## MODIFIED Requirements

### Requirement: Write a dated local maintenance report

Reporting SHALL atomically write `reports/dreaming-latest.md` under the data root with the generation timestamp, prune and maintenance summaries, latest `sync-to-disk` status by update time, failures updated in the last 24 hours, and Pending/Processing workflows older than one hour (or 24 hours for dreaming), and SHALL delete any retired `reports/dreaming-YYYY-MM-DD.md` files. It SHALL return path and failure/stuck counts.

#### Scenario: Stuck thresholds

- **WHEN** ordinary work is over one hour old while Pending dreaming is only two hours old
- **THEN** the ordinary work appears as stuck and that dreaming instance does not

#### Scenario: Old dreaming

- **WHEN** a Processing dreaming instance is older than 24 hours
- **THEN** it appears in the stuck list

#### Scenario: Daily replacement

- **WHEN** a report is generated on the same or a subsequent clock date and older `reports/dreaming-YYYY-MM-DD.md` files exist
- **THEN** `reports/dreaming-latest.md` is atomically replaced and the retired dated report files are removed
