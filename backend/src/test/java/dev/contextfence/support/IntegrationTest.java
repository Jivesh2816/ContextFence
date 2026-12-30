package dev.contextfence.support;

import static org.assertj.core.api.Assertions.assertThat;

import dev.contextfence.queue.BuildExecutor;
import dev.contextfence.queue.OutboxDispatcher;
import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.channels.FileLock;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * Real HTTP server and real PostgreSQL. Background loops are off, so each test decides exactly when the
 * dispatcher and the workers run. Each JVM fork has its own database.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "contextfence.worker.autostart=false")
@ActiveProfiles({"api", "worker"})
@Import(IntegrationTest.TestBeans.class)
public abstract class IntegrationTest {
    protected static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17-alpine").withReuse(true);
    private static final GenericContainer<?> REDIS =
            new GenericContainer<>("redis:7.4-alpine").withExposedPorts(6379).withReuse(true);
    protected static TcpProxy databaseLink;
    protected static TcpProxy redisLink;
    /** Held open for the life of this JVM. It marks the database as in use for the other forks. */
    @SuppressWarnings("unused")
    private static Connection owner;

    /** Forks may share the server (container reuse is opt-in), never a database. */
    private static final String DATABASE = "fork_" + ProcessHandle.current().pid();

    static {
        // Forks start their containers one at a time: Docker's Windows named pipe rejects simultaneous probes.
        try (FileChannel channel = FileChannel.open(
                        Path.of(System.getProperty("java.io.tmpdir"), "contextfence-testcontainers.lock"),
                        StandardOpenOption.CREATE, StandardOpenOption.WRITE);
                FileLock ignored = channel.lock()) {
            POSTGRES.start();
            REDIS.start();
            databaseLink = new TcpProxy(POSTGRES.getHost(), POSTGRES.getMappedPort(5432));
            redisLink = new TcpProxy(REDIS.getHost(), REDIS.getMappedPort(6379));
            try (Connection c = POSTGRES.createConnection(""); Statement s = c.createStatement()) {
                dropAbandonedDatabases(s);
                s.execute("create database " + DATABASE);
            }
            owner = DriverManager.getConnection(
                    "jdbc:postgresql://" + POSTGRES.getHost() + ":" + POSTGRES.getMappedPort(5432) + "/" + DATABASE,
                    POSTGRES.getUsername(), POSTGRES.getPassword());
        } catch (IOException | SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String jdbcUrl() {
        return "jdbc:postgresql://localhost:" + databaseLink.port() + "/" + DATABASE;
    }

    /** A reused server keeps databases of earlier runs. One without connections has no living owner. */
    private static void dropAbandonedDatabases(Statement s) throws SQLException {
        List<String> abandoned = new ArrayList<>();
        try (ResultSet rs = s.executeQuery("""
                select datname from pg_database d where datname like 'fork\\_%'
                and not exists (select 1 from pg_stat_activity a where a.datname = d.datname)""")) {
            while (rs.next()) {
                abandoned.add(rs.getString(1));
            }
        }
        for (String name : abandoned) {
            s.execute("drop database if exists " + name);
        }
    }

    @TestConfiguration
    static class TestBeans {
        @Bean
        @Primary
        Barriers barriers() {
            return new Barriers();
        }

        @Bean
        FlakyProcessor flakyProcessor() {
            return new FlakyProcessor();
        }

        @Bean
        RecordingExporter recordingExporter() {
            return new RecordingExporter();
        }
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", IntegrationTest::jdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.url", () -> "redis://localhost:" + redisLink.port());
        registry.add("contextfence.auth.admin-token", () -> Api.ADMIN);
        registry.add("contextfence.auth.read-token", () -> Api.READER);
    }

    @LocalServerPort
    int port;

    @Autowired
    protected JdbcClient jdbc;

    @Autowired
    protected Barriers barriers;

    @Autowired
    protected BuildExecutor executor;

    @Autowired
    protected OutboxDispatcher dispatcher;

    protected Api api;
    protected UUID workspace;

    @BeforeEach
    void cleanDatabase() {
        List<String> tables = jdbc.sql("""
                select tablename from pg_tables where schemaname = 'public' and tablename <> 'flyway_schema_history'""")
                .query(String.class).list();
        jdbc.sql("truncate " + String.join(", ", tables)).update();
        api = new Api(port);
        workspace = api.createWorkspace("test");
    }

    @AfterEach
    void releaseBarriers() {
        barriers.reset();
        databaseLink.restore();
        redisLink.restore();
    }

    /** Runs workers on this thread until no job is currently eligible. */
    protected void drainJobs() {
        for (int i = 0; i < 500; i++) {
            if (executor.runOnce().isEmpty()) {
                return;
            }
        }
        throw new AssertionError("queue did not drain");
    }

    /** Dispatches every pending event, then runs workers until the queue is idle. */
    protected void settle() {
        while (dispatcher.dispatchOnce().isPresent()) {
            // keep going until the outbox is empty
        }
        drainJobs();
    }

    /** Skips retry and wait delays instead of sleeping through them. */
    protected void makeWaitingJobsDue() {
        jdbc.sql("update jobs set next_run_at = clock_timestamp() where state in ('QUEUED', 'WAITING_DEPENDENCY')").update();
    }

    /** What a crashed or frozen worker looks like to everybody else. */
    protected void expireLeases() {
        jdbc.sql("update jobs set lease_expires_at = clock_timestamp() - interval '1 second' where state = 'RUNNING'").update();
    }

    protected UUID activeRevision(UUID artifact) {
        return jdbc.sql("select active_revision_id from artifact_defs where id = :id")
                .param("id", artifact).query(UUID.class).optional().orElse(null);
    }

    /**
     * For the moment after an outage. The pool trusts a connection it used within the last 500 ms, so the first
     * requests may still draw a dead one and get a 503. That is fail-closed, but recovery has to be prompt.
     */
    protected static void awaitRecovery(Supplier<Api.Response> request) {
        long deadline = System.nanoTime() + 10_000_000_000L;
        Api.Response response;
        while ((response = request.get()).status() == 503 && System.nanoTime() < deadline) {
            Thread.onSpinWait();
        }
        assertThat(response.status()).isEqualTo(200);
    }

    /** Waits until some backend is blocked on a row lock, which proves that the lock is really taken. */
    protected void awaitBlockedOnLock() {
        long deadline = System.nanoTime() + 10_000_000_000L;
        while (count("pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()") == 0) {
            if (System.nanoTime() > deadline) {
                throw new AssertionError("nobody blocked on a lock");
            }
            Thread.onSpinWait();
        }
    }

    protected int count(String fromClause) {
        return jdbc.sql("select count(*) from " + fromClause).query(Integer.class).single();
    }
}
