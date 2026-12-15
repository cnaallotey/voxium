package tech.clientra.voxium.engine;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Finds the Node.js that runs the engine: the one chosen in the settings, else the first new enough on the PATH, else one
 * where installers put it. A program inside an opened project is passed over, since a project must not choose what runs; only
 * the user can, in the settings, which belong to the IDE and are never read from a project.
 */
public final class NodeLocator {
    public static final int OLDEST = 20;

    private static final Pattern VERSION = Pattern.compile("v(\\d+)\\.(\\d+)\\.(\\d+)");
    /** Options and modules for other programs, which could change what the engine does. */
    private static final List<String> NOT_FOR_THE_ENGINE = List.of("NODE_OPTIONS", "NODE_PATH", "NODE_REPL_EXTERNAL_MODULE");

    private final Map<String, String> environment;
    private final Path home;
    private final boolean windows;
    private final List<Path> projectFolders;
    private final List<Path> systemFolders;

    /** @param projectFolders the folders of the opened project */
    public NodeLocator(Map<String, String> environment, Path home, boolean windows, List<Path> projectFolders) {
        this(environment, home, windows, projectFolders, windows ? List.of() : List.of(Path.of("/opt/homebrew/bin"), Path.of("/usr/local/bin"), Path.of("/usr/bin")));
    }

    /** @param systemFolders where installers put programs for everyone on macOS and Linux */
    NodeLocator(Map<String, String> environment, Path home, boolean windows, List<Path> projectFolders, List<Path> systemFolders) {
        this.systemFolders = systemFolders;
        this.windows = windows;
        // Windows does not tell PATH from Path.
        this.environment = windows ? new TreeMap<>(String.CASE_INSENSITIVE_ORDER) : new TreeMap<>();
        this.environment.putAll(environment);
        this.home = home;
        this.projectFolders = projectFolders.stream().map(NodeLocator::real).toList();
    }

    /**
     * The Node.js to run: the chosen one, or the first found that is new enough, as a PATH can hold several.
     *
     * @param chosen the program named in the settings, or an empty string to look for one
     * @param folder where to run a program to ask for its version, outside of the project
     */
    public Path find(String chosen, Path folder) throws EngineException, InterruptedException {
        String name = chosen.strip();
        if (!name.isEmpty()) {
            Path p = path(name);
            if (p == null || !p.isAbsolute() || !runnable(p)) {
                throw new EngineException("Voxium cannot run " + name + ", which its settings name as the Node.js program. Choose another in Settings | Tools | Voxium, or clear it to let Voxium find one.");
            }
            checkVersion(p, versionOf(p, folder));
            return p;
        }
        EngineException first = null;
        for (Path p : candidates()) {
            try {
                checkVersion(p, versionOf(p, folder));
                return p;
            } catch (EngineException e) {
                if (first == null) first = e;
            }
        }
        if (first != null) throw first;
        throw new EngineException("Voxium needs Node.js " + OLDEST + " or newer to check this project, and found none. Install it from nodejs.org, or choose the node program in Settings | Tools | Voxium, then check again.");
    }

    /** Every Node.js on the PATH, then those where installers put them, without any that the project brings. */
    List<Path> candidates() {
        List<Path> folders = pathFolders();
        folders.addAll(usualFolders());
        Map<Path, Path> byProgram = new LinkedHashMap<>();
        for (Path folder : folders) {
            Path p = folder.resolve(windows ? "node.exe" : "node");
            if (runnable(p) && !inProject(p)) byProgram.putIfAbsent(real(p), p);
        }
        return List.copyOf(byProgram.values());
    }

    private String versionOf(Path node, Path folder) throws EngineException, InterruptedException {
        try {
            Process p = command(List.of(node.toString(), "--version"), folder).redirectErrorStream(true).start();
            p.getOutputStream().close();
            if (!p.waitFor(30, TimeUnit.SECONDS)) {
                p.destroyForcibly();
                throw new EngineException(node + " did not say its version within 30 seconds. Choose another Node.js in Settings | Tools | Voxium.");
            }
            return new String(p.getInputStream().readNBytes(1000), StandardCharsets.UTF_8).strip();
        } catch (IOException e) {
            throw new EngineException("Voxium cannot run " + node + ": " + e.getMessage() + ". Choose another Node.js in Settings | Tools | Voxium.");
        }
    }

