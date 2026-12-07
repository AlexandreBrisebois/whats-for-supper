# Scheduled Maintenance Delta Specification

## MODIFIED Requirements

### Requirement: Compose maintenance without waiting for launched child completion

The dreaming workflow SHALL request seven-day shared history pruning, `sync-to-disk` launch, maintenance commands, overdue meal finalization, grocery-extra rollover, search reconciliation launch and filter materialization. Materialization SHALL depend on finalization; reporting SHALL depend on those seven tasks; the next scheduled dreaming launch SHALL depend on reporting.

#### Scenario: Report after launch

- **WHEN** `sync-to-disk` and reconciliation launch tasks have completed but their children remain active
- **THEN** report dependencies do not require child completion

#### Scenario: Next maintenance request

- **WHEN** the report task completes successfully
- **THEN** rescheduling can request the next dreaming instance through shared child-workflow acceptance

#### Scenario: Grocery-extra rollover completes

- **WHEN** the rollover task reaches a terminal outcome
- **THEN** reporting receives that outcome before the next Dreaming instance is requested

### Requirement: Write a dated local maintenance report

Reporting SHALL write `reports/dreaming-YYYY-MM-DD.md` under the data root with prune and maintenance summaries, latest `sync-to-disk` status by update time, failures updated in the last 24 hours, and Pending/Processing workflows older than one hour, or 24 hours for dreaming. It SHALL return path and failure/stuck counts.

#### Scenario: Stuck thresholds

- **WHEN** ordinary work is over one hour old while Pending dreaming is only two hours old
- **THEN** the ordinary work appears as stuck and that dreaming instance does not

#### Scenario: Old dreaming

- **WHEN** a Processing dreaming instance is older than 24 hours
- **THEN** it appears in the stuck list

#### Scenario: Daily replacement

- **WHEN** another report is generated for the same clock date
- **THEN** it overwrites that day’s local report path
