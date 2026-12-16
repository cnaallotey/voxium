package tech.clientra.voxium;

import com.intellij.codeInsight.daemon.DaemonCodeAnalyzer;
import com.intellij.ide.impl.TrustedProjects;
import com.intellij.openapi.Disposable;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.application.ReadAction;
import com.intellij.openapi.components.Service;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.openapi.editor.Document;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.progress.ProcessCanceledException;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.util.concurrency.AppExecutorUtil;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import org.jetbrains.annotations.NotNull;
import tech.clientra.voxium.engine.EngineClient;
import tech.clientra.voxium.engine.EngineException;
import tech.clientra.voxium.engine.Finding;
import tech.clientra.voxium.engine.Report;
import tech.clientra.voxium.engine.RootRequest;

/**
 * Checks one project in the background and keeps what was found. Everything that waits or reads files happens on one
 * worker thread; a newer check cancels the one before it. Nothing runs before the user trusts the project.
 */
@Service(Service.Level.PROJECT)
public final class VoxiumService implements Disposable {
    private static final Logger LOG = Logger.getInstance(VoxiumService.class);
    /** Past this many changed paths, as after switching branches, the engine reads the project again instead. */
    private static final int MANY_PATHS = 500;

    /**
     * What the views show.
     *
     * @param hasRules whether a folder of the project has a voxium/architecture.json
     * @param report   the last check, or null before the first and after a problem
     * @param problem  why Voxium cannot check at all, such as a missing Node.js, else null
     */
    public record Status(boolean hasRules, Report report, String problem) {
        static final Status NONE = new Status(false, null, null);
    }

    /** What a check was asked about: the folders, the unsaved text in them, and which version of the text that was. */
    private record Input(List<VirtualFile> roots, List<Path> projectFolders, Map<VirtualFile, Map<String, String>> open, Map<VirtualFile, Long> stamps) {}

    private final Project project;
    private final ScheduledExecutorService worker = AppExecutorUtil.createBoundedScheduledExecutorService("Voxium", 1);
    private final FindingStore findings = new FindingStore();
    private final VoxiumNotifier notifier;
    private volatile Status status = Status.NONE;
    private volatile List<VirtualFile> roots = List.of();
    private volatile EngineClient engine;
    private volatile boolean disposed;

    // Guarded by this.
    private boolean started;
    private ScheduledFuture<?> next;
    private final Set<String> changedPaths = new LinkedHashSet<>();
    private boolean reload;
    private boolean announce;

    // Only for the worker.
    private String engineNode = "";

    public VoxiumService(@NotNull Project project) {
        this.project = project;
        notifier = new VoxiumNotifier(project);
    }

    public static VoxiumService get(Project project) {
        return project.getService(VoxiumService.class);
    }

    /** Follow the project and check it, if the user trusts it. Does nothing the second time. */
    void start() {
        if (!TrustedProjects.isTrusted(project)) return;
        synchronized (this) {
            if (started || disposed) return;
            started = true;
        }
        ProjectWatcher.install(this, project);
        schedule(0);
    }

    public Status status() {
        return status;
    }

    List<VirtualFile> roots() {
        return roots;
    }

    // --- What asks for a check ---

    /** An editor's text changed. */
    void edited() {
        // After a problem, such as a missing Node.js, typing does not try again. Saving does.
        if (VoxiumSettings.get().getState().checkOnType && status.problem() == null) schedule(VoxiumSettings.get().typingDelay());
    }

    /** Files or folders changed, appeared or went away on disk. */
    void diskChanged(List<String> paths) {
        synchronized (this) {
            changedPaths.addAll(paths);
            if (changedPaths.size() > MANY_PATHS) {
                changedPaths.clear();
                reload = true;
            }
        }
        schedule(VoxiumSettings.SHORTEST_DELAY);
    }

    void settingsChanged() {
        schedule(0);
    }

    /** Read the rules and every file again, and say what was found. */
    public void checkProject() {
        if (!TrustedProjects.isTrusted(project)) {
            notifier.warn("Voxium does not run in a project you have not trusted. Trust the project, then check again.");
            return;
        }
        start();
        synchronized (this) {
            reload = true;
            announce = true;
        }
        schedule(0);
    }

    private synchronized void schedule(long delayMillis) {
        if (!started || disposed) return;
        if (next != null) next.cancel(false);
        next = worker.schedule(this::check, delayMillis, TimeUnit.MILLISECONDS);
    }

    // --- The check, on the worker ---

    private void check() {
        if (disposed) return;
        try {
            Input in = ReadAction.nonBlocking(this::input).expireWith(this).executeSynchronously();
            roots = in.roots();
            if (in.roots().isEmpty()) {
                stopEngine();
                findings.clear();
                publish(Status.NONE, false);
                if (takeAnnounce()) notifier.warn("No " + Voxium.RULES_FILE + " in this project. Run \"npx voxium init\" to create one.");
                return;
            }
            VoxiumSettings.Values settings = VoxiumSettings.get().getState();
            EngineClient client = engine(settings.nodePath, in.projectFolders());
            if (client == null) return;
            List<String> paths;
            boolean all;
            synchronized (this) {
                paths = List.copyOf(changedPaths);
                all = reload;
                changedPaths.clear();
                reload = false;
            }
            List<RootRequest> requests = new ArrayList<>();
            for (VirtualFile root : in.roots()) requests.add(new RootRequest(root.getPath(), in.open().getOrDefault(root, Map.of()), within(root.getPath(), paths)));
            client.check(requests, settings.showAcceptedDebt, all).whenComplete((report, error) -> onWorker(() -> checked(in, report, error)));
        } catch (EngineException e) {
            problem(e.getMessage());
        } catch (ProcessCanceledException | InterruptedException e) {
            // The project is closing.
        }
    }

