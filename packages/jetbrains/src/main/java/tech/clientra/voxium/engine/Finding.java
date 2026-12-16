package tech.clientra.voxium.engine;

import java.util.List;

/**
 * A violation as the engine describes it. Lines and columns count from 0.
 *
 * @param file    path within the folder of the rules, with forward slashes
 * @param rule    the rule id, or an empty string when the rules themselves cannot be read
 * @param text    what is wrong, why and how to fix it, one per line
 * @param inRules whether the rule is in voxium/architecture.json, so that it can be opened there
 * @param layers  the layer order in words, for a violation it explains, else null
 * @param replace module names to write instead of the one between start and end
 */
public record Finding(
    String file, int line, int start, int end, String rule, Level level, String text, boolean inRules, String layers, List<String> replace) {

    /** The first line of the text, after the rule: what lists of problems show. */
    public String title() {
        int end = text.indexOf('\n');
        String first = end < 0 ? text : text.substring(0, end);
        return rule.isEmpty() ? first : rule + ": " + first;
    }
}
