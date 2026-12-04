# Spec Delta

## MODIFIED Requirements

### Requirement: Publish a saved recipe-free slot before returning success

After non-cooking persistence and any relational transaction commit succeed, save SHALL attempt slot_updated publication with the date, status three and the projected `notCooking` or `mystery` plan, passing the request's connection exclusion identity. This path SHALL perform no grocery recomputation, week snapshot publication or fill-the-gap invalidation. Delivery SHALL follow household-live-updates.

#### Scenario: Slot follow-up completes

- **WHEN** persistence and slot publication complete without throwing
- **THEN** save proceeds to its successful response

#### Scenario: Publication throws after commit

- **WHEN** the slot-publication attempt throws after the calendar commit
- **THEN** that invocation does not return successful save completion, without implying reversal of the committed entry
