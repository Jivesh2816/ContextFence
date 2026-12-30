package dev.contextfence.web;

import java.util.List;

/** Keyset pagination: {@code nextCursor} is null on the last page. */
public record Page<T>(List<T> items, String nextCursor) {
    public static final int MAX_LIMIT = 200;

    public static int checkLimit(int limit) {
        if (limit < 1 || limit > MAX_LIMIT) {
            throw ApiException.badRequest("INVALID_REQUEST", "limit must be between 1 and " + MAX_LIMIT);
        }
        return limit;
    }

    /** {@code rows} was fetched with limit + 1 so that the presence of a next page is known without a count. */
    public static <T> Page<T> of(List<T> rows, int limit, java.util.function.Function<T, Object> cursor) {
        if (rows.size() <= limit) {
            return new Page<>(rows, null);
        }
        List<T> items = List.copyOf(rows.subList(0, limit));
        return new Page<>(items, String.valueOf(cursor.apply(items.getLast())));
    }
}
