-- W3C traceparent of the span that caused this row. Diagnostic only: nothing decides anything from it, and it is
-- null when tracing is off. It lets later work link back to its cause without keeping a span open while it waits.
alter table outbox_events add column trace_parent text;
alter table jobs add column trace_parent text;
