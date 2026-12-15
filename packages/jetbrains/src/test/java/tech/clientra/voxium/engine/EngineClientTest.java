package tech.clientra.voxium.engine;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.util.List;
import java.util.Map;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

public class EngineClientTest {
    private static final List<RootRequest> ROOTS = List.of(new RootRequest("/p", Map.of(), List.of()));
    private static final long LONG = 600_000;

    private static String failure(CompletableFuture<?> f) {
        ExecutionException e = assertThrows(ExecutionException.class, () -> f.get(60, TimeUnit.SECONDS));
        assertSame(EngineException.class, e.getCause().getClass());
        return e.getCause().getMessage();
    }

    @Test
    public void givesTheAnswerToItsRequest() throws Exception {
        FakeProcess p = new FakeProcess("");
        try (EngineClient client = new EngineClient(p, LONG)) {
            p.answer("{\"type\":\"hello\",\"protocol\":1}");
            var check = client.check(ROOTS, false, false);
            var layers = client.layers("/p", "a.ts");
            assertTrue(p.nextRequest().contains("\"type\":\"check\",\"id\":1"));
            assertTrue(p.nextRequest().contains("\"type\":\"layers\",\"id\":2"));
            p.answer("{\"type\":\"layers\",\"id\":2,\"text\":\"ui > data\"}");
            p.answer(EngineProtocolTest.report(1, EngineProtocolTest.FINDING));
            assertEquals("ui > data", layers.get(60, TimeUnit.SECONDS));
            assertEquals(1, check.get(60, TimeUnit.SECONDS).errors());
            assertTrue(client.isOpen());
        }
    }

    @Test
    public void aNewerCheckCancelsTheOneBeforeIt() throws Exception {
        FakeProcess p = new FakeProcess("");
        try (EngineClient client = new EngineClient(p, LONG)) {
            var first = client.check(ROOTS, false, false);
            var second = client.check(ROOTS, false, false);
            assertTrue(first.isCancelled());
            assertThrows(CancellationException.class, first::get);
            // The engine had answered the first one already. Nobody gets to see it.
            p.answer(EngineProtocolTest.report(1));
            p.answer("{\"type\":\"superseded\",\"id\":1}");
            p.answer(EngineProtocolTest.report(2, EngineProtocolTest.FINDING));
            assertEquals(1, second.get(60, TimeUnit.SECONDS).errors());
        }
    }

    @Test
    public void closingCancelsWhatWaitsAndStopsTheProcess() throws Exception {
        FakeProcess p = new FakeProcess("");
        EngineClient client = new EngineClient(p, LONG);
        var check = client.check(ROOTS, false, false);
        client.close();
        assertTrue(check.isCancelled());
        assertTrue(p.destroyed);
        assertFalse(client.isOpen());
        assertEquals("The Voxium engine was stopped.", failure(client.check(ROOTS, false, false)));
    }

    @Test
    public void malformedOutputFailsTheCheckAndStopsTheProcess() throws Exception {
        FakeProcess p = new FakeProcess("");
        EngineClient client = new EngineClient(p, LONG);
        var check = client.check(ROOTS, false, false);
        p.answer("Warning: something printed this");
        assertTrue(failure(check).startsWith("The Voxium engine answered in a way the plugin cannot read"));
        assertFalse(client.isOpen());
        assertTrue(p.destroyed);
    }

    @Test
    public void saysWhatTheProcessWroteWhenItStops() throws Exception {
        FakeProcess p = new FakeProcess("SyntaxError: Unexpected token\n");
        EngineClient client = new EngineClient(p, LONG);
        var check = client.check(ROOTS, false, false);
        p.exit();
        assertEquals("The Voxium engine stopped. It said: SyntaxError: Unexpected token", failure(check));
        assertEquals("The Voxium engine stopped. It said: SyntaxError: Unexpected token", failure(client.check(ROOTS, false, false)));
    }

    @Test
    public void givesUpOnAnEngineThatHangs() throws Exception {
        FakeProcess p = new FakeProcess("");
        EngineClient client = new EngineClient(p, 200);
        assertEquals("The Voxium engine did not answer within 0 seconds.", failure(client.check(ROOTS, false, false)));
        assertTrue(p.destroyed);
    }

    @Test
    public void refusesAnEngineOfAnotherVersion() throws Exception {
        FakeProcess p = new FakeProcess("");
        EngineClient client = new EngineClient(p, LONG);
        var check = client.check(ROOTS, false, false);
        p.answer("{\"type\":\"hello\",\"protocol\":2}");
        assertTrue(failure(check).contains("different versions"));
    }

    @Test
    public void aRequestTheEngineCannotAnswerFailsAlone() throws Exception {
        FakeProcess p = new FakeProcess("");
        try (EngineClient client = new EngineClient(p, LONG)) {
            var layers = client.layers("/p", null);
            p.answer("{\"type\":\"failed\",\"id\":1,\"error\":\"No rules.\"}");
            assertEquals("No rules.", failure(layers));
            assertTrue(client.isOpen());
        }
    }
}
