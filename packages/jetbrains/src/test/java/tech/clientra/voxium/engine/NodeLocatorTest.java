package tech.clientra.voxium.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeFalse;

import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class NodeLocatorTest {
    @Rule public final TemporaryFolder temp = new TemporaryFolder();
    private Path home;
    private Path project;

    @Before
    public void folders() throws Exception {
        assumeFalse("The programs here are Unix ones", System.getProperty("os.name").startsWith("Windows"));
        home = temp.newFolder("home").toPath().toRealPath();
        project = temp.newFolder("project").toPath().toRealPath();
    }

    private Path program(Path folder) throws Exception {
        return program(folder, "v22.1.0");
    }

    /** A script that says it is a Node.js of this version. */
    private Path program(Path folder, String version) throws Exception {
        Files.createDirectories(folder);
        Path node = Files.writeString(folder.resolve("node"), "#!/bin/sh\necho '" + version + "'\n");
        assertTrue(node.toFile().setExecutable(true));
        return node;
    }

    private NodeLocator with(Path... path) {
        String joined = String.join(File.pathSeparator, List.of(path).stream().map(Path::toString).toList());
        return new NodeLocator(Map.of("PATH", joined, "NODE_OPTIONS", "--require ./evil.js", "LANG", "en"), home, false, List.of(project), List.of());
    }

    @Test
    public void takesTheFirstOnThePath() throws Exception {
        Path first = program(home.resolve("a"));
        program(home.resolve("b"));
        assertEquals(first, with(home.resolve("none"), home.resolve("a"), home.resolve("b")).find("", home));
    }

    @Test
    public void passesOverOneThatIsTooOldWhenThereIsANewerOne() throws Exception {
        program(home.resolve("old"), "v12.22.12");
        Path newer = program(home.resolve("newer"), "v20.18.1");
        assertEquals(newer, with(home.resolve("old"), home.resolve("newer")).find("", home));
        EngineException e = assertThrows(EngineException.class, () -> with(home.resolve("old")).find("", home));
        assertTrue(e.getMessage(), e.getMessage().startsWith("Voxium needs Node.js 20 or newer, and " + home.resolve("old/node") + " is v12.22.12."));
    }

    @Test
    public void neverTakesOneTheProjectBrings() throws Exception {
        program(project.resolve("node_modules/.bin"));
        Path linked = Files.createSymbolicLink(home.resolve("linked"), project.resolve("node_modules/.bin"));
        Path own = program(home.resolve("own"));
        NodeLocator locator = with(Path.of("node_modules/.bin"), project.resolve("node_modules/.bin"), linked, home.resolve("own"));
        assertEquals(own, locator.find("", home));
        // Nor does the engine find a git there.
        assertEquals(home.resolve("own").toString(), locator.command(List.of("node"), home).environment().get("PATH"));
    }

    @Test
    public void looksWhereNvmPutsIt() throws Exception {
        program(home.resolve(".nvm/versions/node/v9.11.2/bin"));
        Path newest = program(home.resolve(".nvm/versions/node/v22.3.0/bin"));
        program(home.resolve(".nvm/versions/node/v20.19.0/bin"));
        assertEquals(newest, with().find("", home));
    }

    @Test
    public void saysWhatToDoWhenThereIsNone() {
        EngineException e = assertThrows(EngineException.class, () -> with().find("", home));
        assertEquals(
            "Voxium needs Node.js 20 or newer to check this project, and found none. Install it from nodejs.org, or choose the node program in Settings | Tools | Voxium, then check again.",
            e.getMessage());
    }

    @Test
    public void usesTheChosenOneAndNothingElse() throws Exception {
        program(home.resolve("a"));
        Path chosen = program(project.resolve("tools"));
        assertEquals("The user may choose one in the project", chosen, with(home.resolve("a")).find(" " + chosen + " ", home));
        for (String wrong : List.of("node", home.resolve("gone").toString(), home.toString())) {
            EngineException e = assertThrows(EngineException.class, () -> with(home.resolve("a")).find(wrong, home));
            assertTrue(e.getMessage(), e.getMessage().startsWith("Voxium cannot run " + wrong));
        }
    }

    @Test
    public void refusesAnOldNodeAndWhatIsNoNode() throws Exception {
        Path node = Path.of("/x/node");
        NodeLocator.checkVersion(node, "v20.0.0");
        NodeLocator.checkVersion(node, "v101.2.3");
        EngineException old = assertThrows(EngineException.class, () -> NodeLocator.checkVersion(node, "v18.20.4"));
        assertTrue(old.getMessage(), old.getMessage().startsWith("Voxium needs Node.js 20 or newer, and /x/node is v18.20.4."));
        assertThrows(EngineException.class, () -> NodeLocator.checkVersion(node, "Python 3.12"));
        String other = program(home.resolve("a"), "Python 3.12").toString();
        assertThrows(EngineException.class, () -> with().find(other, home));
    }

    @Test
    public void leavesOutWhatWouldChangeTheEngine() {
        var env = with().command(List.of("node"), home).environment();
        assertNull(env.get("NODE_OPTIONS"));
        assertEquals("en", env.get("LANG"));
        assertFalse(env.containsKey("NODE_PATH"));
    }
}
