package dev.contextfence.config;

import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Supplier;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/** Explicit transaction boundaries. Correctness depends on them, so they are visible in code, not hidden in proxies. */
@Component
public class Tx {
    private static final int MAX_TRIES = 4;

    private final TransactionTemplate write;
    private final TransactionTemplate snapshot;

    public Tx(PlatformTransactionManager manager) {
        write = new TransactionTemplate(manager);
        write.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        snapshot = new TransactionTemplate(manager);
        snapshot.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        snapshot.setReadOnly(true);
    }

    /**
     * Short READ COMMITTED transaction. PostgreSQL aborts one side of a deadlock, which rolls the whole
     * transaction back, so running the body again from the start is safe. Bodies must only touch the database.
     */
    public <T> T write(Supplier<T> body) {
        for (int attempt = 1; ; attempt++) {
            try {
                return write.execute(status -> body.get());
            } catch (PessimisticLockingFailureException e) {
                if (attempt == MAX_TRIES) {
                    throw e;
                }
                pause(attempt);
            }
        }
    }

    /** Read-only REPEATABLE READ transaction: every statement in the body sees the same database snapshot. */
    public <T> T snapshot(Supplier<T> body) {
        return snapshot.execute(status -> body.get());
    }

    private static void pause(int attempt) {
        try {
            Thread.sleep(ThreadLocalRandom.current().nextLong(5, 20L << attempt));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("interrupted during transaction retry", e);
        }
    }
}
