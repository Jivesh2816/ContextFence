package dev.contextfence.web;

import dev.contextfence.config.ContextFenceProperties;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.json.JsonMapper;

/**
 * Caps the request body before JSON parsing. The per-field limits only apply after the whole body is in memory, and
 * a read token may POST to the revalidation route, so without this cap a reader could exhaust the heap.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 30)
class BodyLimitFilter extends OncePerRequestFilter {
    private final long limit;
    private final JsonMapper json;

    BodyLimitFilter(ContextFenceProperties properties, JsonMapper json) {
        this.limit = properties.limits().maxRequestBytes();
        this.json = json;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        if (request.getContentLengthLong() > limit) {
            ApiException e = tooLarge();
            response.setStatus(e.status().value());
            response.setContentType("application/json");
            response.getOutputStream().write(json.writeValueAsBytes(ApiErrors.body(e.code(), e.getMessage())));
            return;
        }
        chain.doFilter(new HttpServletRequestWrapper(request) {
            @Override
            public ServletInputStream getInputStream() throws IOException {
                return new Limited(super.getInputStream());
            }
        }, response);
    }

    private ApiException tooLarge() {
        return new ApiException(HttpStatus.CONTENT_TOO_LARGE, "REQUEST_TOO_LARGE",
                "request body exceeds " + limit + " bytes");
    }

    /** Counts what arrives, because a chunked request does not announce its length. */
    private class Limited extends ServletInputStream {
        private final ServletInputStream in;
        private long total;

        Limited(ServletInputStream in) {
            this.in = in;
        }

        private int count(int read) {
            total += Math.max(read, 0);
            if (total > limit) {
                throw tooLarge();
            }
            return read;
        }

        @Override
        public int read() throws IOException {
            int b = in.read();
            count(b < 0 ? 0 : 1);
            return b;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            return count(in.read(buffer, offset, length));
        }

        @Override
        public boolean isFinished() {
            return in.isFinished();
        }

        @Override
        public boolean isReady() {
            return in.isReady();
        }

        @Override
        public void setReadListener(ReadListener listener) {
            in.setReadListener(listener);
        }
    }
}
