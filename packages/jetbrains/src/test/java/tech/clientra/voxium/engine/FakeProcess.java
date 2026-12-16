package tech.clientra.voxium.engine;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.PipedInputStream;
import java.io.PipedOutputStream;
import java.nio.charset.StandardCharsets;

/** An engine process the test plays itself: it reads what the plugin asks and writes what it wants to answer. */
final class FakeProcess extends Process {
    private final PipedInputStream asked = new PipedInputStream(1 << 16);
    private final PipedOutputStream stdin;
    private final PipedInputStream stdout = new PipedInputStream(1 << 16);
    private final PipedOutputStream answers;
    private final BufferedReader requests;
    private final InputStream stderr;
    volatile boolean destroyed;

    FakeProcess(String errors) throws IOException {
        stdin = new PipedOutputStream(asked);
        answers = new PipedOutputStream(stdout);
        requests = new BufferedReader(new InputStreamReader(asked, StandardCharsets.UTF_8));
        stderr = new ByteArrayInputStream(errors.getBytes(StandardCharsets.UTF_8));
    }

    String nextRequest() throws IOException {
        return requests.readLine();
    }

    void answer(String line) throws IOException {
        answers.write((line + "\n").getBytes(StandardCharsets.UTF_8));
        answers.flush();
    }

    void exit() throws IOException {
        answers.close();
    }

    @Override
    public OutputStream getOutputStream() {
        return stdin;
    }

    @Override
    public InputStream getInputStream() {
        return stdout;
    }

    @Override
    public InputStream getErrorStream() {
        return stderr;
    }

    @Override
    public int waitFor() {
        return 0;
    }

    @Override
    public int exitValue() {
        return 0;
    }

    @Override
    public void destroy() {
        destroyed = true;
        try {
            exit();
        } catch (IOException e) {
            throw new AssertionError(e);
        }
    }
}
