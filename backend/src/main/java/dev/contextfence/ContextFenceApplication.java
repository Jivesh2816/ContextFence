package dev.contextfence;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

/** One build artifact, two runtime roles: run with profile {@code api} and/or {@code worker}. */
@SpringBootApplication
@ConfigurationPropertiesScan
public class ContextFenceApplication {
    public static void main(String[] args) {
        SpringApplication.run(ContextFenceApplication.class, args);
    }
}