    static void checkVersion(Path node, String said) throws EngineException {
        Matcher m = VERSION.matcher(said);
        if (!m.matches()) throw new EngineException(node + " is not a Node.js that Voxium can use. Choose another in Settings | Tools | Voxium.");
        if (Integer.parseInt(m.group(1)) < OLDEST) {
            throw new EngineException("Voxium needs Node.js " + OLDEST + " or newer, and " + node + " is " + said + ". Install a newer one from nodejs.org, or choose one in Settings | Tools | Voxium, then check again.");
        }
    }

    /** A program and its arguments as a list, never through a shell, with an environment no project had a say in. */
    public ProcessBuilder command(List<String> command, Path folder) {
        ProcessBuilder b = new ProcessBuilder(command).directory(folder.toFile());
        Map<String, String> env = b.environment();
        env.clear();
        env.putAll(environment);
        env.keySet().removeIf(k -> NOT_FOR_THE_ENGINE.contains(k.toUpperCase(Locale.ROOT)) || k.equalsIgnoreCase("PATH"));
        // The engine runs git in the project's folder, which must not find a git that the project brings.
        env.put("PATH", String.join(File.pathSeparator, pathFolders().stream().map(Path::toString).toList()));
        if (windows) env.put("NoDefaultCurrentDirectoryInExePath", "1");
        return b;
    }

    /** The folders of the PATH, without relative ones and those inside the project. */
    private List<Path> pathFolders() {
        List<Path> out = new ArrayList<>();
        for (String part : environment.getOrDefault("PATH", "").split(Pattern.quote(File.pathSeparator))) {
            Path p = part.isBlank() ? null : path(part);
            if (p != null && p.isAbsolute() && !inProject(p)) out.add(p);
        }
        return out;
    }

    private List<Path> usualFolders() {
        List<Path> out = new ArrayList<>(systemFolders);
        if (windows) {
            for (String name : List.of("ProgramFiles", "ProgramFiles(x86)")) {
                Path p = environment.containsKey(name) ? path(environment.get(name)) : null;
                if (p != null && p.isAbsolute()) out.add(p.resolve("nodejs"));
            }
            return out;
        }
        out.add(home.resolve(".volta/bin"));
        out.addAll(nvmFolders());
        return out;
    }

    /** What nvm installed, newest first. It is on the PATH only in a shell. */
    private List<Path> nvmFolders() {
        List<Path> out = new ArrayList<>();
        try (DirectoryStream<Path> versions = Files.newDirectoryStream(home.resolve(".nvm/versions/node"), "v*")) {
            for (Path v : versions) if (VERSION.matcher(v.getFileName().toString()).matches()) out.add(v);
        } catch (IOException e) {
            return List.of();
        }
        Comparator<Path> byVersion = Comparator.comparing(p -> number(p, 1));
        out.sort(byVersion.thenComparing(p -> number(p, 2)).thenComparing(p -> number(p, 3)).reversed());
        return out.stream().map(v -> v.resolve("bin")).toList();
    }

    private static Long number(Path version, int part) {
        Matcher m = VERSION.matcher(version.getFileName().toString());
        return m.matches() && m.group(part).length() < 18 ? Long.valueOf(m.group(part)) : 0L;
    }

    private boolean inProject(Path p) {
        Path at = p.normalize();
        Path leads = real(p);
        return projectFolders.stream().anyMatch(f -> at.startsWith(f) || leads.startsWith(f));
    }

    private static boolean runnable(Path p) {
        return Files.isRegularFile(p) && Files.isExecutable(p);
    }

    private static Path path(String s) {
        try {
            return Path.of(s);
        } catch (InvalidPathException e) {
            return null;
        }
    }

    private static Path real(Path p) {
        try {
            return p.toRealPath();
        } catch (IOException e) {
            return p.toAbsolutePath().normalize();
        }
    }
}
