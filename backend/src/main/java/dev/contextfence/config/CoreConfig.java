package dev.contextfence.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

@Configuration
class CoreConfig {
    @Bean
    @Profile("!demo")
    Checkpoints noCheckpoints() {
        return (point, subject) -> {};
    }
}
