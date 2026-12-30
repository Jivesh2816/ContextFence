-- ContextFence core schema. PostgreSQL is the only correctness authority.
-- Conventions: composite foreign keys keep every cross-table reference inside one workspace,
-- and lineage rows can only name dependencies that the recipe actually declared.

create table workspaces (
    id         uuid primary key,
    slug       text not null unique,
    created_at timestamptz not null default clock_timestamp()
);

-- Sources: a logical input plus append-only revisions ------------------------------------------

create table sources (
    id              uuid primary key,
    workspace_id    uuid not null references workspaces (id),
    slug            text not null,
    current_version bigint not null check (current_version > 0),
    created_at      timestamptz not null default clock_timestamp(),
    updated_at      timestamptz not null default clock_timestamp(),
    unique (workspace_id, slug),
    unique (workspace_id, id)
);

create table source_revisions (
    source_id  uuid not null references sources (id),
    version    bigint not null check (version > 0),
    payload    bytea not null,
    sha256     text not null check (sha256 ~ '^[0-9a-f]{64}$'),
    created_at timestamptz not null default clock_timestamp(),
    primary key (source_id, version)
);

-- Deferred: a source and its first revision reference each other and are created together.
alter table sources
    add constraint sources_current_revision_fk foreign key (id, current_version)
        references source_revisions (source_id, version) deferrable initially deferred;

-- Artifact definitions and their fixed dependency graph ----------------------------------------

create table artifact_defs (
    id                 uuid primary key,
    workspace_id       uuid not null references workspaces (id),
    slug               text not null,
    recipe_type        text not null,
    config             jsonb not null,
    desired_generation bigint not null check (desired_generation > 0),
    active_revision_id uuid,
    created_at         timestamptz not null default clock_timestamp(),
    unique (workspace_id, slug),
    unique (workspace_id, id)
);

create table recipe_source_dependencies (
    workspace_id uuid not null,
    artifact_id  uuid not null,
    source_id    uuid not null,
    primary key (artifact_id, source_id),
    foreign key (workspace_id, artifact_id) references artifact_defs (workspace_id, id),
    foreign key (workspace_id, source_id) references sources (workspace_id, id)
);

create table recipe_artifact_dependencies (
    workspace_id       uuid not null,
    artifact_id        uuid not null,
    parent_artifact_id uuid not null,
    primary key (artifact_id, parent_artifact_id),
    foreign key (workspace_id, artifact_id) references artifact_defs (workspace_id, id),
    foreign key (workspace_id, parent_artifact_id) references artifact_defs (workspace_id, id),
    check (artifact_id <> parent_artifact_id)
);
create index recipe_artifact_dependencies_parent_idx on recipe_artifact_dependencies (parent_artifact_id);

-- Precomputed transitive leaf sources. This is what makes selective fan-out an index lookup.
create table expected_sources (
    workspace_id uuid not null,
    artifact_id  uuid not null,
    source_id    uuid not null,
    primary key (artifact_id, source_id),
    foreign key (workspace_id, artifact_id) references artifact_defs (workspace_id, id),
    foreign key (workspace_id, source_id) references sources (workspace_id, id)
);
create index expected_sources_fanout_idx on expected_sources (source_id, artifact_id);

-- Published revisions and their lineage --------------------------------------------------------

create table artifact_revisions (
    id          uuid primary key,
    artifact_id uuid not null references artifact_defs (id),
    generation  bigint not null check (generation > 0),
    payload     bytea not null,
    sha256      text not null check (sha256 ~ '^[0-9a-f]{64}$'),
    created_at  timestamptz not null default clock_timestamp(),
    unique (artifact_id, generation),
    unique (artifact_id, id)
);

-- The active pointer can only reference a revision of its own definition.
alter table artifact_defs
    add constraint artifact_defs_active_revision_fk foreign key (id, active_revision_id)
        references artifact_revisions (artifact_id, id);

create table artifact_revision_inputs (
    revision_id        uuid not null,
    artifact_id        uuid not null,
    parent_artifact_id uuid not null,
    parent_revision_id uuid not null,
    primary key (revision_id, parent_revision_id),
    foreign key (artifact_id, revision_id) references artifact_revisions (artifact_id, id),
    foreign key (parent_artifact_id, parent_revision_id) references artifact_revisions (artifact_id, id),
    foreign key (artifact_id, parent_artifact_id)
        references recipe_artifact_dependencies (artifact_id, parent_artifact_id)
);
create index artifact_revision_inputs_parent_idx on artifact_revision_inputs (parent_revision_id);

create table artifact_direct_source_inputs (
    revision_id uuid not null,
    artifact_id uuid not null,
    source_id   uuid not null,
    version     bigint not null,
    primary key (revision_id, source_id),
    foreign key (artifact_id, revision_id) references artifact_revisions (artifact_id, id),
    foreign key (source_id, version) references source_revisions (source_id, version),
    foreign key (artifact_id, source_id) references recipe_source_dependencies (artifact_id, source_id)
);

-- The complete manifest: exactly one pinned version for every transitive leaf source.
create table artifact_source_versions (
    revision_id uuid not null,
    artifact_id uuid not null,
    source_id   uuid not null,
    version     bigint not null,
    primary key (revision_id, source_id),
    foreign key (artifact_id, revision_id) references artifact_revisions (artifact_id, id),
    foreign key (source_id, version) references source_revisions (source_id, version),
    foreign key (artifact_id, source_id) references expected_sources (artifact_id, source_id)
);
create index artifact_source_versions_source_idx on artifact_source_versions (source_id, version);

