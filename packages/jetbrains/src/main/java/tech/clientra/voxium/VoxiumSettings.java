package tech.clientra.voxium;

import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.components.PersistentStateComponent;
import com.intellij.openapi.components.Service;
import com.intellij.openapi.components.State;
import com.intellij.openapi.components.Storage;
import org.jetbrains.annotations.NotNull;

/**
 * The settings, kept for the whole IDE and never in a project: which program runs as Node.js is the user's choice, and
 * a project's own files must not make it.
 */
@Service(Service.Level.APP)
@State(name = "Voxium", storages = @Storage("voxium.xml"))
public final class VoxiumSettings implements PersistentStateComponent<VoxiumSettings.Values> {
    static final int SHORTEST_DELAY = 50;

    /** The defaults are those of the VS Code extension. */
    public static final class Values {
        public boolean checkOnType = true;
        public int typingDelay = 400;
        public boolean showAcceptedDebt;
        /** Absolute path of the Node.js program, or empty to look for one. */
        public String nodePath = "";
    }

    private volatile Values values = new Values();

    public static VoxiumSettings get() {
        return ApplicationManager.getApplication().getService(VoxiumSettings.class);
    }

    @Override
    public @NotNull Values getState() {
        return values;
    }

    @Override
    public void loadState(@NotNull Values state) {
        values = state;
    }

    public int typingDelay() {
        return Math.max(SHORTEST_DELAY, values.typingDelay);
    }
}
