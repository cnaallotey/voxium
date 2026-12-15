package tech.clientra.voxium;

import com.intellij.openapi.editor.EditorFactory;
import com.intellij.openapi.editor.event.DocumentEvent;
import com.intellij.openapi.editor.event.DocumentListener;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.roots.ModuleRootEvent;
import com.intellij.openapi.roots.ModuleRootListener;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.openapi.vfs.VirtualFileManager;
import com.intellij.openapi.vfs.newvfs.BulkFileListener;
import com.intellij.openapi.vfs.newvfs.events.VFileEvent;
import com.intellij.openapi.vfs.newvfs.events.VFileMoveEvent;
import com.intellij.openapi.vfs.newvfs.events.VFilePropertyChangeEvent;
import com.intellij.util.messages.MessageBusConnection;
import java.util.ArrayList;
import java.util.List;
import org.jetbrains.annotations.NotNull;

/** Tells the service what changes in the editors and on disk. Runs on the UI thread, so it only looks at paths. */
final class ProjectWatcher {
    private ProjectWatcher() {}

    static void install(VoxiumService service, Project project) {
        EditorFactory.getInstance().getEventMulticaster().addDocumentListener(new DocumentListener() {
            @Override
            public void documentChanged(@NotNull DocumentEvent event) {
                VirtualFile file = FileDocumentManager.getInstance().getFile(event.getDocument());
                if (file != null && file.isInLocalFileSystem() && Roots.of(file, service.roots()) != null) service.edited();
            }
        }, service);
        MessageBusConnection bus = project.getMessageBus().connect(service);
        bus.subscribe(VirtualFileManager.VFS_CHANGES, new BulkFileListener() {
            @Override
            public void after(@NotNull List<? extends @NotNull VFileEvent> events) {
                List<String> paths = relevant(events, service.roots().stream().map(VirtualFile::getPath).toList(), project.getBasePath());
                if (!paths.isEmpty()) service.diskChanged(paths);
            }
        });
        bus.subscribe(ModuleRootListener.TOPIC, new ModuleRootListener() {
            @Override
            public void rootsChanged(@NotNull ModuleRootEvent event) {
                service.settingsChanged();
            }
        });
    }

    /** The changed paths in folders with rules, and new rules in folders without. */
    static List<String> relevant(List<? extends VFileEvent> events, List<String> roots, String base) {
        List<String> out = new ArrayList<>();
        for (VFileEvent e : events) {
            add(out, e.getPath(), roots, base);
            if (e instanceof VFileMoveEvent move) add(out, move.getOldPath(), roots, base);
            if (e instanceof VFilePropertyChangeEvent change && change.isRename()) add(out, change.getOldPath(), roots, base);
        }
        return out;
    }

    private static void add(List<String> out, String path, List<String> roots, String base) {
        if (path.contains("/.git/") || path.contains("/node_modules/")) return;
        boolean inside = roots.stream().anyMatch(r -> path.startsWith(r + "/"));
        // The rules themselves, or the voxium folder they came with.
        boolean rules = path.endsWith("/" + Voxium.RULES_FILE) || base != null && path.equals(base + "/voxium");
        if (inside || rules) out.add(path);
    }
}
