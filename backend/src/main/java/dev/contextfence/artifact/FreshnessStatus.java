package dev.contextfence.artifact;

public enum FreshnessStatus {
    /** Validated against every current source version. The only status that carries a payload. */
    FRESH,
    /** A revision exists but its lineage is no longer current. */
    STALE,
    /** Nothing has been published yet. */
    MISSING,
    /** The database could not be asked, so nothing can be promised. */
    UNAVAILABLE
}
