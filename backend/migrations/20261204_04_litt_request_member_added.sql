-- Migration date: 2026-12-04
--
-- Donna, layer 3, slice 4b: a request can record that its matter's owner (or a
-- firm admin) added a person to the matter to assign work. The event joins the
-- insert-only record of the request; its detail holds ids and the role, never
-- text. The member itself is an ordinary matter_memberships row: its triggers
-- already keep a private matter's project access in step and advance the
-- organization's authorization epoch, so nothing else changes here.
--
-- Re-runnable: the constraint is dropped before it is created.

alter table public.matter_request_events
  drop constraint if exists matter_request_events_action_check;
alter table public.matter_request_events
  add constraint matter_request_events_action_check check (
    action in (
      'created', 'edited', 'status_changed', 'assigned', 'unassigned',
      'round_linked', 'round_unlinked',
      'triage_proposed', 'triage_accepted', 'triage_edited', 'triage_discarded',
      'member_added'
    )
  );