    private void onWorker(Runnable run) {
        try {
            worker.execute(run);
        } catch (RejectedExecutionException e) {
            // The project is closing.
        }
    }

    private Input input() {
        List<VirtualFile> with = Roots.withRules(project);
        List<Path> folders = new ArrayList<>();
        for (VirtualFile f : Roots.folders(project)) folders.add(Path.of(f.getPath()));
        Map<VirtualFile, Map<String, String>> open = new HashMap<>();
        Map<VirtualFile, Long> stamps = new HashMap<>();
        if (VoxiumSettings.get().getState().checkOnType) {
            FileDocumentManager documents = FileDocumentManager.getInstance();
            for (Document d : documents.getUnsavedDocuments()) {
                VirtualFile file = documents.getFile(d);
                VirtualFile root = file == null ? null : Roots.of(file, with);
                if (root == null) continue;
                open.computeIfAbsent(root, r -> new LinkedHashMap<>()).put(Roots.relative(file, root), d.getText());
                stamps.put(file, d.getModificationStamp());
            }
        }
        return new Input(with, folders, open, stamps);
    }

    static List<String> within(String root, List<String> paths) {
        String prefix = root.endsWith("/") ? root : root + "/";
        return paths.stream().filter(p -> p.startsWith(prefix) && p.length() > prefix.length()).map(p -> p.substring(prefix.length())).toList();
    }

    /** The running engine, or a new one after the first, after a failure and after another Node.js was chosen. */
    private EngineClient engine(String nodePath, List<Path> projectFolders) throws EngineException, InterruptedException {
        EngineClient running = engine;
        if (running != null && running.isOpen() && engineNode.equals(nodePath)) return running;
        stopEngine();
        EngineClient fresh = EngineStarter.start(nodePath, projectFolders);
        engine = fresh;
        engineNode = nodePath;
        // The project may have closed while it started, and then nobody else stops it.
        if (disposed) stopEngine();
        return disposed ? null : fresh;
    }

    private void stopEngine() {
        EngineClient running = engine;
        engine = null;
        if (running != null) running.close();
    }

    private void checked(Input in, Report report, Throwable error) {
        if (disposed || error instanceof CancellationException) return;
        if (error != null) {
            problem(error.getMessage());
            return;
        }
        boolean repaint;
        try {
            repaint = ReadAction.nonBlocking(() -> findings.update(filesOf(in.roots(), report), in.stamps())).expireWith(this).executeSynchronously();
        } catch (ProcessCanceledException e) {
            return;
        }
        publish(new Status(true, report, null), repaint);
        notifier.solved();
        if (takeAnnounce()) notifier.summary(report);
    }

    private static Map<VirtualFile, List<Finding>> filesOf(List<VirtualFile> roots, Report report) {
        Map<VirtualFile, List<Finding>> out = new LinkedHashMap<>();
        for (Report.Root r : report.roots()) {
            VirtualFile root = roots.stream().filter(f -> f.getPath().equals(r.root())).findFirst().orElse(null);
            if (root == null || !root.isValid()) continue;
            for (Finding f : r.findings()) {
                VirtualFile file = root.findFileByRelativePath(f.file());
                if (file != null) out.computeIfAbsent(file, x -> new ArrayList<>()).add(f);
            }
        }
        return out;
    }

    private void problem(String message) {
        LOG.info("Voxium cannot check: " + message);
        findings.clear();
        publish(new Status(true, null, message), false);
        notifier.problem(message, takeAnnounce());
    }

    private synchronized boolean takeAnnounce() {
        boolean was = announce;
        announce = false;
        return was;
    }

    /** @param repaint even when the status is the same as before */
    private void publish(Status now, boolean repaint) {
        boolean same = now.equals(status);
        status = now;
        if (same && !repaint) return;
        ApplicationManager.getApplication().invokeLater(() -> {
            DaemonCodeAnalyzer.getInstance(project).restart();
            project.getMessageBus().syncPublisher(VoxiumListener.TOPIC).changed();
        }, project.getDisposed());
    }

    // --- What the views ask ---

    /** What was found in an open file, where it is now. Needs a read action. */
    List<Placed> placed(VirtualFile file, Document document) {
        return findings.placed(file, document);
    }

    /** The layer order in words, for a file or for the project when the file is null or in no folder with rules. */
    CompletableFuture<String> layers(VirtualFile file) {
        EngineClient client = engine;
        List<VirtualFile> with = roots;
        if (client == null || with.isEmpty()) return CompletableFuture.failedFuture(new EngineException("No readable " + Voxium.RULES_FILE + " in this project."));
        VirtualFile root = file == null ? null : Roots.of(file, with);
        CompletableFuture<String> answer = new CompletableFuture<>();
        onWorker(() -> client.layers((root == null ? with.get(0) : root).getPath(), root == null ? null : Roots.relative(file, root)).whenComplete((text, error) -> {
            if (error != null) answer.completeExceptionally(error);
            else answer.complete(text);
        }));
        return answer;
    }

    @Override
    public void dispose() {
        disposed = true;
        stopEngine();
        worker.shutdownNow();
    }
}
