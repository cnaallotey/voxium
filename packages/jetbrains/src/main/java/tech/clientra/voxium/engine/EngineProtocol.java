package tech.clientra.voxium.engine;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.JsonParser;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * The messages between the plugin and packages/jetbrains/engine/src/server.ts: one JSON object per line. Reading is
 * strict, so that an answer that is not as expected is reported and never half shown.
 */
public final class EngineProtocol {
    public static final int VERSION = 1;

    private EngineProtocol() {}

    /** An answer of the engine. */
    public sealed interface Reply {
        record Hello(int protocol) implements Reply {}

        record Checked(int id, Report report) implements Reply {}

        /** A newer request came before this one was checked. */
        record Superseded(int id) implements Reply {}

        record Layers(int id, String text) implements Reply {}

        record Failed(int id, String error) implements Reply {}
    }

    public static String check(int id, List<RootRequest> roots, boolean showAccepted, boolean reload) {
        JsonObject o = request("check", id);
        JsonArray list = new JsonArray();
        for (RootRequest r : roots) {
            JsonObject root = new JsonObject();
            root.addProperty("root", r.root());
            JsonObject open = new JsonObject();
            r.open().forEach(open::addProperty);
            root.add("open", open);
            JsonArray changed = new JsonArray();
            r.changed().forEach(changed::add);
            root.add("changed", changed);
            list.add(root);
        }
        o.add("roots", list);
        o.addProperty("showAccepted", showAccepted);
        o.addProperty("reload", reload);
        return o.toString();
    }

    /** @param file path within the folder of the file to explain, or null for the order alone */
    public static String layers(int id, String root, String file) {
        JsonObject o = request("layers", id);
        o.addProperty("root", root);
        if (file != null) o.addProperty("file", file);
        return o.toString();
    }

    private static JsonObject request(String type, int id) {
        JsonObject o = new JsonObject();
        o.addProperty("type", type);
        o.addProperty("id", id);
        return o;
    }

    /** Read one line of the engine. */
    public static Reply read(String line) throws EngineException {
        try {
            JsonObject o = JsonParser.parseString(line).getAsJsonObject();
            String type = string(o, "type");
            return switch (type) {
                case "hello" -> new Reply.Hello(integer(o, "protocol"));
                case "report" -> new Reply.Checked(integer(o, "id"), report(o));
                case "superseded" -> new Reply.Superseded(integer(o, "id"));
                case "layers" -> new Reply.Layers(integer(o, "id"), string(o, "text"));
                case "failed" -> new Reply.Failed(integer(o, "id"), string(o, "error"));
                default -> throw new IllegalStateException("unknown answer " + type);
            };
        } catch (JsonParseException | IllegalStateException | IllegalArgumentException | UnsupportedOperationException e) {
            throw new EngineException("The Voxium engine answered in a way the plugin cannot read (" + e.getMessage() + ").");
        }
    }

    private static Report report(JsonObject o) {
        List<Report.Root> roots = new ArrayList<>();
        for (JsonElement e : need(o, "roots").getAsJsonArray()) {
            JsonObject r = e.getAsJsonObject();
            List<Finding> findings = new ArrayList<>();
            for (JsonElement f : need(r, "findings").getAsJsonArray()) findings.add(finding(f.getAsJsonObject()));
            roots.add(new Report.Root(string(r, "root"), optional(r, "error"), List.copyOf(findings)));
        }
        return new Report(List.copyOf(roots), integer(o, "errors"), integer(o, "warnings"), string(o, "summary"));
    }

    private static Finding finding(JsonObject f) {
        List<String> replace = new ArrayList<>();
        for (JsonElement e : need(f, "replace").getAsJsonArray()) replace.add(e.getAsString());
        return new Finding(
            string(f, "file"),
            integer(f, "line"),
            integer(f, "start"),
            integer(f, "end"),
            string(f, "rule"),
            Level.valueOf(string(f, "level").toUpperCase(Locale.ROOT)),
            string(f, "text"),
            need(f, "inRules").getAsBoolean(),
            optional(f, "layers"),
            List.copyOf(replace));
    }

    private static JsonElement need(JsonObject o, String name) {
        JsonElement e = o.get(name);
        if (e == null || e.isJsonNull()) throw new IllegalStateException("no " + name);
        return e;
    }

    private static String string(JsonObject o, String name) {
        return need(o, name).getAsString();
    }

    private static int integer(JsonObject o, String name) {
        int n = need(o, name).getAsInt();
        if (n < 0) throw new IllegalStateException(name + " is " + n);
        return n;
    }

    private static String optional(JsonObject o, String name) {
        JsonElement e = o.get(name);
        return e == null || e.isJsonNull() ? null : e.getAsString();
    }
}
