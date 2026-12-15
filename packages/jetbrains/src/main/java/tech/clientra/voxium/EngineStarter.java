package tech.clientra.voxium;

import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.util.SystemInfo;
import com.intellij.util.EnvironmentUtil;
import com.intellij.util.SystemProperties;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import tech.clientra.voxium.engine.EngineClient;
import tech.clientra.voxium.engine.EngineException;
import tech.clientra.voxium.engine.NodeLocator;

/** Starts the engine the plugin brings with the user's Node.js. Not for the UI thread. */
final class EngineStarter {
    /** Reading a large project for the first time takes a while. A check after that takes far less. */
    private static final long TIMEOUT_MILLIS = 180_000;

    private EngineStarter() {}

    static EngineClient start(String nodePath, List<Path> projectFolders) throws EngineException, InterruptedException {
        Path engine = engineFile();
        Path folder = engine.getParent();
        // The environment of a login shell: an IDE started from the Dock has no PATH worth the name.
        NodeLocator locator = new NodeLocator(EnvironmentUtil.getEnvironmentMap(), Path.of(SystemProperties.getUserHome()), SystemInfo.isWindows, projectFolders);
        Path node = locator.find(nodePath, folder);
        try {
            return new EngineClient(locator.command(List.of(node.toString(), engine.toString()), folder).start(), TIMEOUT_MILLIS);
        } catch (IOException e) {
            throw new EngineException("Voxium cannot start its engine with " + node + ": " + e.getMessage());
        }
    }

    private static Path engineFile() throws EngineException {
        // This class is in the jar in the plugin's lib folder, and the engine is in the folder beside that.
        Path jar = PathManager.getJarForClass(EngineStarter.class);
        Path lib = jar == null ? null : jar.getParent();
        Path file = lib == null ? null : lib.resolveSibling(Voxium.ENGINE_FILE);
        if (file == null || !Files.isRegularFile(file)) throw new EngineException("The Voxium plugin is incomplete: its engine is missing. Install the plugin again.");
        return file;
    }
}
