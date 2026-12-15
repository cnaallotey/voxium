package tech.clientra.voxium.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** The plugin's side against the engine it brings, run with the Node.js that built it. */
public class RealEngineTest {
    static final String RULES = """
        {
          "version": 1,
          "modules": { "ui": { "paths": ["src/ui/**"] }, "data": { "paths": ["src/data/**"] } },
          "layers": ["ui", "data"],
          "rules": [
            { "id": "LAYER01", "type": "layers", "severity": "block", "description": "Layers point down.", "rationale": "Lower layers stay reusable." }
          ],
          "exceptions": []
        }
        """;
    static final String BAD = "export const rows = [];\nimport { page } from \"../ui/page.js\";\n";

    @Rule public final TemporaryFolder temp = new TemporaryFolder();

    @Test
    public void findsAViolationInUnsavedText() throws Exception {
        Path root = temp.getRoot().toPath().toRealPath();
        for (String dir : List.of("voxium", "src/ui", "src/data")) Files.createDirectories(root.resolve(dir));
        Files.writeString(root.resolve("voxium/architecture.json"), RULES);
        Files.writeString(root.resolve("src/ui/page.ts"), "export const page = 1;\n");
        Files.writeString(root.resolve("src/data/rows.ts"), "export const rows = [];\n");
        Path engine = Path.of(System.getProperty("voxium.test.engine"));
        NodeLocator locator = new NodeLocator(System.getenv(), Path.of(System.getProperty("user.home")), false, List.of(root));
        Path node = locator.find("", engine.getParent());
        try (EngineClient client = new EngineClient(locator.command(List.of(node.toString(), engine.toString()), engine.getParent()).start(), 120_000)) {
            assertEquals(0, client.check(List.of(new RootRequest(root.toString(), Map.of(), List.of())), false, false).get(120, TimeUnit.SECONDS).errors());
            Report report = client.check(List.of(new RootRequest(root.toString(), Map.of("src/data/rows.ts", BAD), List.of())), false, false).get(120, TimeUnit.SECONDS);
            Finding f = report.roots().get(0).findings().get(0);
            Placement.Span s = Placement.of(BAD, f);
            assertEquals("../ui/page.js", BAD.substring(s.start(), s.end()));
            assertTrue(f.text(), f.text().startsWith("New import breaks a rule: ") && f.text().contains("\nWhy: Lower layers stay reusable.\nFix: "));
            assertTrue(client.layers(root.toString(), "src/data/rows.ts").get(60, TimeUnit.SECONDS).contains("This file is in data."));
        }
    }
}
