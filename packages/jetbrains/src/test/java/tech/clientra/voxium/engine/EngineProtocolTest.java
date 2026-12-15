package tech.clientra.voxium.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.List;
import java.util.Map;
import org.junit.Test;

public class EngineProtocolTest {
    static final String FINDING = """
        {"file":"src/data/db.ts","line":2,"start":21,"end":34,"rule":"LAYER01","level":"error",\
        "text":"data imports ui.\\nWhy: Reuse.\\nFix: Move it.","inRules":true,"layers":"ui > data","replace":["../data"]}""";

    static String report(int id, String... findings) {
        return "{\"type\":\"report\",\"id\":" + id + ",\"roots\":[{\"root\":\"/p\",\"error\":null,\"findings\":[" + String.join(",", findings)
            + "]}],\"errors\":" + findings.length + ",\"warnings\":0,\"summary\":\"1 blocking in 1 file.\"}";
    }

    @Test
    public void readsAReport() throws Exception {
        var reply = (EngineProtocol.Reply.Checked) EngineProtocol.read(report(7, FINDING));
        assertEquals(7, reply.id());
        assertEquals("1 blocking in 1 file.", reply.report().summary());
        assertNull(reply.report().error());
        Finding f = reply.report().roots().get(0).findings().get(0);
        assertEquals(
            new Finding("src/data/db.ts", 2, 21, 34, "LAYER01", Level.ERROR, "data imports ui.\nWhy: Reuse.\nFix: Move it.", true, "ui > data", List.of("../data")), f);
        assertEquals("LAYER01: data imports ui.", f.title());
    }

    @Test
    public void readsWhyAFolderCannotBeChecked() throws Exception {
        var reply = (EngineProtocol.Reply.Checked) EngineProtocol.read("""
            {"type":"report","id":1,"roots":[{"root":"/p","error":"not valid JSON","findings":[{"file":"voxium/architecture.json","line":0,\
            "start":0,"end":1,"rule":"","level":"error","text":"Voxium cannot check this folder.","inRules":false,"replace":[]}]}],\
            "errors":0,"warnings":0,"summary":"No architecture violations."}""");
        assertEquals("not valid JSON", reply.report().error());
        Finding f = reply.report().roots().get(0).findings().get(0);
        assertNull(f.layers());
        assertEquals("Voxium cannot check this folder.", f.title());
    }

    @Test
    public void refusesWhatItCannotRead() {
        for (String line : List.of(
            "", "null", "[]", "Debugger attached.", "{\"type\":\"report\"", "{}", "{\"type\":\"other\",\"id\":1}", "{\"type\":\"report\",\"id\":1}",
            report(1, FINDING.replace("\"error\"", "\"loud\"")), report(1, FINDING.replace("\"line\":2", "\"line\":-2")),
            report(1, FINDING.replace("\"line\":2", "\"line\":\"two\"")), report(1, FINDING.replace("\"rule\":\"LAYER01\",", "")), report(1, "3"))) {
            EngineException e = assertThrows(line, EngineException.class, () -> EngineProtocol.read(line));
            assertTrue(e.getMessage(), e.getMessage().startsWith("The Voxium engine answered in a way the plugin cannot read"));
        }
    }

    @Test
    public void writesOneLinePerRequestWhateverTheTextHolds() {
        String text = "a\n\"b\"\r\n\u2028 é \\";
        String line = EngineProtocol.check(3, List.of(new RootRequest("C:/p", Map.of("a.ts", text), List.of("b.ts"))), true, false);
        assertTrue(line.chars().noneMatch(c -> c == '\n' || c == '\r' || c == '\u2028'));
        JsonObject root = JsonParser.parseString(line).getAsJsonObject().getAsJsonArray("roots").get(0).getAsJsonObject();
        assertEquals(text, root.getAsJsonObject("open").get("a.ts").getAsString());
        assertEquals("b.ts", root.getAsJsonArray("changed").get(0).getAsString());
    }
}