-- Durable events and jobs ----------------------------------------------------------------------

create table outbox_events (
    id             uuid primary key,
    seq            bigint generated always as identity,
    source_id      uuid not null,
    source_version bigint not null,
    event_type     text not null check (event_type in ('SOURCE_UPDATED')),
    created_at     timestamptz not null default clock_timestamp(),
    processed_at   timestamptz,
    unique (source_id, source_version, event_type),
    foreign key (source_id, source_version) references source_revisions (source_id, version)
);
create index outbox_events_pending_idx on outbox_events (seq) where processed_at is null;
create index outbox_events_pending_source_idx on outbox_events (source_id) where processed_at is null;

create table jobs (
    id               uuid primary key,
    seq              bigint generated always as identity unique,
    artifact_id      uuid not null references artifact_defs (id),
    generation       bigint not null check (generation > 0),
    state            text not null check (state in
        ('QUEUED', 'RUNNING', 'WAITING_DEPENDENCY', 'SUCCEEDED', 'SUPERSEDED', 'DEAD_LETTER')),
    attempt_count    integer not null default 0,
    failures         integer not null default 0,
    lease_token      uuid,
    lease_expires_at timestamptz,
    next_run_at      timestamptz not null default clock_timestamp(),
    waiting_since    timestamptz,
    created_at       timestamptz not null default clock_timestamp(),
    finished_at      timestamptz,
    last_reason      text,
    unique (artifact_id, generation),
    -- A lease exists exactly while a job is RUNNING.
    constraint jobs_lease_ck check (
        (state = 'RUNNING' and lease_token is not null and lease_expires_at is not null)
        or (state <> 'RUNNING' and lease_token is null and lease_expires_at is null)),
    constraint jobs_finished_ck check (
        (state in ('SUCCEEDED', 'SUPERSEDED', 'DEAD_LETTER')) = (finished_at is not null))
);
create index jobs_eligible_idx on jobs (next_run_at, seq) where state in ('QUEUED', 'WAITING_DEPENDENCY');
create index jobs_lease_expiry_idx on jobs (lease_expires_at) where state = 'RUNNING';

create table job_attempts (
    id             uuid primary key,
    job_id         uuid not null references jobs (id),
    attempt_number integer not null check (attempt_number > 0),
    lease_token    uuid not null,
    claimed_at     timestamptz not null default clock_timestamp(),
    finished_at    timestamptz,
    outcome        text check (outcome in ('SUCCEEDED', 'FAILED', 'WAITING_DEPENDENCY',
        'STALE_GENERATION', 'STALE_INPUT', 'INVALID_MANIFEST', 'LEASE_LOST')),
    reason         text,
    unique (job_id, attempt_number),
    check ((outcome is null) = (finished_at is null))
);

create table audit_events (
    id           uuid primary key,
    seq          bigint generated always as identity unique,
    workspace_id uuid not null references workspaces (id),
    source_id    uuid,
    artifact_id  uuid,
    job_id       uuid,
    type         text not null,
    metadata     jsonb not null default '{}'::jsonb,
    created_at   timestamptz not null default clock_timestamp()
);
create index audit_events_timeline_idx on audit_events (workspace_id, seq desc);

-- Immutability is enforced by the database, not by convention ----------------------------------

create function reject_update() returns trigger language plpgsql as $$
begin
    raise exception '% rows are immutable', tg_table_name using errcode = 'integrity_constraint_violation';
end $$;

create trigger source_revisions_immutable before update on source_revisions
    for each row execute function reject_update();
create trigger artifact_revisions_immutable before update on artifact_revisions
    for each row execute function reject_update();
create trigger artifact_source_versions_immutable before update on artifact_source_versions
    for each row execute function reject_update();
create trigger artifact_revision_inputs_immutable before update on artifact_revision_inputs
    for each row execute function reject_update();
create trigger artifact_direct_source_inputs_immutable before update on artifact_direct_source_inputs
    for each row execute function reject_update();

-- The one and only freshness predicate ---------------------------------------------------------
-- Guarded read, listings, metrics and exact-context revalidation all use this view, so there is
-- a single definition of "fresh". Every flag for a row is computed in the caller's snapshot.

create view artifact_revision_status as
select d.workspace_id,
       d.id as artifact_id,
       r.id as revision_id,
       r.generation,
       r.sha256,
       r.created_at,
       coalesce(d.active_revision_id = r.id, false) as is_active,
       (not exists (select 1 from expected_sources e where e.artifact_id = d.id)
        or exists (select 1 from expected_sources e
                   where e.artifact_id = d.id
                     and not exists (select 1 from artifact_source_versions m
                                     where m.revision_id = r.id and m.source_id = e.source_id))
        or exists (select 1 from artifact_source_versions m
                   where m.revision_id = r.id
                     and not exists (select 1 from expected_sources e
                                     where e.artifact_id = d.id and e.source_id = m.source_id))
       ) as manifest_incomplete,
       exists (select 1 from artifact_source_versions m
               join sources s on s.id = m.source_id
               where m.revision_id = r.id and m.version <> s.current_version) as source_changed
from artifact_defs d
join artifact_revisions r on r.artifact_id = d.id;
