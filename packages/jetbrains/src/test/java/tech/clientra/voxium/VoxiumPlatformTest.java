package tech.clientra.voxium;

import com.intellij.codeInsight.daemon.impl.HighlightInfo;
import com.intellij.codeInsight.intention.IntentionAction;
import com.intellij.lang.annotation.HighlightSeverity;
import com.intellij.openapi.application.WriteAction;
import com.intellij.openapi.command.WriteCommandAction;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.fileEditor.FileEditorManager;
import com.intellij.openapi.vfs.LocalFileSystem;
import com.intellij.openapi.vfs.VfsUtil;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.testFramework.PlatformTestUtil;
import com.intellij.testFramework.fixtures.CodeInsightFixtureTestCase;
import com.intellij.testFramework.builders.EmptyModuleFixtureBuilder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.function.BooleanSupplier;

/** The plugin in a real IDE without a window: its own engine run by Node.js, on a project on disk. */
public class VoxiumPlatformTest extends CodeInsightFixtureTestCase<EmptyModuleFixtureBuilder<?>> {
    private static final String RULES = """
        {
          "version": 1,
          "modules": { "ui": { "paths": ["src/ui/**"] }, "data": { "paths": ["src/data/**"] } },
          "layers": ["ui", "data"],
          "rules": [
            { "id": "LAYER01", "type": "layers", "severity": "block", "description": "Layers point down.", "rationale": "Lower layers stay reusable." },
            { "id": "API01", "type": "public_api", "module": "data", "entries": ["src/data/index.ts"], "severity": "block", "description": "Data through its index.", "rationale": "Its insides can change." }
          ],
          "exceptions": []
        }
        """;
    private static final String BAD = "export const rows = [];\nimport { page } from \"../ui/page.js\";\n";

    private VirtualFile root;
    private VoxiumService service;

    @Override
    protected void setUp() throws Exception {
        super.setUp();
        Path dir = Path.of(myFixture.getTempDirPath()).toRealPath();
        write(dir, "voxium/architecture.json", RULES);
        write(dir, "src/ui/page.ts", "export const page = 1;\n");
        write(dir, "src/data/index.ts", "export { rows } from \"./rows.js\";\n");
        write(dir, "src/data/rows.ts", "export const rows = [];\n");
        root = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(dir);
        VfsUtil.markDirtyAndRefresh(false, true, true, root);
        service = VoxiumService.get(getProject());
        service.start();
        service.checkProject();
        waitFor("the first check", () -> service.status().report() != null || service.status().problem() != null);
        assertNull(service.status().problem());
    }

    private static void write(Path dir, String name, String text) throws Exception {
        Files.createDirectories(dir.resolve(name).getParent());
        Files.writeString(dir.resolve(name), text);
    }

