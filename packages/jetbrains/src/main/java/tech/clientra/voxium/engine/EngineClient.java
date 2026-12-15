package tech.clientra.voxium.engine;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Reader;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/**
 * One engine process and the requests it has not answered yet. Every request gets a future, which is cancelled when a
 * newer check replaces it, and fails with an {@link EngineException} when the process ends, hangs or answers nonsense.
 * After that the client is closed, and a new one starts over. Not for the UI thread: handing over a request can block.
 */
public final class EngineClient implements AutoCloseable {
    private static final int KEPT_ERRORS = 2000;

    private final Process process;
    private final Writer toEngine;
    private final long timeoutMillis;
    private final AtomicInteger ids = new AtomicInteger();
    private final Map<Integer, CompletableFuture<Report>> checks = new ConcurrentHashMap<>();
    private final Map<Integer, CompletableFuture<String>> explanations = new ConcurrentHashMap<>();
    private final AtomicReference<CompletableFuture<Report>> latestCheck = new AtomicReference<>();
    private final StringBuffer errors = new StringBuffer();
    private volatile EngineException ended;

    /** Takes over a process that was just started. */
    public EngineClient(Process process, long timeoutMillis) {
        this.process = process;
        this.timeoutMillis = timeoutMillis;
        toEngine = new BufferedWriter(new OutputStreamWriter(process.getOutputStream(), StandardCharsets.UTF_8));
        Thread err = daemon("Voxium engine errors", this::readErrors);
        daemon("Voxium engine", () -> readReplies(err));
    }

    private static Thread daemon(String name, Runnable run) {
        Thread t = new Thread(run, name);
        t.setDaemon(true);
        t.start();
        return t;
    }

    public boolean isOpen() {
        return ended == null;
    }

    /** Check the folders. The future of the check before this one is cancelled, if it still waits. */
    public CompletableFuture<Report> check(List<RootRequest> roots, boolean showAccepted, boolean reload) {
        int id = ids.incrementAndGet();
        CompletableFuture<Report> check = expect(checks, id);
        CompletableFuture<Report> before = latestCheck.getAndSet(check);
        if (before != null) before.cancel(false);
        send(EngineProtocol.check(id, roots, showAccepted, reload));
        return check;
    }

    /** The layer order in words, with what a file may import. The folder must have been checked before. */
    public CompletableFuture<String> layers(String root, String file) {
        int id = ids.incrementAndGet();
        CompletableFuture<String> layers = expect(explanations, id);
        send(EngineProtocol.layers(id, root, file));
        return layers;
    }

    private <T> CompletableFuture<T> expect(Map<Integer, CompletableFuture<T>> waiting, int id) {
        CompletableFuture<T> answer = new CompletableFuture<>();
        waiting.put(id, answer);
        CompletableFuture<Void> timer = new CompletableFuture<Void>().completeOnTimeout(null, timeoutMillis, TimeUnit.MILLISECONDS);
        timer.thenRun(() -> end("The Voxium engine did not answer within " + timeoutMillis / 1000 + " seconds."));
        answer.whenComplete((x, e) -> {
            waiting.remove(id);
            timer.cancel(false);
        });
        // It may have ended before this request was among those it fails.
        EngineException e = ended;
        if (e != null) answer.completeExceptionally(e);
        return answer;
    }

    private List<CompletableFuture<?>> waiting() {
        List<CompletableFuture<?>> all = new ArrayList<>(checks.values());
        all.addAll(explanations.values());
        return all;
    }

    private void send(String line) {
        try {
            synchronized (toEngine) {
                toEngine.write(line);
                toEngine.write('\n');
                toEngine.flush();
            }
        } catch (IOException e) {
            // The process is gone. The thread that reads its answers says why, with what it wrote about it.
        }
    }

    private void readErrors() {
        char[] buffer = new char[1024];
        try (Reader in = reader(process.getErrorStream())) {
            for (int n; (n = in.read(buffer)) >= 0; ) {
                errors.append(buffer, 0, n);
                if (errors.length() > KEPT_ERRORS) errors.delete(0, errors.length() - KEPT_ERRORS);
            }
        } catch (IOException e) {
            // Closed with the process.
        }
    }

    private void readReplies(Thread readsErrors) {
        try (BufferedReader in = reader(process.getInputStream())) {
            for (String line; (line = in.readLine()) != null; ) take(EngineProtocol.read(line));
        } catch (EngineException e) {
            end(e.getMessage());
            return;
        } catch (IOException e) {
            // Closed with the process.
        }
        try {
            readsErrors.join(1000);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        String why = errors.toString().strip();
        end("The Voxium engine stopped." + (why.isEmpty() ? "" : " It said: " + why));
    }

    private static BufferedReader reader(InputStream in) {
        return new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
    }

    private void take(EngineProtocol.Reply reply) throws EngineException {
        switch (reply) {
            case EngineProtocol.Reply.Hello hello -> {
                if (hello.protocol() != EngineProtocol.VERSION) throw new EngineException("The Voxium engine and the plugin are of different versions. Install the plugin again.");
            }
            case EngineProtocol.Reply.Checked checked -> {
                CompletableFuture<Report> check = checks.get(checked.id());
                if (check != null) check.complete(checked.report());
            }
            case EngineProtocol.Reply.Layers layers -> {
                CompletableFuture<String> explanation = explanations.get(layers.id());
                if (explanation != null) explanation.complete(layers.text());
            }
            case EngineProtocol.Reply.Superseded superseded -> {
                CompletableFuture<Report> check = checks.get(superseded.id());
                if (check != null) check.cancel(false);
            }
            case EngineProtocol.Reply.Failed failed -> {
                CompletableFuture<?> answer = checks.containsKey(failed.id()) ? checks.get(failed.id()) : explanations.get(failed.id());
                if (answer != null) answer.completeExceptionally(new EngineException(failed.error()));
            }
        }
    }

    /** Stop the process and fail everything that waits. Only the first reason counts. */
    private void end(String reason) {
        synchronized (this) {
            if (ended != null) return;
            ended = new EngineException(reason);
        }
        process.destroy();
        for (CompletableFuture<?> answer : waiting()) answer.completeExceptionally(ended);
    }

    /** Stop the process. What still waits is cancelled, as nobody wants to know any more. Does not block. */
    @Override
    public void close() {
        synchronized (this) {
            if (ended == null) ended = new EngineException("The Voxium engine was stopped.");
        }
        process.destroy();
        for (CompletableFuture<?> answer : waiting()) answer.cancel(false);
    }
}
