package tech.clientra.voxium.engine;

import static org.junit.Assert.assertEquals;

import java.util.List;
import org.junit.Test;

public class PlacementTest {
    private static final String TEXT = "export const rows = [];\nimport { page } from \"../ui/page.js\";\n\nlast";

    private static Finding at(int line, int start, int end) {
        return new Finding("a.ts", line, start, end, "LAYER01", Level.ERROR, "x", true, null, List.of());
    }

    private static String marked(String text, int line, int start, int end) {
        Placement.Span s = Placement.of(text, at(line, start, end));
        return text.substring(s.start(), s.end());
    }

    @Test
    public void marksTheModuleNameOfTheImport() {
        assertEquals("../ui/page.js", marked(TEXT, 1, 22, 35));
        assertEquals("export const rows = [];", marked(TEXT, 0, 0, 23));
        assertEquals("last", marked(TEXT, 3, 0, 4));
    }

    @Test
    public void staysOnTheLineAndInTheTextWhenTheyGotShorter() {
        assertEquals("\"../ui/page.js\";", marked(TEXT, 1, 21, 500));
        assertEquals(";", marked(TEXT, 1, 400, 500));
        assertEquals("last", marked(TEXT, 99, 0, 10));
        assertEquals("", marked("", 4, 2, 9));
    }

    @Test
    public void coversACharacterWhereThereIsOne() {
        assertEquals("e", marked(TEXT, 0, 0, 0));
        assertEquals("", marked(TEXT, 2, 0, 1));
    }

    @Test
    public void findsARuleInTheRules() {
        String rules = "{\n  \"rules\": [\n    { \"id\": \"A.1\" },\n    { \"id\" : \"AX1\" }\n  ]\n}";
        assertEquals("\"id\" : \"AX1\"", rules.substring(Placement.ofRule(rules, "AX1"), Placement.ofRule(rules, "AX1") + 12));
        assertEquals("\"id\": \"A.1\"", rules.substring(Placement.ofRule(rules, "A.1"), Placement.ofRule(rules, "A.1") + 11));
        assertEquals(0, Placement.ofRule(rules, "GONE"));
    }
}