    private void waitFor(String what, BooleanSupplier done) {
        long end = System.currentTimeMillis() + 180_000;
        while (!done.getAsBoolean()) {
            if (System.currentTimeMillis() > end) fail("Waited too long for " + what + ", with " + service.status());
            PlatformTestUtil.dispatchAllEventsInIdeEventQueue();
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                throw new AssertionError(e);
            }
        }
        PlatformTestUtil.dispatchAllEventsInIdeEventQueue();
    }

    private int errors() {
        return service.status().report() == null ? -1 : service.status().report().errors();
    }

    private void type(String text) {
        WriteCommandAction.runWriteCommandAction(getProject(), () -> myFixture.getEditor().getDocument().setText(text));
    }

    private VirtualFile file(String name) {
        return root.findFileByRelativePath(name);
    }

    private List<HighlightInfo> highlights() {
        return myFixture.doHighlighting(HighlightSeverity.ERROR).stream().filter(h -> h.getDescription() != null && h.getDescription().matches("[A-Z]+01: .*")).toList();
    }

    public void testShowsAnUnsavedViolationAtItsImportAndDropsItWhenItIsGone() {
        myFixture.openFileInEditor(file("src/data/rows.ts"));
        assertEquals(0, errors());
        type(BAD);
        waitFor("the violation", () -> errors() == 1);
        assertTrue("It was not saved", FileDocumentManager.getInstance().isFileModified(file("src/data/rows.ts")));

        HighlightInfo h = assertOneElement(highlights());
        assertEquals("../ui/page.js", h.getText());
        assertTrue(h.getToolTip(), h.getToolTip().contains("Why: Lower layers stay reusable.<br>Fix: "));
        assertTrue(h.getToolTip(), h.getToolTip().contains("Layers, top to bottom: ui &gt; data."));

        // A line typed above moves the place before the next check says so.
        WriteCommandAction.runWriteCommandAction(getProject(), () -> myFixture.getEditor().getDocument().insertString(0, "// one line more\n"));
        assertEquals("../ui/page.js", assertOneElement(highlights()).getText());

        type("export const rows = [];\n");
        waitFor("no violation", () -> errors() == 0);
        assertEmpty(highlights());
    }

    public void testQuickFixesImportTheEntryFileAndOpenTheRule() {
        myFixture.openFileInEditor(file("src/ui/page.ts"));
        type("import { rows } from \"../data/rows.js\";\nexport const page = rows;\n");
        waitFor("the violation", () -> errors() == 1);
        assertOneElement(highlights());
        myFixture.getEditor().getCaretModel().moveToOffset(25);
        IntentionAction replace = myFixture.findSingleIntention("Import from ../data/index.js instead");
        // Another check that finds the same leaves the fix on the screen working.
        VoxiumService.Status before = service.status();
        service.settingsChanged();
        waitFor("another check", () -> service.status() != before);
        IntentionAction open = myFixture.findSingleIntention("Voxium: Open API01 in voxium/architecture.json");
        myFixture.launchAction(replace);
        assertEquals("import { rows } from \"../data/index.js\";\nexport const page = rows;\n", myFixture.getEditor().getDocument().getText());
        waitFor("no violation", () -> errors() == 0);

        myFixture.launchAction(open);
        var editor = FileEditorManager.getInstance(getProject()).getSelectedTextEditor();
        assertEquals(file("voxium/architecture.json"), FileDocumentManager.getInstance().getFile(editor.getDocument()));
        assertEquals(RULES.indexOf("\"id\": \"API01\""), editor.getCaretModel().getOffset());
    }

    public void testFollowsTheRulesOnDisk() throws Exception {
        WriteAction.run(() -> VfsUtil.saveText(file("src/data/rows.ts"), BAD));
        waitFor("the violation", () -> errors() == 1);
        WriteAction.run(() -> VfsUtil.saveText(file("voxium/architecture.json"), "{ not json"));
        waitFor("the rules to be unreadable", () -> service.status().report().error() != null);
        assertEquals("Voxium: cannot check", VoxiumWidgetFactory.text(service.status()));
        WriteAction.run(() -> VfsUtil.saveText(file("voxium/architecture.json"), RULES));
        waitFor("the violation again", () -> errors() == 1);
        assertEquals("Voxium: 1 blocking, 0 warnings", VoxiumWidgetFactory.text(service.status()));
        assertEquals("src/data/rows.ts", assertOneElement(VoxiumToolWindow.rowsOf(service.status().report())).finding().file());
    }

    public void testSaysSoWhenTheChosenNodeIsMissing() {
        VoxiumSettings.Values before = VoxiumSettings.get().getState();
        try {
            VoxiumSettings.Values values = new VoxiumSettings.Values();
            values.nodePath = "/nowhere/node";
            VoxiumSettings.get().loadState(values);
            service.settingsChanged();
            waitFor("the problem", () -> service.status().problem() != null);
            assertTrue(service.status().problem(), service.status().problem().startsWith("Voxium cannot run /nowhere/node"));
            assertEquals("Voxium: cannot check", VoxiumWidgetFactory.text(service.status()));
        } finally {
            VoxiumSettings.get().loadState(before);
        }
        service.settingsChanged();
        waitFor("the check after it", () -> service.status().report() != null);
    }
}
