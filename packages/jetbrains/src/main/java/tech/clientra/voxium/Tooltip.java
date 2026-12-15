package tech.clientra.voxium;

import com.intellij.openapi.util.text.StringUtil;
import tech.clientra.voxium.engine.Finding;

/** What hovering over a violation shows: the rule, what is wrong, why, the fix, and the layer order when it explains it. */
final class Tooltip {
    private Tooltip() {}

    static String html(Finding f) {
        StringBuilder out = new StringBuilder("<html>");
        if (!f.rule().isEmpty()) out.append("<b>").append(escape(f.rule())).append("</b> ");
        out.append(escape(f.text()));
        if (f.layers() != null) out.append("<hr>").append(escape(f.layers()));
        return out.append("</html>").toString();
    }

    /** The texts come from the opened project, so none of them may be read as HTML. */
    private static String escape(String s) {
        return StringUtil.escapeXmlEntities(s).replace("\n", "<br>");
    }
}
