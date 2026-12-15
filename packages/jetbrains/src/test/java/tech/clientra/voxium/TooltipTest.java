package tech.clientra.voxium;

import static org.junit.Assert.assertEquals;

import java.util.List;
import org.junit.Test;
import tech.clientra.voxium.engine.Finding;
import tech.clientra.voxium.engine.Level;

public class TooltipTest {
    @Test
    public void showsTheTextOfTheProjectAsText() {
        Finding f = new Finding("a.ts", 0, 0, 1, "<b>X", Level.ERROR, "a <img src=x>\nWhy: b & c", true, "ui > data", List.of());
        assertEquals("<html><b>&lt;b&gt;X</b> a &lt;img src=x&gt;<br>Why: b &amp; c<hr>ui &gt; data</html>", Tooltip.html(f));
    }

    @Test
    public void mapsFoldersToPaths() {
        assertEquals(List.of("src/a.ts"), VoxiumService.within("/p", List.of("/p/src/a.ts", "/p", "/pq/b.ts", "/other/c.ts")));
        assertEquals(List.of("a.ts"), VoxiumService.within("/", List.of("/a.ts")));
    }
}
