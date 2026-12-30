package dev.contextfence.web;

import dev.contextfence.config.ContextFenceProperties;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.json.JsonMapper;

/**
 * Bearer-token access control, decided in one place for every route: deny by default, writes need the admin
 * token, and a read token can be limited to named workspaces. A small filter fits two static roles; a
 * multi-tenant deployment would replace it with Spring Security and an identity provider.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 20)
class TokenAuthFilter extends OncePerRequestFilter {
    static final String ALLOWED_WORKSPACES = "contextfence.allowedWorkspaces";

    private static final Pattern WORKSPACE_PATH = Pattern.compile("^/api/v1/workspaces/([^/]+)(/.*)?$");
    private static final List<String> PUBLIC_PREFIXES =
            List.of("/health", "/actuator/health", "/docs", "/swagger-ui", "/v3/api-docs");

    private final ContextFenceProperties.Auth auth;
    private final JsonMapper json;

    TokenAuthFilter(ContextFenceProperties properties, JsonMapper json) {
        this.auth = properties.auth();
        this.json = json;
        if (isBlank(auth.adminToken()) && isBlank(auth.readToken())) {
            throw new IllegalStateException("set CONTEXTFENCE_ADMIN_TOKEN and/or CONTEXTFENCE_READ_TOKEN");
        }
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String path = request.getServletPath();
        // Freshness is only known at validation time, so no intermediary may keep a copy.
        response.setHeader("Cache-Control", "no-store");
        if (PUBLIC_PREFIXES.stream().anyMatch(p -> path.equals(p) || path.startsWith(p + "/"))) {
            chain.doFilter(request, response);
            return;
        }
        String header = request.getHeader("Authorization");
        String token = header != null && header.startsWith("Bearer ") ? header.substring(7) : "";
        boolean admin = matches(token, auth.adminToken());
        if (!admin && !matches(token, auth.readToken())) {
            deny(response, 401, "UNAUTHORIZED", "missing or invalid bearer token");
            return;
        }
        if (!admin) {
            boolean safeMethod = "GET".equals(request.getMethod()) || "HEAD".equals(request.getMethod());
            // Revalidation is a read; it uses POST only to carry a bounded batch.
            if (!safeMethod && !path.endsWith("/context/revalidate")) {
                deny(response, 403, "FORBIDDEN", "this token is read-only");
                return;
            }
            List<String> allowed = auth.readTokenWorkspaces();
            if (!allowed.isEmpty()) {
                request.setAttribute(ALLOWED_WORKSPACES, allowed);
                Matcher m = WORKSPACE_PATH.matcher(path);
                if (m.matches() && allowed.stream().noneMatch(m.group(1)::equalsIgnoreCase)) {
                    // Same answer as a workspace that does not exist: do not reveal which IDs are real.
                    deny(response, 404, "NOT_FOUND", "workspace not found");
                    return;
                }
            }
        }
        chain.doFilter(request, response);
    }

    private void deny(HttpServletResponse response, int status, String code, String message) throws IOException {
        response.setStatus(status);
        response.setContentType("application/json");
        response.getOutputStream().write(json.writeValueAsBytes(ApiErrors.body(code, message)));
    }

    private static boolean matches(String presented, String configured) {
        return !isBlank(configured)
                && MessageDigest.isEqual(
                        presented.getBytes(StandardCharsets.UTF_8), configured.getBytes(StandardCharsets.UTF_8));
    }

    private static boolean isBlank(String s) {
        return s == null || s.isBlank();
    }
}
