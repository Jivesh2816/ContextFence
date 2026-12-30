package dev.contextfence.config;

import java.util.UUID;

/**
 * Named points where a race matters. In production this does nothing. Tests (and the token-protected
 * {@code demo} profile) replace it to pause a thread at an exact point instead of guessing with sleeps.
 */
@FunctionalInterface
public interface Checkpoints {
    enum Point {
        /** Read path: payload bytes are in hand, the authoritative freshness check has not run yet. */
        READ_BEFORE_VALIDATION,
        /** Worker: inputs are pinned, processing has not finished. No transaction is open here. */
        WORKER_AFTER_CAPTURE,
        /** Publication: all rows inserted, transaction not committed yet. */
        PUBLISH_BEFORE_COMMIT,
        /** Source update: revision, pointer and event written, transaction not committed yet. */
        SOURCE_UPDATE_BEFORE_COMMIT,
        /** Dispatcher: generations and jobs written, transaction not committed yet. */
        DISPATCH_BEFORE_COMMIT
    }

    void reached(Point point, UUID subjectId);

    /** Lets a demo show the window between a source commit and its dispatch. */
    default boolean dispatcherPaused() {
        return false;
    }

    /** Benchmark baseline: rebuild the whole workspace after every change instead of only the descendants. */
    default boolean dispatchWholeWorkspace() {
        return false;
    }
}
