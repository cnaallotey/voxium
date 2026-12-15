package tech.clientra.voxium.engine;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Where a finding goes in a text, whose lines end in \n as in every document of the IDE. */
public final class Placement {
    private Placement() {}

    /** Offsets [start, end) in a text. */
    public record Span(int start, int end) {}

    /**
     * The part of the text a finding is about. A text that has changed since is no reason to fail: what lies outside of
     * it moves to the nearest place inside, and a finding covers at least one character where its line has one.
     */
    public static Span of(CharSequence text, Finding f) {
        int lineStart = 0;
        for (int line = 0; line < f.line(); line++) {
            int end = endOfLine(text, lineStart);
            if (end == text.length()) break;
            lineStart = end + 1;
        }
        int lineEnd = endOfLine(text, lineStart);
        int length = lineEnd - lineStart;
        int start = Math.min(f.start(), Math.max(0, length - 1));
        int end = Math.min(Math.max(f.end(), start + 1), length);
        return new Span(lineStart + start, lineStart + Math.max(end, start));
    }

    private static int endOfLine(CharSequence text, int from) {
        int at = from;
        while (at < text.length() && text.charAt(at) != '\n') at++;
        return at;
    }

    /** Where a rule starts in the text of voxium/architecture.json, or its beginning when it is not there. */
    public static int ofRule(CharSequence rules, String rule) {
        Matcher m = Pattern.compile("\"id\"\\s*:\\s*\"" + Pattern.quote(rule) + "\"").matcher(rules);
        return m.find() ? m.start() : 0;
    }
}
