package dev.contextfence.support;

import dev.contextfence.queue.BuildExecutor;
import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.channels.FileLock;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;
import java.util.UUID;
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
    /** Forks may share the server (container reuse is opt-in), never a database. */
    private static final String DATABASE = "fork_" + System.getProperty("surefire.forkNumber", "0");

    static {
        // Forks start their containers one at a time: Docker's Windows named pipe rejects simultaneous probes.
        try (FileChannel channel = FileChannel.open(
                        Path.of(System.getProperty("java.io.tmpdir"), "contextfence-testcontainers.lock"),
                        StandardOpenOption.CREATE, StandardOpenOption.WRITE);
                FileLock ignored = channel.lock()) {
            POSTGRES.start();
            try (Connection c = POSTGRES.createConnection(""); Statement s = c.createStatement()) {
                s.execute("drop database if exists " + DATABASE + " with (force)");
                s.execute("create database " + DATABASE);
            }
        } catch (IOException | SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    @TestConfiguration
    static class TestBeans {
        @Bean
        @Primary
        Barriers barriers() {
            return new Barriers();
        }
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> "jdbc:postgresql://" + POSTGRES.getHost() + ":"
                + POSTGRES.getMappedPort(5432) + "/" + DATABASE);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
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

    protected int count(String fromClause) {
        return jdbc.sql("select count(*) from " + fromClause).query(Integer.class).single();
    }
}
